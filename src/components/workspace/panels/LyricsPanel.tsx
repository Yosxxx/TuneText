import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  FileUp,
  Pencil,
  Plus,
  RefreshCw,
  X,
} from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { ScrollArea } from '@/components/ui/scroll-area'
import { useVisibleRows } from '@/components/workspace/useVisibleRows'
import { addLine, getWordEffectiveEnd } from '@/lib/editOps'
import { fmtTimeMs } from '@/lib/format'
import type { TimingIssue } from '@/lib/issues'
import { showEditPanel } from '@/lib/editPanel'
import { isTimed } from '@/lib/steps'
import { retimeLineFromText } from '@/lib/textDiff'
import { cn } from '@/lib/utils'
import { useEditorStore } from '@/store/editorStore'
import { usePlaybackStore } from '@/store/playbackStore'
import { createEmptyDocForProject, useProjectStore } from '@/store/projectStore'
import { useUiStore } from '@/store/uiStore'
import type { Line } from '@/types/lyrics'

interface PlayingHighlight {
  lineIdx: number | null
  bgLineIdx: number | null
  wordIdx: number | null
  bgWordIdx: number | null
}

function findActiveWordInLine(line: Line, ms: number): number | null {
  const words = line.words ?? []
  for (let wi = 0; wi < words.length; wi++) {
    const w = words[wi]
    if (w._parked) continue
    const wEnd = getWordEffectiveEnd(line, wi)
    if (ms >= w.start_ms && ms < wEnd) {
      return wi
    }
  }
  return null
}

function computePlayingHighlight(lines: Line[], ms: number): PlayingHighlight {
  let lineIdx: number | null = null
  let bgLineIdx: number | null = null
  let wordIdx: number | null = null
  let bgWordIdx: number | null = null

  for (let li = 0; li < lines.length; li++) {
    const line = lines[li]
    if (ms >= line.start_ms && ms <= line.end_ms) {
      if (line.role === 'bg') {
        if (bgLineIdx === null) {
          bgLineIdx = li
          bgWordIdx = findActiveWordInLine(line, ms)
        }
      } else if (lineIdx === null) {
        lineIdx = li
        wordIdx = findActiveWordInLine(line, ms)
      }
    }
  }
  return { lineIdx, bgLineIdx, wordIdx, bgWordIdx }
}

