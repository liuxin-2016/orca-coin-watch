/** 使用可读精度格式化 USDT 价格，并保留低价币的有效数字。 */
export function priceText(price: number): string {
  return new Intl.NumberFormat('en-US', {
    minimumFractionDigits: price >= 1 ? 2 : 0,
    maximumFractionDigits: price >= 1 ? 2 : 8,
    ...(price < 0.00000001 ? { maximumSignificantDigits: 4 } : {})
  }).format(price)
}

/** 为滚动 24 小时变化附加方向符号，涨跌不单凭颜色辨识。 */
export function changeText(value: number): string {
  if (Math.abs(value) < 0.005) return '0.00%'
  return `${value > 0 ? '+' : '−'}${Math.abs(value).toFixed(2)}%`
}

/** 在原生组件中用等宽块字符呈现采样走势；平盘显示居中的水平线。 */
export function sparkline(points: number[]): string {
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
