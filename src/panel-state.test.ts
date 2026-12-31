import { assert, mockHost, mount, test } from 'orca/testing'
import * as migration from './panel-migration'
import * as legacyPanel from './panel'
import { copyLegacyState, loadPanelState, PANEL_STATE_KEY, readLegacyPanelState, readPanelState, type PanelState } from './panel-state'
import { moveCoin } from './watch-drag'

const old: PanelState = {
  watchlist: ['ETH', 'LINK', 'BTC'],
  'price-alerts': [
    { symbol: 'BTC', direction: 'above', target: 100_000, createdAt: 10 },
    { symbol: 'ETH', direction: 'below', target: 1_600, createdAt: 10, firedAt: 20, firedPrice: 1_599 }
  ],
  'last-prices': [{ symbol: 'BTC', price: 55_433, change: 1, at: 30, trend: [55_001, 55_433] }]
}

const legacyFile = {
  'plugin/watchlist': { version: 1, value: old.watchlist },
  'plugin/price-alerts': { version: 1, value: old['price-alerts'] },
  'plugin/last-prices': { version: 1, value: old['last-prices'] }
}

test('loads the installed v0.1.x snapshot once without replacing new edits', /** 验证旧版磁盘格式自动迁移，保留原值和新版后续编辑。 */ async () => {
  let saved: PanelState | null = null
  let reads = 0
  const storage = {
    /** 模拟 Orca 私有存储读取。 */
    async get() { return saved },
    /** 保存新版快照到独立命名空间。 */
    async set(_: string, value: PanelState) { saved = structuredClone(value) }
  }
  /** 模拟按首次升级读取独立的原生面板文件。 */
  async function readLegacy() {
    reads += 1
    return legacyFile
  }
  assert.deepEqual(await loadPanelState(storage, readLegacy), old)
  const edited = { ...old, watchlist: moveCoin(old.watchlist, 'BTC', 0) }
  await storage.set(PANEL_STATE_KEY, edited)
  assert.deepEqual(await loadPanelState(storage, readLegacy), edited)
  assert.equal(reads, 1)
  assert.deepEqual(legacyFile['plugin/watchlist'].value, ['ETH', 'LINK', 'BTC'])
})

test('recognizes absent, empty and damaged legacy atom values', /** 区分未写入和用户清空的自选，拒绝未知原子版本和损坏报价。 */ () => {
  assert.deepEqual(readLegacyPanelState({ 'plugin/watchlist': { version: 1, value: [] } }), {
    watchlist: [], 'price-alerts': [], 'last-prices': []
  })
  assert.deepEqual(readLegacyPanelState({ 'plugin/last-prices': legacyFile['plugin/last-prices'] }).watchlist,
    ['BTC', 'ETH', 'SOL', 'XRP', 'BNB', 'DOGE'])
  assert.throws(/** 未知版本必须停止迁移。 */ () => readLegacyPanelState({ 'plugin/watchlist': { version: 2, value: [] } }), /unsupported format/)
  assert.throws(/** 报价原子损坏时不应重置整份快照。 */ () => readLegacyPanelState({ 'plugin/last-prices': { version: 1, value: null } }), /unsupported format/)
})

test('copies legacy atoms once and can still reopen the native panel', /** 用旧版真实键名、非默认自选、活动和已触发提醒验证迁移、重试与回退。 */ async () => {
  const persisted = { plugin: structuredClone(old) }
  const host = mockHost({ capabilities: ['storage:own'], requests: { 'market.read': { quotes: [], issue: null, retryAt: null } } })
  const first = await mount(migration, { host, persisted })
  try {
    assert.ok(first.find({ text: 'Coin Watch data copied and verified.' }))
    assert.deepEqual(host.data().storage[PANEL_STATE_KEY], old)
    assert.deepEqual(first.refusals, [])
  } finally {
    await first.unmount()
  }
  const edited = { ...old, watchlist: moveCoin(old.watchlist, 'BTC', 0) }
  const retryHost = mockHost({ capabilities: ['storage:own'], storage: { [PANEL_STATE_KEY]: edited } })
  const retry = await mount(migration, { host: retryHost, persisted })
  try {
    assert.ok(retry.find({ text: 'Coin Watch data has already been copied.' }))
    assert.deepEqual(retryHost.data().storage[PANEL_STATE_KEY], edited)
  } finally {
    await retry.unmount()
  }
  const rollback = await mount(legacyPanel, { host, persisted })
  try {
    assert.ok(rollback.find({ text: 'Coin Watch' }))
    assert.ok(rollback.find({ label: 'Remove LINK from watchlist' }))
    assert.ok(rollback.find({ text: '55,433.00' }))
    await rollback.press({ text: 'Alerts (1)' })
    assert.ok(rollback.find({ text: 'Active' }))
    assert.ok(rollback.find({ text: /Reached at 1,599\.00/ }))
    assert.deepEqual(persisted.plugin, old)
  } finally {
    await rollback.unmount()
  }
})

test('empty watchlists and invalid stored data are never replaced by defaults', /** 允许空自选迁移，并验证异常快照拒绝覆盖以便恢复。 */ async () => {
  const empty = { ...old, watchlist: [] }
  assert.deepEqual(readPanelState(empty), empty)
  const existing = { watchlist: ['INVALID'] }
  let wrote = false
  await assert.rejects(copyLegacyState({
    /** 返回不可识别的旧快照，模拟需要恢复的存储。 */
    async get() { return existing },
    /** 记录迁移是否尝试覆盖不可识别的快照。 */
    async set() { wrote = true }
  }, empty), /unsupported format/)
  assert.equal(wrote, false)
})

test('watchlist moves up and down without changing membership or unrelated order', /** 验证首尾、短按无变化和非法落点，并模拟刷新或重开时读回新顺序。 */ () => {
  assert.deepEqual(moveCoin(old.watchlist, 'ETH', 2), ['LINK', 'BTC', 'ETH'])
  assert.deepEqual(moveCoin(old.watchlist, 'BTC', 0), ['BTC', 'ETH', 'LINK'])
  assert.equal(moveCoin(old.watchlist, 'LINK', 1), old.watchlist)
  assert.equal(moveCoin(old.watchlist, 'ETH', -1), old.watchlist)
  assert.equal(moveCoin(old.watchlist, 'ETH', 3), old.watchlist)
  assert.equal(moveCoin(old.watchlist, 'ADA', 1), old.watchlist)
  const reordered = { ...old, watchlist: moveCoin(old.watchlist, 'LINK', 0) }
  assert.deepEqual(readPanelState(JSON.parse(JSON.stringify(reordered))), reordered)
})
