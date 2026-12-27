import assert from 'node:assert/strict'
import { afterEach, beforeEach, test, vi } from 'vitest'
import { nextTick } from 'vue'
import { useFunOtp } from '../src/composables/useFunOtp'
import { quickFeatureCode } from '../src/lib/features'
import { STORAGE_KEY, groupView } from '../src/lib/state'

// composable 里有定时器、剪贴板和文件桥，这些都要自己搭。
// 换来的是能覆盖「复制」「导出」「删除」这几条最怕静默出错的路径——
// 它们各自都有过真实的 bug（导出取消后偷偷下载、HOTP 不自增、关键字账号算不出码）。
const SECRET = 'JBSWY3DPEHPK3PXP'

function account(id: string, extra: Record<string, unknown> = {}) {
  return { id, secret: SECRET, type: 'totp', name: id, issuer: '', digits: 6, period: 30, groupIds: [], ...extra }
}

function storedState(accounts: Record<string, unknown>[], extra: Record<string, unknown> = {}) {
  return { version: 1, theme: 'system', currentView: 'all', groups: [], accounts, ...extra }
}

function fakeDb(initial: Record<string, unknown> = {}) {
  const map = new Map(Object.entries(initial))
  return {
    writes: 0,
    getItem(key: string) { return map.has(key) ? map.get(key) : null },
    setItem(key: string, value: unknown) { this.writes += 1; map.set(key, value) },
    removeItem(key: string) { map.delete(key) },
  }
}

// 落盘的那份是 dbStorage 里的裸对象，没有类型；断言前统一拆一次。
function savedAccounts(db: { getItem: (key: string) => unknown }) {
  return (db.getItem(STORAGE_KEY) as { accounts: Record<string, unknown>[] }).accounts
}

interface Harness {
  stored?: Record<string, unknown>
  utools?: Record<string, unknown>
  funotp?: Record<string, unknown>
}

function setup({ stored, utools, funotp }: Harness = {}) {
  const db = fakeDb(stored ? { [STORAGE_KEY]: stored } : {})
  const copied: string[] = []
  const api = {
    dbStorage: db,
    copyText: (text: string) => {
      copied.push(text)
      return true
    },
    ...utools,
  }
  vi.stubGlobal('window', { utools: api, funotp })
  vi.stubGlobal('document', { documentElement: { dataset: {} } })
  return { db, copied, api }
}

// 算码要等 WebCrypto，它在 Node 里是走线程池的，只刷微任务队列等不到。
// 盲等几轮事件循环会偶发失败（机器一忙就拿到空码），所以直接等 composable 自己那条算码链：
// refreshCodes() 返回的 promise 落地时，这一批码一定已经写进 codes 了。
async function settle(otp?: { refreshCodes: () => Promise<void> }) {
  await nextTick()
  if (otp) await otp.refreshCodes()
  await nextTick()
}

// 只接管定时器：composable 一创建就起了 1 秒心跳，真跑起来会在别的测试里乱翻验证码。
// setImmediate 和 Date 得留着真的，否则 settle 等不到 WebCrypto。
beforeEach(() => vi.useFakeTimers({ toFake: ['setTimeout', 'setInterval', 'clearTimeout', 'clearInterval'] }))

