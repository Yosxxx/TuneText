import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ArrowLeft, ArrowRight, MapPin, PinOff, Search } from 'lucide-react'
import { Input } from '@/components/ui/input'
import { ScrollArea } from '@/components/ui/scroll-area'
import { soundEngine } from '@/engine/audio/soundEngine'
import {
  getWordEffectiveEnd,
  parkWord,
  reorderWordInLine,
  unparkWordAt,
} from '@/lib/editOps'
import { fmtTimeMs } from '@/lib/format'
import { cn } from '@/lib/utils'
import { useEditorStore } from '@/store/editorStore'
import { usePlaybackStore } from '@/store/playbackStore'
import { useUiStore } from '@/store/uiStore'
import type { Line } from '@/types/lyrics'

type WordFilter = 'all' | 'parked' | 'active' | 'selected' | 'issues' | 'breath'

const FILTERS: Array<{ id: WordFilter; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'parked', label: 'Parked' },
  { id: 'active', label: 'Active line' },
  { id: 'selected', label: 'Selected' },
  { id: 'issues', label: 'Issues' },
  { id: 'breath', label: 'Breath' },
]

function findPlayingLineIdx(lines: Line[], ms: number): number | null {
  for (let i = 0; i < lines.length; i++) {
    if (ms >= lines[i].start_ms && ms <= lines[i].end_ms) {
      return i
    }
  }
  return null
}

