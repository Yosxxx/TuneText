import { useMemo } from 'react'
import { AlertTriangle, FileUp, Plus, RefreshCw, X } from 'lucide-react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { ScrollArea } from '@/components/ui/scroll-area'
import { fmtTimeMs } from '@/lib/format'
import { cn } from '@/lib/utils'
import { useUiStore } from '@/store/uiStore'

export function LyricsPanel() {
  const activeBundle = useUiStore((s) => s.activeBundle)
  const currentMs = useUiStore((s) => s.currentMs)
  const selectedLineIdx = useUiStore((s) => s.selectedLineIdx)
  const selectedWordIdx = useUiStore((s) => s.selectedWordIdx)
  const rangeAnchorIdx = useUiStore((s) => s.rangeAnchorIdx)
  const rangeEndIdx = useUiStore((s) => s.rangeEndIdx)

  const selectLine = useUiStore((s) => s.selectLine)
  const selectWord = useUiStore((s) => s.selectWord)
  const selectLineRange = useUiStore((s) => s.selectLineRange)
  const clearLineRange = useUiStore((s) => s.clearLineRange)
  const setCurrentMs = useUiStore((s) => s.setCurrentMs)
  const updateDoc = useUiStore((s) => s.updateDoc)

  const lines = activeBundle?.doc?.lines ?? []

  // Range bounds if Shift+Click range is active
  const rangeBounds = useMemo(() => {
    if (rangeAnchorIdx === null || rangeEndIdx === null) return null
    const lo = Math.min(rangeAnchorIdx, rangeEndIdx)
    const hi = Math.max(rangeAnchorIdx, rangeEndIdx)
    if (hi <= lo) return null
    return { lo, hi, count: hi - lo + 1 }
  }, [rangeAnchorIdx, rangeEndIdx])

  // Lightweight heuristic issue counter (short words <60ms, parked words, non-bg overlaps >20ms)
  const issueCount = useMemo(() => {
    let count = 0
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i]
      if (line.end_ms - line.start_ms < 300) count++
      if (i > 0) {
        const prev = lines[i - 1]
        if (prev.role !== 'bg' && line.role !== 'bg' && prev.end_ms - line.start_ms > 20) {
          count++
        }
      }
      const words = line.words ?? []
      for (let j = 0; j < words.length; j++) {
        const w = words[j]
        if (w._parked) {
          count++
          continue
        }
        const next = words.slice(j + 1).find((nw) => !nw._parked)
        const end = w.end_ms ?? next?.start_ms ?? line.end_ms
        if (end - w.start_ms < 60) count++
      }
    }
    return count
  }, [lines])

  const handleAddLine = () => {
    const lastEnd = lines.length > 0 ? lines[lines.length - 1].end_ms : currentMs
    const start = Math.max(lastEnd + 200, currentMs)
    const end = start + 2500
    updateDoc((doc) => ({
      ...doc,
      lines: [
        ...doc.lines,
        {
          text: 'New lyric line',
          start_ms: start,
          end_ms: end,
          words: [
            { text: 'New ', start_ms: start },
            { text: 'lyric ', start_ms: start + 800 },
            { text: 'line', start_ms: start + 1600 },
          ],
        },
      ],
    }))
    selectLine(lines.length, 0)
    setCurrentMs(start)
  }

  return (
    <div className="flex h-full w-full flex-col overflow-hidden bg-card">
      {/* Compact Header Toolbar */}
      <div className="flex h-8 shrink-0 items-center justify-between gap-1.5 border-b border-border bg-surface-recessed px-2">
        <div className="flex items-center gap-1">
          <Button size="xs" variant="secondary" onClick={handleAddLine}>
            <Plus />
            Line
          </Button>
          <Button
            size="xs"
            variant="ghost"
            onClick={() => toast.info('Use Project / AI panel to search LRCLIB or import .yaml/.lrc/.txt.')}
          >
            <FileUp />
            Import
          </Button>
        </div>

        <Badge
          variant={issueCount > 0 ? 'warning' : 'outline'}
          className="font-timecode"
          title="Heuristic timing issues detected"
        >
          {issueCount > 0 && <AlertTriangle />}
          {issueCount} {issueCount === 1 ? 'issue' : 'issues'}
        </Badge>
      </div>

      {/* Inline Shift+Click Range Re-Sync Bar */}
      {rangeBounds && (
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-playhead/35 bg-playhead/10 px-2.5 py-1.5">
          <span className="text-[11px] font-medium text-playhead">
            Lines {rangeBounds.lo + 1}–{rangeBounds.hi + 1} selected ({rangeBounds.count})
          </span>
          <div className="flex items-center gap-1">
            <Button
              size="xs"
              variant="default"
              onClick={() =>
                toast.info(
                  `Warm Re-sync queued for lines ${rangeBounds.lo + 1}–${rangeBounds.hi + 1} (AI worker connects in Milestone 5).`,
                )
              }
            >
              <RefreshCw />
              Re-sync {rangeBounds.count} Lines
            </Button>
            <Button
              size="icon-xs"
              variant="ghost"
              onClick={clearLineRange}
              title="Clear range selection"
            >
              <X />
            </Button>
          </div>
        </div>
      )}

      {/* Line List */}
      <ScrollArea className="flex-1">
        {lines.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-2 px-4 py-12 text-center text-xs text-muted-foreground">
            <span>No lyric lines in this project yet.</span>
            <Button size="xs" variant="secondary" onClick={handleAddLine}>
              <Plus />
              Add First Line
            </Button>
          </div>
        ) : (
          <div className="divide-y divide-border-subtle">
            {lines.map((line, li) => {
              const isSelected = selectedLineIdx === li
              const inRange =
                rangeBounds !== null && li >= rangeBounds.lo && li <= rangeBounds.hi
              const isPlayingHere = currentMs >= line.start_ms && currentMs <= line.end_ms
              const words = line.words ?? []

              return (
                <div
                  key={`${li}-${line.start_ms}`}
                  onClick={(e) => {
                    if (e.shiftKey) {
                      selectLineRange(li)
                    } else {
                      selectLine(li, null)
                      setCurrentMs(line.start_ms)
                    }
                  }}
                  className={cn(
                    'group relative flex cursor-pointer items-start gap-2 px-2.5 py-2 transition-colors',
                    inRange
                      ? 'bg-playhead/12'
                      : isSelected
                        ? 'bg-accent/70'
                        : 'hover:bg-accent/35',
                  )}
                >
                  {/* Active Playhead Left Indicator */}
                  <span
                    className={cn(
                      'absolute top-0 bottom-0 left-0 w-0.5 transition-opacity',
                      isPlayingHere
                        ? 'bg-playhead opacity-100'
                        : isSelected
                          ? 'bg-track-lead opacity-80'
                          : 'opacity-0',
                    )}
                  />

                  {/* Line Number & Timecode */}
                  <div className="flex w-16 shrink-0 flex-col gap-0.5 pt-0.5">
                    <div className="flex items-center gap-1">
                      <span className="font-timecode text-[10px] text-muted-foreground/70">
                        {String(li + 1).padStart(2, '0')}
                      </span>
                      {line.role === 'bg' && (
                        <Badge variant="bg" className="px-1 py-0 text-[9px]">
                          bg
                        </Badge>
                      )}
                    </div>
                    <span className="font-timecode text-[10px] text-timecode/85">
                      {fmtTimeMs(line.start_ms)}
                    </span>
                  </div>

                  {/* Interactive Word Spans */}
                  <div className="min-w-0 flex-1 text-xs leading-relaxed">
                    {words.length > 0 ? (
                      <div className="flex flex-wrap gap-y-0.5">
                        {words.map((word, wi) => {
                          const wSelected = isSelected && selectedWordIdx === wi
                          const next = words.slice(wi + 1).find((nw) => !nw._parked)
                          const wEnd = word.end_ms ?? next?.start_ms ?? line.end_ms
                          const wActive =
                            !word._parked && currentMs >= word.start_ms && currentMs < wEnd
                          return (
                            <span
                              key={`${wi}-${word.start_ms}`}
                              onClick={(e) => {
                                e.stopPropagation()
                                if (e.shiftKey) {
                                  selectLineRange(li)
                                  return
                                }
                                selectWord(li, wi)
                                setCurrentMs(word.start_ms)
                              }}
                              className={cn(
                                'rounded px-0.5 whitespace-pre transition-colors',
                                word._parked
                                  ? 'bg-track-parked/20 text-track-parked line-through'
                                  : wSelected
                                    ? 'bg-track-word/25 text-white ring-1 ring-track-word/70'
                                    : wActive
                                      ? 'text-playhead'
                                      : 'text-foreground/90 hover:bg-white/8',
                              )}
                            >
                              {word.text}
                            </span>
                          )
                        })}
                      </div>
                    ) : (
                      <span className="text-foreground/85">{line.text}</span>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </ScrollArea>

      {/* Bottom Tip */}
      <div className="flex h-6 shrink-0 items-center justify-between border-t border-border bg-surface-recessed px-2.5 text-[10px] text-muted-foreground">
        <span>Shift+Click lines to range Re-sync</span>
        <span className="font-timecode">{lines.length} lines</span>
      </div>
    </div>
  )
}