afterEach(() => {
  vi.clearAllTimers()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

test('只给当前视图里的账号算验证码', async () => {
  const stored = storedState(
    [account('a', { groupIds: ['g1'] }), account('b'), account('c', { deletedAt: Date.now() })],
    { groups: [{ id: 'g1', name: '工作' }], currentView: groupView('g1') },
  )
  setup({ stored })
  const otp = useFunOtp()
  await settle(otp)

  assert.deepEqual(otp.currentAccounts.value.map(item => item.id), ['a'])
  assert.match(otp.codeOf(otp.state.value.accounts[0]).code, /^\d{6}$/)
  assert.equal(otp.codeOf(otp.state.value.accounts[1]).code, '', '不在当前视图里的账号不该白算')
  assert.equal((otp.codes as Record<string, unknown>).c, undefined, '废纸篓里的账号永远不算')

  // 切到「全部」之后，新出现的卡片不该等下一次 tick 才有码。
  otp.setView('all')
  await settle(otp)
  assert.match(otp.codeOf(otp.state.value.accounts[1]).code, /^\d{6}$/)
})

test('HOTP 复制后计数器自增并落盘', async () => {
  const { db, copied } = setup({ stored: storedState([account('h', { type: 'hotp', counter: 3 })]) })
  const otp = useFunOtp()
  await settle(otp)

  const hotp = otp.state.value.accounts[0]
  const before = otp.codeOf(hotp).code
  assert.match(before, /^\d{6}$/)

  otp.copyCode(hotp)
  otp.copyCode(hotp)
  await settle(otp)
  assert.deepEqual(copied, [before])
  assert.equal(hotp.counter, 4, '不自增的话下次还是同一个码')
  assert.equal(savedAccounts(db)[0].counter, 4)
  assert.notEqual(otp.codeOf(hotp).code, before)
})

test('密钥无效时不往剪贴板塞东西', async () => {
  const { copied } = setup({ stored: storedState([]) })
  const otp = useFunOtp()
  await settle(otp)

  // 备份里的坏密钥在 migrateState 就被丢掉了，手填这条路没有那道筛子。
  const broken = otp.saveAccount({ name: '手填', secret: '1' })
  await settle(otp)
  assert.ok(otp.codeOf(broken).error, '非法 base32 应该留下错误')
  otp.copyCode(broken)
  assert.deepEqual(copied, [])
  assert.equal(otp.toast.error, true)
})

test('主搜索复制失败保留 HOTP 计数器，同步返回打开插件展示错误', async () => {
  const onMainPush = vi.fn()
  const hideMainWindow = vi.fn()
  const { db } = setup({
    stored: storedState([account('h', { type: 'hotp', counter: 3 })]),
    utools: { onMainPush, hideMainWindow, copyText: () => false },
  })
  const otp = useFunOtp()
  await settle(otp)
  otp.setupUtools({ addAccount: () => {} })
  const select = onMainPush.mock.calls[0][1]
  assert.equal(select({ option: { accountId: 'h' } }), true)
  assert.match(otp.toast.message, /剪贴板失败/)
  assert.equal(otp.state.value.accounts[0].counter, 3)
  assert.equal(db.writes, 0)
  assert.equal(hideMainWindow.mock.calls.length, 0)
})

test('浏览器拒绝写入剪贴板时保留 HOTP 计数器', async () => {
  const { db } = setup({ stored: storedState([account('h', { type: 'hotp', counter: 3 })]), utools: { copyText: undefined } })
  vi.stubGlobal('navigator', { clipboard: { writeText: async () => { throw new Error('permission denied') } } })
  const otp = useFunOtp()
  await settle(otp)
  await otp.copyCode(otp.state.value.accounts[0])
  assert.equal(otp.toast.error, true)
  assert.match(otp.toast.message, /剪贴板/)
  assert.equal(otp.state.value.accounts[0].counter, 3)
  assert.equal(db.writes, 0)
})

test('HOTP 已复制但计数器落盘失败时明确提示，并在退出时重试', async () => {
  const outPlugin = vi.fn()
  const onPluginOut = vi.fn()
  const { db, copied } = setup({ stored: storedState([account('h', { type: 'hotp', counter: 3 })]), utools: { outPlugin, onPluginOut } })
  const otp = useFunOtp()
  otp.setupUtools({ addAccount: () => {} })
  await settle(otp)
  const hotp = otp.state.value.accounts[0]
  const code = otp.codeOf(hotp).code
  vi.spyOn(db, 'setItem').mockImplementationOnce(() => { throw new Error('disk full') })
  await otp.copyCode(hotp)
  assert.deepEqual(copied, [code])
  assert.equal(hotp.counter, 4)
  assert.equal(savedAccounts(db)[0].counter, 3)
  assert.equal(otp.toast.error, true)
  assert.match(otp.toast.message, /已复制.*计数器未保存.*disk full/)
  assert.equal(outPlugin.mock.calls.length, 0)
  onPluginOut.mock.calls[0][0]()
  assert.equal(savedAccounts(db)[0].counter, 4)
})

test('TOTP 周期切换时不复制上一周期的缓存码', async () => {
  const { copied } = setup({ stored: storedState([account('t')]) })
  const clock = vi.spyOn(Date, 'now').mockReturnValue(59_999)
  try {
    const otp = useFunOtp()
    await settle(otp)
    const current = otp.state.value.accounts[0]
    assert.match(otp.codeOf(current).code, /^\d{6}$/)
    clock.mockReturnValue(60_000)
    otp.copyCode(current)
    assert.deepEqual(copied, [])
    await settle(otp)
    otp.copyCode(current)
    assert.deepEqual(copied, [otp.codeOf(current).code])
  } finally {
    clock.mockRestore()
  }
})

test('保存框点取消时既不提示成功也不落文件，导出备份也要先确认', async () => {
  const saved: string[] = []
  setup({
    stored: storedState([account('a')]),
    funotp: {
      saveBackup: (content: string) => {
        saved.push(content)
        return false
      },
    },
  })
  const declined = useFunOtp({ askPassword: async () => '', confirm: () => Promise.resolve(false) })
  await settle(declined)
  await declined.exportBackup()
  assert.equal(saved.length, 0, '未确认时不该导出明文备份')

  const otp = useFunOtp({ askPassword: async () => '', confirm: () => Promise.resolve(true) })
  await settle(otp)

  await otp.exportBackup()
  assert.equal(saved.length, 1, '内容还是生成了，只是用户没要')
  assert.equal(otp.toast.visible, false, '取消不该提示「已导出」')

  // 桥抛错（磁盘满、没权限）要把原因显示出来，而不是静默失败。
  setup({ stored: storedState([account('a')]), funotp: { saveBackup: () => { throw new Error('磁盘空间不足') } } })
  const broken = useFunOtp({ askPassword: async () => '', confirm: () => Promise.resolve(true) })
  await settle(broken)
  await broken.exportBackup()
  assert.equal(broken.toast.error, true)
  assert.match(broken.toast.message, /磁盘空间不足/)
})

test('导出明文密钥要先确认', async () => {
  const saved: string[] = []
  const bridge = {
    saveBackup: (content: string) => {
      saved.push(content)
      return true
    },
  }
  setup({ stored: storedState([account('a'), account('b', { deletedAt: Date.now() })]), funotp: bridge })

  const declined = useFunOtp({ confirm: () => Promise.resolve(false) })
  await settle(declined)
  await declined.exportUris()
  assert.equal(saved.length, 0, '点取消就不该把明文密钥写出去')

  const accepted = useFunOtp({ confirm: () => Promise.resolve(true) })
  await settle(accepted)
  await accepted.exportUris()
  assert.equal(saved.length, 1)
  assert.match(saved[0], /^otpauth:\/\/totp\//)
  assert.equal(saved[0].split('\n').length, 1, '废纸篓里的账号不导出')
})

test('删除账号要确认，并且清掉验证码缓存和 uTools 关键字', async () => {
  const removed: string[] = []
  setup({
    stored: storedState([account('a', { quick: true })]),
    utools: { removeFeature: (code: string) => void removed.push(code), getFeatures: () => [] },
  })

  const otp = useFunOtp({ confirm: () => Promise.resolve(false) })
  await settle(otp)
  await otp.deleteAccount(otp.state.value.accounts[0])
  assert.equal(otp.state.value.accounts.length, 1, '点了取消就什么都别做')

  const sure = useFunOtp({ confirm: () => Promise.resolve(true) })
  await settle(sure)
  const target = sure.state.value.accounts[0]
  await sure.deleteAccount(target)
  assert.equal(sure.state.value.accounts.length, 0)
  assert.equal(sure.codes[target.id], undefined, '留着缓存会让同 id 的新账号读到旧码')
  assert.deepEqual(removed, [quickFeatureCode('a')])
})

test('从备份恢复会先问一句，确认后才整表替换', async () => {
  setup({ stored: storedState([account('local')]) })
  const backup = JSON.stringify(storedState([account('remote')]))

  const otp = useFunOtp({ confirm: () => Promise.resolve(false) })
  await settle(otp)
  assert.equal(await otp.processDataFile('restore', backup), false)
  assert.deepEqual(otp.state.value.accounts.map(item => item.id), ['local'])

  const sure = useFunOtp({ confirm: () => Promise.resolve(true) })
  await settle(sure)
  assert.equal(await sure.processDataFile('restore', backup), true)
  assert.equal(sure.state.value.accounts.length, 1)
  assert.equal(sure.state.value.accounts[0].name, 'remote')
})

test('恢复写入失败时保留原账号且不报告成功', async () => {
  const { db } = setup({ stored: storedState([account('local')]) })
  const otp = useFunOtp({ confirm: () => Promise.resolve(true) })
  await settle(otp)
  db.setItem = () => { throw new Error('disk full') }

  assert.equal(await otp.processDataFile('restore', JSON.stringify(storedState([account('remote')]))), false)
  assert.deepEqual(otp.state.value.accounts.map(item => item.id), ['local'])
  assert.deepEqual(savedAccounts(db).map(item => item.id), ['local'])
  assert.equal(otp.toast.error, true)
})

test('导入是追加去重，不碰已有账号', async () => {
  setup({ stored: storedState([account('a')]) })
  const otp = useFunOtp()
  await settle(otp)

  const uri = `otpauth://totp/Acme:me?secret=${SECRET}`
  assert.equal(await otp.processDataFile('import', `${uri}\n${uri}`), true)
  assert.equal(otp.state.value.accounts.length, 2, '两条一样的链接只进一条')
  assert.equal(otp.state.value.accounts[0].id, 'a', '原有账号不动')
})

test('保存新账号、编辑和批量导入写入失败时保留原密钥和失败提示', async () => {
  const { db } = setup({ stored: storedState([account('local')]) })
  const otp = useFunOtp()
  await settle(otp)
  const write = vi.spyOn(db, 'setItem').mockImplementation(() => { throw new Error('disk full') })
  assert.equal(otp.saveAccount(account('new')), null)
  assert.equal(otp.saveAccount({ ...account('local'), secret: 'MFRGGZDF' }), null)
  const uri = `otpauth://totp/Acme:me?secret=${SECRET}`
  assert.equal(await otp.processDataFile('import', uri), false)
  assert.equal(otp.toast.error, true)
  assert.match(otp.toast.message, /disk full/)
  assert.deepEqual(otp.state.value.accounts.map(item => [item.id, item.secret]), [['local', SECRET]])
  assert.deepEqual(savedAccounts(db).map(item => item.id), ['local'])
  write.mockRestore()
  assert.equal(await otp.processDataFile('import', uri), true)
  assert.equal(savedAccounts(db).length, 2)
})

test('计数一次扫表就全算出来', async () => {
  setup({
    stored: storedState(
      [
        account('a', { groupIds: ['g1'] }),
        account('b', { groupIds: ['g1', 'g2'] }),
        account('c'),
        account('d', { deletedAt: Date.now(), groupIds: ['g1'] }),
      ],
      { groups: [{ id: 'g1', name: '工作' }, { id: 'g2', name: '个人' }] },
    ),
  })
  const otp = useFunOtp()
  await settle(otp)

  assert.equal(otp.activeCount.value, 3)
  assert.equal(otp.trashCount.value, 1)
  assert.equal(otp.hasUngrouped.value, true)
  assert.equal(otp.groupCount('g1'), 2, '废纸篓里的账号不计入分组')
  assert.equal(otp.groupCount('g2'), 1)
  assert.equal(otp.groupCount('none'), 0)
})

test('废纸篓里也能搜索', async () => {
  setup({
    stored: storedState(
      [account('github', { deletedAt: Date.now() }), account('gitlab', { deletedAt: Date.now() }), account('alive')],
      { currentView: 'trash' },
    ),
  })
  const otp = useFunOtp()
  await settle(otp)

  assert.equal(otp.currentAccounts.value.length, 2)
  otp.search.value = 'github'
  await nextTick()
  assert.deepEqual(otp.currentAccounts.value.map(item => item.id), ['github'], '搜索不该把视图切回未删除账号')
})

test('什么都没改时退出不重复写一遍库', async () => {
  const { db } = setup({ stored: storedState([account('a')]) })
  const otp = useFunOtp()
  await settle(otp)
  assert.equal(db.writes, 0, '只是打开插件不该产生写入')

  otp.toggleFavorite(otp.state.value.accounts[0])
  await settle()
  assert.equal(db.writes, 1)

  // onPluginOut 会走到 stopTicking → flushSaves，这时已经没有未落盘的改动了。
  otp.setView('all')
  await settle()
  assert.equal(db.writes, 1, '视图没变就不写')
})

test('读不出本地数据时暂停一切写入', async () => {
  const db = fakeDb()
  db.getItem = () => { throw new Error('数据库损坏') }
  vi.stubGlobal('window', { utools: { dbStorage: db } })
  vi.stubGlobal('document', { documentElement: { dataset: {} } })

  const otp = useFunOtp()
  await settle(otp)
  assert.match(otp.storageError.value, /数据库损坏/)

  otp.addGroup('工作')
  await settle()
  assert.equal(db.writes, 0, '只读保护期间写一次就会把用户的真实密钥覆盖成空表')
})

test('registerTool 可安全处理空参数，add-otp 遇到无效链接会明确报错', async () => {
  const tools = new Map<string, (params?: unknown) => unknown>()
  let enterCb: ((action: { code: string, type: string, payload: unknown }) => Promise<void> | void) | undefined
  setup({
    stored: storedState([account('a', { issuer: 'GitHub', name: 'me' })]),
    utools: { registerTool: (name: string, fn: (params?: unknown) => unknown) => tools.set(name, fn) },
    funotp: { onEnter: (cb: typeof enterCb) => { enterCb = cb } },
  })
  const otp = useFunOtp()
  otp.setupUtools({ addAccount: () => {} })
  await settle(otp)

  const listTool = tools.get('list_otp_accounts')!
  assert.equal((listTool(undefined) as { total: number }).total, 1)
  assert.equal((listTool(null) as { total: number }).total, 1)

  await enterCb?.({ code: 'add-otp', type: 'text', payload: 'otpauth://totp/bad?secret=1890!!' })
  assert.equal(otp.toast.error, true)
  assert.match(otp.toast.message, /密钥无效|未能识别/)
})

test('主搜索推送遵守打码与分组设置，但选中时仍复制真实验证码', async () => {
  const onMainPush = vi.fn()
  const hideMainWindow = vi.fn()
  const { copied } = setup({
    stored: storedState([account('a', { issuer: 'GitHub', name: 'me' })], {
      settings: { display: { maskCode: true, groupDigits: true } },
    }),
    utools: { onMainPush, hideMainWindow },
  })
  const otp = useFunOtp()
  await settle(otp)
  otp.setupUtools({ addAccount: () => {} })

  const [push, select] = onMainPush.mock.calls[0]
  const items = push({ payload: 'GitHub' })
  assert.equal(items.length, 1)
  assert.equal(items[0].text, '••• •••')

  assert.equal(select({ option: items[0] }), false)
  assert.match(copied[0], /^\d{6}$/)
})

test('切换视图只写 localStorage 不写 dbStorage，收到 onDbPull 时重载云端账号', async () => {
  const local = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => (local.has(key) ? local.get(key)! : null),
    setItem: (key: string, value: string) => void local.set(key, value),
    removeItem: (key: string) => void local.delete(key),
  })
  let dbPullCb: ((docs: unknown[]) => void) | undefined
  const { db } = setup({
    stored: storedState([account('local')]),
    utools: { onDbPull: (cb: typeof dbPullCb) => { dbPullCb = cb } },
  })
  const otp = useFunOtp()
  otp.setupUtools({ addAccount: () => {} })
  await settle(otp)

  otp.setView('favorites')
  await settle()
  assert.equal(db.writes, 0, '切换视图不该写云端 dbStorage')
  assert.equal(local.get('funotp-view-v1'), 'favorites')

  db.setItem(STORAGE_KEY, storedState([account('local'), account('synced')]))
  dbPullCb?.([{ _id: STORAGE_KEY }])
  await settle(otp)
  assert.deepEqual(otp.state.value.accounts.map(item => item.id), ['local', 'synced'])
})

test('写盘失败时各类变更操作回滚且不报成功', async () => {
  const { db } = setup({
    stored: storedState(
      [account('a', { favorite: false, quick: false }), account('b', { deletedAt: Date.now() })],
      { groups: [{ id: 'g1', name: '工作' }, { id: 'g2', name: '个人' }] },
    ),
  })
  const otp = useFunOtp({ confirm: () => Promise.resolve(true) })
  await settle(otp)
  vi.spyOn(db, 'setItem').mockImplementation(() => { throw new Error('disk full') })

  const accA = otp.state.value.accounts[0]
  const accB = otp.state.value.accounts[1]
  otp.toggleFavorite(accA)
  assert.equal(accA.favorite, false)
  assert.equal(otp.toast.error, true)

  otp.toggleQuick(accA)
  assert.equal(accA.quick, false)

  otp.moveToTrash(accA)
  assert.equal(accA.deletedAt, null)

  otp.restoreAccount(accB)
  assert.ok(accB.deletedAt)

  await otp.deleteAccount(accA)
  assert.equal(otp.state.value.accounts.length, 2)

  await otp.emptyTrash()
  assert.equal(otp.state.value.accounts.length, 2)

  otp.addGroup('新分组')
  assert.equal(otp.state.value.groups.length, 2)

  await otp.groupAction('g1', 'rename', '改名')
  assert.equal(otp.state.value.groups[0].name, '工作')

  otp.cycleTheme()
  assert.equal(otp.state.value.theme, 'system')
})

test('还原后不会写回已在计算的旧账号验证码', async () => {
  setup({ stored: storedState([account('old')]) })
  const otp = useFunOtp({ confirm: async () => true })
  await nextTick()
  assert.equal(await otp.processDataFile('restore', JSON.stringify(storedState([account('new')]))), true)
  await settle(otp)
  assert.equal(otp.codeOf({ id: 'old' }).code, '')
  assert.match(otp.codeOf({ id: 'new' }).code, /^\d{6}$/)
})

test('加密备份只在密码正确并确认替换后写入', async () => {
  const { db } = setup({ stored: storedState([account('local')]) })
  const confirm = vi.fn(async () => true)
  let password = 'sample long password'
  const otp = useFunOtp({ askPassword: async () => password, confirm })
  const encrypted = await otp.backupContent(true)
  assert.ok(encrypted && !encrypted.includes(SECRET))
  assert.equal(confirm.mock.calls.length, 0)
  password = 'wrong'
  assert.equal(await otp.processDataFile('restore', encrypted), false)
  assert.equal(confirm.mock.calls.length, 0)
  assert.equal(db.writes, 0)
  password = 'sample long password'
  assert.equal(await otp.processDataFile('restore', encrypted), true)
  assert.equal(confirm.mock.calls.length, 1)
  assert.equal(savedAccounts(db)[0].name, 'local')
})

test('拒绝空备份覆盖已有账号，WebDAV 明文上传必须单独确认', async () => {
  const { db } = setup({ stored: storedState([account('local')]) })
  const otp = useFunOtp({ askPassword: async () => '', confirm: async options => {
    assert.match(options.message, /上传明文备份到 WebDAV/)
    return false
  } })
  assert.equal(await otp.backupContent(true), null)
  assert.equal(await otp.processDataFile('restore', JSON.stringify(storedState([]))), false)
  assert.equal(db.writes, 0)
  otp.storageError.value = '读取失败'
  await assert.rejects(otp.backupContent(), /不能导出空白备份/)
})

test('打码时视图内无下一码，等待刷新只复制一次新码', async () => {
  const { copied } = setup({ stored: storedState([account('t')], { settings: { display: { maskCode: true } } }) })
  const clock = vi.spyOn(Date, 'now').mockReturnValue(29_000)
  try {
    const otp = useFunOtp()
    await settle(otp)
    const t = otp.currentAccounts.value[0]
    const expected = otp.codeOf(t).next
    assert.match(expected, /^\d{6}$/)
    assert.equal(otp.codeViews.value.get(t.id)?.next, '')
    otp.waitCopy(t)
    assert.equal(otp.waitingId.value, t.id)
    assert.deepEqual(copied, [])
    clock.mockReturnValue(30_000)
    await vi.advanceTimersByTimeAsync(1000)
    await settle(otp)
    assert.equal(otp.waitingId.value, '')
    await vi.advanceTimersByTimeAsync(1000)
    assert.deepEqual(copied, [expected])
  } finally {
    clock.mockRestore()
  }
})

test('HOTP 不等待，取消、切换、退出、过期和编辑均不能在随后覆盖剪贴板', async () => {
  const onPluginOut = vi.fn()
  const { copied } = setup({ stored: storedState([account('t'), account('h', { type: 'hotp' })]), utools: { onPluginOut } })
  const clock = vi.spyOn(Date, 'now').mockReturnValue(24_000)
  try {
    const otp = useFunOtp()
    otp.setupUtools({ addAccount: vi.fn() })
    await settle(otp)
    const [t, h] = otp.currentAccounts.value
    otp.waitCopy(t)
    assert.equal(otp.waitingId.value, '')
    clock.mockReturnValue(29_000)
    otp.waitCopy(h)
    assert.equal(otp.waitingId.value, '')
    for (const cancel of [
      () => otp.waitCopy(t),
      () => otp.selectIndex(1),
      () => { otp.search.value = 't' },
      () => otp.saveAccount({ ...t, name: 't2' }),
    ]) {
      otp.waitCopy(t)
      assert.equal(otp.waitingId.value, 't')
      cancel()
      assert.equal(otp.waitingId.value, '')
    }
    otp.waitCopy(otp.currentAccounts.value[0])
    clock.mockReturnValue(43_000)
    await vi.advanceTimersByTimeAsync(1000)
    await settle(otp)
    assert.equal(otp.waitingId.value, '')
    clock.mockReturnValue(58_000)
    otp.waitCopy(otp.currentAccounts.value[0])
    assert.equal(otp.waitingId.value, 't')
    onPluginOut.mock.calls[0][0]()
    assert.equal(otp.waitingId.value, '')
    assert.deepEqual(copied, [])
  } finally {
    clock.mockRestore()
  }
})
