import {
  atom, Badge, Box, Button, Callout, Code, EmptyState, IconButton, Input,
  read, RelativeTime, Row, Select, Separator, set, Stack, Text, plugin,
  type PanelContext
} from 'orca'
import { COINS, STARTERS, MAX_WATCH, MAX_ALERTS, isCoin, type Coin } from './catalog'
import { evaluateAlerts, parseTarget, type Alert } from './alerts'
import type { MarketIssue, Quote } from './protocol'

const watch = atom<Coin[]>('watchlist', STARTERS, { persist: 'plugin' })
const alerts = atom<Alert[]>('price-alerts', [], { persist: 'plugin' })
const prices = atom<Quote[]>('last-prices', [], { persist: 'plugin' })
const query = atom('')
const isBusy = atom(false)
const market = atom<{ issue: MarketIssue | null; retryAt: number | null }>({ issue: null, retryAt: null })
const writing = atom<Coin | null>(null)
const direction = atom<Alert['direction']>('above')
const target = atom('')
const alertMessage = atom('')
const page = atom<'watch' | 'alerts'>('watch')

const REFRESH_MS = 60_000
const CLOCK = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit' })

/** 使用可读精度格式化 USDT 价格，并保留低价币的有效数字。 */
function priceText(price: number): string {
  return new Intl.NumberFormat('en-US', {
    minimumFractionDigits: price >= 1 ? 2 : 0,
    maximumFractionDigits: price >= 1 ? 2 : 8,
    ...(price < 0.00000001 ? { maximumSignificantDigits: 4 } : {})
  }).format(price)
}

/** 为滚动 24 小时变化附加方向符号，涨跌不单凭颜色辨识。 */
function changeText(value: number): string {
  if (Math.abs(value) < 0.005) return '0.00%'
  return `${value > 0 ? '+' : '−'}${Math.abs(value).toFixed(2)}%`
}

/** 在原生组件中用等宽块字符呈现采样走势；平盘显示居中的水平线。 */
function sparkline(points: number[]): string {
  if (points.length < 2) return '—'
  const min = Math.min(...points)
  const range = Math.max(...points) - min
  const glyphs = '▁▂▃▄▅▆▇█'
  let result = ''
  const count = Math.min(8, points.length)
  for (let i = 0; i < count; i++) {
    const value = points[Math.round(i * (points.length - 1) / (count - 1))]
    result += glyphs[range === 0 ? 3 : Math.round((value - min) / range * 7)]
  }
  return result
}

/** 合并自选和未完成提醒的交易对，移出自选的币仍可完成已有提醒。 */
function symbols(): Coin[] {
  const selected = new Set(read(watch))
  for (const alert of read(alerts)) {
    if (!alert.firedAt) selected.add(alert.symbol)
  }
  return [...selected].sort()
}

/** 只合并本轮返回的新行情；离线、限流及缺失交易对仍有最新缓存可看。 */
function merge(rows: Quote[]): void {
  const bySymbol = new Map<string, Quote>()
  for (const quote of read(prices)) bySymbol.set(quote.symbol, quote)
  for (const quote of rows) {
    const previous = bySymbol.get(quote.symbol)
    if (!previous || quote.at >= previous.at) bySymbol.set(quote.symbol, quote)
  }
  set(prices, [...bySymbol.values()])
}

let context: PanelContext | undefined

/** 根据当前项目组请求行情；若请求期间修改了清单，完成后补查新清单。 */
async function refresh(): Promise<void> {
  const ctx = context
  if (read(isBusy) || ctx?.signal.aborted) return
  const wanted = symbols()
  if (!wanted.length) return
  set(isBusy, true)
  try {
    const result = await plugin.request('market.read', { symbols: wanted }, { signal: ctx?.signal })
    if (ctx?.signal.aborted) return
    set(market, { issue: result.issue, retryAt: result.retryAt })
    if (result.quotes.length) {
      merge(result.quotes)
      if (ctx && read(ctx.visible)) {
        const existing = read(alerts)
        const next = evaluateAlerts(existing, result.quotes)
        if (next.some(/** 检查是否真的有目标达成，避免无意义的持久化写入。 */ (alert, i) => alert !== existing[i])) {
          set(alerts, next)
        }
      }
    }
  } catch {
    if (!ctx?.signal.aborted) set(market, { issue: 'unavailable', retryAt: null })
  } finally {
    if (!ctx?.signal.aborted) set(isBusy, false)
  }
  const foreground = ctx && !ctx.signal.aborted && read(ctx.visible)
  if (foreground && symbols().some(/** 仅在需要新增行情时发起补查。 */ (symbol) => !wanted.includes(symbol))) {
    await refresh()
  }
}

