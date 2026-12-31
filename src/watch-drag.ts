import { isCoin, type Coin } from './catalog'

/** 计算移除原位置后的插入槽，引用未变化时让调用方跳过持久化。 */
export function moveCoin(order: Coin[], coin: Coin, slot: number): Coin[] {
  const index = order.indexOf(coin)
  if (index < 0 || index === slot || !Number.isInteger(slot) || slot < 0 || slot >= order.length) return order
  const next = [...order]
  next.splice(index, 1)
  next.splice(slot, 0, coin)
  return next
}

type Drag = {
  pointer: number
  handle: HTMLButtonElement
  row: HTMLElement
  others: HTMLElement[]
  coin: Coin
  start: number
  y: number
  marker?: HTMLElement
  frame?: number
}

/** 挂载专用手柄的指针排序，预览落点并仅在有效松手后提交；方向键也可移动当前行。 */
export function mountWatchDrag(list: HTMLElement, move: (coin: Coin, slot: number) => void, redraw: () => void) {
  let drag: Drag | undefined

  /** 在其余行的中线之间定位落点，排序期间保持原有 DOM 和按钮。 */
  function slotAt(others: HTMLElement[], y: number): number {
    const slot = others.findIndex(/** 找到落点之后的第一个可见行中线。 */ (row) => {
      const { top, height } = row.getBoundingClientRect()
      return y < top + height / 2
    })
    return slot < 0 ? others.length : slot
  }

  /** 只接受主指针从排序手柄开始，收藏和提醒按钮保留自己的点击处理。 */
  function start(event: PointerEvent): void {
    if (drag || event.button !== 0 || !event.isPrimary || !(event.target instanceof Element)) return
    const handle = event.target.closest<HTMLButtonElement>('button[data-grip]')
    const row = handle?.closest<HTMLElement>('[data-coin]')
    const coin = row?.dataset.coin
    if (!row || !handle || handle.disabled || !isCoin(coin)) return
    const others = Array.from(list.querySelectorAll<HTMLElement>('[data-coin]'))
      .filter(/** 计算落点前剔除正在移动的行。 */ (item) => item !== row)
    if (!others.length) return
    event.preventDefault()
    handle.focus({ preventScroll: true })
    handle.setPointerCapture(event.pointerId)
    drag = { handle, row, others, coin, pointer: event.pointerId, start: event.clientY, y: event.clientY }
  }

  /** 靠近视口上下缘时继续滚动，并在目标行边缘画出插入线。 */
  function preview(): void {
    if (!drag) return
    const edge = 32
    const height = document.documentElement.clientHeight
    if (drag.y < edge) window.scrollBy(0, -10)
    else if (drag.y > height - edge) window.scrollBy(0, 10)
    const slot = slotAt(drag.others, drag.y)
    if (drag.marker) delete drag.marker.dataset.drop
    drag.marker = drag.others[slot] ?? drag.others.at(-1)
    if (drag.marker) drag.marker.dataset.drop = slot < drag.others.length ? 'before' : 'after'
    drag.frame = requestAnimationFrame(preview)
  }

  /** 等待指针垂直移动越过阈值，避免短按或抖动触发排序。 */
  function track(event: PointerEvent): void {
    if (!drag || drag.pointer !== event.pointerId) return
    drag.y = event.clientY
    if (drag.frame === undefined && Math.abs(drag.y - drag.start) >= 5) {
      drag.row.dataset.dragging = 'true'
      preview()
    }
  }

  /** 撤销预览和指针捕获；只有在列表内松手才传递落点。 */
  function finish(event?: PointerEvent): void {
    if (!drag) return
    const { pointer, handle, row, others, coin, start, frame, marker } = drag
    drag = undefined
    if (frame !== undefined) cancelAnimationFrame(frame)
    if (marker) delete marker.dataset.drop
    delete row.dataset.dragging
    if (handle.hasPointerCapture(pointer)) handle.releasePointerCapture(pointer)
    if (event && (frame !== undefined || Math.abs(event.clientY - start) >= 5)) {
      const rect = list.getBoundingClientRect()
      if (event.clientX >= rect.left && event.clientX <= rect.right && event.clientY >= rect.top && event.clientY <= rect.bottom) {
        move(coin, slotAt(others, event.clientY))
        return
      }
    }
    redraw()
  }

  /** 使用同一根指针松手时的最后位置，兼容一次快速拖放中的末帧延迟。 */
  function release(event: PointerEvent): void {
    if (drag?.pointer === event.pointerId) finish(event)
  }

  /** 指针被系统取消或丢失捕获时恢复原序。 */
  function cancel(event: PointerEvent): void {
    if (drag?.pointer === event.pointerId) finish()
  }

  /** Escape 撤销拖动；聚焦手柄时也可用上下方向键逐项移动。 */
  function keydown(event: KeyboardEvent): void {
    if (event.key === 'Escape' && drag) {
      event.preventDefault()
      finish()
      return
    }
    if (drag || !(event.target instanceof HTMLButtonElement) || !event.target.hasAttribute('data-grip')) return
    if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return
    const coin = event.target.closest<HTMLElement>('[data-coin]')?.dataset.coin
    if (!isCoin(coin)) return
    event.preventDefault()
    const rows = Array.from(list.querySelectorAll<HTMLElement>('[data-coin]'))
    const index = rows.findIndex(/** 按手柄所属的币种定位键盘移动起点。 */ (row) => row.dataset.coin === coin)
    move(coin, index + (event.key === 'ArrowUp' ? -1 : 1))
  }

  /** 当搜索、页面切换或输入导致手柄离开时，结束未提交的操作。 */
  function cancelPending(): void { finish() }

  /** 告知行情渲染器延后重建行，避免正在被捕获的手柄被刷新移除。 */
  function active(): boolean { return drag !== undefined }

  list.addEventListener('pointerdown', start)
  list.addEventListener('pointermove', track)
  list.addEventListener('pointerup', release)
  list.addEventListener('pointercancel', cancel)
  list.addEventListener('lostpointercapture', cancel)
  document.addEventListener('keydown', keydown)
  window.addEventListener('blur', cancelPending)
  return { active, cancel: cancelPending }
}