export function LyricsPanel() {
  const activeProject = useProjectStore((s) => s.activeProject)
  const doc = useEditorStore((s) => s.doc)
  const issues = useEditorStore((s) => s.issues)
  const selectedLineIdx = useEditorStore((s) => s.selectedLineIdx)
  const selectedWordIdx = useEditorStore((s) => s.selectedWordIdx)
  const rangeAnchorIdx = useEditorStore((s) => s.rangeAnchorIdx)
  const rangeEndIdx = useEditorStore((s) => s.rangeEndIdx)

  const selectLine = useEditorStore((s) => s.selectLine)
  const selectWord = useEditorStore((s) => s.selectWord)
  const selectLineRange = useEditorStore((s) => s.selectLineRange)
  const clearLineRange = useEditorStore((s) => s.clearLineRange)
  const mutateDoc = useEditorStore((s) => s.mutateDoc)
  const jumpToIssue = useEditorStore((s) => s.jumpToIssue)

  const seekTo = usePlaybackStore((s) => s.seekTo)

  const openContextMenu = useUiStore((s) => s.openContextMenu)
  const setAddLyricsOpen = useUiStore((s) => s.setAddLyricsOpen)
  const openResyncDialog = useUiStore((s) => s.openResyncDialog)

  const lines = doc?.lines ?? []
  const locked = useEditorStore((s) => s.locked)
  const timed = isTimed(doc, activeProject?.synced ?? false)

  const [playing, setPlaying] = useState<PlayingHighlight>(() =>
    computePlayingHighlight(lines, usePlaybackStore.getState().getClockMs()),
  )
  const [editingLineIdx, setEditingLineIdx] = useState<number | null>(null)
  const [draftText, setDraftText] = useState('')

  const linesRef = useRef(lines)
  linesRef.current = lines
  const playingRef = useRef(playing)
  playingRef.current = playing

  const syncToClock = useCallback((ms: number) => {
    const next = computePlayingHighlight(linesRef.current, ms)
    const prev = playingRef.current
    if (
      next.lineIdx !== prev.lineIdx ||
      next.bgLineIdx !== prev.bgLineIdx ||
      next.wordIdx !== prev.wordIdx ||
      next.bgWordIdx !== prev.bgWordIdx
    ) {
      playingRef.current = next
      setPlaying(next)
    }
  }, [])

  // Subscribe to imperative clock; updates React ONLY when active line or active word changes
  useEffect(() => {
    syncToClock(usePlaybackStore.getState().getClockMs())
    return usePlaybackStore.getState().subscribeClock(syncToClock)
  }, [syncToClock])

  useEffect(() => {
    syncToClock(usePlaybackStore.getState().getClockMs())
  }, [lines, syncToClock])

  // Long lyrics have thousands of lines, but only a few can be seen.
  const viewportRef = useRef<HTMLDivElement>(null)
  const rows = useVisibleRows(lines.length, viewportRef)
  const { scrollToRow } = rows

  // Keep the selected line in sight, and the keyboard focus on it when the list has it.
  useEffect(() => {
    if (selectedLineIdx === null) return
    scrollToRow(selectedLineIdx, document.activeElement?.matches('[data-line]') ?? false)
  }, [selectedLineIdx, scrollToRow])

  // Range bounds if Shift+Click range is active
  const rangeBounds = useMemo(() => {
    if (rangeAnchorIdx === null || rangeEndIdx === null) return null
    const lo = Math.min(rangeAnchorIdx, rangeEndIdx)
    const hi = Math.max(rangeAnchorIdx, rangeEndIdx)
    if (hi <= lo) return null
    return { lo, hi, count: hi - lo + 1 }
  }, [rangeAnchorIdx, rangeEndIdx])

  const issuesByLine = useMemo(() => {
    const map = new Map<number, TimingIssue[]>()
    for (const issue of issues) {
      const existing = map.get(issue.lineIdx)
      if (existing) {
        existing.push(issue)
      } else {
        map.set(issue.lineIdx, [issue])
      }
    }
    return map
  }, [issues])

  const errorCount = useMemo(
    () => issues.reduce((acc, iss) => (iss.severity === 'error' ? acc + 1 : acc), 0),
    [issues],
  )

  const handleAddLine = () => {
    const editor = useEditorStore.getState()
    if (editor.locked) return
    if (!editor.doc && activeProject) editor.loadDoc(createEmptyDocForProject(activeProject), true)
    const clockMs = usePlaybackStore.getState().getClockMs()
    const lastEnd = lines.length > 0 ? lines[lines.length - 1].end_ms : clockMs
    const targetStart = Math.max(lastEnd + 200, clockMs)
    let insertedIdx = lines.length

    mutateDoc(
      (currentDoc) => {
        const res = addLine(currentDoc, targetStart, 'New lyric line', true)
        insertedIdx = res.lineIdx
        return res.doc
      },
      {
        label: 'Add lyric line',
        selection: {
          selectedLineIdx: insertedIdx,
          selectedWordIdx: 0,
          rangeAnchorIdx: insertedIdx,
          rangeEndIdx: null,
        },
      },
    )
    selectLine(insertedIdx, 0)
    seekTo(targetStart)
  }

  const startEditingLine = (li: number, text: string) => {
    if (locked) return
    setEditingLineIdx(li)
    setDraftText(text)
  }

  const commitInlineEdit = (li: number) => {
    const targetLine = lines[li]
    setEditingLineIdx(null)
    if (!targetLine) return
    if (draftText.trim() === targetLine.text.trim() && draftText === targetLine.text) return

    mutateDoc(
      (currentDoc) => ({
        ...currentDoc,
        lines: currentDoc.lines.map((l, idx) =>
          idx === li ? retimeLineFromText(l, draftText) : l,
        ),
      }),
      { label: 'Edit line text' },
    )
  }

  const cancelInlineEdit = () => {
    setEditingLineIdx(null)
    setDraftText('')
  }

  // Scrolling the edited line away takes its text box away, so keep what was typed.
  const editedLineIsGone =
    editingLineIdx !== null && (editingLineIdx < rows.first || editingLineIdx > rows.last)
  useEffect(() => {
    if (editedLineIsGone && editingLineIdx !== null) commitInlineEdit(editingLineIdx)
  })

  const isBuilt = (li: number | null) => li !== null && li >= rows.first && li <= rows.last
  /** The one line that the Tab key stops at. */
  const tabStop = isBuilt(selectedLineIdx) ? selectedLineIdx : rows.first

  return (
    <div className="flex h-full w-full flex-col overflow-hidden bg-card">
      {/* Compact Header Toolbar */}
      <div className="@container flex h-8 shrink-0 items-center justify-between gap-1.5 border-b border-border bg-surface-recessed px-2">
        <div className="flex items-center gap-1">
          <Button
            size="xs"
            variant="secondary"
            onClick={handleAddLine}
            disabled={!activeProject || locked}
            title="New line"
            aria-label="New line"
          >
            <Plus />
            <span className="hidden @[23rem]:inline">New line</span>
          </Button>
          <Button
            size="xs"
            variant="ghost"
            onClick={() => setAddLyricsOpen(true)}
            disabled={!activeProject || locked}
            title="Add lyrics: paste them, open a file, or search online"
            aria-label="Add lyrics"
          >
            <FileUp />
            <span className="hidden @[23rem]:inline">Add lyrics</span>
          </Button>
          {selectedLineIdx !== null && (
            <Button
              size="xs"
              variant="ghost"
              onClick={() => {
                if (rangeBounds) {
                  openResyncDialog([rangeBounds.lo, rangeBounds.hi])
                } else {
                  openResyncDialog([selectedLineIdx, selectedLineIdx])
                }
              }}
              disabled={!activeProject || locked}
              title="Time again: AI times the selected lines"
              aria-label="Time again"
            >
              <RefreshCw />
              <span className="hidden @[23rem]:inline">Time again</span>
            </Button>
          )}
        </div>

        <div className="flex items-center gap-1">
          {issues.length > 0 && (
            <>
              <Button
                size="icon-xs"
                variant="ghost"
                onClick={() => jumpToIssue(-1)}
                title="Previous timing problem (Shift+N)"
              >
                <ChevronLeft className="size-3" />
              </Button>
              <Button
                size="icon-xs"
                variant="ghost"
                onClick={() => jumpToIssue(1)}
                title="Next timing problem (N)"
              >
                <ChevronRight className="size-3" />
              </Button>
            </>
          )}
          <button
            type="button"
            onClick={() => {
              if (issues.length > 0) jumpToIssue(1)
            }}
            className={cn('inline-flex h-6 cursor-pointer items-center', lines.length === 0 && 'hidden')}
            title={
              issues.length > 0
                ? 'Go to the next timing problem (N)'
                : timed
                  ? 'No timing problems'
                  : 'Some words have no times yet'
            }
          >
            <Badge
              variant={errorCount > 0 ? 'destructive' : issues.length > 0 ? 'warning' : 'outline'}
              className="font-timecode"
            >
              {issues.length > 0 && <AlertTriangle />}
              {issues.length > 0 ? issues.length : timed ? 'No problems' : 'Not timed yet'}
            </Badge>
          </button>
        </div>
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
              disabled={locked}
              onClick={() => openResyncDialog([rangeBounds.lo, rangeBounds.hi])}
            >
              <RefreshCw />
              Time these lines again
            </Button>
            <Button
              size="icon-xs"
              variant="ghost"
              onClick={clearLineRange}
              title="Clear selection"
            >
              <X />
            </Button>
          </div>
        </div>
      )}

      {/* Line List */}
      <ScrollArea className="min-h-0 flex-1" viewportRef={viewportRef}>
        {lines.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-2 px-4 py-12 text-center text-xs text-muted-foreground">
            <span>No lyrics yet.</span>
            <Button size="sm" onClick={() => setAddLyricsOpen(true)} disabled={!activeProject}>
              <FileUp />
              Add lyrics
            </Button>
          </div>
        ) : (
          <div
            className="divide-y divide-border-subtle"
            style={{ paddingTop: rows.paddingTop, paddingBottom: rows.paddingBottom }}
          >
            {lines.slice(rows.first, rows.last + 1).map((line, i) => {
              const li = rows.first + i
              const isSelected = selectedLineIdx === li
              const inRange =
                rangeBounds !== null && li >= rangeBounds.lo && li <= rangeBounds.hi
              const isPlayingLead = playing.lineIdx === li
              const isPlayingBg = playing.bgLineIdx === li
              const isPlayingHere = isPlayingLead || isPlayingBg
              const activeWordIdxHere = isPlayingLead
                ? playing.wordIdx
                : isPlayingBg
                  ? playing.bgWordIdx
                  : null
              const lineIssues = issuesByLine.get(li)
              const hasLineError = lineIssues?.some((i) => i.severity === 'error') ?? false
              const words = line.words ?? []
              const isEditing = editingLineIdx === li

              return (
                <div
                  key={li}
                  ref={rows.measureRow}
                  data-line={li}
                  // One stop for the Tab key. Up and Down then go through the lines.
                  tabIndex={li === tabStop ? 0 : -1}
                  aria-current={isSelected}
                  onKeyDown={(e) => {
                    if (e.key !== 'Enter' || e.target !== e.currentTarget) return
                    e.preventDefault()
                    startEditingLine(li, line.text)
                  }}
                  onClick={(e) => {
                    if (isEditing) return
                    if (e.shiftKey) {
                      selectLineRange(li)
                    } else {
                      selectLine(li, null)
                      // A guessed place in the song would only confuse.
                      if (!line._untimed) seekTo(line.start_ms)
                      showEditPanel('line')
                    }
                  }}
                  onDoubleClick={(e) => {
                    e.stopPropagation()
                    startEditingLine(li, line.text)
                  }}
                  onContextMenu={(e) => {
                    e.preventDefault()
                    if (!inRange) selectLine(li, null)
                    openContextMenu({
                      kind: 'line',
                      x: e.clientX,
                      y: e.clientY,
                      lineIdx: li,
                      timeMs: line.start_ms,
                      fromList: true,
                    })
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

                  {/* Line Number, Role & Timecode */}
                  <div className="flex w-16 shrink-0 flex-col gap-0.5 pt-0.5">
                    <div className="flex items-center gap-1">
                      <span className="font-timecode text-[11px] text-muted-foreground">
                        {String(li + 1).padStart(2, '0')}
                      </span>
                      {lineIssues && lineIssues.length > 0 && (
                        <span
                          title={lineIssues.map((i) => i.message).join(' · ')}
                          className={cn(
                            'inline-flex items-center',
                            hasLineError ? 'text-status-err' : 'text-status-warn',
                          )}
                        >
                          <AlertTriangle className="size-2.5" />
                        </span>
                      )}
                    </div>
                    <span
                      className={cn(
                        'font-timecode text-[11px]',
                        line._untimed ? 'text-muted-foreground' : 'text-timecode/85',
                      )}
                    >
                      {line._untimed ? 'Not timed' : fmtTimeMs(line.start_ms)}
                    </span>
                    {line.role === 'bg' && (
                      <span title="Background vocal" className="text-[11px] text-indigo-300">
                        Background
                      </span>
                    )}
                  </div>

                  {/* Interactive Word Spans or Inline LCS Editor */}
                  <div className="min-w-0 flex-1 text-xs leading-relaxed">
                    {isEditing ? (
                      <div
                        className="flex items-center gap-1"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <Input
                          autoFocus
                          value={draftText}
                          onChange={(e) => setDraftText(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault()
                              commitInlineEdit(li)
                            } else if (e.key === 'Escape') {
                              e.preventDefault()
                              cancelInlineEdit()
                            }
                          }}
                          onBlur={() => commitInlineEdit(li)}
                          className="h-6 text-xs"
                        />
                      </div>
                    ) : words.length > 0 ? (
                      <div className="flex flex-wrap gap-y-0.5">
                        {words.map((word, wi) => {
                          const wSelected = isSelected && selectedWordIdx === wi
                          const wActive = !word._parked && activeWordIdxHere === wi
                          return (
                            <span
                              key={`${wi}-${word.start_ms}`}
                              title={word._parked ? 'This word has no time yet' : undefined}
                              onClick={(e) => {
                                e.stopPropagation()
                                if (e.shiftKey) {
                                  selectLineRange(li)
                                  return
                                }
                                selectWord(li, wi)
                                if (!word._parked) seekTo(word.start_ms)
                                showEditPanel('word')
                              }}
                              onContextMenu={(e) => {
                                // With several lines selected the menu is about those lines.
                                if (inRange) return
                                e.preventDefault()
                                e.stopPropagation()
                                selectWord(li, wi)
                                openContextMenu({
                                  kind: 'word',
                                  x: e.clientX,
                                  y: e.clientY,
                                  lineIdx: li,
                                  wordIdx: wi,
                                  timeMs: word.start_ms,
                                  fromList: true,
                                })
                              }}
                              className={cn(
                                'rounded px-0.5 whitespace-pre transition-colors',
                                word._parked
                                  ? 'bg-track-parked/15 text-purple-300'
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

                  {/* Hover Inline Edit Trigger */}
                  {!isEditing && !locked && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation()
                        startEditingLine(li, line.text)
                      }}
                      title="Edit text (keeps the word times)"
                      className="mt-0.5 hidden shrink-0 rounded p-0.5 text-muted-foreground hover:bg-secondary hover:text-foreground group-hover:inline-flex"
                    >
                      <Pencil className="size-3" />
                    </button>
                  )}
                </div>
              )
            })}
          </div>
        )}
      </ScrollArea>

      {/* Bottom Tip */}
      <div className="flex h-6 shrink-0 items-center justify-between border-t border-border bg-surface-recessed px-2.5 text-[11px] text-muted-foreground">
        <span className="truncate" title="Double-click a line to edit it. Shift+click selects several lines.">
          Double-click to edit
        </span>
        <span className="font-timecode shrink-0">{lines.length} lines</span>
      </div>
    </div>
  )
}
