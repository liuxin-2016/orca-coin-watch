type Point = { x: number; y: number }

/** 将有效的价格样本缩放到 0–1 坐标；保留缺口，平盘使用居中的水平线。 */
export function trendPoints(values: readonly unknown[] | null | undefined): (Point | null)[] | null {
  if (!Array.isArray(values)) return null
  let low = Infinity
  let high = -Infinity
  let count = 0
  const prices = values.map(/** 标记空值和无效价格，避免把缺失样本绘成零价。 */ (value: unknown) => {
    if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return null
    low = Math.min(low, value)
    high = Math.max(high, value)
    count += 1
    return value
  })
  if (count < 2) return null
  return prices.map(/** 保留采样的相对位置；最高点在画布顶部。 */ (price, index) => price === null ? null : {
    x: index / (prices.length - 1),
    y: low === high ? 0.5 : (high - price) / (high - low)
  })
}

/** 在小图或详情画布绘制同一组样本；数据不足时切到可见的占位提示。 */
export function drawTrend(
  canvas: HTMLCanvasElement,
  empty: HTMLElement,
  values: readonly unknown[] | null | undefined,
  grid = false
): void {
  const points = trendPoints(values)
  const context = canvas.getContext('2d')
  const visible = !!context && !!points
  canvas.hidden = !visible
  empty.hidden = visible
  if (!context || !points) return

  const { width, height } = canvas
  const style = getComputedStyle(canvas)
  const inset = grid ? 14 : 7
  context.clearRect(0, 0, width, height)
  if (grid) {
    context.beginPath()
    context.strokeStyle = style.getPropertyValue('--line').trim() || '#808080'
    context.lineWidth = 2
    for (const y of [inset, height / 2, height - inset]) {
      context.moveTo(inset, y)
      context.lineTo(width - inset, y)
    }
    context.stroke()
  }

  const color = style.color
  context.beginPath()
  context.strokeStyle = color
  context.lineWidth = grid ? 4 : 4.5
  context.lineJoin = 'round'
  context.lineCap = 'round'
  let connected = false
  for (const point of points) {
    if (!point) {
      connected = false
      continue
    }
    const x = inset + point.x * (width - 2 * inset)
    const y = inset + point.y * (height - 2 * inset)
    if (connected) context.lineTo(x, y)
    else context.moveTo(x, y)
    connected = true
  }
  context.stroke()

  // 孤立点仍显示采样位置，但不会跨缺口与其他样本连线。
  context.beginPath()
  context.fillStyle = color
  points.forEach(/** 只给左右都没有有效邻居的样本补一个标记。 */ (point, index) => {
    if (!point || points[index - 1] || points[index + 1]) return
    const x = inset + point.x * (width - 2 * inset)
    const y = inset + point.y * (height - 2 * inset)
    context.moveTo(x + 2.5, y)
    context.arc(x, y, 2.5, 0, 2 * Math.PI)
  })
  context.fill()
}
