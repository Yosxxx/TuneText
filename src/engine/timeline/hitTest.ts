import { getParkedChipWidth, getWordLane, wordsAreOneBlock, type TrackHeights, type TrackLayout } from '@/engine/timeline/renderer'
import type { Line } from '@/types/lyrics'

export type TimelineHitType =
  | 'ruler'
  | 'playhead'
  | 'line_left'
  | 'line_right'
  | 'line_body'
  | 'word_left'
  | 'word_right'
  | 'word_breath_end'
  | 'word_body'
  | 'parked_chip'
  | 'empty'

export interface TimelineHit {
  type: TimelineHitType
  timeMs: number
  lineIdx?: number
  wordIdx?: number
  breathGap?: {
    lineIdx: number
    wordIdx: number
  }
}

export interface HitTestParams {
  scrollMs: number
  pps: number
  currentMs: number
  heights: TrackHeights
  layout: TrackLayout
  lines: Line[]
  subLanes: Array<0 | 1>
  hasAnySubLane: boolean
}

export function hitTestTimeline(
  x: number,
  y: number,
  params: HitTestParams,
): TimelineHit {
  const { scrollMs, pps, currentMs, heights, layout, lines, subLanes, hasAnySubLane } = params
  const msToX = (ms: number) => ((ms - scrollMs) / 1000) * pps
  const xToMs = (px: number) => Math.max(0, Math.round(scrollMs + (px / pps) * 1000))
  const timeMs = xToMs(x)

  // 1. Playhead handle / line in ruler or top area
  const phX = msToX(currentMs)
  if (y >= layout.rulerY && y <= layout.rulerY + 14 && Math.abs(x - phX) <= 7) {
    return { type: 'playhead', timeMs: currentMs }
  }
  if (y >= layout.rulerY && y < layout.audioY) {
    return { type: 'ruler', timeMs }
  }
  // Clicking directly on the vertical playhead line in waveform lanes also grabs playhead
  if (y >= layout.audioY && y < layout.linesY && Math.abs(x - phX) <= 5) {
    return { type: 'playhead', timeMs: currentMs }
  }

  // 2. Lines track (with sub-lane awareness)
  if (y >= layout.linesY && y < layout.wordsY) {
    const linePad = 3
    const laneSlotH = hasAnySubLane
      ? Math.max(16, Math.floor((heights.lines - linePad * 3) / 2))
      : Math.max(20, heights.lines - linePad * 2)

    for (let i = lines.length - 1; i >= 0; i--) {
      const line = lines[i]
      const subLane = subLanes[i] ?? 0
      const clipY =
        layout.linesY + linePad + (hasAnySubLane ? subLane * (laneSlotH + linePad) : 0)
      if (y < clipY || y > clipY + laneSlotH) continue

      const x1 = msToX(line.start_ms)
      const x2 = msToX(line.end_ms)
      const clipW = Math.max(6, x2 - x1)
      const rightEdge = x1 + clipW
      if (x < x1 - 4 || x > rightEdge + 4) continue

      const tol = Math.min(6, clipW * 0.25)
      if (x <= x1 + tol) {
        return { type: 'line_left', lineIdx: i, timeMs }
      }
      if (x >= rightEdge - tol) {
        return { type: 'line_right', lineIdx: i, timeMs }
      }
      if (x >= x1 && x <= rightEdge) {
        return { type: 'line_body', lineIdx: i, timeMs }
      }
    }
    return { type: 'empty', timeMs }
  }

  // 3. Words track (including explicit breath-gap end handles and breath-gap hatch zone)
  if (y >= layout.wordsY && y < layout.parkedY) {
    let breathGapMatch: { lineIdx: number; wordIdx: number } | undefined

    for (let li = lines.length - 1; li >= 0; li--) {
      const line = lines[li]
      const words = line.words ?? []
      const lane = getWordLane(heights, layout, hasAnySubLane, subLanes[li] ?? 0)
      if (y < lane.y || y > lane.y + lane.height || wordsAreOneBlock(line, pps)) continue

      for (let wi = words.length - 1; wi >= 0; wi--) {
        const w = words[wi]
        if (w._parked) continue

        let nextPlaced = null
        for (let k = wi + 1; k < words.length; k++) {
          if (!words[k]._parked) {
            nextPlaced = words[k]
            break
          }
        }
        const nextBoundary = nextPlaced?.start_ms ?? line.end_ms
        const hasBreathGap = w.end_ms != null && w.end_ms < nextBoundary - 4
        const wEnd = w.end_ms ?? nextBoundary

        const x1 = msToX(w.start_ms)
        const xEnd = msToX(wEnd)
        const cw = Math.max(4, xEnd - x1)
        const rightVisual = x1 + cw
        const tol = Math.min(6, cw * 0.25)

        if (hasBreathGap) {
          const xNext = msToX(nextBoundary)
          if (Math.abs(x - xEnd) <= Math.max(4, tol)) {
            return { type: 'word_breath_end', lineIdx: li, wordIdx: wi, timeMs }
          }
          if (x > xEnd && x < xNext) {
            breathGapMatch = { lineIdx: li, wordIdx: wi }
          }
        }

        const isLastPlaced = nextPlaced == null
        const leftSlack = wi === 0 ? 4 : 0
        const rightSlack = isLastPlaced && !hasBreathGap ? 4 : 0

        if (x >= x1 - leftSlack && x <= rightVisual + rightSlack) {
          if (x <= x1 + tol) {
            return { type: 'word_left', lineIdx: li, wordIdx: wi, timeMs }
          }
          if (x >= rightVisual - tol) {
            return {
              type: hasBreathGap ? 'word_breath_end' : 'word_right',
              lineIdx: li,
              wordIdx: wi,
              timeMs,
            }
          }
          return { type: 'word_body', lineIdx: li, wordIdx: wi, timeMs }
        }
      }
    }

    return { type: 'empty', timeMs, breathGap: breathGapMatch }
  }

  // 4. Parked chips track
  if (y >= layout.parkedY && y <= layout.totalHeight) {
    const parkedPad = 4
    const parkedH = Math.max(16, heights.parked - parkedPad * 2)
    const py = layout.parkedY + parkedPad
    if (y < py || y > py + parkedH) {
      return { type: 'empty', timeMs }
    }

    for (let li = lines.length - 1; li >= 0; li--) {
      const words = lines[li].words ?? []
      for (let wi = words.length - 1; wi >= 0; wi--) {
        const w = words[wi]
        if (!w._parked) continue
        const px = msToX(w.start_ms)
        const pw = getParkedChipWidth(w.text)
        if (x >= px && x <= px + pw) {
          return { type: 'parked_chip', lineIdx: li, wordIdx: wi, timeMs }
        }
      }
    }
  }

  return { type: 'empty', timeMs }
}
