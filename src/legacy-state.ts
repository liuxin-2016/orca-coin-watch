import { atom } from 'orca'
import type { Alert } from './alerts'
import { STARTERS, type Coin } from './catalog'
import type { Quote } from './protocol'

// 保留旧面板的键、作用域和默认值，供原生面板和只读迁移入口读取。
export const watch = atom<Coin[]>('watchlist', STARTERS, { persist: 'plugin' })
export const alerts = atom<Alert[]>('price-alerts', [], { persist: 'plugin' })
export const prices = atom<Quote[]>('last-prices', [], { persist: 'plugin' })
