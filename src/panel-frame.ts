import type {} from 'orca/frame'
import { evaluateAlerts, parseTarget, type Alert } from './alerts'
import { COINS, isCoin, MAX_ALERTS, MAX_WATCH, type Coin } from './catalog'
import { PANEL_STATE_KEY, readPanelState, type PanelState } from './panel-state'
import type { MarketResult, Quote } from './protocol'
import { changeText, priceText } from './quote-format'
import { drawTrend } from './trend-chart'
import { mountWatchDrag, moveCoin } from './watch-drag'

/** 从固定的 HTML 骨架取节点，缺少必需节点时报告面板未正确加载。 */
function element<T extends HTMLElement = HTMLElement>(id: string): T {
  const node = document.getElementById(id)
  if (!node) throw new Error(`Missing Coin Watch element: ${id}`)
  return node as T
}

const refreshButton = element<HTMLButtonElement>('refresh')
const watchButton = element('show-watch')
const alertsButton = element('show-alerts')
const search = element<HTMLInputElement>('search')
const searchResults = element('search-results')
const rows = element('watch-rows')
const alertForm = element<HTMLFormElement>('alert-form')
const target = element<HTMLInputElement>('target')
const direction = element<HTMLSelectElement>('condition')
const alertRows = element('alert-rows')
const storageStatus = element('storage-status')
const detail = element<HTMLDialogElement>('coin-detail')
const detailChart = element<HTMLCanvasElement>('detail-chart')
const detailNoTrend = element('detail-no-trend')
const clock = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit' })
const relative = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' })

let state: PanelState | undefined
let page: 'watch' | 'alerts' = 'watch'
let writing: Coin | undefined
let detailCoin: Coin | undefined
let detailTrigger: HTMLButtonElement | undefined
let busy = false
let saving = false
let queued: PanelState | undefined
let drawnOrder: Coin[] | undefined
let market: Pick<MarketResult, 'issue' | 'retryAt'> = { issue: null, retryAt: null }

/** 串行合并行情和用户操作的写入；遇到拒绝时提示，避免失败后声称已保存。 */
async function flushState(): Promise<void> {
  if (saving) return
  saving = true
  try {
    while (queued) {
      const snapshot = queued
      queued = undefined
      await orca.storage.set(PANEL_STATE_KEY, snapshot)
    }
    storageStatus.hidden = true
  } catch {
    storageStatus.textContent = 'Coin Watch could not save changes. Keep this panel open and try again.'
    storageStatus.hidden = false
  } finally {
    saving = false
  }
}

/** 更新页面状态并立即提交最新版快照，拖动预览不经过此入口。 */
function updateState(next: PanelState): void {
  state = next
  queued = next
  void flushState()
}

/** 计算需要订阅行情的交易对，保留从自选删除但仍有活动提醒的币种。 */
function marketSymbols(): Coin[] {
  const symbols = new Set(state?.watchlist)
  for (const alert of state?.['price-alerts'] ?? []) {
    if (!alert.firedAt) symbols.add(alert.symbol)
  }
  return [...symbols].sort()
}

/** 更新刷新按钮、行情时间和错误提示；请求失败时继续展示缓存价格。 */
function renderMarket(): void {
  const latest = Math.max(0, ...(state?.['last-prices'] ?? [])
    .filter(/** 更新时间只取当前自选中有报价的币种。 */ (quote) => isCoin(quote.symbol) && state?.watchlist.includes(quote.symbol))
    .map(/** 使用 Binance 行情时间，避免把本机刷新时间当成报价时间。 */ (quote) => quote.at))
  refreshButton.disabled = busy || !marketSymbols().length
  element('updated').textContent = busy ? 'Refreshing…' : latest ? `Updated ${clock.format(latest)}` : 'Waiting for quotes'
  const notice = element('market-status')
  const fallback = latest ? ' Showing last available prices.' : ' Try refreshing in a moment.'
  const notices = {
    offline: `Data source unreachable. Check your connection.${fallback}`,
    unavailable: `Market data unavailable.${fallback}`,
    partial: 'Partial market data. Some prices or trends are temporarily unavailable.',
    limited: `Source rate limited. Retry ${market.retryAt ? `after ${clock.format(market.retryAt)}` : 'shortly'}.${latest ? ' Last available prices are shown.' : ''}`
  }
  notice.textContent = market.issue ? notices[market.issue] : ''
  notice.hidden = !market.issue
}

