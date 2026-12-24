import { soundEngine } from '@/engine/audio/soundEngine'
import { hitTestTimeline, type TimelineHit } from '@/engine/timeline/hitTest'
import type { TrackHeights, TrackLayout } from '@/engine/timeline/renderer'
import {
  getWordEffectiveEnd,
  moveLine,
  moveTrackForward,
  moveWord,
  parkWord,
  splitLineAt,
  trimLineEdge,
  trimWordLeft,
  trimWordRightBreathGap,
  trimWordRightChained,
  unparkWordAt,
} from '@/lib/editOps'
import { useEditorStore } from '@/store/editorStore'
import { usePlaybackStore } from '@/store/playbackStore'
import type { TimelineTool } from '@/store/uiStore'
import type { LyricsDoc } from '@/types/lyrics'

export type DragKind =
  | 'pan'
  | 'scrub'
  | 'line_body'
  | 'line_left'
  | 'line_right'
  | 'word_body'
  | 'word_left'
  | 'word_right'
  | 'word_breath_end'
  | 'parked_chip'
  | 'track_forward'

interface ActiveDrag {
  kind: DragKind
  label: string
  startClientX: number
  startClientY: number
  startMs: number
  startScrollMs: number
  baselineDoc: LyricsDoc
  lineIdx: number
  wordIdx: number
  initialStartMs: number
  initialEndMs: number
  snapCandidates: number[]
  ripple: boolean
  breathGap: boolean
}

export interface DragContextParams {
  localX: number
  localY: number
  clientX: number
  clientY: number
  button: number
  ctrlKey: boolean
  altKey: boolean
  shiftKey: boolean
  pps: number
  durationMs: number
  tool: TimelineTool
  snap: boolean
  heights: TrackHeights
  layout: TrackLayout
  scrollMsRef: { current: number }
}

function collectSnapCandidates(
  doc: LyricsDoc,
  currentMs: number,
  excludeLineIdx?: number,
  excludeWordIdx?: number,
): number[] {
  const set = new Set<number>()
  set.add(0)
  set.add(Math.round(currentMs))

  for (let li = 0; li < doc.lines.length; li++) {
    const line = doc.lines[li]
    if (li !== excludeLineIdx || excludeWordIdx != null) {
      set.add(line.start_ms)
      set.add(line.end_ms)
    }
    const words = line.words ?? []
    for (let wi = 0; wi < words.length; wi++) {
      const w = words[wi]
      if (w._parked) continue
      if (li === excludeLineIdx && wi === excludeWordIdx) continue
      set.add(w.start_ms)
      if (w.end_ms != null) set.add(w.end_ms)
    }
  }

  return Array.from(set)
}

function findSnapMs(
  rawMs: number,
  candidates: number[],
  pps: number,
  enabled: boolean,
): { ms: number; guideMs: number | null } {
  if (!enabled || candidates.length === 0) {
    return { ms: Math.max(0, Math.round(rawMs)), guideMs: null }
  }
  const thresholdMs = (8 / Math.max(15, pps)) * 1000
  let bestDist = thresholdMs
  let bestCandidate: number | null = null

  for (let i = 0; i < candidates.length; i++) {
    const c = candidates[i]
    const dist = Math.abs(c - rawMs)
    if (dist <= bestDist) {
      bestDist = dist
      bestCandidate = c
    }
  }

  if (bestCandidate != null) {
    return { ms: bestCandidate, guideMs: bestCandidate }
  }
  return { ms: Math.max(0, Math.round(rawMs)), guideMs: null }
}

export class TimelineDragController {
  private active: ActiveDrag | null = null
  private snapGuideMs: number | null = null
  private parkHover = false

  isDragging(): boolean {
    return this.active !== null
  }

  getActiveKind(): DragKind | null {
    return this.active?.kind ?? null
  }

  getSnapGuideMs(): number | null {
    return this.snapGuideMs
  }

  isParkHover(): boolean {
    return this.parkHover
  }

  hitTest(params: DragContextParams): TimelineHit {
    const editor = useEditorStore.getState()
    const playback = usePlaybackStore.getState()
    return hitTestTimeline(params.localX, params.localY, {
      scrollMs: params.scrollMsRef.current,
      pps: params.pps,
      currentMs: playback.getClockMs(),
      heights: params.heights,
      layout: params.layout,
      lines: editor.doc?.lines ?? [],
      subLanes: editor.subLanes,
      hasAnySubLane: editor.hasAnySubLane,
    })
  }

