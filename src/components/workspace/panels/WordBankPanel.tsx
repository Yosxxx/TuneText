import { useMemo, useState } from 'react'
import { Search } from 'lucide-react'
import { Input } from '@/components/ui/input'
import { ScrollArea } from '@/components/ui/scroll-area'
import { fmtTimeMs } from '@/lib/format'
import { cn } from '@/lib/utils'
import { useUiStore } from '@/store/uiStore'

type WordFilter = 'all' | 'parked' | 'issues' | 'breath'

const FILTERS: Array<{ id: WordFilter; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'parked', label: 'Parked' },
  { id: 'issues', label: 'Issues' },
  { id: 'breath', label: 'Breath Gaps' },
]

export function WordBankPanel() {
  const activeBundle = useUiStore((s) => s.activeBundle)
  const selectedLineIdx = useUiStore((s) => s.selectedLineIdx)
  const selectedWordIdx = useUiStore((s) => s.selectedWordIdx)
  const selectWord = useUiStore((s) => s.selectWord)
  const setCurrentMs = useUiStore((s) => s.setCurrentMs)

  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<WordFilter>('all')

  const lines = activeBundle?.doc?.lines ?? []

  const grouped = useMemo(() => {
    const q = query.trim().toLowerCase()
    return lines
      .map((line, li) => {
        const words = line.words ?? []
        const matched = words
          .map((word, wi) => {
            const nextPlaced = words.slice(wi + 1).find((nw) => !nw._parked)
            const nextBound = nextPlaced?.start_ms ?? line.end_ms
            const effectiveEnd = word.end_ms ?? nextBound
            const dur = effectiveEnd - word.start_ms
            const hasBreathGap =
              word.end_ms != null && !word._parked && word.end_ms < nextBound - 15
            const hasIssue =
              Boolean(word._parked) ||
              dur < 60 ||
              (word.end_ms == null && dur > 2500)
            return { word, wi, dur, hasBreathGap, hasIssue }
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
  }, [lines, query, filter])

  const totalShown = grouped.reduce((acc, g) => acc + g.words.length, 0)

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
                    {line.role === 'bg' ? ' · bg' : ''}
                  </span>
                  <span className="font-timecode">{fmtTimeMs(line.start_ms)}</span>
                </div>

                <div className="flex flex-wrap gap-1">
                  {words.map(({ word, wi, hasBreathGap, hasIssue }) => {
                    const isSel = selectedLineIdx === li && selectedWordIdx === wi
                    return (
                      <button
                        key={`${li}-${wi}`}
                        type="button"
                        onClick={() => {
                          selectWord(li, wi)
                          setCurrentMs(word.start_ms)
                        }}
                        className={cn(
                          'inline-flex items-center gap-1.5 rounded border px-1.5 py-0.5 text-[11px] transition-colors',
                          isSel
                            ? 'border-track-word bg-track-word/25 text-white'
                            : word._parked
                              ? 'border-track-parked/45 bg-track-parked/15 text-track-parked'
                              : hasIssue
                                ? 'border-status-warn/45 bg-status-warn/10 text-foreground'
                                : hasBreathGap
                                  ? 'border-playhead/45 bg-playhead/10 text-foreground'
                                  : 'border-border bg-surface-recessed text-foreground/90 hover:border-border/90 hover:bg-accent/60',
                        )}
                      >
                        <span className="font-medium">{word.text.trim() || '␣'}</span>
                        <span className="font-timecode text-[9.5px] text-muted-foreground">
                          {fmtTimeMs(word.start_ms)}
                        </span>
                      </button>
                    )
                  })}
                </div>
              </div>
            ))}
          </div>
        )}
      </ScrollArea>

      <div className="flex h-6 shrink-0 items-center justify-between border-t border-border bg-surface-recessed px-2.5 text-[10px] text-muted-foreground">
        <span>Click chip to select &amp; seek</span>
        <span className="font-timecode">{totalShown} tokens</span>
      </div>
    </div>
  )
}
