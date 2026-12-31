import { defineCheck } from 'orca/testing'
import type {} from './protocol'

const at = Date.now()
const quote = { symbol: 'BTC', price: 51_120.2, change: 2.6, at, trend: [49_600, 49_550, 50_100, 51_120.2] }

export default defineCheck({
  normal: {
    persisted: { plugin: { watchlist: ['BTC'] } },
    requests: { 'market.read': { quotes: [quote], issue: null, retryAt: null } }
  },
  offline: {
    persisted: { plugin: { 'last-prices': [quote] } },
    requests: { 'market.read': { quotes: [], issue: 'offline', retryAt: null } }
  },
  limited: {
    requests: { 'market.read': { quotes: [], issue: 'limited', retryAt: at + 120_000 } }
  },
  empty: { persisted: { plugin: { watchlist: [] } } }
})