  pointerDown(params: DragContextParams): { handled: boolean; needsRender: boolean } {
    this.snapGuideMs = null
    this.parkHover = false

    const editor = useEditorStore.getState()
    const playback = usePlaybackStore.getState()
    const doc = editor.doc
    const xToMs = (px: number) =>
      Math.max(0, Math.round(params.scrollMsRef.current + (px / params.pps) * 1000))
    const clickMs = Math.min(
      params.durationMs > 0 ? params.durationMs : Infinity,
      xToMs(params.localX),
    )

    // Middle-button drag pans
    if (params.button === 1) {
      this.active = {
        kind: 'pan',
        label: 'Pan',
        startClientX: params.clientX,
        startClientY: params.clientY,
        startMs: clickMs,
        startScrollMs: params.scrollMsRef.current,
        baselineDoc: doc ?? {
          version: '1.0',
          metadata: { title: '', artist: '', album: '', duration_ms: 0, instrumental: false, language: 'en' },
          lines: [],
        },
        lineIdx: -1,
        wordIdx: -1,
        initialStartMs: 0,
        initialEndMs: 0,
        snapCandidates: [],
        ripple: false,
        breathGap: false,
      }
      return { handled: true, needsRender: false }
    }

    if (params.button !== 0) {
      return { handled: false, needsRender: false }
    }

    const hit = this.hitTest(params)

    // Split tool (C): split line immediately on click
    if (params.tool === 'split') {
      if (doc && hit.lineIdx != null) {
        const candidates = collectSnapCandidates(doc, playback.getClockMs())
        const snapped = findSnapMs(
          hit.timeMs,
          candidates,
          params.pps,
          params.snap && !params.altKey,
        )
        editor.selectLine(hit.lineIdx, null)
        editor.mutateDoc((d) => splitLineAt(d, hit.lineIdx!, snapped.ms), {
          label: 'Split line',
        })
        return { handled: true, needsRender: true }
      }
      // Empty/ruler click with Split scrubs playhead
      playback.seekTo(clickMs)
      soundEngine.scrubGrain(clickMs, 70)
      this.active = this.createScrubDrag(params, clickMs, doc)
      return { handled: true, needsRender: true }
    }

    // Shift tool (A): move this line and everything after it
    if (params.tool === 'shift' && doc && hit.lineIdx != null) {
      editor.selectLine(hit.lineIdx, hit.wordIdx ?? null)
      editor.beginTransaction('Shift lyrics')
      this.active = {
        kind: 'track_forward',
        label: 'Shift lyrics',
        startClientX: params.clientX,
        startClientY: params.clientY,
        startMs: clickMs,
        startScrollMs: params.scrollMsRef.current,
        baselineDoc: doc,
        lineIdx: hit.lineIdx,
        wordIdx: hit.wordIdx ?? -1,
        initialStartMs: doc.lines[hit.lineIdx].start_ms,
        initialEndMs: doc.lines[hit.lineIdx].end_ms,
        snapCandidates: collectSnapCandidates(doc, playback.getClockMs(), hit.lineIdx),
        ripple: true,
        breathGap: false,
      }
      return { handled: true, needsRender: true }
    }

    // Line and word dragging. Holding Shift also moves everything after.
    if (doc && hit.lineIdx != null) {
      const line = doc.lines[hit.lineIdx]
      const ripple = params.shiftKey

      if (hit.type === 'line_left' || hit.type === 'line_right' || hit.type === 'line_body') {
        editor.selectLine(hit.lineIdx, null)
        const label =
          hit.type === 'line_body'
            ? ripple
              ? 'Move line and what follows'
              : 'Move line'
            : ripple
              ? 'Trim line and move what follows'
              : 'Trim line'
        editor.beginTransaction(label)
        this.active = {
          kind: hit.type,
          label,
          startClientX: params.clientX,
          startClientY: params.clientY,
          startMs: clickMs,
          startScrollMs: params.scrollMsRef.current,
          baselineDoc: doc,
          lineIdx: hit.lineIdx,
          wordIdx: -1,
          initialStartMs: line.start_ms,
          initialEndMs: line.end_ms,
          snapCandidates: collectSnapCandidates(doc, playback.getClockMs(), hit.lineIdx),
          ripple,
          breathGap: false,
        }
        return { handled: true, needsRender: true }
      }

      if (
        hit.wordIdx != null &&
        (hit.type === 'word_left' ||
          hit.type === 'word_right' ||
          hit.type === 'word_breath_end' ||
          hit.type === 'word_body' ||
          hit.type === 'parked_chip')
      ) {
        const word = line.words?.[hit.wordIdx]
        if (word) {
          editor.selectWord(hit.lineIdx, hit.wordIdx)
          const breathGap =
            hit.type === 'word_breath_end' ||
            (hit.type === 'word_right' && params.ctrlKey && params.altKey)
          const label =
            hit.type === 'parked_chip'
              ? 'Place word'
              : hit.type === 'word_body'
                ? 'Move word'
                : hit.type === 'word_left'
                  ? 'Trim word start'
                  : breathGap
                    ? 'Change pause after word'
                    : 'Trim word end'

          editor.beginTransaction(label)
          this.active = {
            kind: hit.type,
            label,
            startClientX: params.clientX,
            startClientY: params.clientY,
            startMs: clickMs,
            startScrollMs: params.scrollMsRef.current,
            baselineDoc: doc,
            lineIdx: hit.lineIdx,
            wordIdx: hit.wordIdx,
            initialStartMs: word.start_ms,
            initialEndMs: getWordEffectiveEnd(line, hit.wordIdx),
            snapCandidates: collectSnapCandidates(
              doc,
              playback.getClockMs(),
              hit.lineIdx,
              hit.wordIdx,
            ),
            ripple,
            breathGap,
          }
          return { handled: true, needsRender: true }
        }
      }
    }

    // Default: Ruler, Playhead, or Empty space -> Scrub playhead
    playback.seekTo(clickMs)
    soundEngine.scrubGrain(clickMs, 70)
    this.active = this.createScrubDrag(params, clickMs, doc)
    return { handled: true, needsRender: true }
  }