/** 从固定 worker 读取行情，保留旧报价并仅在可见时评估新到达的一次性提醒。 */
async function refresh(): Promise<void> {
  const wanted = marketSymbols()
  if (busy || !wanted.length) return
  busy = true
  renderMarket()
  try {
    const result = await orca.plugin.request('market.read', { symbols: wanted })
    market = { issue: result.issue, retryAt: result.retryAt }
    if (state && result.quotes.length) {
      const quotes = new Map<string, Quote>()
      for (const quote of state['last-prices']) quotes.set(quote.symbol, quote)
      for (const quote of result.quotes) {
        if ((quotes.get(quote.symbol)?.at ?? 0) <= quote.at) quotes.set(quote.symbol, quote)
      }
      const alerts = document.hidden ? state['price-alerts'] : evaluateAlerts(state['price-alerts'], result.quotes)
      updateState({ ...state, 'last-prices': [...quotes.values()], 'price-alerts': alerts })
    }
  } catch {
    market = { issue: 'unavailable', retryAt: null }
  } finally {
    busy = false
    render()
  }
  if (!document.hidden && marketSymbols().some(/** 只补查刷新期间新加入自选或提醒的币。 */ (coin) => !wanted.includes(coin))) {
    await refresh()
  }
}

/** 用受控的币种代码和名称生成自选行；走势按钮和排序手柄分别操作。 */
function coinMarkup(coin: Coin, draggable: boolean): string {
  return `<li class="coin" data-coin="${coin}">
    <button class="grip icon" type="button" data-grip aria-label="Reorder ${coin}" title="Drag to reorder (or use ↑ / ↓)"${draggable ? '' : ' disabled'}>⠿</button>
    <div class="asset"><strong>${coin}</strong><span class="name muted" title="${COINS[coin]}">${COINS[coin]}</span></div>
    <button class="trend" type="button" data-coin-action="detail" aria-label="View ${coin} details" aria-controls="coin-detail" aria-expanded="false" title="View ${coin} details">
      <canvas width="144" height="54" aria-hidden="true" hidden></canvas><span aria-hidden="true">—</span>
    </button>
    <div class="price"><strong></strong><span class="change"></span></div>
    <div class="actions">
      <button class="icon" data-coin-action="alert" aria-label="Set ${coin} alert" title="Set ${coin} alert"><span class="bell" aria-hidden="true"></span></button>
      <button class="icon star" data-coin-action="remove" aria-label="Remove ${coin} from watchlist" title="Remove ${coin} from watchlist">☆</button>
    </div>
  </li>`
}

/** 输出合法的现价；缺失或无效时保留占位符。 */
function displayPrice(price: number | null | undefined): string {
  return typeof price === 'number' && Number.isFinite(price) && price > 0 ? priceText(price) : '—'
}

/** 更新有符号的涨跌幅与对应主题色；缺失值用中性样式。 */
function renderChange(node: HTMLElement, change: number | null | undefined): void {
  const value = typeof change === 'number' && Number.isFinite(change) ? change : null
  node.textContent = value === null ? '—' : changeText(value)
  setTrendTone(node, value)
}

/** 用同一颜色规则标出正负涨跌，平盘和未知情况沿用中性色。 */
function setTrendTone(node: HTMLElement, value: number | null | undefined): void {
  const change = typeof value === 'number' && Number.isFinite(value) ? value : 0
  node.classList.toggle('rise', change > 0)
  node.classList.toggle('danger', change < 0)
}

