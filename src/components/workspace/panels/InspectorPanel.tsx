import { useEffect, useMemo, useRef, useState } from 'react'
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
import { Input } from '@/components/ui/input'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Separator } from '@/components/ui/separator'
import { soundEngine, soundEngineActiveForStem } from '@/engine/audio/soundEngine'
import {
  detachWordBreathGap,
  getWordEffectiveEnd,
  glueWordToNext,
  moveLine,
  nudgeSelection,
  parkWord,
  setLineRole,
  tapStampWord,
  trimLineEdge,
  trimWordLeft,
  trimWordRightBreathGap,
  trimWordRightChained,
  unparkWordAt,
} from '@/lib/editOps'
import { fmtTimeMs } from '@/lib/format'
import { applyQuickFix } from '@/lib/issues'
import { retimeLineFromText } from '@/lib/textDiff'
import { cn } from '@/lib/utils'
import { useEditorStore } from '@/store/editorStore'
import { usePlaybackStore } from '@/store/playbackStore'
import type { LineRole } from '@/types/lyrics'

const NUDGE_STEPS = [-200, -50, -10, 10, 50, 200] as const

export function InspectorPanel() {
  const doc = useEditorStore((s) => s.doc)
  const issues = useEditorStore((s) => s.issues)
  const selectedLineIdx = useEditorStore((s) => s.selectedLineIdx)
  const selectedWordIdx = useEditorStore((s) => s.selectedWordIdx)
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

  const [startDraft, setStartDraft] = useState(String(activeStartMs))
  const [endDraft, setEndDraft] = useState(String(activeEndMs))
  const startFocusedRef = useRef(false)
  const endFocusedRef = useRef(false)

  useEffect(() => {
    if (!startFocusedRef.current) {
      setStartDraft(String(activeStartMs))
    }
  }, [activeStartMs, selectedLineIdx, selectedWordIdx])

  useEffect(() => {
    if (!endFocusedRef.current) {
      setEndDraft(String(activeEndMs))
    }
  }, [activeEndMs, selectedLineIdx, selectedWordIdx])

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
        Select a line or word in the Timeline or Lyrics panel to inspect timing properties.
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

  const handleTextChange = (nextText: string) => {
    if (word && selectedWordIdx !== null) {
      mutateDoc(
        (d) => {
          const targetLine = d.lines[selectedLineIdx]
          if (!targetLine?.words?.[selectedWordIdx]) return d
          const nextWords = targetLine.words.map((w, wi) =>
            wi === selectedWordIdx ? { ...w, text: nextText } : w,
          )
          return {
            ...d,
            lines: d.lines.map((l, li) =>
              li === selectedLineIdx
                ? { ...l, words: nextWords, text: nextWords.map((w) => w.text).join('') }
                : l,
            ),
          }
        },
        {
          label: 'Edit word text',
          coalesceKey: `word-text:${selectedLineIdx}:${selectedWordIdx}`,
        },
      )
      return
    }

    mutateDoc(
      (d) => ({
        ...d,
        lines: d.lines.map((l, li) =>
          li === selectedLineIdx ? retimeLineFromText(l, nextText) : l,
        ),
      }),
      {
        label: 'Edit line text',
        coalesceKey: `line-text:${selectedLineIdx}`,
      },
    )
  }

  const applyStartMs = (rawValue: string) => {
    setStartDraft(rawValue)
    if (rawValue.trim() === '') return
    const v = Number(rawValue)
    if (!Number.isFinite(v)) return
    const safeMs = Math.round(Math.max(0, v))

    if (word && selectedWordIdx !== null) {
      if (word._parked) return
      mutateDoc((d) => trimWordLeft(d, selectedLineIdx, selectedWordIdx, safeMs), {
        label: 'Adjust word start',
        coalesceKey: `word-start:${selectedLineIdx}:${selectedWordIdx}`,
      })
    } else {
      mutateDoc((d) => trimLineEdge(d, selectedLineIdx, 'start', safeMs), {
        label: 'Adjust line start',
        coalesceKey: `line-start:${selectedLineIdx}`,
      })
    }
  }

  const applyEndMs = (rawValue: string) => {
    setEndDraft(rawValue)
    if (rawValue.trim() === '') return
    const v = Number(rawValue)
    if (!Number.isFinite(v)) return
    const safeMs = Math.round(Math.max(0, v))

    if (word && selectedWordIdx !== null) {
      if (word._parked) return
      mutateDoc(
        (d) =>
          hasExplicitBreathGap
            ? trimWordRightBreathGap(d, selectedLineIdx, selectedWordIdx, safeMs)
            : trimWordRightChained(d, selectedLineIdx, selectedWordIdx, safeMs),
        {
          label: 'Adjust word end',
          coalesceKey: `word-end:${selectedLineIdx}:${selectedWordIdx}`,
        },
      )
    } else {
      mutateDoc((d) => trimLineEdge(d, selectedLineIdx, 'end', safeMs), {
        label: 'Adjust line end',
        coalesceKey: `line-end:${selectedLineIdx}`,
      })
    }
  }

  const startScrubEdge = (edge: 'start' | 'end', e: React.PointerEvent<HTMLLabelElement>) => {
    if (word?._parked) return
    e.preventDefault()
    const startX = e.clientX
    const initialMs = edge === 'start' ? activeStartMs : activeEndMs
    beginTransaction(
      word
        ? `Scrub word ${edge}`
        : `Scrub line ${edge}`,
    )

    const onMove = (ev: PointerEvent) => {
      const sensitivity = ev.ctrlKey ? 2 : 10
      const targetMs = Math.round(Math.max(0, initialMs + (ev.clientX - startX) * sensitivity))
      previewTransaction((d) => {
        if (word && selectedWordIdx !== null) {
          if (edge === 'start') {
            return trimWordLeft(d, selectedLineIdx, selectedWordIdx, targetMs)
          }
          return hasExplicitBreathGap
            ? trimWordRightBreathGap(d, selectedLineIdx, selectedWordIdx, targetMs)
            : trimWordRightChained(d, selectedLineIdx, selectedWordIdx, targetMs)
        }
        return trimLineEdge(d, selectedLineIdx, edge, targetMs)
      })
    }

    const onUp = () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onCancel)
      commitTransaction()
    }

    const onCancel = () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onCancel)
      cancelTransaction()
    }

    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onCancel)
  }

  const handleRoleChange = (role: LineRole | null) => {
    mutateDoc((d) => setLineRole(d, selectedLineIdx, role), {
      label: role === 'bg' ? 'Mark line as Ad-lib' : 'Mark line as Lead',
    })
  }

  const handleNudge = (deltaMs: number) => {
    const expectedNext = Math.max(0, activeStartMs + deltaMs)
    mutateDoc((d) => nudgeSelection(d, selectedLineIdx, selectedWordIdx, deltaMs), {
      label: `Nudge ${deltaMs > 0 ? `+${deltaMs}` : deltaMs}ms`,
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

  const handleStampStart = () => {
    const targetMs = usePlaybackStore.getState().heardMs()
    if (word && selectedWordIdx !== null) {
      mutateDoc((d) => tapStampWord(d, selectedLineIdx, selectedWordIdx, targetMs).doc, {
        label: 'Stamp word start',
      })
    } else {
      const delta = targetMs - line.start_ms
      mutateDoc((d) => moveLine(d, selectedLineIdx, delta, false), {
        label: 'Stamp line start',
      })
    }
  }

  const handleToggleBreathGap = () => {
    if (!word || selectedWordIdx === null || word._parked) return
    if (hasExplicitBreathGap) {
      mutateDoc((d) => glueWordToNext(d, selectedLineIdx, selectedWordIdx), {
        label: 'Glue word to next',
      })
    } else {
      mutateDoc((d) => detachWordBreathGap(d, selectedLineIdx, selectedWordIdx, 150), {
        label: 'Detach breath gap',
      })
    }
  }

  const handleTogglePark = () => {
    if (!word || selectedWordIdx === null) return
    if (word._parked) {
      const targetMs = usePlaybackStore.getState().getClockMs()
      mutateDoc((d) => unparkWordAt(d, selectedLineIdx, selectedWordIdx, targetMs), {
        label: 'Unpark word at playhead',
      })
    } else {
      mutateDoc((d) => parkWord(d, selectedLineIdx, selectedWordIdx), {
        label: 'Park word',
      })
    }
  }

  return (
    <ScrollArea className="h-full w-full bg-card">
      <div className="flex flex-col gap-3 p-3">
        {/* Selection Header */}
        <div className="flex items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <Badge variant={word ? (isParked ? 'parked' : 'success') : 'default'}>
              {word ? `Word ${(selectedWordIdx ?? 0) + 1}` : `Line ${selectedLineIdx + 1}`}
            </Badge>
            {line.role === 'bg' && <Badge variant="bg">Ad-Lib / BG</Badge>}
            {isParked && <Badge variant="parked">Parked</Badge>}
          </div>
          <span className="font-timecode text-[10px] text-muted-foreground">
            {isParked ? 'unplaced' : fmtTimeMs(activeStartMs)}
          </span>
        </div>

        {/* Text Input (LCS smart re-timing on lines) */}
        <div className="flex flex-col gap-1">
          <div className="flex items-center justify-between">
            <label className="text-[10px] font-semibold tracking-wider text-muted-foreground uppercase">
              {word ? 'Word Token' : 'Line Text (LCS Smart Edit)'}
            </label>
          </div>
          <Input
            value={word ? word.text : line.text}
            onChange={(e) => handleTextChange(e.target.value)}
          />
        </div>

        {/* Scrubbable & Guarded Timing Fields */}
        <div className="grid grid-cols-3 gap-1.5">
          <div className="flex flex-col gap-1">
            <label
              onPointerDown={(e) => startScrubEdge('start', e)}
              title="Drag horizontally to scrub start (hold Ctrl for fine)"
              className={cn(
                'text-[10px] text-muted-foreground select-none',
                !isParked && 'cursor-ew-resize hover:text-playhead',
              )}
            >
              Start (ms)
            </label>
            <Input
              type="number"
              min={0}
              step={10}
              disabled={isParked}
              value={startDraft}
              onFocus={() => {
                startFocusedRef.current = true
              }}
              onBlur={() => {
                startFocusedRef.current = false
                setStartDraft(String(activeStartMs))
              }}
              onChange={(e) => applyStartMs(e.target.value)}
              className="font-timecode px-1.5 text-[11px]"
            />
          </div>
          <div className="flex flex-col gap-1">
            <label
              onPointerDown={(e) => startScrubEdge('end', e)}
              title="Drag horizontally to scrub end (hold Ctrl for fine)"
              className={cn(
                'text-[10px] text-muted-foreground select-none',
                !isParked && 'cursor-ew-resize hover:text-playhead',
              )}
            >
              End (ms){word && !hasExplicitBreathGap ? '*' : ''}
            </label>
            <Input
              type="number"
              min={0}
              step={10}
              disabled={isParked}
              value={endDraft}
              onFocus={() => {
                endFocusedRef.current = true
              }}
              onBlur={() => {
                endFocusedRef.current = false
                setEndDraft(String(activeEndMs))
              }}
              onChange={(e) => applyEndMs(e.target.value)}
              className="font-timecode px-1.5 text-[11px]"
            />
          </div>
          <div className="flex flex-col gap-1">
            <label className="text-[10px] text-muted-foreground">Duration</label>
            <div className="font-timecode flex h-7 items-center rounded-md border border-border bg-surface-recessed px-2 text-[11px] text-foreground/85">
              {isParked ? '—' : `${durationMs} ms`}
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
            Audition
          </Button>
          <Button
            size="sm"
            variant="outline"
            onClick={handleStampStart}
            title="Stamp selection start to current playhead (compensated for audio delay)"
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
                disabled={isParked}
                onClick={() => handleNudge(step)}
                className="font-timecode h-6 rounded border border-border bg-surface-recessed text-[10px] font-medium text-foreground/85 transition-colors hover:border-playhead/50 hover:bg-accent hover:text-white disabled:opacity-40"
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
              onClick={() => handleRoleChange(null)}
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
              onClick={() => handleRoleChange('bg')}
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

        {/* Breath Gap & Park Controls (Word selection) */}
        {word && selectedWordIdx !== null && (
          <div className="flex flex-col gap-2">
            <span className="text-[10px] font-semibold tracking-wider text-muted-foreground uppercase">
              Intra-Line Breath Gap &amp; Parking
            </span>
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
                {hasExplicitBreathGap ? 'Glue to Next Word' : 'Detach Breath Gap'}
              </span>
              <span className="font-timecode text-[10px] text-muted-foreground">
                {hasExplicitBreathGap ? `${currentBreathGapMs} ms gap` : 'Chained'}
              </span>
            </Button>

            {hasExplicitBreathGap && !isParked && (
              <div className="grid grid-cols-3 gap-1">
                {[80, 150, 300].map((gap) => (
                  <button
                    key={gap}
                    type="button"
                    onClick={() =>
                      mutateDoc(
                        (d) => detachWordBreathGap(d, selectedLineIdx, selectedWordIdx, gap),
                        { label: `Set ${gap}ms breath gap` },
                      )
                    }
                    className="font-timecode h-6 rounded border border-border bg-surface-recessed text-[10px] text-muted-foreground transition-colors hover:border-playhead/50 hover:text-foreground"
                  >
                    -{gap}ms gap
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
                {isParked ? 'Place Word at Playhead' : 'Park Word'}
              </span>
              <span className="font-timecode text-[10px] text-muted-foreground">
                {isParked ? 'Parked' : 'Placed'}
              </span>
            </Button>
          </div>
        )}

        {/* 1-Click Issue Quick Fixes */}
        {selectionIssues.length > 0 && (
          <>
            <Separator />
            <div className="flex flex-col gap-2">
              <div className="flex items-center gap-1.5 text-[10px] font-semibold tracking-wider text-status-warn uppercase">
                <AlertTriangle className="size-3" />
                <span>Timing Issues ({selectionIssues.length})</span>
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
          </>
        )}
      </div>
    </ScrollArea>
  )
}
