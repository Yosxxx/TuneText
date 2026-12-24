import { useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, type RefObject } from 'react'
import { rowOffsets, visibleRows } from '@/lib/visibleRows'

/** Rows above and below the visible part, so scrolling never shows a gap. */
const EXTRA_ROWS = 8
/** A line with its time under the number. Real heights replace this once a row was on screen. */
const USUAL_ROW_HEIGHT = 52
const FIRST_VIEW_HEIGHT = 800
/** About a tenth of a second. */
const JUMP_PICTURES = 8

/**
 * Build only the rows of a long list that can be seen. Rows may have different heights: each one
 * needs `ref={measureRow}` and its number in `data-line`.
 */
export function useVisibleRows(count: number, viewportRef: RefObject<HTMLDivElement | null>) {
  const heights = useRef(new Map<number, number>())
  const [version, redraw] = useReducer((n: number) => n + 1, 0)

  const offsets = useMemo(
    () => rowOffsets(count, (i) => heights.current.get(i) ?? USUAL_ROW_HEIGHT),
    // `version` stands for the measured heights.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [count, version],
  )
  const view = viewportRef.current
  const shown = visibleRows(offsets, view?.scrollTop ?? 0, view?.clientHeight || FIRST_VIEW_HEIGHT, EXTRA_ROWS)

  const latest = useRef({ offsets, shown })
  latest.current = { offsets, shown }

  useLayoutEffect(() => {
    const viewport = viewportRef.current
    if (!viewport) return
    const onScroll = () => {
      const { offsets: now, shown: before } = latest.current
      const next = visibleRows(now, viewport.scrollTop, viewport.clientHeight, EXTRA_ROWS)
      if (next.first !== before.first || next.last !== before.last) redraw()
    }
    let width = viewport.clientWidth
    const observer = new ResizeObserver(() => {
      // Another width breaks the lines differently, so every height has to be measured again.
      if (viewport.clientWidth !== width) heights.current.clear()
      width = viewport.clientWidth
      redraw()
    })
    observer.observe(viewport)
    viewport.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      observer.disconnect()
      viewport.removeEventListener('scroll', onScroll)
    }
  }, [viewportRef])

  const rowObserver = useRef<ResizeObserver | null>(null)
  const measureRow = useCallback((row: HTMLElement | null) => {
    if (!row) return
    rowObserver.current ??= new ResizeObserver((entries) => {
      let changed = false
      for (const { target } of entries) {
        const el = target as HTMLElement
        const index = Number(el.dataset.line)
        // A row that was just taken away has no height any more.
        if (!el.isConnected || heights.current.get(index) === el.offsetHeight) continue
        heights.current.set(index, el.offsetHeight)
        changed = true
      }
      if (changed) redraw()
    })
    const observer = rowObserver.current
    observer.observe(row)
    return () => observer.unobserve(row)
  }, [])

  const jump = useRef<{ frame: number; focus: boolean } | null>(null)
  const stopJump = useCallback(() => {
    if (jump.current) cancelAnimationFrame(jump.current.frame)
    jump.current = null
  }, [])

  // The user scrolls: that is where they want to be now.
  useEffect(() => {
    const viewport = viewportRef.current
    viewport?.addEventListener('wheel', stopJump, { passive: true })
    return () => {
      viewport?.removeEventListener('wheel', stopJump)
      stopJump()
    }
  }, [viewportRef, stopJump])

  /**
   * Scroll just far enough to see a row, also one that is not built yet. The rows on the way get
   * their real height only when they are built, so this looks again for a few pictures.
   */
  const scrollToRow = useCallback(
    (index: number, takeFocus: boolean) => {
      // Holding an arrow key starts the next jump before the last one could take the focus.
      const focus = takeFocus || (jump.current?.focus ?? false)
      stopJump()
      let picturesLeft = JUMP_PICTURES
      const step = () => {
        const viewport = viewportRef.current
        const { offsets: now } = latest.current
        if (!viewport || index < 0 || index >= now.length - 1) return stopJump()
        const row = viewport.querySelector<HTMLElement>(`[data-line="${index}"]`)
        const { scrollTop, clientHeight } = viewport
        const top = row
          ? row.getBoundingClientRect().top - viewport.getBoundingClientRect().top + scrollTop
          : now[index]
        const bottom = top + (row ? row.offsetHeight : now[index + 1] - now[index])
        if (top < scrollTop) viewport.scrollTop = top
        else if (bottom > scrollTop + clientHeight) viewport.scrollTop = bottom - clientHeight
        // From one row to the next, never away from a text box that was opened meanwhile.
        const active = document.activeElement
        const isFree = active === document.body || active?.matches('[data-line]')
        if (focus && row && active !== row && isFree) row.focus({ preventScroll: true })
        if (picturesLeft-- > 0) jump.current = { frame: requestAnimationFrame(step), focus }
        else jump.current = null
      }
      step()
    },
    [viewportRef, stopJump],
  )

  return {
    ...shown,
    paddingTop: offsets[shown.first] ?? 0,
    paddingBottom: offsets[count] - (offsets[shown.last + 1] ?? 0),
    measureRow,
    scrollToRow,
  }
}