/** 只更新小折线及报价内容，保持详情、排序、提醒和收藏按钮的 DOM 与焦点稳定。 */
function renderQuote(row: HTMLElement, quote: Quote | undefined): void {
  const trend = row.querySelector<HTMLElement>('.trend')
  const chart = trend?.querySelector('canvas')
  const empty = trend?.querySelector('span')
  const price = row.querySelector<HTMLElement>('.price strong')
  const change = row.querySelector<HTMLElement>('.change')
  if (!trend || !chart || !empty || !price || !change) return
  price.textContent = displayPrice(quote?.price)
  renderChange(change, quote?.change)
  setTrendTone(trend, quote?.change)
  drawTrend(chart, empty, quote?.trend)
}

/** 分开绘制本地搜索结果和可排序自选；刷新期间让正在拖动的手柄留在原位。 */
function renderWatch(): void {
  const order = state?.watchlist ?? []
  const term = search.value.trim().toLowerCase()
  const quotes = state?.['last-prices'] ?? []
  search.disabled = !state
  searchResults.hidden = !term
  element('watch-card').hidden = !!term || !order.length
  element('watch-empty').hidden = !!term || !!order.length || !state
  if (term) {
    const matches = Object.keys(COINS).filter(/** 匹配币种代码或英文名称。 */ (coin): coin is Coin =>
      isCoin(coin) && (coin.toLowerCase().includes(term) || COINS[coin].toLowerCase().includes(term))
    ).slice(0, 8)
    searchResults.innerHTML = (order.length >= MAX_WATCH ? `<p class="muted">Watchlist is full (${MAX_WATCH} coins).</p>` : '') +
      (matches.length ? matches.map(/** 仅在搜索结果中提供加入按钮。 */ (coin) => `<div class="line search-item">
        <span><strong>${coin}</strong> · ${COINS[coin]}</span>${order.includes(coin) ? '<span class="badge">Watching</span>' :
        `<button class="icon" data-add="${coin}" aria-label="Add ${coin} to watchlist"${order.length >= MAX_WATCH ? ' disabled' : ''}>+</button>`}
      </div>`).join('') : '<p class="empty">No matching coins</p>')
  } else if (!drag.active() && state) {
    if (drawnOrder !== order) {
      const active = document.activeElement
      const focusedCoin = active?.hasAttribute('data-grip') && active.closest<HTMLElement>('[data-coin]')?.dataset.coin
      rows.innerHTML = order.map(/** 按保存的自选顺序创建行，只有一行时禁用排序。 */ (coin) => coinMarkup(coin, order.length > 1)).join('')
      drawnOrder = order
      if (isCoin(focusedCoin)) {
        rows.querySelector<HTMLButtonElement>(`[data-coin="${focusedCoin}"] [data-grip]`)?.focus({ preventScroll: true })
      }
    }
    for (const row of Array.from(rows.querySelectorAll<HTMLElement>('[data-coin]'))) {
      renderQuote(row, quotes.find(/** 交易对完全匹配才显示该报价。 */ (quote) => quote.symbol === row.dataset.coin))
    }
  }
}

/** 用当前币种的同一份缓存绘制详情，刷新报价时同步更新而无需额外请求。 */
function renderDetail(): void {
  if (!detailCoin) return
  const quote = state?.['last-prices'].find(/** 明确按选中币种取详情，避免随列表顺序变化而切换。 */ (row) => row.symbol === detailCoin)
  element('detail-heading').textContent = `${COINS[detailCoin]} (${detailCoin})`
  element('detail-price').textContent = displayPrice(quote?.price)
  renderChange(element('detail-change'), quote?.change)
  setTrendTone(detailChart, quote?.change)
  drawTrend(detailChart, detailNoTrend, quote?.trend, true)
  const updated = element('detail-updated')
  const at = quote?.at
  const timestamp = typeof at === 'number' && at > 0 ? new Date(at) : null
  const hasTime = timestamp !== null && Number.isFinite(timestamp.getTime())
  updated.hidden = !hasTime
  updated.textContent = hasTime ? `Updated ${clock.format(timestamp)}` : ''
}

/** 打开当前币种的详情，即使暂无报价也保留名称和空态说明。 */
function showDetail(coin: Coin, trigger: HTMLButtonElement): void {
  detailTrigger = trigger
  detailCoin = coin
  trigger.setAttribute('aria-expanded', 'true')
  renderDetail()
  detail.showModal()
}