/** 面板打开时加载行情，可见期间每分钟自动更新，卸载时释放定时器。 */
export function setup(ctx: PanelContext): () => void {
  context = ctx
  const timer = setInterval(/** 仅在前台且退避结束后触发自动刷新。 */ () => {
    if (read(ctx.visible) && (read(market).retryAt ?? 0) <= Date.now()) void refresh()
  }, REFRESH_MS)
  void refresh()
  return /** 停止本次面板生命周期的轮询并丢弃上下文。 */ () => {
    clearInterval(timer)
    if (context === ctx) context = undefined
  }
}

/** 改写搜索关键词；搜索在本地币种目录中执行。 */
function changeSearch(value: string): void {
  set(query, value)
}

/** 收藏新币并立即读取行情；收藏容量在 UI 和方法中同时约束。 */
function addCoin(symbol: Coin): void {
  const current = read(watch)
  if (current.includes(symbol) || current.length >= MAX_WATCH) return
  set(watch, [...current, symbol])
  set(query, '')
  void refresh()
}

/** 删除自选条目；其已设置的提醒在提醒页单独管理。 */
function removeCoin(symbol: Coin): void {
  set(watch, read(watch).filter(/** 仅移除本次点击的交易对。 */ (coin) => coin !== symbol))
}

/** 打开单币提醒表单，并清空其他交易对遗留的编辑内容。 */
function startAlert(symbol: Coin): void {
  set(writing, symbol)
  set(direction, 'above')
  set(target, '')
  set(alertMessage, '')
  showAlerts()
}

/** 在自选和提醒视图之间切换。 */
function showWatch(): void {
  set(page, 'watch')
}

/** 打开提醒视图以查看规则或填写价格。 */
function showAlerts(): void {
  set(page, 'alerts')
}

/** 接收方向选择，只允许可识别的两个阈值条件。 */
function changeDirection(value: string): void {
  if (value === 'above' || value === 'below') set(direction, value)
}

/** 更新提醒目标输入并清除上一次校验消息。 */
function changeTarget(value: string): void {
  set(target, value)
  set(alertMessage, '')
}

/** 保存一次性提醒，超限时允许用户先清除旧规则。 */
function saveAlert(): void {
  const symbol = read(writing)
  if (!symbol) return
  const value = parseTarget(read(target))
  if (value === null) {
    set(alertMessage, 'Enter a positive USDT price.')
    return
  }
  const current = read(alerts)
  if (current.length >= MAX_ALERTS) {
    set(alertMessage, `Remove an alert before adding another. Limit: ${MAX_ALERTS}.`)
    return
  }
  if (current.some(/** 防止同一币种、方向和目标被重复设置。 */ (alert) =>
    !alert.firedAt && alert.symbol === symbol && alert.direction === read(direction) && alert.target === value
  )) {
    set(alertMessage, 'This price alert is already active.')
    return
  }
  set(alerts, [...current, { symbol, direction: read(direction), target: value, createdAt: Date.now() }])
  closeAlert()
  void refresh()
}

/** 关闭提醒编辑器，清除校验消息。 */
function closeAlert(): void {
  set(writing, null)
  set(alertMessage, '')
}

/** 移除选中的提醒，停止监测其目标。 */
function removeAlert(index: number): void {
  set(alerts, read(alerts).filter(/** 按当前显示顺序删除相应规则。 */ (_, i) => i !== index))
}

