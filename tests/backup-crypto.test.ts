import assert from 'node:assert/strict'
import { test } from 'vitest'
import { encryptBackup, unlockBackup } from '../src/lib/backup-crypto'

const password = 'example-passphrase-123'
const sample = { accounts: [{ name: '示例', secret: 'example-secret' }], note: '🌏'.repeat(19000) }

test('加密备份可跨分块还原，同一密码每次生成不同的密文', async () => {
  const text = JSON.stringify(sample)
  const first = await encryptBackup(text, password, 'funotp')
  assert.ok(!first.includes('example-secret'))
  assert.notEqual(first, await encryptBackup(text, password, 'funotp'))
  const file = JSON.parse(first)
  assert.deepEqual(await unlockBackup(file, 'funotp', async () => password), sample)
  assert.equal(await unlockBackup(file, 'funotp', async () => null), undefined)
  await assert.rejects(unlockBackup(file, 'funotp', async () => 'wrong'), /密码错误/)
  file.data = (file.data[0] === 'A' ? 'B' : 'A') + file.data.slice(1)
  await assert.rejects(unlockBackup(file, 'funotp', async () => password), /文件已损坏/)
})

test('旧版原样读取，格式错误或版本不兼容时不请求密码', async () => {
  const never = async () => assert.fail('不应请求密码')
  assert.equal(await unlockBackup(sample, 'funotp', never), sample)
  await assert.rejects(encryptBackup('{}', '    ', 'funotp'), /至少/)
  const invalid = { encryptedBackup: 1, product: 'funotp', iv: '', salt: '', data: '' }
  await assert.rejects(unlockBackup(invalid, 'funchat', never), /所属应用/)
  await assert.rejects(unlockBackup(invalid, 'funotp', never), /不完整/)
  await assert.rejects(unlockBackup({ ...invalid, iv: 0 }, 'funotp', never), /格式无效/)
})
