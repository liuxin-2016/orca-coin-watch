import type { PanelState } from './panel-state'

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
    /** 首次打开时读取新版存储或迁移 Coin Watch 旧版面板状态。 */
    'state.load': { input: null; output: PanelState }
    /** 读取已校验的关注交易对行情和微型趋势。 */
    'market.read': { input: { symbols: string[] }; output: MarketResult }
  }
}
