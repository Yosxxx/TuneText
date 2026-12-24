import { useMemo } from 'react'
import {
  AlertTriangle,
  Crosshair,
  Link2,
  MapPin,
  PinOff,
  Play,
  Sparkles,
  Unlink2,
} from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Separator } from '@/components/ui/separator'
import { CommitInput } from '@/components/workspace/CommitInput'
import { soundEngine, soundEngineActiveForStem } from '@/engine/audio/soundEngine'
import { commitTyping } from '@/lib/commitTyping'
import {
  detachWordBreathGap,
  getEdgeRange,
  getWordEffectiveEnd,
  glueWordToNext,
  nudgeSelection,
  parkWord,
  setEdgeTime,
  setWordText,
  unparkWordAt,
  type TimeEdge,
} from '@/lib/editOps'
import { fmtSeconds, fmtTimeMs, parseTimeMs } from '@/lib/format'
import { applyQuickFix } from '@/lib/issues'
import { setRole, setStartHere } from '@/lib/lineActions'
import { retimeLineFromText } from '@/lib/textDiff'
import { cn } from '@/lib/utils'
import { useEditorStore } from '@/store/editorStore'
import { usePlaybackStore } from '@/store/playbackStore'

const NUDGE_STEPS = [-200, -50, -10, 10, 50, 200] as const
const PAUSE_LENGTHS = [80, 150, 300] as const
const HEADING = 'text-[10px] font-semibold tracking-wider text-muted-foreground uppercase'

