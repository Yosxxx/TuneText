import type { TimingIssue } from '@/lib/issues'
import type { HoldTPreview } from '@/store/uiStore'
import type { Line } from '@/types/lyrics'

export const DEFAULT_TRACK_HEIGHTS = {
  ruler: 24,
  audio: 50,
  vocals: 44,
  lines: 54,
  words: 38,
  parked: 28,
} as const

export type TrackKey = keyof typeof DEFAULT_TRACK_HEIGHTS

export interface TrackHeights {
  ruler: number
  audio: number
  vocals: number
  lines: number
  words: number
  parked: number
}

/**
 * Shrink the tracks evenly when the panel is too short for them, so every row stays visible
 * and the labels, the drawing and the click areas keep using the same numbers.
 */
export function fitTrackHeights(heights: TrackHeights, available: number): TrackHeights {
  const tracks = heights.audio + heights.vocals + heights.lines + heights.words + heights.parked
  const room = available - heights.ruler
  if (available <= 0 || tracks <= room) return heights
  const scale = Math.max(0.5, room / tracks)
  return {
    ruler: heights.ruler,
    audio: Math.floor(heights.audio * scale),
    vocals: Math.floor(heights.vocals * scale),
    lines: Math.floor(heights.lines * scale),
    words: Math.floor(heights.words * scale),
    parked: Math.floor(heights.parked * scale),
  }
}

export interface TrackLayout {
  rulerY: number
  audioY: number
  vocalsY: number
  linesY: number
  wordsY: number
  parkedY: number
  totalHeight: number
}

export function computeTrackLayout(heights: TrackHeights): TrackLayout {
  let y = 0
  const rulerY = y
  y += heights.ruler
  const audioY = y
  y += heights.audio
  const vocalsY = y
  y += heights.vocals
  const linesY = y
  y += heights.lines
  const wordsY = y
  y += heights.words
  const parkedY = y
  y += heights.parked
  return { rulerY, audioY, vocalsY, linesY, wordsY, parkedY, totalHeight: y }
}

/** Height of the Words row while lines overlap and it shows two rows of words. */
export const TWO_LANE_WORDS_HEIGHT = 56

/** Where a line's words are drawn and clicked. Overlapping lines get a row each. */
export function getWordLane(
  heights: TrackHeights,
  layout: TrackLayout,
  hasAnySubLane: boolean,
  subLane: 0 | 1,
): { y: number; height: number } {
  if (!hasAnySubLane) {
    const pad = 4
    return { y: layout.wordsY + pad, height: Math.max(18, heights.words - pad * 2) }
  }
  const pad = 3
  const height = Math.max(8, Math.floor((heights.words - pad * 3) / 2))
  return { y: layout.wordsY + pad + subLane * (height + pad), height }
}

/** Zoomed out this far, the words of a line are drawn as one block and cannot be grabbed. */
export function wordsAreOneBlock(line: Line, pps: number): boolean {
  const count = line.words?.length ?? 0
  return count > 1 && (((line.end_ms - line.start_ms) / 1000) * pps) / count < MIN_WORD_PX
}

export interface TimelineRenderState {
  width: number
  height: number
  dpr: number
  scrollMs: number
  pps: number
  durationMs: number
  currentMs: number
  heights: TrackHeights
  layout: TrackLayout
  lines: Line[]
  subLanes: Array<0 | 1>
  hasAnySubLane: boolean
  issues: TimingIssue[]
  selectedLineIdx: number | null
  selectedWordIdx: number | null
  rangeAnchorIdx: number | null
  rangeEndIdx: number | null
  audioPeaks: Float32Array | null
  vocalsPeaks: Float32Array | null
  /** Shown while there is no wave to draw: it is still loading, or could not be read. */
  audioNote: string | null
  vocalsNote: string | null
  hasMedia: boolean
  hasVocals: boolean
  holdTPreview: HoldTPreview | null
  loopRange: { startMs: number; endMs: number } | null
  snapGuideMs: number | null
  dragParkHover: boolean
}

// Neutral Charcoal / Graphite Surface Tokens (R3)
const BG_BASE = '#161616'
const BG_RULER = '#1B1B1B'
const BG_AUDIO = '#161616'
const BG_VOCALS = '#151515'
const BG_LINES = '#191919'
const BG_WORDS = '#171717'
const BG_PARKED = '#161616'
const LANE_DIVIDER = '#303030'
const RULER_LABEL_COLOR = 'rgba(230, 230, 230, 0.72)'

