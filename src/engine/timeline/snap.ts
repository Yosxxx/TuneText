import type { LyricsDoc } from '../../types/lyrics.ts'

const SNAP_PX = 8

/**
 * Times that something dragged can stick to. Whatever moves along with the drag is left out,
 * because it would hold on to its own old place.
 */
export function collectSnapCandidates(
  doc: LyricsDoc,
  songMs: number,
  moving: {
    lineIdx: number
    /** Set when one word is dragged. */
    wordIdx?: number
    /** The line moves with all its words. */
    wholeLine?: boolean
    /** Every line after this one moves too. */
    following?: boolean
  },
): number[] {
  const times = new Set<number>([0, Math.round(songMs)])
  for (let li = 0; li < doc.lines.length; li++) {
    if (moving.following && li > moving.lineIdx) break
    const line = doc.lines[li]
    const isMoving = li === moving.lineIdx
    if (isMoving && moving.wholeLine) continue
    if (!isMoving || moving.wordIdx !== undefined) {
      times.add(line.start_ms)
      times.add(line.end_ms)
    }
    line.words?.forEach((word, wi) => {
      if (word._parked || (isMoving && wi === moving.wordIdx)) return
      times.add(word.start_ms)
      if (word.end_ms != null) times.add(word.end_ms)
    })
  }
  return Array.from(times)
}

/**
 * Stick to the closest candidate. `fromMs` is where the drag began: a snap only ever goes the way
 * the user drags, so a small correction is never held back or turned around.
 */
export function findSnapMs(
  rawMs: number,
  candidates: readonly number[],
  pps: number,
  enabled: boolean,
  fromMs: number | null,
): { ms: number; guideMs: number | null } {
  let best: number | null = null
  let bestDistance = (SNAP_PX / Math.max(15, pps)) * 1000
  if (enabled) {
    for (const candidate of candidates) {
      if (fromMs !== null && (candidate - fromMs) * (rawMs - fromMs) <= 0) continue
      const distance = Math.abs(candidate - rawMs)
      if (distance <= bestDistance) {
        bestDistance = distance
        best = candidate
      }
    }
  }
  return { ms: best ?? Math.max(0, Math.round(rawMs)), guideMs: best }
}