  private createScrubDrag(
    params: DragContextParams,
    startMs: number,
    doc: LyricsDoc | null,
  ): ActiveDrag {
    return {
      kind: 'scrub',
      label: 'Scrub',
      startClientX: params.clientX,
      startClientY: params.clientY,
      startMs,
      startScrollMs: params.scrollMsRef.current,
      baselineDoc: doc ?? {
        version: '1.0',
        metadata: { title: '', artist: '', album: '', duration_ms: 0, instrumental: false, language: 'en' },
        lines: [],
      },
      lineIdx: -1,
      wordIdx: -1,
      initialStartMs: 0,
      initialEndMs: 0,
      snapCandidates: [],
      ripple: false,
      breathGap: false,
    }
  }

  pointerMove(params: DragContextParams): boolean {
    const drag = this.active
    if (!drag) return false

    // Esc or Undo already took this drag back, so moving on must not start it again.
    const isEdit = drag.kind !== 'pan' && drag.kind !== 'scrub'
    if (isEdit && !useEditorStore.getState().activeTransaction) {
      this.cancel()
      return true
    }

    const dx = params.clientX - drag.startClientX

    if (drag.kind === 'pan') {
      const maxScroll = Math.max(0, params.durationMs)
      const nextScroll = Math.max(
        0,
        Math.min(maxScroll, drag.startScrollMs - (dx / params.pps) * 1000),
      )
      params.scrollMsRef.current = nextScroll
      return true
    }

    if (drag.kind === 'scrub') {
      const rawMs = Math.max(
        0,
        Math.min(
          params.durationMs > 0 ? params.durationMs : Infinity,
          params.scrollMsRef.current + (params.localX / params.pps) * 1000,
        ),
      )
      const rounded = Math.round(rawMs)
      usePlaybackStore.getState().seekTo(rounded)
      soundEngine.scrubGrain(rounded, 70)
      return true
    }

    const editor = useEditorStore.getState()
    const isBreathCombo =
      (drag.kind === 'word_right' || drag.kind === 'word_breath_end') &&
      params.ctrlKey &&
      params.altKey
    const fineScale = params.ctrlKey && !isBreathCombo ? 0.1 : 1
    const rawDeltaMs = (dx / params.pps) * 1000 * fineScale
    const snapEnabled = params.snap && !params.altKey

    let nextDoc = drag.baselineDoc
    let scrubMs: number | null = null
    this.snapGuideMs = null
    this.parkHover = false

    switch (drag.kind) {
      case 'track_forward': {
        const targetStart = drag.initialStartMs + rawDeltaMs
        const snapped = findSnapMs(targetStart, drag.snapCandidates, params.pps, snapEnabled)
        this.snapGuideMs = snapped.guideMs
        const deltaMs = snapped.ms - drag.initialStartMs
        nextDoc = moveTrackForward(drag.baselineDoc, drag.lineIdx, deltaMs)
        scrubMs = snapped.ms
        break
      }

      case 'line_body': {
        const ripple = drag.ripple || params.shiftKey
        const targetStart = drag.initialStartMs + rawDeltaMs
        const snapped = findSnapMs(targetStart, drag.snapCandidates, params.pps, snapEnabled)
        this.snapGuideMs = snapped.guideMs
        const deltaMs = snapped.ms - drag.initialStartMs
        nextDoc = moveLine(drag.baselineDoc, drag.lineIdx, deltaMs, ripple)
        scrubMs = snapped.ms
        break
      }

      case 'line_left': {
        const ripple = drag.ripple || params.shiftKey
        const targetMs = drag.initialStartMs + rawDeltaMs
        const snapped = findSnapMs(targetMs, drag.snapCandidates, params.pps, snapEnabled)
        this.snapGuideMs = snapped.guideMs
        nextDoc = trimLineEdge(drag.baselineDoc, drag.lineIdx, 'start', snapped.ms, ripple)
        scrubMs = snapped.ms
        break
      }

      case 'line_right': {
        const ripple = drag.ripple || params.shiftKey
        const targetMs = drag.initialEndMs + rawDeltaMs
        const snapped = findSnapMs(targetMs, drag.snapCandidates, params.pps, snapEnabled)
        this.snapGuideMs = snapped.guideMs
        nextDoc = trimLineEdge(drag.baselineDoc, drag.lineIdx, 'end', snapped.ms, ripple)
        scrubMs = snapped.ms
        break
      }

      case 'word_body': {
        if (params.localY >= params.layout.parkedY) {
          this.parkHover = true
          nextDoc = parkWord(drag.baselineDoc, drag.lineIdx, drag.wordIdx)
        } else {
          const targetStart = drag.initialStartMs + rawDeltaMs
          const snapped = findSnapMs(targetStart, drag.snapCandidates, params.pps, snapEnabled)
          this.snapGuideMs = snapped.guideMs
          nextDoc = moveWord(drag.baselineDoc, drag.lineIdx, drag.wordIdx, snapped.ms)
          scrubMs = snapped.ms
        }
        break
      }

      case 'word_left': {
        const targetMs = drag.initialStartMs + rawDeltaMs
        const snapped = findSnapMs(targetMs, drag.snapCandidates, params.pps, snapEnabled)
        this.snapGuideMs = snapped.guideMs
        nextDoc = trimWordLeft(drag.baselineDoc, drag.lineIdx, drag.wordIdx, snapped.ms)
        scrubMs = snapped.ms
        break
      }

      case 'word_right':
      case 'word_breath_end': {
        const useBreath = drag.breathGap || (params.ctrlKey && params.altKey)
        const targetMs = drag.initialEndMs + rawDeltaMs
        const snapped = findSnapMs(targetMs, drag.snapCandidates, params.pps, snapEnabled)
        this.snapGuideMs = snapped.guideMs
        nextDoc = useBreath
          ? trimWordRightBreathGap(drag.baselineDoc, drag.lineIdx, drag.wordIdx, snapped.ms)
          : trimWordRightChained(drag.baselineDoc, drag.lineIdx, drag.wordIdx, snapped.ms)
        scrubMs = snapped.ms
        break
      }

      case 'parked_chip': {
        if (params.localY < params.layout.parkedY) {
          const rawTargetMs = Math.max(
            0,
            params.scrollMsRef.current + (params.localX / params.pps) * 1000,
          )
          const snapped = findSnapMs(rawTargetMs, drag.snapCandidates, params.pps, snapEnabled)
          this.snapGuideMs = snapped.guideMs
          nextDoc = unparkWordAt(drag.baselineDoc, drag.lineIdx, drag.wordIdx, snapped.ms)
          scrubMs = snapped.ms
        } else {
          nextDoc = drag.baselineDoc
        }
        break
      }
    }

    editor.previewTransaction(() => nextDoc)
    if (scrubMs != null && Math.abs(dx) >= 2) {
      soundEngine.scrubGrain(scrubMs, 70)
    }
    return true
  }

  pointerUp(): boolean {
    const drag = this.active
    if (!drag) return false

    const wasEdit = drag.kind !== 'pan' && drag.kind !== 'scrub'
    this.active = null
    this.snapGuideMs = null
    this.parkHover = false

    if (wasEdit) {
      useEditorStore.getState().commitTransaction()
    }
    return true
  }

  cancel(): boolean {
    const drag = this.active
    if (!drag) return false

    const wasEdit = drag.kind !== 'pan' && drag.kind !== 'scrub'
    this.active = null
    this.snapGuideMs = null
    this.parkHover = false

    if (wasEdit) {
      useEditorStore.getState().cancelTransaction()
    }
    return true
  }
}
