export type Quote = {
  symbol: string
  price: number
  change: number
  at: number
  trend: number[]
}

export type MarketIssue = 'offline' | 'limited' | 'unavailable' | 'partial'
export type MarketResult = {
  quotes: Quote[]
  issue: MarketIssue | null
  retryAt: number | null
}

declare module 'orca' {
  interface PluginRequests {
    /** 读取已校验的关注交易对行情和微型趋势。 */
    'market.read': { input: { symbols: string[] }; output: MarketResult }
  }
}
