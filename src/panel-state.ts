import type { Alert } from './alerts'
import { STARTERS, isCoin, type Coin } from './catalog'
import type { Quote } from './protocol'

export const PANEL_STATE_KEY = 'coin-watch-panel-v1'

export type PanelState = {
  watchlist: Coin[]
  'price-alerts': Alert[]
  'last-prices': Quote[]
}

type PanelStorage = {
  get(key: string): Promise<unknown>
  set(key: string, value: PanelState): Promise<unknown>
}

/** 为从未设置自选的面板创建独立初始状态。 */
export function initialState(): PanelState {
  return { watchlist: [...STARTERS], 'price-alerts': [], 'last-prices': [] }
}

/** 验证记录的对象形状，拒绝数组、空值和其他不受支持的数据。 */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** 保证参与渲染和比较的数值可以安全地从 JSON 恢复。 */
function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

/** 校验活动和已触发提醒，保留旧版写入的完整记录。 */
function isAlert(value: unknown): value is Alert {
  return isRecord(value) && isCoin(value.symbol) && (value.direction === 'above' || value.direction === 'below') &&
    isFiniteNumber(value.target) && value.target > 0 && isFiniteNumber(value.createdAt) &&
    (value.firedAt === undefined || isFiniteNumber(value.firedAt)) &&
    (value.firedPrice === undefined || isFiniteNumber(value.firedPrice))
}

/** 检查缓存行情和趋势；行情保留原始交易对代码及时间戳。 */
function isQuote(value: unknown): value is Quote {
  return isRecord(value) && typeof value.symbol === 'string' && isFiniteNumber(value.price) &&
    isFiniteNumber(value.change) && isFiniteNumber(value.at) &&
    Array.isArray(value.trend) && value.trend.every(isFiniteNumber)
}

/** 读取旧版或新版快照；遇到异常值时停止写入，避免用默认自选覆盖存量数据。 */
export function readPanelState(value: unknown): PanelState {
  if (isRecord(value) && Array.isArray(value.watchlist) && value.watchlist.every(isCoin) &&
      new Set(value.watchlist).size === value.watchlist.length &&
      Array.isArray(value['price-alerts']) && value['price-alerts'].every(isAlert) &&
      Array.isArray(value['last-prices']) && value['last-prices'].every(isQuote)) {
    return { watchlist: value.watchlist, 'price-alerts': value['price-alerts'], 'last-prices': value['last-prices'] }
  }
  throw new Error('Coin Watch data has an unsupported format.')
}

/** 解开 Orca 保存的 v1 原子；旧版尚未写入的键使用对应的原始默认值。 */
export function readLegacyPanelState(value: unknown): PanelState {
  if (!isRecord(value)) throw new Error('Legacy Coin Watch data has an unsupported format.')
  const next: Record<string, unknown> = initialState()
  for (const key of Object.keys(next)) {
    const storedKey = `plugin/${key}`
    if (!Object.hasOwn(value, storedKey)) continue
    const atom = value[storedKey]
    if (!isRecord(atom) || atom.version !== 1 || !Object.hasOwn(atom, 'value')) {
      throw new Error('Legacy Coin Watch data has an unsupported format.')
    }
    next[key] = atom.value
  }
  return readPanelState(next)
}

/** 先读取新版存储；首次升级时校验并复制旧值，读取出错时让面板停止以保护原数据。 */
export async function loadPanelState(storage: PanelStorage, readLegacy: () => Promise<unknown>): Promise<PanelState> {
  const existing = await storage.get(PANEL_STATE_KEY)
  if (existing !== null) return readPanelState(existing)
  const legacy = await readLegacy()
  if (legacy === null) return initialState()
  const snapshot = readLegacyPanelState(legacy)
  await copyLegacyState(storage, snapshot)
  return readPanelState(await storage.get(PANEL_STATE_KEY))
}

/** 把旧版的三个持久化键一次复制到独立存储，已存在的新版快照优先供重试和回退使用。 */
export async function copyLegacyState(storage: PanelStorage, source: PanelState): Promise<boolean> {
  const existing = await storage.get(PANEL_STATE_KEY)
  if (existing !== null) {
    readPanelState(existing)
    return false
  }
  const state = readPanelState(source)
  await storage.set(PANEL_STATE_KEY, state)
  const saved = readPanelState(await storage.get(PANEL_STATE_KEY))
  if (JSON.stringify(saved) !== JSON.stringify(state)) throw new Error('Coin Watch data could not be verified.')
  return true
}
