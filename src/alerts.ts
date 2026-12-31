import type { Coin } from './catalog'
import type { Quote } from './protocol'

export type Alert = {
  symbol: Coin
  direction: 'above' | 'below'
  target: number
  createdAt: number
  firedAt?: number
  firedPrice?: number
}

/** 把用户输入解析为有限正数；接受小数，不接受逗号或指数以防误设价格。 */
export function parseTarget(value: string): number | null {
  const raw = value.trim()
  if (!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(raw)) return null
  const target = Number(raw)
  return Number.isFinite(target) && target > 0 ? target : null
}

/** 仅用创建后获得的报价检查一次；历史缓存和已触发提醒都不会再次触发。 */
export function evaluateAlerts(alerts: Alert[], quotes: Quote[]): Alert[] {
  return alerts.map(/** 核对每条提醒的方向与目标价。 */ (alert) => {
    if (alert.firedAt) return alert
    const quote = quotes.find(/** 查找该提醒对应的最新一笔行情。 */ (row) => row.symbol === alert.symbol)
    if (!quote || quote.at <= alert.createdAt) return alert
    const reached = alert.direction === 'above' ? quote.price >= alert.target : quote.price <= alert.target
    return reached ? { ...alert, firedAt: quote.at, firedPrice: quote.price } : alert
  })
}