const LINE_COLORS = {
  main: {
    fill: 'rgba(37, 99, 235, 0.28)',
    fillSelected: 'rgba(37, 99, 235, 0.46)',
    stroke: 'rgba(37, 99, 235, 0.84)',
    strokeSelected: '#93C5FD',
    text: 'rgba(235, 238, 248, 0.92)',
  },
  bg: {
    fill: 'rgba(99, 102, 241, 0.24)',
    fillSelected: 'rgba(99, 102, 241, 0.42)',
    stroke: 'rgba(99, 102, 241, 0.80)',
    strokeSelected: '#A5B4FC',
    text: 'rgba(235, 238, 248, 0.92)',
  },
  /** Nobody has timed this line yet: its place in the song is only a guess. */
  guess: {
    fill: 'rgba(150, 150, 150, 0.12)',
    fillSelected: 'rgba(150, 150, 150, 0.30)',
    stroke: 'rgba(150, 150, 150, 0.45)',
    strokeSelected: 'rgba(210, 210, 210, 0.90)',
    text: 'rgba(200, 200, 200, 0.65)',
  },
}

const MAX_PEAKS_PER_BAR = 128
/** Narrower than this on average, single words are only noise: the line gets one block instead. */
const MIN_WORD_PX = 4
/** Narrower lines are drawn as a plain mark. */
const MIN_LINE_PX = 5

function chooseTickStepMs(pps: number): { major: number; minor: number } {
  const candidates = [
    { major: 50, minor: 10 },
    { major: 100, minor: 20 },
    { major: 250, minor: 50 },
    { major: 500, minor: 100 },
    { major: 1000, minor: 250 },
    { major: 2000, minor: 500 },
    { major: 5000, minor: 1000 },
    { major: 10000, minor: 2000 },
    { major: 30000, minor: 5000 },
    { major: 60000, minor: 10000 },
    { major: 120000, minor: 30000 },
    { major: 300000, minor: 60000 },
    { major: 600000, minor: 120000 },
    { major: 1800000, minor: 300000 },
    { major: 3600000, minor: 600000 },
  ]
  for (const c of candidates) {
    if ((c.major / 1000) * pps >= 72) return c
  }
  return candidates[candidates.length - 1]
}

function fmtRulerLabel(ms: number): string {
  const safe = Math.max(0, Math.round(ms))
  const sec = Math.floor(safe / 1000)
  const mins = Math.floor(sec / 60)
  const rem = sec % 60
  const tenths = Math.round((safe % 1000) / 100)
  if (tenths > 0 && tenths < 10 && safe < 600_000) {
    return `${mins}:${String(rem).padStart(2, '0')}.${tenths}`
  }
  return `${mins}:${String(rem).padStart(2, '0')}`
}

export function getParkedChipWidth(text: string): number {
  return Math.max(28, text.trim().length * 7 + 12)
}