/** 呈现错误状态、部分行情和上一轮缓存的可见提示。 */
function MarketStatus({ hasPrices }: { hasPrices: boolean }) {
  const { issue, retryAt } = read(market)
  if (!issue) return null
  const fallback = hasPrices ? ' Showing last available prices.' : ' Try refreshing in a moment.'
  if (issue === 'limited') return (
    <Callout tone="warning" title="Source rate limited" icon="warning">
      Retry {retryAt ? `after ${CLOCK.format(retryAt)}` : 'shortly'}.{hasPrices ? ' Last available prices are shown.' : ''}
    </Callout>
  )
  if (issue === 'offline') return (
    <Callout tone="warning" title="Data source unreachable" icon="cloud">
      Check your connection.{fallback}
    </Callout>
  )
  if (issue === 'partial') return (
    <Callout tone="warning" title="Partial market data" icon="info">
      Some prices or trends are temporarily unavailable.
    </Callout>
  )
  return <Callout tone="warning" title="Market data unavailable" icon="warning">{fallback.trim()}</Callout>
}

/** 绘制带现价、涨跌、趋势、自选和提醒操作的单币行。 */
function CoinRow({ symbol, quote }: { symbol: Coin; quote?: Quote }) {
  const tone = quote && quote.change !== 0 ? (quote.change > 0 ? 'success' : 'danger') : 'neutral'
  return (
    <Box paddingY="sm">
      <Row gap="xs" justify="between" align="center" wrap>
        <Box width={61} shrink={false}>
          <Stack gap="none">
            <Text weight="semibold">{symbol}</Text>
            <Text muted size="xs" truncate>{COINS[symbol]}</Text>
          </Stack>
        </Box>
        <Box width={68} shrink={false} align="start"><Code>{quote ? sparkline(quote.trend) : '—'}</Code></Box>
        <Box width={70} align="end" gap="none" shrink={false}>
          <Text weight="semibold">{quote ? priceText(quote.price) : '—'}</Text>
          <Text tone={tone} size="xs">{quote ? changeText(quote.change) : '—'}</Text>
        </Box>
        <Row gap="none">
          <IconButton icon="bell" label={`Set ${symbol} alert`} variant="ghost" size="sm"
            onPress={/** 打开该行币种的提醒表单。 */ () => startAlert(symbol)} />
          <IconButton icon="star" label={`Remove ${symbol} from watchlist`} variant="ghost" size="sm"
            onPress={/** 从自选删除该行币种。 */ () => removeCoin(symbol)} />
        </Row>
      </Row>
    </Box>
  )
}

/** 绘制本地搜索、自选行和无匹配状态。 */
function Watchlist() {
  const current = read(watch)
  const quotes = read(prices)
  const search = read(query)
  const term = search.trim().toLowerCase()
  const matches: Coin[] = []
  if (term) {
    for (const symbol of Object.keys(COINS)) {
      if (isCoin(symbol) && (symbol.toLowerCase().includes(term) || COINS[symbol].toLowerCase().includes(term))) {
        matches.push(symbol)
      }
    }
  }
  return (
    <Stack gap="sm">
      <Input type="search" label="Search coins" labelHidden placeholder="Search by name or symbol"
        value={search} onChange={changeSearch} maxLength={40} />
      {term ? (
        <Stack gap="xs">
          {!matches.length && <EmptyState title="No matching coins" icon="search" />}
          {current.length >= MAX_WATCH && <Text muted size="xs">Watchlist is full ({MAX_WATCH} coins).</Text>}
          {matches.slice(0, 8).map(/** 呈现可加入自选的币种或当前收藏状态。 */ (symbol) => (
            <Row key={symbol} justify="between" gap="sm">
              <Text><Text weight="semibold">{symbol}</Text> · {COINS[symbol]}</Text>
              {current.includes(symbol) ? <Badge tone="accent">Watching</Badge> : (
                <IconButton icon="add" label={`Add ${symbol} to watchlist`} disabled={current.length >= MAX_WATCH}
                  onPress={/** 从结果直接加入该币种。 */ () => addCoin(symbol)} />
              )}
            </Row>
          ))}
        </Stack>
      ) : current.length ? (
        <Box paddingX="sm" border radius="md" background="card">
          <Box paddingY="xs">
            <Row justify="between">
              <Text muted size="xs">Asset</Text>
              <Text muted size="xs">24h trend · USDT price / change</Text>
            </Row>
          </Box>
          {current.map(/** 使用缓存或有效报价渲染该自选条目。 */ (symbol) => (
            <Stack key={symbol} gap="none">
              <Separator />
              <CoinRow symbol={symbol} quote={quotes.find(/** 提取与行币种匹配的报价。 */ (row) => row.symbol === symbol)} />
            </Stack>
          ))}
        </Box>
      ) : <EmptyState title="Your watchlist is empty" description="Search for a coin to start watching." icon="star" />}
    </Stack>
  )
}