/** 用原生关闭动作退出卡片并返回触发按钮。 */
function closeDetail(): void {
  detail.close()
}

/** 关闭按钮和 Escape 共用清理，清除当前选择与按钮的展开状态。 */
function clearDetail(): void {
  detailTrigger?.setAttribute('aria-expanded', 'false')
  detailTrigger = undefined
  detailCoin = undefined
}

/** 为已触发提醒显示易读的相对时间，并保留准确时间供悬停查看。 */
function firedWhen(at: number): string {
  const minutes = Math.max(0, Math.floor((Date.now() - at) / 60_000))
  if (minutes < 60) return relative.format(-minutes, 'minute')
  if (minutes < 1440) return relative.format(-Math.floor(minutes / 60), 'hour')
  return relative.format(-Math.floor(minutes / 1440), 'day')
}

/** 显示现有提醒和触发结果，刷新行情时保留正在输入的表单。 */
function renderAlerts(): void {
  const alerts = state?.['price-alerts'] ?? []
  let fired = 0
  alertRows.innerHTML = alerts.map(/** 按现有索引渲染活动或已触发的规则。 */ (alert, index) => {
    if (alert.firedAt) fired += 1
    return `<li class="card line"><div><strong>${alert.symbol} ${alert.direction === 'above' ? '≥' : '≤'} ${priceText(alert.target)} USDT</strong>
      <div class="${alert.firedAt ? 'rise' : 'muted'}">${alert.firedAt && alert.firedPrice !== undefined ?
        `Reached at ${priceText(alert.firedPrice)} · <time title="${clock.format(alert.firedAt)}">${firedWhen(alert.firedAt)}</time>` : 'Active'}</div>
      </div><button class="icon" data-delete="${index}" aria-label="Delete ${alert.symbol} alert ${index + 1}">×</button></li>`
  }).join('')
  alertForm.hidden = !writing
  if (writing) element('alert-title').textContent = `${writing} price alert`
  element('alert-empty').hidden = !!alerts.length || !!writing || !state
  element('alert-tab-caption').textContent = fired ? `Alerts (${fired})` : 'Alerts'
}

/** 同步页面、行情、提醒和已打开的行情详情。 */
function render(): void {
  watchButton.setAttribute('aria-pressed', String(page === 'watch'))
  alertsButton.setAttribute('aria-pressed', String(page === 'alerts'))
  element('watch-view').hidden = page !== 'watch'
  element('alert-view').hidden = page !== 'alerts'
  renderMarket()
  renderWatch()
  renderAlerts()
  renderDetail()
}

/** 保存实际有变化的顺序；报价刷新使用币种集合，无需因换位重发请求。 */
function reorder(coin: Coin, slot: number): void {
  if (!state) return
  const order = moveCoin(state.watchlist, coin, slot)
  if (order !== state.watchlist) updateState({ ...state, watchlist: order })
  renderWatch()
}

const drag = mountWatchDrag(rows, reorder, renderWatch)

/** 按操作按钮分别打开详情或提醒、移除自选；拖动期间跳过点击。 */
function watchAction(event: MouseEvent): void {
  if (!state || !(event.target instanceof Element) || drag.active()) return
  const button = event.target.closest<HTMLButtonElement>('[data-coin-action]')
  const coin = button?.closest<HTMLElement>('[data-coin]')?.dataset.coin
  if (!button || !isCoin(coin)) return
  if (button.dataset.coinAction === 'detail') {
    showDetail(coin, button)
  } else if (button.dataset.coinAction === 'alert') {
    writing = coin
    direction.value = 'above'
    target.value = ''
    showAlertError('')
    showAlerts()
    target.focus()
  } else if (button.dataset.coinAction === 'remove') {
    updateState({ ...state, watchlist: state.watchlist.filter(/** 保留其他币种及其相对顺序。 */ (item) => item !== coin) })
    render()
  }
}

/** 从搜索结果把新币追加到自选末尾并更新行情。 */
function addFromSearch(event: MouseEvent): void {
  if (!state || !(event.target instanceof Element)) return
  const coin = event.target.closest<HTMLElement>('[data-add]')?.dataset.add
  if (!isCoin(coin) || state.watchlist.includes(coin) || state.watchlist.length >= MAX_WATCH) return
  updateState({ ...state, watchlist: [...state.watchlist, coin] })
  search.value = ''
  render()
  search.focus()
  void refresh()
}

