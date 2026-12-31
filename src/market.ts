import { isCoin } from './catalog'
import type { MarketIssue, MarketResult, Quote } from './protocol'

const BASE = 'https://data-api.binance.vision/api/v3/'
const QUOTE_TTL = 5_000
const TREND_TTL = 5 * 60_000
const MAX_QUOTE_AGE = 5 * 60_000

class MarketError extends Error {
  /** 携带面板可展示的错误类型和限流恢复时间。 */
  constructor(
    readonly issue: MarketIssue,
    readonly retryAt: number | null = null,
    readonly invalidSymbol = false
  ) {
    super(issue)
  }
}

/** 解析交易所限流响应的秒数或 HTTP 日期，缺省退避可防止持续重试。 */
export function retryTime(value: string | null, now: number, status: number): number {
  const parsed = value && (/^\d+$/.test(value) ? now + Number(value) * 1_000 : Date.parse(value))
  if (typeof parsed === 'number' && Number.isSafeInteger(parsed) && parsed > now) return parsed
  return now + (status === 418 ? 120_000 : 60_000)
}

/** 将未知的接口字段转换为合法的正价格，避免空值被当成零。 */
function positive(raw: unknown): number | null {
  if (typeof raw !== 'string' && typeof raw !== 'number') return null
  const value = Number(raw)
  return Number.isFinite(value) && value > 0 ? value : null
}

/** 创建一个行情客户端，集中复用请求和限流时间；测试可注入 fetch 与时钟。 */
export function createMarket(fetcher: typeof fetch = fetch, now: () => number = Date.now) {
  let retryAt = 0
  const quotes = new Map<string, { until: number; result: MarketResult }>()
  const pending = new Map<string, Promise<MarketResult>>()
  const trends = new Map<string, { until: number; points: number[] }>()

  /** 只允许本模块构建公开接口路径，超时后保留面板的历史报价。 */
  async function request(path: string, params: URLSearchParams): Promise<unknown> {
    if (retryAt > now()) throw new MarketError('limited', retryAt)
    let response: Response
    try {
      response = await fetcher(BASE + path + '?' + params, {
        signal: AbortSignal.timeout(8_000),
        redirect: 'error',
        cache: 'no-store'
      })
    } catch {
      throw new MarketError('offline')
    }
    if (response.status === 418 || response.status === 429) {
      retryAt = Math.max(retryAt, retryTime(response.headers.get('Retry-After'), now(), response.status))
      throw new MarketError('limited', retryAt)
    }
    if (!response.ok && response.status !== 400) throw new MarketError('unavailable')
    try {
      const data = await response.json()
      if (!response.ok) throw new MarketError('unavailable', null, data?.code === -1121)
      return data
    } catch (error) {
      if (error instanceof MarketError) throw error
      if (error instanceof DOMException && ['AbortError', 'TimeoutError'].includes(error.name)) {
        throw new MarketError('offline')
      }
      throw new MarketError('unavailable')
    }
  }

  /** 每个交易对缓存 24 根已完成的小时 K 线，最新点由批量现价补入。 */
  async function trend(symbol: string, price: number): Promise<number[]> {
    const previous = trends.get(symbol)
    if (previous && previous.until > now()) return [...previous.points, price]
    try {
      const data = await request('klines', new URLSearchParams({
        symbol: symbol + 'USDT', interval: '1h', limit: '25'
      }))
      if (!Array.isArray(data)) return []
      const points: number[] = []
      for (const bar of data.slice(0, -1)) {
        const close = Array.isArray(bar) ? positive(bar[4]) : null
        if (close !== null) points.push(close)
      }
      if (points.length < 2) return []
      trends.set(symbol, { until: now() + TREND_TTL, points })
      return [...points, price]
    } catch {
      // 单个趋势失败时仍展示有效现价；限流由共享退避状态报告。
      return previous && previous.until + TREND_TTL > now() ? [...previous.points, price] : []
    }
  }

  /** 一次读取 24 小时滚动行情并校验时间，防止过期源数据触发提醒。 */
  async function batch(symbols: string[]): Promise<Quote[]> {
    const data = await request('ticker/24hr', new URLSearchParams({
      symbols: JSON.stringify(symbols.map(/** 构建固定 USDT 交易对。 */ (symbol) => symbol + 'USDT')),
      type: 'MINI'
    }))
    if (!Array.isArray(data)) throw new MarketError('unavailable')
    const rows: Quote[] = []
    for (const row of data) {
      if (typeof row?.symbol !== 'string' || !row.symbol.endsWith('USDT')) continue
      const symbol = row.symbol.slice(0, -4)
      const price = positive(row.lastPrice)
      const open = positive(row.openPrice)
      const at = Number(row.closeTime)
      if (!symbols.includes(symbol) || price === null || open === null || !Number.isSafeInteger(at)) continue
      if (at < now() - MAX_QUOTE_AGE || at > now() + 60_000) continue
      rows.push({ symbol, price, change: (price / open - 1) * 100, at, trend: [] })
    }
    return rows
  }

  /** 仅在币种已下架时拆分批次，保住其他行情；正常请求始终走一次批量接口。 */
  async function availableQuotes(symbols: string[]): Promise<Quote[]> {
    try {
      return await batch(symbols)
    } catch (error) {
      if (!(error instanceof MarketError) || !error.invalidSymbol) throw error
      if (symbols.length === 1) return []
      const rows: Quote[] = []
      for (const symbol of symbols) {
        if (retryAt > now()) break
        rows.push(...await availableQuotes([symbol]))
      }
      return rows
    }
  }

  /** 汇总现价与趋势，单个交易对缺失时仅保留其他正常结果。 */
  async function load(symbols: string[]): Promise<MarketResult> {
    try {
      const rows = await availableQuotes(symbols)
      await Promise.all(rows.map(/** 并行补齐本轮有效交易对的趋势。 */ async (row) => {
        row.trend = await trend(row.symbol, row.price)
      }))
      if (retryAt > now()) return { quotes: rows, issue: 'limited', retryAt }
      if (!rows.length) return { quotes: rows, issue: 'unavailable', retryAt: null }
      const partial = rows.length < symbols.length || rows.some(/** 检查本轮是否有趋势缺失。 */ (row) => !row.trend.length)
      return { quotes: rows, issue: partial ? 'partial' : null, retryAt: null }
    } catch (error) {
      return {
        quotes: [],
        issue: error instanceof MarketError ? error.issue : 'unavailable',
        retryAt: error instanceof MarketError ? error.retryAt : null
      }
    }
  }

  /** 校验桥接入参并合并相同请求；限制组合缓存，避免长期切换自选耗费内存。 */
  async function read(symbols: unknown): Promise<MarketResult> {
    const valid = Array.isArray(symbols) ? [...new Set(symbols.filter(isCoin))].slice(0, 20).sort() : []
    if (!valid.length) return { quotes: [], issue: null, retryAt: null }
    if (retryAt > now()) return { quotes: [], issue: 'limited', retryAt }
    const key = valid.join(',')
    const cached = quotes.get(key)
    if (cached && cached.until > now()) return cached.result
    const running = pending.get(key)
    if (running) return running
    const job = load(valid)
    pending.set(key, job)
    try {
      const result = await job
      if (quotes.size >= 8) quotes.clear()
      quotes.set(key, { until: now() + QUOTE_TTL, result })
      return result
    } finally {
      pending.delete(key)
    }
  }

  return { read }
}