/** 绘制一次性提醒列表、触发结果和目标价编辑表单。 */
function Alerts() {
  const selected = read(writing)
  const items = read(alerts)
  const message = read(alertMessage)
  return (
    <Stack gap="sm">
      <Text muted size="xs">Alerts are checked on refresh while this panel is visible. Each alert fires once.</Text>
      {selected && (
        <Box background="card" border radius="md" padding="sm" gap="sm">
          <Text weight="semibold">{selected} price alert</Text>
          <Select label="Condition" value={read(direction)} onChange={changeDirection} options={[
            { value: 'above', label: 'At or above' }, { value: 'below', label: 'At or below' }
          ]} />
          <Input label="Target price (USDT)" value={read(target)} onChange={changeTarget}
            onSubmit={saveAlert} invalid={Boolean(message)} maxLength={30} />
          {message && <Text tone="danger">{message}</Text>}
          <Row gap="xs">
            <Button onPress={saveAlert} tone="accent">Save alert</Button>
            <Button onPress={closeAlert} variant="ghost">Cancel</Button>
          </Row>
        </Box>
      )}
      {!items.length && !selected && (
        <EmptyState title="No price alerts" description="Select the bell next to a coin in your watchlist." icon="bell" />
      )}
      {items.map(/** 使用创建时点和索引区分同币种的多条提醒。 */ (alert, i) => (
        <Box key={`${alert.createdAt}-${i}`} padding="sm" border radius="md" background="card">
          <Row justify="between" gap="sm" align="center" wrap>
            <Stack gap="none">
              <Text weight="semibold">{alert.symbol} {alert.direction === 'above' ? '≥' : '≤'} {priceText(alert.target)} USDT</Text>
              {alert.firedAt && alert.firedPrice !== undefined ? (
                <Text size="xs" tone="success">Reached at {priceText(alert.firedPrice)} · <RelativeTime at={alert.firedAt} /></Text>
              ) : <Text muted size="xs">Active</Text>}
            </Stack>
            <IconButton icon="delete" label={`Delete ${alert.symbol} alert ${i + 1}`} variant="ghost" size="sm"
              onPress={/** 移除当前提醒。 */ () => removeAlert(i)} />
          </Row>
        </Box>
      ))}
    </Stack>
  )
}

/** 组装 Orca 原生面板，并用行情源时间戳展示最新有效更新。 */
export default function Panel() {
  const quotes = read(prices)
  const watched = read(watch)
  const current = read(page)
  const isLoading = read(isBusy)
  const matches = quotes.filter(/** 更新时间仅统计当前自选中的交易对。 */ (quote) => isCoin(quote.symbol) && watched.includes(quote.symbol))
  const latest = Math.max(0, ...matches.map(/** 提取交易所给出的行情时间戳。 */ (quote) => quote.at))
  const fired = read(alerts).filter(/** 仅对已达成的提醒显示数量。 */ (alert) => alert.firedAt).length
  return (
    <Stack gap="md">
      <Stack gap="xs">
        <Row justify="between" align="center">
          <Text size="md" weight="semibold">Spot market</Text>
          <IconButton icon="refresh" label="Refresh prices" tooltip="Refresh prices" variant="outline"
            disabled={isLoading || !symbols().length} onPress={refresh} />
        </Row>
        <Row gap="xs" wrap>
          <Badge tone="accent">Binance · USDT</Badge>
          {isLoading ? <Text muted size="xs">Refreshing…</Text> : latest ? (
            <Text muted size="xs">Updated {CLOCK.format(latest)}</Text>
          ) : <Text muted size="xs">Waiting for quotes</Text>}
        </Row>
      </Stack>
      <MarketStatus hasPrices={matches.length > 0} />
      <Row gap="xs">
        <Button size="sm" variant={current === 'watch' ? 'solid' : 'ghost'} icon="star" onPress={showWatch}>Watchlist</Button>
        <Button size="sm" variant={current === 'alerts' ? 'solid' : 'ghost'} icon="bell" onPress={showAlerts}>Alerts{fired ? ` (${fired})` : ''}</Button>
      </Row>
      {current === 'watch' ? <Watchlist /> : <Alerts />}
    </Stack>
  )
}