/** 展示自选和原来的搜索条件。 */
function showWatch(): void {
  page = 'watch'
  render()
}

/** 切换至提醒前放弃未提交的拖动。 */
function showAlerts(): void {
  drag.cancel()
  page = 'alerts'
  render()
}

/** 展示或重置表单校验提示及输入框的无障碍状态。 */
function showAlertError(message: string): void {
  const error = element('alert-error')
  error.textContent = message
  error.hidden = !message
  target.setAttribute('aria-invalid', String(!!message))
}

/** 改写目标价后清除上一轮校验消息。 */
function clearAlertError(): void { showAlertError('') }

/** 关闭提醒编辑器并清除校验消息。 */
function closeAlert(): void {
  writing = undefined
  clearAlertError()
  renderAlerts()
}

/** 保存一次性提醒；原有的价格、容量与重复规则校验继续生效。 */
function saveAlert(event: SubmitEvent): void {
  event.preventDefault()
  if (!state || !writing) return
  const price = parseTarget(target.value)
  if (price === null) return showAlertError('Enter a positive USDT price.')
  const alerts = state['price-alerts']
  if (alerts.length >= MAX_ALERTS) return showAlertError(`Remove an alert before adding another. Limit: ${MAX_ALERTS}.`)
  const condition: Alert['direction'] = direction.value === 'below' ? 'below' : 'above'
  if (alerts.some(/** 同一币种、方向和目标价只允许存在一条活动提醒。 */ (alert) =>
    !alert.firedAt && alert.symbol === writing && alert.direction === condition && alert.target === price)) {
    return showAlertError('This price alert is already active.')
  }
  updateState({ ...state, 'price-alerts': [...alerts, { symbol: writing, direction: condition, target: price, createdAt: Date.now() }] })
  closeAlert()
  void refresh()
}

/** 删除当前点击的提醒，并保留其他规则及自选。 */
function deleteAlert(event: MouseEvent): void {
  if (!state || !(event.target instanceof Element)) return
  const row = event.target.closest<HTMLElement>('[data-delete]')
  if (!row) return
  const index = Number(row.dataset.delete)
  updateState({ ...state, 'price-alerts': state['price-alerts'].filter(/** 仅剔除当前索引对应的规则。 */ (_, i) => i !== index) })
  render()
}

/** 搜索时撤销预览，搜索结果不参与自选排序。 */
function onSearch(): void {
  drag.cancel()
  renderWatch()
}

/** 仅在面板可见且过了来源退避时间时自动更新。 */
function refreshWhenVisible(): void {
  if (!document.hidden && (market.retryAt ?? 0) <= Date.now()) void refresh()
}

/** 先加载或迁移持久化状态；读取失败时禁止修改，避免用默认数据覆盖用户配置。 */
async function open(): Promise<void> {
  render()
  try {
    const saved = await orca.storage.get(PANEL_STATE_KEY)
    state = readPanelState(saved === null ? await orca.plugin.request('state.load', null) : saved)
  } catch {
    storageStatus.textContent = 'Coin Watch data could not be read. Reopen the panel to try again.'
    storageStatus.hidden = false
    return
  }
  render()
  void refresh()
  window.setInterval(refreshWhenVisible, 60_000)
}

refreshButton.addEventListener('click', refresh)
watchButton.addEventListener('click', showWatch)
alertsButton.addEventListener('click', showAlerts)
search.addEventListener('input', onSearch)
rows.addEventListener('click', watchAction)
searchResults.addEventListener('click', addFromSearch)
alertForm.addEventListener('submit', saveAlert)
target.addEventListener('input', clearAlertError)
element('cancel-alert').addEventListener('click', closeAlert)
alertRows.addEventListener('click', deleteAlert)
element('close-detail').addEventListener('click', closeDetail)
detail.addEventListener('close', clearDetail)
orca.on('theme', render)
void open()
