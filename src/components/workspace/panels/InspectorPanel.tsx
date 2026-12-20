import { Crosshair, Link2, Play, Unlink2 } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Separator } from '@/components/ui/separator'
import { fmtTimeMs } from '@/lib/format'
import { cn } from '@/lib/utils'
import { useUiStore } from '@/store/uiStore'
import type { LineRole } from '@/types/lyrics'

const NUDGE_STEPS = [-200, -50, -10, 10, 50, 200] as const

export function InspectorPanel() {
  const activeBundle = useUiStore((s) => s.activeBundle)
  const selectedLineIdx = useUiStore((s) => s.selectedLineIdx)
  const selectedWordIdx = useUiStore((s) => s.selectedWordIdx)
  const currentMs = useUiStore((s) => s.currentMs)
  const updateDoc = useUiStore((s) => s.updateDoc)
  const setCurrentMs = useUiStore((s) => s.setCurrentMs)
  const setIsPlaying = useUiStore((s) => s.setIsPlaying)

  const lines = activeBundle?.doc?.lines ?? []
  const line =
    selectedLineIdx !== null && selectedLineIdx >= 0 && selectedLineIdx < lines.length
      ? lines[selectedLineIdx]
      : null
  const words = line?.words ?? []
  const word =
    line &&
    selectedWordIdx !== null &&
    selectedWordIdx >= 0 &&
    selectedWordIdx < words.length
      ? words[selectedWordIdx]
      : null

  if (!line || selectedLineIdx === null) {
    return (
      <div className="flex h-full flex-col items-center justify-center bg-card px-4 text-center text-xs text-muted-foreground">
        Select a line or word in the Timeline or Lyrics panel to inspect timing properties.
      </div>
    )
  }

  const nextPlacedWord =
    word && selectedWordIdx !== null
      ? words.slice(selectedWordIdx + 1).find((nw) => !nw._parked)
      : undefined
  const chainedEndMs = nextPlacedWord?.start_ms ?? line.end_ms
  const activeStartMs = word ? word.start_ms : line.start_ms
  const activeEndMs = word ? (word.end_ms ?? chainedEndMs) : line.end_ms
  const durationMs = Math.max(0, activeEndMs - activeStartMs)
  const hasExplicitBreathGap = Boolean(word && word.end_ms != null)

  const mutateTarget = (patch: { text?: string; start_ms?: number; end_ms?: number | null }) => {
    updateDoc((doc) => {
      const nextLines = doc.lines.map((l, li) => {
        if (li !== selectedLineIdx) return l
        if (word && selectedWordIdx !== null && l.words) {
          const nextWords = l.words.map((w, wi) => {
            if (wi !== selectedWordIdx) return w
            return {
              ...w,
              ...(patch.text !== undefined ? { text: patch.text } : {}),
              ...(patch.start_ms !== undefined ? { start_ms: Math.max(0, Math.round(patch.start_ms)) } : {}),
              ...(patch.end_ms !== undefined ? { end_ms: patch.end_ms === null ? null : Math.max(0, Math.round(patch.end_ms)) } : {}),
            }
          })
          return {
            ...l,
            words: nextWords,
            text: nextWords.map((w) => w.text).join(''),
          }
        }
        return {
          ...l,
          ...(patch.text !== undefined ? { text: patch.text } : {}),
          ...(patch.start_ms !== undefined ? { start_ms: Math.max(0, Math.round(patch.start_ms)) } : {}),
          ...(patch.end_ms !== undefined && patch.end_ms !== null
            ? { end_ms: Math.max(0, Math.round(patch.end_ms)) }
            : {}),
        }
      })
      return { ...doc, lines: nextLines }
    })
  }

  const setLineRole = (role: LineRole | null) => {
    updateDoc((doc) => ({
      ...doc,
      lines: doc.lines.map((l, li) => (li === selectedLineIdx ? { ...l, role } : l)),
    }))
  }

  const handleNudge = (deltaMs: number) => {
    if (word) {
      const nextStart = Math.max(0, word.start_ms + deltaMs)
      const nextEnd = word.end_ms != null ? Math.max(nextStart + 20, word.end_ms + deltaMs) : undefined
      mutateTarget({ start_ms: nextStart, ...(nextEnd !== undefined ? { end_ms: nextEnd } : {}) })
      setCurrentMs(nextStart)
    } else {
      const nextStart = Math.max(0, line.start_ms + deltaMs)
      const nextEnd = Math.max(nextStart + 50, line.end_ms + deltaMs)
      updateDoc((doc) => ({
        ...doc,
        lines: doc.lines.map((l, li) =>
          li === selectedLineIdx
            ? {
                ...l,
                start_ms: nextStart,
                end_ms: nextEnd,
                words: l.words?.map((w) => ({
                  ...w,
                  start_ms: Math.max(0, w.start_ms + deltaMs),
                  end_ms: w.end_ms != null ? Math.max(0, w.end_ms + deltaMs) : w.end_ms,
                })),
              }
            : l,
        ),
      }))
      setCurrentMs(nextStart)
    }
  }

  const toggleBreathGap = () => {
    if (!word) return
    if (hasExplicitBreathGap) {
      mutateTarget({ end_ms: null })
    } else {
      const detachedEnd = Math.max(word.start_ms + 80, chainedEndMs - 150)
      mutateTarget({ end_ms: Math.min(detachedEnd, chainedEndMs) })
    }
  }

  return (
    <ScrollArea className="h-full w-full bg-card">
      <div className="flex flex-col gap-3 p-3">
        {/* Selection Header */}
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <Badge variant={word ? 'success' : 'default'}>
              {word ? `Word ${(selectedWordIdx ?? 0) + 1}` : `Line ${selectedLineIdx + 1}`}
            </Badge>
            {line.role === 'bg' && <Badge variant="bg">Ad-Lib / BG</Badge>}
          </div>
          <span className="font-timecode text-[10px] text-muted-foreground">
            {fmtTimeMs(activeStartMs)}
          </span>
        </div>

        {/* Text Input */}
        <div className="flex flex-col gap-1">
          <label className="text-[10px] font-semibold tracking-wider text-muted-foreground uppercase">
            {word ? 'Word Token' : 'Line Text'}
          </label>
          <Input
            value={word ? word.text : line.text}
            onChange={(e) => mutateTarget({ text: e.target.value })}
          />
        </div>

        {/* Timing Fields */}
        <div className="grid grid-cols-3 gap-1.5">
          <div className="flex flex-col gap-1">
            <label className="text-[10px] text-muted-foreground">Start (ms)</label>
            <Input
              type="number"
              step={10}
              value={activeStartMs}
              onChange={(e) => mutateTarget({ start_ms: Number(e.target.value) })}
              className="font-timecode px-1.5 text-[11px]"
            />
          </div>
          <div className="flex flex-col gap-1">
            <label className="text-[10px] text-muted-foreground">
              End (ms){word && !hasExplicitBreathGap ? '*' : ''}
            </label>
            <Input
              type="number"
              step={10}
              value={activeEndMs}
              onChange={(e) => mutateTarget({ end_ms: Number(e.target.value) })}
              className="font-timecode px-1.5 text-[11px]"
            />
          </div>
          <div className="flex flex-col gap-1">
            <label className="text-[10px] text-muted-foreground">Duration</label>
            <div className="font-timecode flex h-7 items-center rounded-md border border-border bg-surface-recessed px-2 text-[11px] text-foreground/85">
              {durationMs} ms
            </div>
          </div>
        </div>

        {/* Quick Play / Stamp Actions */}
        <div className="grid grid-cols-2 gap-1.5">
          <Button
            size="sm"
            variant="secondary"
            onClick={() => {
              setCurrentMs(activeStartMs)
              setIsPlaying(true)
            }}
          >
            <Play />
            Audition
          </Button>
          <Button
            size="sm"
            variant="outline"
            onClick={() => mutateTarget({ start_ms: currentMs })}
            title="Stamp selection start to current playhead"
          >
            <Crosshair />
            Stamp Start
          </Button>
        </div>

        <Separator />

        {/* Nudge Controls */}
        <div className="flex flex-col gap-1.5">
          <div className="flex items-center justify-between text-[10px] font-semibold tracking-wider text-muted-foreground uppercase">
            <span>Precision Nudge (ms)</span>
          </div>
          <div className="grid grid-cols-6 gap-1">
            {NUDGE_STEPS.map((step) => (
              <button
                key={step}
                type="button"
                onClick={() => handleNudge(step)}
                className="font-timecode h-6 rounded border border-border bg-surface-recessed text-[10px] font-medium text-foreground/85 transition-colors hover:border-playhead/50 hover:bg-accent hover:text-white"
              >
                {step > 0 ? `+${step}` : step}
              </button>
            ))}
          </div>
        </div>

        <Separator />

        {/* Vocal Role (Lead vs Background Ad-Lib) */}
        <div className="flex flex-col gap-1.5">
          <span className="text-[10px] font-semibold tracking-wider text-muted-foreground uppercase">
            Line Role (Sub-Lane)
          </span>
          <div className="grid grid-cols-2 gap-1 rounded-md border border-border bg-surface-recessed p-0.5">
            <button
              type="button"
              onClick={() => setLineRole(null)}
              className={cn(
                'rounded px-2 py-1 text-[11px] font-medium transition-colors',
                line.role !== 'bg'
                  ? 'bg-track-lead/25 text-white ring-1 ring-track-lead/60'
                  : 'text-muted-foreground hover:text-foreground',
              )}
            >
              Lead Vocal
            </button>
            <button
              type="button"
              onClick={() => setLineRole('bg')}
              className={cn(
                'rounded px-2 py-1 text-[11px] font-medium transition-colors',
                line.role === 'bg'
                  ? 'bg-track-bg/25 text-white ring-1 ring-track-bg/60'
                  : 'text-muted-foreground hover:text-foreground',
              )}
            >
              Background / Ad-lib
            </button>
          </div>
        </div>

        {/* Breath Gap Control (Word selection) */}
        {word && (
          <div className="flex flex-col gap-1.5">
            <span className="text-[10px] font-semibold tracking-wider text-muted-foreground uppercase">
              Intra-Line Breath Gap
            </span>
            <Button
              size="sm"
              variant={hasExplicitBreathGap ? 'secondary' : 'outline'}
              onClick={toggleBreathGap}
              className="w-full justify-between"
            >
              <span className="inline-flex items-center gap-1.5">
                {hasExplicitBreathGap ? (
                  <Link2 className="text-track-word" />
                ) : (
                  <Unlink2 className="text-playhead" />
                )}
                {hasExplicitBreathGap ? 'Glue to Next Word' : 'Detach Breath Gap'}
              </span>
              <span className="font-timecode text-[10px] text-muted-foreground">
                {hasExplicitBreathGap ? 'Detached' : 'Chained'}
              </span>
            </Button>
          </div>
        )}
      </div>
    </ScrollArea>
  )
}