export function WordBankPanel() {
  const doc = useEditorStore((s) => s.doc)
  const issues = useEditorStore((s) => s.issues)
  const selectedLineIdx = useEditorStore((s) => s.selectedLineIdx)
  const selectedWordIdx = useEditorStore((s) => s.selectedWordIdx)
  const selectWord = useEditorStore((s) => s.selectWord)
  const mutateDoc = useEditorStore((s) => s.mutateDoc)

  const seekTo = usePlaybackStore((s) => s.seekTo)
  const openContextMenu = useUiStore((s) => s.openContextMenu)

  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<WordFilter>('all')

  const lines = doc?.lines ?? []

  const [activeLineIdx, setActiveLineIdx] = useState<number | null>(() =>
    findPlayingLineIdx(lines, usePlaybackStore.getState().getClockMs()),
  )
  const linesRef = useRef(lines)
  linesRef.current = lines
  const activeLineRef = useRef(activeLineIdx)
  activeLineRef.current = activeLineIdx

  const syncActiveLine = useCallback((ms: number) => {
    const next = findPlayingLineIdx(linesRef.current, ms)
    if (next !== activeLineRef.current) {
      activeLineRef.current = next
      setActiveLineIdx(next)
    }
  }, [])

  useEffect(() => {
    syncActiveLine(usePlaybackStore.getState().getClockMs())
    return usePlaybackStore.getState().subscribeClock(syncActiveLine)
  }, [syncActiveLine])

  useEffect(() => {
    syncActiveLine(usePlaybackStore.getState().getClockMs())
  }, [lines, syncActiveLine])

  const issueKeys = useMemo(() => {
    const set = new Set<string>()
    for (const iss of issues) {
      if (iss.wordIdx != null) {
        set.add(`${iss.lineIdx}:${iss.wordIdx}`)
      }
    }
    return set
  }, [issues])

  const grouped = useMemo(() => {
    const q = query.trim().toLowerCase()
    return lines
      .map((line, li) => {
        if (filter === 'active' && li !== activeLineIdx) {
          return { li, line, words: [] }
        }
        if (filter === 'selected' && li !== selectedLineIdx) {
          return { li, line, words: [] }
        }

        const words = line.words ?? []
        const matched = words
          .map((word, wi) => {
            const nextPlaced = words.slice(wi + 1).find((nw) => !nw._parked)
            const nextBound = nextPlaced?.start_ms ?? line.end_ms
            const effectiveEnd = getWordEffectiveEnd(line, wi)
            const dur = effectiveEnd - word.start_ms
            const hasBreathGap =
              word.end_ms != null && !word._parked && word.end_ms < nextBound - 15
            const hasIssue =
              issueKeys.has(`${li}:${wi}`) ||
              Boolean(word._parked) ||
              dur < 60 ||
              (word.end_ms == null && dur > 2500)
            return { word, wi, effectiveEnd, hasBreathGap, hasIssue, totalWords: words.length }
          })
          .filter((entry) => {
            if (q && !entry.word.text.toLowerCase().includes(q)) return false
            if (filter === 'parked') return Boolean(entry.word._parked)
            if (filter === 'issues') return entry.hasIssue
            if (filter === 'breath') return entry.hasBreathGap
            return true
          })
        return { li, line, words: matched }
      })
      .filter((g) => g.words.length > 0)
  }, [lines, query, filter, activeLineIdx, selectedLineIdx, issueKeys])

  const totalShown = grouped.reduce((acc, g) => acc + g.words.length, 0)

  const handleReorder = (li: number, fromWi: number, toWi: number) => {
    mutateDoc((d) => reorderWordInLine(d, li, fromWi, toWi), {
      label: 'Reorder word',
      selection: {
        selectedLineIdx: li,
        selectedWordIdx: toWi,
        rangeAnchorIdx: li,
        rangeEndIdx: null,
      },
    })
  }

  const handleTogglePark = (li: number, wi: number, isParked: boolean) => {
    if (isParked) {
      const targetMs = usePlaybackStore.getState().getClockMs()
      mutateDoc((d) => unparkWordAt(d, li, wi, targetMs), {
        label: 'Unpark word at playhead',
        selection: {
          selectedLineIdx: li,
          selectedWordIdx: wi,
          rangeAnchorIdx: li,
          rangeEndIdx: null,
        },
      })
    } else {
      mutateDoc((d) => parkWord(d, li, wi), {
        label: 'Park word',
        selection: {
          selectedLineIdx: li,
          selectedWordIdx: wi,
          rangeAnchorIdx: li,
          rangeEndIdx: null,
        },
      })
    }
  }

  return (
    <div className="flex h-full w-full flex-col overflow-hidden bg-card">
      {/* Search + Filter Chips */}
      <div className="flex shrink-0 flex-col gap-2 border-b border-border bg-surface-recessed p-2">
        <div className="relative">
          <Search className="pointer-events-none absolute top-1/2 left-2 size-3 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search word tokens…"
            className="h-6 pl-7 text-[11px]"
          />
        </div>
        <div className="flex flex-wrap items-center gap-1">
          {FILTERS.map((f) => {
            const active = filter === f.id
            return (
              <button
                key={f.id}
                type="button"
                onClick={() => setFilter(f.id)}
                className={cn(
                  'rounded border px-2 py-0.5 text-[10px] font-medium transition-colors',
                  active
                    ? 'border-playhead/50 bg-playhead/15 text-playhead'
                    : 'border-border bg-card text-muted-foreground hover:text-foreground',
                )}
              >
                {f.label}
              </button>
            )
          })}
        </div>
      </div>

      {/* Grouped Word Chips */}
      <ScrollArea className="flex-1">
        {grouped.length === 0 ? (
          <div className="flex flex-col items-center justify-center px-4 py-12 text-center text-xs text-muted-foreground">
            <span>No words match the active filter.</span>
          </div>
        ) : (
          <div className="divide-y divide-border-subtle">
            {grouped.map(({ li, line, words }) => (
              <div key={li} className="flex flex-col gap-1.5 px-2.5 py-2">
                <div className="flex items-center justify-between text-[10px] text-muted-foreground">
                  <span className="font-timecode">
                    Line {String(li + 1).padStart(2, '0')}
                    {line.role === 'bg' ? ' · BG' : ''}
                  </span>
                  <span className="font-timecode">{fmtTimeMs(line.start_ms)}</span>
                </div>

                <div className="flex flex-wrap gap-1">
                  {words.map(({ word, wi, effectiveEnd, hasBreathGap, hasIssue, totalWords }) => {
                    const isSel = selectedLineIdx === li && selectedWordIdx === wi
                    const isParked = Boolean(word._parked)
                    return (
                      <div
                        key={`${li}-${wi}`}
                        draggable
                        onDragStart={(e) => {
                          e.dataTransfer.setData(
                            'application/x-tunetext-word',
                            JSON.stringify({ lineIdx: li, wordIdx: wi }),
                          )
                          e.dataTransfer.effectAllowed = 'move'
                        }}
                        onContextMenu={(e) => {
                          e.preventDefault()
                          selectWord(li, wi)
                          openContextMenu({
                            kind: 'word',
                            x: e.clientX,
                            y: e.clientY,
                            lineIdx: li,
                            wordIdx: wi,
                            timeMs: word.start_ms,
                          })
                        }}
                        className={cn(
                          'group inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[11px] transition-colors',
                          isSel
                            ? 'border-track-word bg-track-word/25 text-white'
                            : isParked
                              ? 'border-track-parked/45 bg-track-parked/15 text-track-parked'
                              : hasIssue
                                ? 'border-status-warn/45 bg-status-warn/10 text-foreground'
                                : hasBreathGap
                                  ? 'border-playhead/45 bg-playhead/10 text-foreground'
                                  : 'border-border bg-surface-recessed text-foreground/90 hover:border-border/90 hover:bg-accent/60',
                        )}
                      >
                        <button
                          type="button"
                          onClick={() => {
                            selectWord(li, wi)
                            if (!isParked) {
                              seekTo(word.start_ms)
                            }
                          }}
                          onDoubleClick={() => {
                            if (!isParked) {
                              soundEngine.auditionSpan(
                                word.start_ms,
                                Math.max(word.start_ms + 80, effectiveEnd),
                              )
                            }
                          }}
                          title="Click to select & seek · Double-click to audition · Drag onto Timeline"
                          className="inline-flex cursor-grab items-center gap-1.5 active:cursor-grabbing"
                        >
                          <span className={cn('font-medium', isParked && 'line-through')}>
                            {word.text.trim() || '␣'}
                          </span>
                          <span className="font-timecode text-[9.5px] text-muted-foreground">
                            {isParked ? 'parked' : fmtTimeMs(word.start_ms)}
                          </span>
                        </button>

                        {/* Inline Reorder & Park/Unpark Actions */}
                        <span
                          className={cn(
                            'ml-0.5 items-center gap-0.5 border-l border-border/70 pl-1',
                            isSel ? 'inline-flex' : 'hidden group-hover:inline-flex',
                          )}
                        >
                          <button
                            type="button"
                            disabled={wi <= 0}
                            onClick={(e) => {
                              e.stopPropagation()
                              handleReorder(li, wi, wi - 1)
                            }}
                            title="Move word earlier in line"
                            className="rounded p-0.5 text-muted-foreground hover:bg-secondary hover:text-foreground disabled:opacity-30"
                          >
                            <ArrowLeft className="size-2.5" />
                          </button>
                          <button
                            type="button"
                            disabled={wi >= totalWords - 1}
                            onClick={(e) => {
                              e.stopPropagation()
                              handleReorder(li, wi, wi + 1)
                            }}
                            title="Move word later in line"
                            className="rounded p-0.5 text-muted-foreground hover:bg-secondary hover:text-foreground disabled:opacity-30"
                          >
                            <ArrowRight className="size-2.5" />
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation()
                              handleTogglePark(li, wi, isParked)
                            }}
                            title={isParked ? 'Unpark word at playhead' : 'Park word'}
                            className={cn(
                              'rounded p-0.5 transition-colors hover:bg-secondary',
                              isParked
                                ? 'text-track-word hover:text-track-word'
                                : 'text-track-parked hover:text-track-parked',
                            )}
                          >
                            {isParked ? (
                              <MapPin className="size-2.5" />
                            ) : (
                              <PinOff className="size-2.5" />
                            )}
                          </button>
                        </span>
                      </div>
                    )
                  })}
                </div>
              </div>
            ))}
          </div>
        )}
      </ScrollArea>

      <div className="flex h-6 shrink-0 items-center justify-between border-t border-border bg-surface-recessed px-2.5 text-[10px] text-muted-foreground">
        <span>Click seek · Dbl-click audition · Drag to Timeline</span>
        <span className="font-timecode">{totalShown} tokens</span>
      </div>
    </div>
  )
}
