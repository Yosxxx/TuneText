import { useEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent } from 'react'
import { ToolStrip } from '@/components/workspace/ToolStrip'
import {
  DEFAULT_TRACK_HEIGHTS,
  fitTrackHeights,
  TWO_LANE_WORDS_HEIGHT,
  type TrackHeights,
  type TrackKey,
} from '@/engine/timeline/renderer'
import { TimelineCanvas } from '@/engine/timeline/TimelineCanvas'
import { cn } from '@/lib/utils'
import { useEditorStore } from '@/store/editorStore'
import { useProjectStore } from '@/store/projectStore'

/** Wide enough for "Vocals" and its note. */
const HEADER_WIDTH = 132

export function TimelinePanel() {
  const hasVocals = useProjectStore((s) => s.hasVocals)

  const [headerWidth, setHeaderWidth] = useState(HEADER_WIDTH)
  const [heights, setHeights] = useState<TrackHeights>({ ...DEFAULT_TRACK_HEIGHTS })
  const [fitNonce, setFitNonce] = useState(0)

  const rowsRef = useRef<HTMLDivElement>(null)
  const [rowsHeight, setRowsHeight] = useState(0)
  // Overlapping lines show their words in two rows, which need more room.
  const twoWordRows = useEditorStore((s) => s.hasAnySubLane)
  const fitted = useMemo(
    () =>
      fitTrackHeights(
        twoWordRows ? { ...heights, words: Math.max(heights.words, TWO_LANE_WORDS_HEIGHT) } : heights,
        rowsHeight,
      ),
    [heights, rowsHeight, twoWordRows],
  )

  useEffect(() => {
    const el = rowsRef.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(() => setRowsHeight(el.clientHeight))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const startHeaderResize = (e: ReactMouseEvent<HTMLDivElement>) => {
    e.preventDefault()
    const startX = e.clientX
    const startW = headerWidth
    const onMove = (ev: MouseEvent) => {
      setHeaderWidth(Math.max(88, Math.min(180, startW + ev.clientX - startX)))
    }
    const onUp = () => {
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
    }
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
  }

  const startTrackResize = (key: TrackKey, e: ReactMouseEvent<HTMLDivElement>) => {
    e.preventDefault()
    const startY = e.clientY
    const startH = heights[key]
    const onMove = (ev: MouseEvent) => {
      setHeights((prev) => ({
        ...prev,
        [key]: Math.max(22, Math.min(120, startH + ev.clientY - startY)),
      }))
    }
    const onUp = () => {
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
    }
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
  }

  const trackMeta: Array<{
    key: TrackKey
    label: string
    sub?: string
    dotClass: string
  }> = [
    { key: 'ruler', label: 'Time', dotClass: 'bg-playhead' },
    { key: 'audio', label: 'Song', dotClass: 'bg-wave-audio' },
    { key: 'vocals', label: 'Vocals', sub: hasVocals ? undefined : 'After AI', dotClass: 'bg-wave-vocals' },
    { key: 'lines', label: 'Lines', dotClass: 'bg-track-lead' },
    { key: 'words', label: 'Words', dotClass: 'bg-track-word' },
    { key: 'parked', label: 'Unplaced', dotClass: 'bg-track-parked' },
  ]

  return (
    <div className="flex h-full w-full flex-col overflow-hidden bg-card">
      {/* Integrated Tool Strip Header */}
      <ToolStrip onFit={() => setFitNonce((n) => n + 1)} />

      {/* Main Split: Pinned Left Track Headers + 120fps High-DPI Canvas */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {/* Left Track Headers (Neutral Charcoal aligned with Canvas Lanes) */}
        <div
          style={{ width: headerWidth }}
          className="relative flex shrink-0 flex-col border-r border-[#303030] bg-[#161616] select-none"
        >
          <div ref={rowsRef} className="min-h-0 flex-1 overflow-hidden">
            {trackMeta.map((t) => (
              <div
                key={t.key}
                style={{ height: fitted[t.key] }}
                className={cn(
                  'relative flex items-center justify-between border-b border-[#303030] px-2 text-[11px]',
                  t.key === 'ruler' ? 'bg-[#1B1B1B]' : 'bg-[#161616]',
                )}
              >
                <div className="flex min-w-0 items-center gap-1.5">
                  <span className={cn('size-1.5 shrink-0 rounded-full', t.dotClass)} />
                  <span className="truncate font-medium text-foreground/85">{t.label}</span>
                </div>
                {t.sub && (
                  <span className="font-timecode shrink-0 rounded bg-[#222222] px-1 py-px text-[11px] text-muted-foreground">
                    {t.sub}
                  </span>
                )}

                {/* Bottom resize handle per track */}
                {t.key !== 'ruler' && (
                  <div
                    onMouseDown={(e) => startTrackResize(t.key, e)}
                    onDoubleClick={() =>
                      setHeights((prev) => ({ ...prev, [t.key]: DEFAULT_TRACK_HEIGHTS[t.key] }))
                    }
                    title="Drag to resize track · Double-click to reset"
                    className="absolute right-0 bottom-0 left-0 h-1 cursor-ns-resize hover:bg-playhead/60"
                  />
                )}
              </div>
            ))}
          </div>

          {/* Bottom spacer aligned with the Timeline horizontal zoom/scroll bar */}
          <div className="flex h-4 shrink-0 items-center border-t border-[#303030] bg-[#141414] px-2 text-[11px] text-muted-foreground">
            Scroll
          </div>

          {/* Right edge resize sash for header column */}
          <div
            onMouseDown={startHeaderResize}
            onDoubleClick={() => setHeaderWidth(HEADER_WIDTH)}
            title="Drag to resize track headers"
            className="absolute top-0 right-0 bottom-0 w-1 cursor-ew-resize hover:bg-playhead/60"
          />
        </div>

        {/* High-DPI 120fps Canvas Viewport */}
        <TimelineCanvas heights={fitted} fitNonce={fitNonce} />
      </div>
    </div>
  )
}
