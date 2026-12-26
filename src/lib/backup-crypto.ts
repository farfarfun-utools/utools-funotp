// v1 固定派生参数，避免按外部文件指定的迭代次数执行。
type Product = 'funotp' | 'funchat'
export type AskPassword = (mode: 'save' | 'open') => Promise<string | null>
const encoder = new TextEncoder()

function encode(bytes: Uint8Array): string {
  // 每块按 3 字节对齐，避免大备份展开参数过多或在中间产生填充。
  let encoded = ''
  for (let i = 0; i < bytes.length; i += 24576) {
    encoded += btoa(String.fromCharCode(...bytes.subarray(i, i + 24576)))
  }
  return encoded
}

function decode(value: unknown) {
  if (typeof value !== 'string') throw new Error('加密备份格式无效')
  let text: string
  try { text = atob(value) } catch { throw new Error('加密备份格式无效') }
  const bytes = new Uint8Array(text.length)
  for (let i = 0; i < text.length; i++) bytes[i] = text.charCodeAt(i)
  return bytes
}

async function derive(password: string, salt: Uint8Array<ArrayBuffer>) {
  if (!globalThis.crypto?.subtle) throw new Error('当前环境不支持安全加密')
  const material = await crypto.subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, ['deriveKey'])
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations: 600000, hash: 'SHA-256' },
    material, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'],
  )
}

export async function encryptBackup(text: string, password: string, product: Product): Promise<string> {
  if (password.trim().length < 12) throw new Error('备份密码至少需要 12 个字符')
  const salt = crypto.getRandomValues(new Uint8Array(16))
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const key = await derive(password, salt)
  const data = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: encoder.encode(product) }, key, encoder.encode(text),
  )
  return JSON.stringify({ encryptedBackup: 1, product, salt: encode(salt), iv: encode(iv), data: encode(new Uint8Array(data)) })
}

// 旧 JSON 仍交给各自的格式校验。只有用户主动取消才返回 undefined。
export async function unlockBackup(value: unknown, product: Product, ask: AskPassword): Promise<unknown> {
  if (!value || typeof value !== 'object' || !('encryptedBackup' in value)) return value
  const file = value as Record<string, unknown>
  if (file.encryptedBackup !== 1 || file.product !== product) throw new Error('备份所属应用或加密版本不匹配')
  const salt = decode(file.salt)
  const iv = decode(file.iv)
  const data = decode(file.data)
  if (salt.length !== 16 || iv.length !== 12 || data.length < 16) throw new Error('加密备份不完整')
  const password = await ask('open')
  if (password === null) return undefined
  const key = await derive(password, salt)
  try {
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv, additionalData: encoder.encode(product) }, key, data)
    return JSON.parse(new TextDecoder().decode(plain))
  } catch {
    throw new Error('备份密码错误或文件已损坏，原数据未更改')
  }
}
