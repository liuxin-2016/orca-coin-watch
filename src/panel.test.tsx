import { assert, mockHost, mount, test } from 'orca/testing'
import * as panel from './panel'
import type { MarketResult } from './protocol'

test('searches, adds and removes a coin', /** 验证真实面板的本地搜索与收藏持久化入口。 */ async () => {
  const host = mockHost({ requests: { 'market.read': { quotes: [], issue: null, retryAt: null } } })
  const view = await mount(panel, { host })
  try {
    await view.type({ label: 'Search coins' }, 'chainlink')
    assert.ok(view.find({ label: 'Add LINK to watchlist' }))
    await view.press({ label: 'Add LINK to watchlist' })
    assert.ok(view.find({ label: 'Remove LINK from watchlist' }))
    await view.press({ label: 'Remove LINK from watchlist' })
    assert.equal(view.find({ label: 'Remove LINK from watchlist' }), null)
    assert.deepEqual(view.warnings, [])
    assert.deepEqual(view.errors, [])
  } finally {
    await view.unmount()
  }
})

test('alerts fire once and a failed refresh keeps cached prices', /** 通过按钮验证提醒、手动刷新和断网兜底。 */ async () => {
  let result: MarketResult = { quotes: [], issue: null, retryAt: null }
  const host = mockHost({ requests: { 'market.read': /** 返回当前轮次的模拟数据。 */ () => result } })
  const view = await mount(panel, { host, visible: true })
  try {
    await view.press({ label: 'Set BTC alert' })
    await view.type({ label: 'Target price (USDT)' }, '-1')
    await view.press({ text: 'Save alert' })
    assert.ok(view.find({ text: 'Enter a positive USDT price.' }))
    await view.type({ label: 'Target price (USDT)' }, '50000', { replace: true })
    await view.press({ text: 'Save alert' })
    assert.ok(view.find({ text: 'Active' }))
    result = { quotes: [{ at: Date.now() + 5_000, symbol: 'BTC', price: 50_500, change: 2, trend: [49_500, 50_500] }], issue: null, retryAt: null }
    await view.press({ label: 'Refresh prices' })
    assert.ok(view.find({ text: 'Alerts (1)' }))
    await view.press({ text: 'Watchlist' })
    assert.ok(view.find({ text: '50,500.00' }))
    result = { quotes: [], issue: 'offline', retryAt: null }
    await view.press({ label: 'Refresh prices' })
    assert.ok(view.find({ text: '50,500.00' }))
    assert.ok(view.summary().some(/** 确保断网时包含可见的错误说明。 */ (line) => line.includes('Data source unreachable')))
    assert.ok(view.find({ text: 'Alerts (1)' }))
    assert.deepEqual(view.errors, [])
    assert.deepEqual(view.refusals, [])
  } finally {
    await view.unmount()
  }
})