export function InspectorPanel() {
  const doc = useEditorStore((s) => s.doc)
  const issues = useEditorStore((s) => s.issues)
  const selectedLineIdx = useEditorStore((s) => s.selectedLineIdx)
  const selectedWordIdx = useEditorStore((s) => s.selectedWordIdx)
  const locked = useEditorStore((s) => s.locked)
  const mutateDoc = useEditorStore((s) => s.mutateDoc)
  const beginTransaction = useEditorStore((s) => s.beginTransaction)
  const previewTransaction = useEditorStore((s) => s.previewTransaction)
  const commitTransaction = useEditorStore((s) => s.commitTransaction)
  const cancelTransaction = useEditorStore((s) => s.cancelTransaction)

  const seekTo = usePlaybackStore((s) => s.seekTo)
  const setIsPlaying = usePlaybackStore((s) => s.setIsPlaying)

  const lines = doc?.lines ?? []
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

  const activeStartMs = word ? word.start_ms : (line?.start_ms ?? 0)
  const activeEndMs =
    word && line && selectedWordIdx !== null
      ? getWordEffectiveEnd(line, selectedWordIdx)
      : (line?.end_ms ?? 0)

  const selectionIssues = useMemo(() => {
    if (selectedLineIdx === null) return []
    return issues.filter((iss) => {
      if (iss.lineIdx !== selectedLineIdx) return false
      if (selectedWordIdx !== null && iss.wordIdx != null) {
        return iss.wordIdx === selectedWordIdx
      }
      return true
    })
  }, [issues, selectedLineIdx, selectedWordIdx])

  if (!line || selectedLineIdx === null) {
    return (
      <div className="flex h-full flex-col items-center justify-center bg-card px-4 text-center text-xs text-muted-foreground">
        Click a line or word to edit it here.
      </div>
    )
  }

  const isParked = Boolean(word?._parked)
  const durationMs = Math.max(0, activeEndMs - activeStartMs)
  const hasExplicitBreathGap = Boolean(word && word.end_ms != null)

  const nextPlacedWord =
    word && selectedWordIdx !== null
      ? words.slice(selectedWordIdx + 1).find((nw) => !nw._parked)
      : undefined
  const chainedBoundaryMs = nextPlacedWord?.start_ms ?? line.end_ms
  const currentBreathGapMs =
    word && word.end_ms != null ? Math.max(0, chainedBoundaryMs - word.end_ms) : 0

  const commitText = (text: string): string | null => {
    if (selectedWordIdx !== null && word) {
      if (!text.trim()) return 'A word needs some text. To remove it, edit the whole line.'
      mutateDoc((d) => setWordText(d, selectedLineIdx, selectedWordIdx, text), {
        label: 'Edit word text',
      })
      return null
    }
    mutateDoc(
      (d) => ({
        ...d,
        lines: d.lines.map((l, li) => (li === selectedLineIdx ? retimeLineFromText(l, text) : l)),
      }),
      { label: 'Edit line text' },
    )
    return null
  }

  const target = word ? selectedWordIdx : null

  const commitTime = (edge: TimeEdge, text: string): string | null => {
    const ms = parseTimeMs(text)
    if (ms === null) return 'Type a time like 0:28.5 or 28.5'
    const range = getEdgeRange(line, target, edge)
    const songEnd = usePlaybackStore.getState().durationMs
    const max = Math.min(range.max, songEnd > 0 ? Math.max(songEnd, activeEndMs) : Infinity)
    if (ms < range.min || ms > max) {
      return Number.isFinite(max)
        ? `Choose a time from ${fmtTimeMs(range.min)} to ${fmtTimeMs(max)}`
        : `Choose ${fmtTimeMs(range.min)} or later`
    }
    mutateDoc((d) => setEdgeTime(d, selectedLineIdx, target, edge, ms), {
      label: `Change ${word ? 'word' : 'line'} ${edge}`,
    })
    return null
  }

  const startScrubEdge = (edge: TimeEdge, e: React.PointerEvent<HTMLLabelElement>) => {
    if (word?._parked || locked) return
    e.preventDefault()
    commitTyping()
    const baseline = useEditorStore.getState().doc
    const baseLine = baseline?.lines[selectedLineIdx]
    if (!baseline || !baseLine) return
    const startX = e.clientX
    const baseWord = target !== null ? baseLine.words?.[target] : undefined
    const initialMs =
      edge === 'start'
        ? (baseWord ?? baseLine).start_ms
        : target !== null
          ? getWordEffectiveEnd(baseLine, target)
          : baseLine.end_ms
    beginTransaction(`Change ${word ? 'word' : 'line'} ${edge}`)

    const onMove = (ev: PointerEvent) => {
      const sensitivity = ev.ctrlKey ? 2 : 10
      const targetMs = Math.round(Math.max(0, initialMs + (ev.clientX - startX) * sensitivity))
      // Always from the start of the drag, so words that were pushed on the way come back.
      previewTransaction(() => setEdgeTime(baseline, selectedLineIdx, target, edge, targetMs))
    }

    const stop = () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onCancel)
    }
    const onUp = () => {
      stop()
      commitTransaction()
    }
    const onCancel = () => {
      stop()
      cancelTransaction()
    }

    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onCancel)
  }

  const handleNudge = (deltaMs: number) => {
    const expectedNext = Math.max(0, activeStartMs + deltaMs)
    mutateDoc((d) => nudgeSelection(d, selectedLineIdx, selectedWordIdx, deltaMs), {
      label: 'Move slightly',
      coalesceKey: `nudge:${selectedLineIdx}:${selectedWordIdx ?? 'line'}`,
    })
    seekTo(expectedNext)
  }

  const handleAudition = () => {
    const start = Math.max(0, activeStartMs)
    const end = Math.max(start + 80, activeEndMs)
    seekTo(start)
    if (soundEngineActiveForStem(usePlaybackStore.getState().stemMode)) {
      soundEngine.auditionSpan(start, end)
    } else {
      setIsPlaying(true)
    }
  }

  const handleToggleBreathGap = () => {
    if (!word || selectedWordIdx === null || word._parked) return
    if (hasExplicitBreathGap) {
      mutateDoc((d) => glueWordToNext(d, selectedLineIdx, selectedWordIdx), {
        label: 'Remove pause after word',
      })
    } else {
      mutateDoc((d) => detachWordBreathGap(d, selectedLineIdx, selectedWordIdx, 150), {
        label: 'Add pause after word',
      })
    }
  }

  const handleTogglePark = () => {
    if (!word || selectedWordIdx === null) return
    if (word._parked) {
      const targetMs = usePlaybackStore.getState().getClockMs()
      mutateDoc((d) => unparkWordAt(d, selectedLineIdx, selectedWordIdx, targetMs), {
        label: 'Place word',
      })
    } else {
      mutateDoc((d) => parkWord(d, selectedLineIdx, selectedWordIdx), {
        label: 'Unplace word',
      })
    }
  }

  return (
    <ScrollArea className="h-full w-full bg-card">
      {/* A disabled fieldset turns off every field and button in it while AI works. */}
      <fieldset
        disabled={locked}
        className={cn('flex min-w-0 flex-col gap-3 p-3', locked && 'opacity-60')}
      >
        {locked && (
          <p className="text-[11px] text-muted-foreground">
            AI is timing the lyrics. You can edit again when it is done.
          </p>
        )}
        {/* Selection Header */}
        <div className="flex items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <Badge variant={word ? (isParked ? 'parked' : 'success') : 'default'}>
              {word ? `Word ${(selectedWordIdx ?? 0) + 1}` : `Line ${selectedLineIdx + 1}`}
            </Badge>
            {line.role === 'bg' && <Badge variant="bg">Background vocal</Badge>}
            {isParked && <Badge variant="parked">Unplaced</Badge>}
          </div>
          <span className="font-timecode text-[10px] text-muted-foreground">
            {isParked || line._untimed ? 'no time yet' : fmtTimeMs(activeStartMs)}
          </span>
        </div>

        {/* Problems come first: that is why the user is here */}
        {selectionIssues.length > 0 && (
          <>
            <div className="flex flex-col gap-2">
              <div className="flex items-center gap-1.5 text-[10px] font-semibold tracking-wider text-status-warn uppercase">
                <AlertTriangle className="size-3" />
                <span>Timing problems ({selectionIssues.length})</span>
              </div>
              <div className="flex flex-col gap-1.5">
                {selectionIssues.map((issue) => (
                  <div
                    key={issue.id}
                    className="flex flex-col gap-1.5 rounded-md border border-border bg-surface-recessed p-2"
                  >
                    <span
                      className={cn(
                        'text-[11px]',
                        issue.severity === 'error' ? 'text-status-err' : 'text-foreground/90',
                      )}
                    >
                      {issue.message}
                    </span>
                    {issue.quickFixes.length > 0 && (
                      <div className="flex flex-wrap gap-1">
                        {issue.quickFixes.map((fix) => (
                          <Button
                            key={`${issue.id}-${fix.kind}`}
                            size="xs"
                            variant="secondary"
                            onClick={() =>
                              mutateDoc((d) => applyQuickFix(d, fix), {
                                label: fix.label,
                                // The line moved up, so keep it selected there.
                                ...(fix.kind === 'swap_lines'
                                  ? { selection: { selectedLineIdx: fix.otherLineIdx ?? null } }
                                  : {}),
                              })
                            }
                          >
                            <Sparkles className="size-2.5 text-playhead" />
                            {fix.label}
                          </Button>
                        ))}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
            <Separator />
          </>
        )}

        {/* Text Input (editing a line keeps its word times) */}
        <div className="flex flex-col gap-1">
          <span className={HEADING}>{word ? 'Word' : 'Line'}</span>
          <CommitInput
            key={`text:${selectedLineIdx}:${target}`}
            label={word ? 'Word' : 'Line'}
            value={word ? word.text.trim() : line.text}
            onCommit={commitText}
          />
        </div>

        {/* Times: type them, or drag the label */}
        <div className="grid grid-cols-3 gap-1.5">
          {(['start', 'end'] as const).map((edge) => (
            <div key={edge} className="flex min-w-0 flex-col gap-1">
              <label
                onPointerDown={(e) => startScrubEdge(edge, e)}
                title={
                  !word && edge === 'start'
                    ? 'Moves the line with its words. Type a time, or drag sideways (Ctrl for small steps)'
                    : 'Type a time, or drag sideways (Ctrl for small steps)'
                }
                className={cn(
                  'text-[10px] text-muted-foreground select-none',
                  !isParked && 'cursor-ew-resize hover:text-playhead',
                )}
              >
                {edge === 'start' ? 'Start' : 'End'}
              </label>
              <CommitInput
                key={`${edge}:${selectedLineIdx}:${target}`}
                label={edge === 'start' ? 'Start' : 'End'}
                disabled={isParked}
                value={
                  line._untimed ? '' : fmtTimeMs(edge === 'start' ? activeStartMs : activeEndMs)
                }
                onCommit={(text) => commitTime(edge, text)}
                className="font-timecode px-1.5 text-[11px]"
              />
            </div>
          ))}
          <div className="flex min-w-0 flex-col gap-1">
            <span className="text-[10px] text-muted-foreground">Length</span>
            <div className="font-timecode flex h-7 items-center rounded-md border border-border bg-surface-recessed px-2 text-[11px] text-foreground/85">
              {isParked || line._untimed ? '—' : fmtSeconds(durationMs)}
            </div>
          </div>
        </div>

        {/* Quick Play / Stamp Actions */}
        <div className="grid grid-cols-2 gap-1.5">
          <Button
            size="sm"
            variant="secondary"
            disabled={isParked}
            onClick={handleAudition}
          >
            <Play />
            {word ? 'Play word' : 'Play line'}
          </Button>
          <Button
            size="sm"
            variant="outline"
            onClick={() => setStartHere(selectedLineIdx, target)}
            title="Start it at the current position in the song"
          >
            <Crosshair />
            Set start here
          </Button>
        </div>

        <Separator />

        {/* Nudge Controls */}
        <div className="flex flex-col gap-1.5">
          <span className={HEADING}>Move slightly (seconds)</span>
          <div className="grid grid-cols-6 gap-1">
            {NUDGE_STEPS.map((step) => (
              <button
                key={step}
                type="button"
                disabled={isParked}
                onClick={() => handleNudge(step)}
                className="font-timecode h-6 rounded border border-border bg-surface-recessed text-[10px] font-medium text-foreground/85 transition-colors hover:border-playhead/50 hover:bg-accent hover:text-white disabled:opacity-40"
              >
                {`${step > 0 ? '+' : '−'}${Math.abs(step) / 1000}`}
              </button>
            ))}
          </div>
          <div className="flex justify-between text-[10px] text-muted-foreground">
            <span>Earlier</span>
            <span>Later</span>
          </div>
        </div>

        <Separator />

        {/* Vocal Role (Lead vs Background Ad-Lib) */}
        <div className="flex flex-col gap-1.5">
          <span className={HEADING}>This whole line is sung by</span>
          <div className="grid grid-cols-2 gap-1 rounded-md border border-border bg-surface-recessed p-0.5">
            <button
              type="button"
              onClick={() => setRole([selectedLineIdx, selectedLineIdx], null)}
              className={cn(
                'rounded px-2 py-1 text-[11px] font-medium transition-colors',
                line.role !== 'bg'
                  ? 'bg-track-lead/25 text-white ring-1 ring-track-lead/60'
                  : 'text-muted-foreground hover:text-foreground',
              )}
            >
              Main vocal
            </button>
            <button
              type="button"
              onClick={() => setRole([selectedLineIdx, selectedLineIdx], 'bg')}
              className={cn(
                'rounded px-2 py-1 text-[11px] font-medium transition-colors',
                line.role === 'bg'
                  ? 'bg-track-bg/25 text-white ring-1 ring-track-bg/60'
                  : 'text-muted-foreground hover:text-foreground',
              )}
            >
              Background vocal
            </button>
          </div>
        </div>

        {/* Breath Gap & Park Controls (Word selection) */}
        {word && selectedWordIdx !== null && (
          <div className="flex flex-col gap-2">
            <span className={HEADING}>Pause after word</span>
            <Button
              size="sm"
              variant={hasExplicitBreathGap ? 'secondary' : 'outline'}
              disabled={isParked}
              onClick={handleToggleBreathGap}
              className="w-full justify-between"
            >
              <span className="inline-flex items-center gap-1.5">
                {hasExplicitBreathGap ? (
                  <Link2 className="text-track-word" />
                ) : (
                  <Unlink2 className="text-playhead" />
                )}
                {hasExplicitBreathGap ? 'Remove pause' : 'Add pause'}
              </span>
              <span className="font-timecode text-[10px] text-muted-foreground">
                {hasExplicitBreathGap ? fmtSeconds(currentBreathGapMs) : 'None'}
              </span>
            </Button>

            {hasExplicitBreathGap && !isParked && (
              <div className="grid grid-cols-3 gap-1">
                {PAUSE_LENGTHS.map((gap) => (
                  <button
                    key={gap}
                    type="button"
                    onClick={() =>
                      mutateDoc(
                        (d) => detachWordBreathGap(d, selectedLineIdx, selectedWordIdx, gap),
                        { label: 'Change pause after word' },
                      )
                    }
                    className="font-timecode h-6 rounded border border-border bg-surface-recessed text-[10px] text-muted-foreground transition-colors hover:border-playhead/50 hover:text-foreground"
                  >
                    {fmtSeconds(gap)}
                  </button>
                ))}
              </div>
            )}

            <Button
              size="sm"
              variant={isParked ? 'secondary' : 'outline'}
              onClick={handleTogglePark}
              className="w-full justify-between"
            >
              <span className="inline-flex items-center gap-1.5">
                {isParked ? (
                  <MapPin className="text-track-word" />
                ) : (
                  <PinOff className="text-track-parked" />
                )}
                {isParked ? 'Place word here' : 'Unplace word'}
              </span>
              <span className="font-timecode text-[10px] text-muted-foreground">
                {isParked ? 'No time yet' : ''}
              </span>
            </Button>
          </div>
        )}
      </fieldset>
    </ScrollArea>
  )
}