export function renderTimeline(ctx: CanvasRenderingContext2D, state: TimelineRenderState): void {
  const {
    width: w,
    height: h,
    dpr,
    scrollMs,
    pps,
    durationMs,
    currentMs,
    heights,
    layout,
    lines,
    subLanes,
    hasAnySubLane,
    issues,
    selectedLineIdx,
    selectedWordIdx,
    rangeAnchorIdx,
    rangeEndIdx,
    audioPeaks,
    vocalsPeaks,
    audioNote,
    vocalsNote,
    hasMedia,
    hasVocals,
    holdTPreview,
    loopRange,
    snapGuideMs,
    dragParkHover,
  } = state

  ctx.save()
  ctx.scale(dpr, dpr)

  const msToX = (ms: number) => ((ms - scrollMs) / 1000) * pps
  const visibleStartMs = scrollMs
  const visibleEndMs = scrollMs + (w / pps) * 1000

  // Base recessed charcoal well
  ctx.fillStyle = BG_BASE
  ctx.fillRect(0, 0, w, h)

  // Track lane backgrounds & crisp 1px neutral dividers
  const lanes: Array<{ y: number; h: number; bg: string }> = [
    { y: layout.rulerY, h: heights.ruler, bg: BG_RULER },
    { y: layout.audioY, h: heights.audio, bg: BG_AUDIO },
    { y: layout.vocalsY, h: heights.vocals, bg: BG_VOCALS },
    { y: layout.linesY, h: heights.lines, bg: BG_LINES },
    { y: layout.wordsY, h: heights.words, bg: BG_WORDS },
    { y: layout.parkedY, h: heights.parked, bg: BG_PARKED },
  ]

  for (const lane of lanes) {
    ctx.fillStyle = lane.bg
    ctx.fillRect(0, lane.y, w, lane.h)
    ctx.fillStyle = LANE_DIVIDER
    ctx.fillRect(0, lane.y + lane.h - 1, w, 1)
  }

  // Highlight parked lane drop target during drag
  if (dragParkHover) {
    ctx.fillStyle = 'rgba(168, 85, 247, 0.12)'
    ctx.fillRect(0, layout.parkedY, w, heights.parked - 1)
  }

  // 0. Loop Range Highlight
  if (loopRange && loopRange.endMs > loopRange.startMs) {
    const lx1 = msToX(loopRange.startMs)
    const lx2 = msToX(loopRange.endMs)
    if (lx2 >= 0 && lx1 <= w) {
      const clampedX1 = Math.max(0, lx1)
      const clampedX2 = Math.min(w, lx2)
      ctx.fillStyle = 'rgba(96, 165, 250, 0.08)'
      ctx.fillRect(clampedX1, layout.rulerY, clampedX2 - clampedX1, layout.totalHeight)
      ctx.fillStyle = 'rgba(96, 165, 250, 0.55)'
      ctx.fillRect(clampedX1, layout.rulerY, clampedX2 - clampedX1, 2)
    }
  }

  // 1. Adaptive Time Ruler + subtle vertical grid
  const { major, minor } = chooseTickStepMs(pps)
  const firstMinor = Math.floor(visibleStartMs / minor) * minor
  ctx.font = '11px "JetBrains Mono", ui-monospace, monospace'
  ctx.textBaseline = 'top'

  for (let t = Math.max(0, firstMinor); t <= visibleEndMs + minor; t += minor) {
    const x = Math.round(msToX(t)) + 0.5
    if (x < -10 || x > w + 10) continue
    const isMajor = t % major === 0

    ctx.strokeStyle = isMajor ? 'rgba(255, 255, 255, 0.055)' : 'rgba(255, 255, 255, 0.018)'
    ctx.beginPath()
    ctx.moveTo(x, heights.ruler)
    ctx.lineTo(x, layout.totalHeight)
    ctx.stroke()

    ctx.strokeStyle = isMajor ? 'rgba(255, 255, 255, 0.34)' : 'rgba(255, 255, 255, 0.14)'
    ctx.beginPath()
    ctx.moveTo(x, isMajor ? heights.ruler - 10 : heights.ruler - 5)
    ctx.lineTo(x, heights.ruler - 1)
    ctx.stroke()

    if (isMajor) {
      ctx.fillStyle = RULER_LABEL_COLOR
      ctx.fillText(fmtRulerLabel(t), x + 4, 4)
    }
  }

  // 2. Mix & Vocals Waveforms
  const drawWaveform = (
    peaks: Float32Array | null,
    note: string | null,
    y: number,
    laneH: number,
    color: string,
    active: boolean,
  ) => {
    const midY = y + laneH / 2
    const maxAmp = Math.max(4, laneH * 0.42)
    ctx.fillStyle = 'rgba(255, 255, 255, 0.045)'
    ctx.fillRect(0, Math.round(midY), w, 1)

    if (!active) return
    if (!peaks) {
      // Never draw a wave that does not come from the song.
      if (note) {
        ctx.font = '500 11px "Inter", "Segoe UI", sans-serif'
        ctx.fillStyle = 'rgba(200, 200, 200, 0.6)'
        ctx.textBaseline = 'middle'
        ctx.fillText(note, 10, midY - 9)
      }
      return
    }

    ctx.fillStyle = color
    const stepPx = 2
    for (let px = 0; px < w; px += stepPx) {
      const tMs = visibleStartMs + (px / pps) * 1000
      if (tMs < 0 || tMs > durationMs || tMs >= peaks.length) continue

      let amp = 0
      if (peaks.length > 0) {
        const idx = Math.min(peaks.length - 1, Math.max(0, Math.floor(tMs)))
        const nextTMs = visibleStartMs + ((px + stepPx) / pps) * 1000
        const idxEnd = Math.min(peaks.length - 1, Math.max(idx, Math.floor(nextTMs)))
        if (idxEnd > idx) {
          let peakMax = 0
          // Far zoomed out, a look at some of the values shows the same wave.
          const step = Math.max(1, Math.floor((idxEnd - idx) / MAX_PEAKS_PER_BAR))
          for (let k = idx; k <= idxEnd; k += step) {
            if (peaks[k] > peakMax) peakMax = peaks[k]
          }
          amp = Math.max(0, Math.min(1, peakMax))
        } else {
          amp = Math.max(0, Math.min(1, peaks[idx]))
        }
      }

      const barH = Math.max(1.5, amp * maxAmp * 2)
      ctx.fillRect(px, midY - barH / 2, 1.35, barH)
    }
  }

  drawWaveform(
    audioPeaks,
    audioNote,
    layout.audioY,
    heights.audio,
    'rgba(56, 189, 248, 0.78)',
    hasMedia,
  )
  drawWaveform(
    vocalsPeaks,
    vocalsNote,
    layout.vocalsY,
    heights.vocals,
    hasVocals ? 'rgba(52, 211, 153, 0.78)' : 'rgba(52, 211, 153, 0.22)',
    hasVocals,
  )

  // Map line & word issue severities for fast O(1) lookup during render
  const lineIssueMap = new Map<number, 'error' | 'warning'>()
  const wordIssueMap = new Map<string, 'error' | 'warning'>()
  for (const iss of issues) {
    const prevLineSev = lineIssueMap.get(iss.lineIdx)
    if (prevLineSev !== 'error') {
      lineIssueMap.set(iss.lineIdx, iss.severity)
    }
    if (iss.wordIdx != null) {
      const key = `${iss.lineIdx}:${iss.wordIdx}`
      const prevWordSev = wordIssueMap.get(key)
      if (prevWordSev !== 'error') {
        wordIssueMap.set(key, iss.severity)
      }
    }
  }

  const rangeMin =
    rangeAnchorIdx != null && rangeEndIdx != null ? Math.min(rangeAnchorIdx, rangeEndIdx) : null
  const rangeMax =
    rangeAnchorIdx != null && rangeEndIdx != null ? Math.max(rangeAnchorIdx, rangeEndIdx) : null

  // 3. Auto-Sub-Laned Lines Track
  const linePad = 3
  const laneSlotH = hasAnySubLane
    ? Math.max(16, Math.floor((heights.lines - linePad * 3) / 2))
    : Math.max(20, heights.lines - linePad * 2)

  if (hasAnySubLane) {
    ctx.fillStyle = 'rgba(255, 255, 255, 0.05)'
    ctx.fillRect(0, layout.linesY + Math.floor(heights.lines / 2), w, 1)
  }

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    if (line.end_ms < visibleStartMs || line.start_ms > visibleEndMs) continue

    const x1 = msToX(line.start_ms)
    const x2 = msToX(line.end_ms)
    const clipW = Math.max(6, x2 - x1)
    const subLane = subLanes[i] ?? 0
    const clipY =
      layout.linesY + linePad + (hasAnySubLane ? subLane * (laneSlotH + linePad) : 0)
    const inRange = rangeMin != null && rangeMax != null && i >= rangeMin && i <= rangeMax
    const isSelected = selectedLineIdx === i || inRange
    const isBg = line.role === 'bg'
    const issueSev = lineIssueMap.get(i)

    ctx.save()
    const isGuess = line._untimed === true
    const colors = LINE_COLORS[isGuess ? 'guess' : isBg ? 'bg' : 'main']
    // Zoomed out far, borders would run together into one bright bar.
    if (x2 - x1 < MIN_LINE_PX) {
      ctx.fillStyle = isSelected ? colors.strokeSelected : colors.stroke
      ctx.fillRect(x1, clipY, isSelected ? 2 : Math.max(0.5, (x2 - x1) * 0.6), laneSlotH)
      ctx.restore()
      continue
    }
    ctx.fillStyle = isSelected ? colors.fillSelected : colors.fill
    ctx.strokeStyle = isSelected ? colors.strokeSelected : colors.stroke
    ctx.lineWidth = isSelected ? 1.5 : 1
    if (isBg || isGuess) ctx.setLineDash([4, 2])

    ctx.beginPath()
    ctx.roundRect(x1, clipY, clipW, laneSlotH, 3)
    ctx.fill()
    ctx.stroke()
    ctx.setLineDash([])

    // Edge resize affordances on selected line
    if (isSelected && clipW >= 14) {
      ctx.fillStyle = isBg ? '#C7D2FE' : '#BFDBFE'
      ctx.fillRect(x1 + 1, clipY + 3, 2, laneSlotH - 6)
      ctx.fillRect(x1 + clipW - 3, clipY + 3, 2, laneSlotH - 6)
    }

    // Issue badge indicator on top-right of line clip
    if (issueSev && clipW >= 10) {
      ctx.fillStyle = issueSev === 'error' ? '#F43F5E' : '#F59E0B'
      ctx.beginPath()
      ctx.arc(x1 + clipW - 6, clipY + 6, 3, 0, Math.PI * 2)
      ctx.fill()
    }

    if (clipW > 24) {
      ctx.beginPath()
      ctx.rect(x1 + 4, clipY, clipW - (issueSev ? 14 : 8), laneSlotH)
      ctx.clip()
      ctx.font = '500 11px "Inter", "Segoe UI", sans-serif'
      ctx.fillStyle = isSelected ? '#FFFFFF' : colors.text
      ctx.textBaseline = 'middle'
      ctx.fillText(line.text, x1 + 6, clipY + laneSlotH / 2)
    }
    ctx.restore()
  }

  // 4. Words Track + Breath-Gap Hatch Connectors + Parked Row
  const parkedPad = 4
  const parkedH = Math.max(16, heights.parked - parkedPad * 2)

  for (let li = 0; li < lines.length; li++) {
    const line = lines[li]
    if (line.end_ms < visibleStartMs - 2000 || line.start_ms > visibleEndMs + 2000) continue
    const words = line.words ?? []
    const { y: wy, height: wordH } = getWordLane(heights, layout, hasAnySubLane, subLanes[li] ?? 0)

    const lineX = msToX(line.start_ms)
    const lineW = msToX(line.end_ms) - lineX
    if (wordsAreOneBlock(line, pps)) {
      if (words.some((w) => !w._parked)) {
        ctx.fillStyle = selectedLineIdx === li ? 'rgba(16, 185, 129, 0.7)' : 'rgba(16, 185, 129, 0.4)'
        ctx.fillRect(lineX, wy, Math.max(1, lineW - 1), wordH)
      }
      continue
    }

    for (let wi = 0; wi < words.length; wi++) {
      const word = words[wi]
      if (word._parked) {
        const px = msToX(word.start_ms)
        const pw = getParkedChipWidth(word.text)
        if (px + pw < 0 || px > w) continue
        const isSel = selectedLineIdx === li && selectedWordIdx === wi
        ctx.save()
        ctx.fillStyle = isSel ? 'rgba(168, 85, 247, 0.45)' : 'rgba(168, 85, 247, 0.25)'
        ctx.strokeStyle = isSel ? '#E9D5FF' : 'rgba(168, 85, 247, 0.78)'
        ctx.lineWidth = isSel ? 1.5 : 1
        ctx.beginPath()
        ctx.roundRect(px, layout.parkedY + parkedPad, pw, parkedH, 3)
        ctx.fill()
        ctx.stroke()

        ctx.font = '500 11px "Inter", sans-serif'
        ctx.fillStyle = '#F3E8FF'
        ctx.textBaseline = 'middle'
        ctx.fillText(word.text.trim(), px + 5, layout.parkedY + parkedPad + parkedH / 2)
        ctx.restore()
        continue
      }

      let nextPlaced = null
      for (let k = wi + 1; k < words.length; k++) {
        if (!words[k]._parked) {
          nextPlaced = words[k]
          break
        }
      }
      const nextBoundary = nextPlaced?.start_ms ?? line.end_ms
      const wEnd = word.end_ms ?? nextBoundary
      const x1 = msToX(word.start_ms)
      const x2 = msToX(wEnd)
      const cw = Math.max(4, x2 - x1)
      if (msToX(Math.max(wEnd, nextBoundary)) < -20 || x1 > w + 20) continue

      const isSel = selectedLineIdx === li && selectedWordIdx === wi
      const wordIssueSev = wordIssueMap.get(`${li}:${wi}`)

      // Explicit breath-gap hatch connector when word.end_ms < nextBoundary
      if (word.end_ms != null && word.end_ms < nextBoundary - 4) {
        const gx1 = x2
        const gx2 = msToX(nextBoundary)
        const gw = Math.max(2, gx2 - gx1)
        ctx.save()
        ctx.fillStyle = 'rgba(16, 185, 129, 0.08)'
        ctx.fillRect(gx1, wy + 2, gw, wordH - 4)
        ctx.strokeStyle = 'rgba(16, 185, 129, 0.34)'
        ctx.lineWidth = 1
        ctx.beginPath()
        for (let hx = gx1 - wordH; hx < gx2; hx += 6) {
          ctx.moveTo(Math.max(gx1, hx), wy + wordH - 2)
          ctx.lineTo(Math.min(gx2, hx + wordH), wy + 2)
        }
        ctx.stroke()

        // Distinct solid breath-end bar vs next-word start bar
        ctx.fillStyle = 'rgba(110, 231, 183, 0.72)'
        ctx.fillRect(gx1 - 1.5, wy + 2, 2, wordH - 4)
        ctx.restore()
      }

      ctx.save()
      ctx.fillStyle = isSel ? 'rgba(16, 185, 129, 0.42)' : 'rgba(16, 185, 129, 0.22)'
      ctx.strokeStyle =
        wordIssueSev === 'error'
          ? '#F43F5E'
          : isSel
            ? '#6EE7B7'
            : wordIssueSev === 'warning'
              ? '#F59E0B'
              : 'rgba(16, 185, 129, 0.78)'
      ctx.lineWidth = isSel || wordIssueSev ? 1.5 : 1
      ctx.beginPath()
      ctx.roundRect(x1, wy, cw, wordH, 3)
      ctx.fill()
      ctx.stroke()

      if (cw > 18) {
        ctx.beginPath()
        ctx.rect(x1 + 3, wy, cw - 6, wordH)
        ctx.clip()
        ctx.font = '500 11px "Inter", sans-serif'
        ctx.fillStyle = isSel ? '#FFFFFF' : 'rgba(232, 248, 240, 0.94)'
        ctx.textBaseline = 'middle'
        ctx.fillText(word.text.trim(), x1 + 5, wy + wordH / 2)
      }
      ctx.restore()
    }
  }

  // Live Hold-T Stamping Preview Span
  if (holdTPreview) {
    const px1 = msToX(holdTPreview.startMs)
    const px2 = Math.max(px1 + 4, msToX(currentMs))
    const { y: wy, height: wordH } = getWordLane(
      heights,
      layout,
      hasAnySubLane,
      subLanes[holdTPreview.lineIdx] ?? 0,
    )
    ctx.save()
    ctx.fillStyle = 'rgba(250, 204, 21, 0.22)'
    ctx.strokeStyle = '#FACC15'
    ctx.lineWidth = 1.5
    ctx.setLineDash([3, 2])
    ctx.beginPath()
    ctx.roundRect(px1, wy, px2 - px1, wordH, 3)
    ctx.fill()
    ctx.stroke()
    ctx.restore()
  }

  // 5. Magnetic Snap Guide Vertical Line
  if (snapGuideMs != null) {
    const sx = Math.round(msToX(snapGuideMs)) + 0.5
    if (sx >= 0 && sx <= w) {
      ctx.save()
      ctx.strokeStyle = 'rgba(245, 158, 11, 0.92)'
      ctx.lineWidth = 1
      ctx.setLineDash([4, 3])
      ctx.beginPath()
      ctx.moveTo(sx, layout.rulerY)
      ctx.lineTo(sx, layout.totalHeight)
      ctx.stroke()
      ctx.restore()
    }
  }

  // 6. Playhead Line & Top Handle
  const phX = Math.round(msToX(currentMs)) + 0.5
  if (phX >= -6 && phX <= w + 6) {
    ctx.strokeStyle = '#60A5FA'
    ctx.lineWidth = 1.5
    ctx.beginPath()
    ctx.moveTo(phX, 0)
    ctx.lineTo(phX, layout.totalHeight)
    ctx.stroke()

    ctx.fillStyle = '#60A5FA'
    ctx.beginPath()
    ctx.moveTo(phX - 5, 0)
    ctx.lineTo(phX + 5, 0)
    ctx.lineTo(phX + 5, 7)
    ctx.lineTo(phX, 12)
    ctx.lineTo(phX - 5, 7)
    ctx.closePath()
    ctx.fill()
  }

  ctx.restore()
}
