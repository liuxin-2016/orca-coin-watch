import { assert, mountWorker, test } from 'orca/testing'
import * as main from './worker'
import { createMarket, retryTime } from './market'
import { evaluateAlerts, type Alert } from './alerts'

const START = 1_799_000_000_000

/** 构建结构与 Binance 批量接口一致的样例现价。 */
function tick(symbol: string, at = START) {
  return { symbol: symbol + 'USDT', lastPrice: '110.25', openPrice: '100', closeTime: at }
}

test('worker rejects unsupported symbols without accessing the network', /** 验证桥接层拒绝非目录代码和注入字符串。 */ async () => {
  const worker = await mountWorker(main)
  try {
    const result = await worker.request('market.read', { symbols: ['toString', '../../?a=1'] })
    assert.deepEqual(result, { quotes: [], issue: null, retryAt: null })
  } finally {
    await worker.deactivate()
  }
})

test('deduplicates quotes and refreshes price while reusing candle history', /** 模拟不同轮次，校验真实请求去重与长期趋势缓存。 */ async () => {
  let now = START
  let ticks = 0
  let candles = 0
  const market = createMarket(/** 模拟批量行情及一小时 K 线接口。 */ async (input) => {
    const url = new URL(String(input))
    if (url.pathname.endsWith('/klines')) {
      candles++
      return Response.json([[0, 0, 0, 0, '99'], [0, 0, 0, 0, '105'], [0, 0, 0, 0, '110']])
    }
    ticks++
    return Response.json([{ ...tick('BTC', now), lastPrice: ticks === 1 ? '110.25' : '111' }])
  }, /** 返回当前假时钟值。 */ () => now)
  const [first, duplicate] = await Promise.all([market.read(['BTC']), market.read(['BTC', 'BTC'])])
  assert.deepEqual(first, duplicate)
  assert.equal(first.issue, null)
  assert.deepEqual(first.quotes[0].trend, [99, 105, 110.25])
  assert.ok(Math.abs(first.quotes[0].change - 10.25) < 0.0001)
  now += 10_000
  const second = await market.read(['BTC'])
  assert.deepEqual(second.quotes[0].trend, [99, 105, 111])
  assert.equal(ticks, 2)
  assert.equal(candles, 1)
})

test('backs off after 429 and resumes after Retry-After', /** 校验源退避跨交易对生效，并在期限后恢复。 */ async () => {
  let now = START
  let hits = 0
  const market = createMarket(/** 首轮模拟限流，下一轮模拟网络失败。 */ async () => {
    hits++
    if (hits === 1) return new Response(null, { status: 429, headers: { 'Retry-After': '30' } })
    throw new TypeError('network unreachable')
  }, /** 返回当前假时钟值。 */ () => now)
  const first = await market.read(['BTC'])
  assert.deepEqual(first, { quotes: [], issue: 'limited', retryAt: START + 30_000 })
  assert.deepEqual(await market.read(['ETH']), first)
  assert.equal(hits, 1)
  now += 31_000
  assert.equal((await market.read(['ETH'])).issue, 'offline')
  assert.equal(hits, 2)
  assert.equal(retryTime(null, START, 418), START + 120_000)
})

test('preserves other quotes when one symbol is delisted or stale', /** 模拟下架和源时间异常，校验可用币种仍显示。 */ async () => {
  const market = createMarket(/** 仅包含 ETH 的请求返回过期时间，批量请求报告下架。 */ async (input) => {
    const url = new URL(String(input))
    if (url.pathname.endsWith('/klines')) return Response.json([])
    const symbols = JSON.parse(url.searchParams.get('symbols') ?? '[]')
    if (symbols.length > 1) return Response.json({ code: -1121 }, { status: 400 })
    return Response.json(symbols[0] === 'BTCUSDT' ? [tick('BTC')] : [tick('ETH', START - 999_000)])
  }, /** 返回固定测试时间。 */ () => START)
  const result = await market.read(['BTC', 'ETH'])
  assert.equal(result.issue, 'partial')
  assert.equal(result.quotes.length, 1)
  assert.equal(result.quotes[0].symbol, 'BTC')
})

test('price alerts only use fresh data and fire once at equality', /** 校验旧行情失效、触及等值目标和一次性规则。 */ () => {
  const alert: Alert = { createdAt: START, direction: 'below', symbol: 'BTC', target: 100 }
  const old = { symbol: 'BTC', at: START, price: 99, change: 0, trend: [] }
  assert.deepEqual(evaluateAlerts([alert], [old]), [alert])
  const next = evaluateAlerts([alert], [{ ...old, price: 100, at: START + 1000 }])
  assert.equal(next[0].firedPrice, 100)
  assert.equal(next[0].firedAt, START + 1000)
  assert.deepEqual(evaluateAlerts(next, [{ ...old, at: START + 2000 }]), next)
})
