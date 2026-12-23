export const MIN_TIMELINE_PPS = 5
export const MAX_TIMELINE_PPS = 800

const LOG_MIN_PPS = Math.log(MIN_TIMELINE_PPS)
const LOG_MAX_PPS = Math.log(MAX_TIMELINE_PPS)

/** Clamp timeline horizontal zoom in pixels per second. */
export function clampTimelinePps(pps: number): number {
  if (!Number.isFinite(pps)) return 80
  return Math.max(MIN_TIMELINE_PPS, Math.min(MAX_TIMELINE_PPS, Math.round(pps)))
}

/** Convert pixels-per-second to a 0..100 logarithmic slider position. */
export function ppsToZoomSlider(pps: number): number {
  const clamped = clampTimelinePps(pps)
  const t = (Math.log(clamped) - LOG_MIN_PPS) / (LOG_MAX_PPS - LOG_MIN_PPS)
  return Math.max(0, Math.min(100, Math.round(t * 1000) / 10))
}

/** Convert a 0..100 logarithmic slider position back to pixels-per-second. */
export function zoomSliderToPps(sliderVal: number): number {
  const t = Math.max(0, Math.min(100, Number.isFinite(sliderVal) ? sliderVal : 0)) / 100
  const raw = Math.exp(LOG_MIN_PPS + t * (LOG_MAX_PPS - LOG_MIN_PPS))
  return clampTimelinePps(raw)
}

/** Compute the maximum valid horizontal scroll offset in ms for a viewport. */
export function maxTimelineScrollMs(durationMs: number, viewportWidth: number, pps: number): number {
  const safeDur = Math.max(1000, Number.isFinite(durationMs) ? durationMs : 30_000)
  const visibleMs = (Math.max(100, viewportWidth) / clampTimelinePps(pps)) * 1000
  // Allow slight breathing room past the final lyric while preventing endless blank scrolling
  return Math.max(0, safeDur - visibleMs * 0.75)
}

export interface AnchoredZoomParams {
  oldPps: number
  newPps: number
  scrollMs: number
  viewportWidth: number
  durationMs: number
  playheadMs: number
  isPlaying: boolean
  /** Optional cursor X in canvas-local px (for wheel zoom). */
  cursorX?: number | null
}

/**
 * Compute the new horizontal scrollMs when zooming so playback or editing never loses context:
 * - Cursor wheel zoom anchors the exact timestamp under `cursorX`.
 * - Toolbar / shortcut zoom anchors the playhead when playing or when visible in the viewport,
 *   keeping the playhead pinned at the same horizontal pixel (or at ~35% if off-screen during playback).
 * - Otherwise anchors the viewport center.
 */
export function computeAnchoredScrollMs(params: AnchoredZoomParams): number {
  const oldPps = clampTimelinePps(params.oldPps)
  const newPps = clampTimelinePps(params.newPps)
  const w = Math.max(100, params.viewportWidth)
  const oldVisibleMs = (w / oldPps) * 1000
  const maxScroll = maxTimelineScrollMs(params.durationMs, w, newPps)

  let anchorMs: number
  let anchorX: number

  if (params.cursorX != null && Number.isFinite(params.cursorX)) {
    anchorX = Math.max(0, Math.min(w, params.cursorX))
    anchorMs = params.scrollMs + (anchorX / oldPps) * 1000
  } else {
    const playheadInView =
      params.playheadMs >= params.scrollMs && params.playheadMs <= params.scrollMs + oldVisibleMs

    if (playheadInView) {
      anchorMs = params.playheadMs
      anchorX = ((params.playheadMs - params.scrollMs) / 1000) * oldPps
    } else if (params.isPlaying) {
      anchorMs = params.playheadMs
      anchorX = w * 0.35
    } else {
      anchorX = w * 0.5
      anchorMs = params.scrollMs + oldVisibleMs * 0.5
    }
  }

  const nextScroll = anchorMs - (anchorX / newPps) * 1000
  return Math.max(0, Math.min(maxScroll, nextScroll))
}

export interface ZoomBarGeometry {
  leftPct: number
  widthPct: number
  playheadPct: number
}

/** Compute normalized 0..100 percentages for the Premiere-style horizontal zoom/scroll bar. */
export function computeZoomBarGeometry(
  scrollMs: number,
  viewportWidth: number,
  pps: number,
  durationMs: number,
  playheadMs: number,
): ZoomBarGeometry {
  const safeDur = Math.max(1000, Number.isFinite(durationMs) ? durationMs : 30_000)
  const visibleMs = (Math.max(100, viewportWidth) / clampTimelinePps(pps)) * 1000
  const rawWidthPct = (visibleMs / safeDur) * 100
  const widthPct = Math.max(4, Math.min(100, rawWidthPct))
  const rawLeftPct = (Math.max(0, scrollMs) / safeDur) * 100
  const leftPct = Math.max(0, Math.min(100 - widthPct, rawLeftPct))
  const playheadPct = Math.max(0, Math.min(100, (Math.max(0, playheadMs) / safeDur) * 100))

  return { leftPct, widthPct, playheadPct }
}

export interface EdgeZoomDragResult {
  pps: number
  scrollMs: number
}

/**
 * Compute new `{ pps, scrollMs }` when dragging the left or right zoom handle
 * of the bottom timeline scroll/zoom bar.
 */
export function computeZoomFromEdgeDrag(params: {
  edge: 'left' | 'right'
  startScrollMs: number
  startVisibleMs: number
  deltaMs: number
  viewportWidth: number
  durationMs: number
}): EdgeZoomDragResult {
  const w = Math.max(100, params.viewportWidth)
  const safeDur = Math.max(1000, Number.isFinite(params.durationMs) ? params.durationMs : 30_000)
  const minVisibleMs = (w / MAX_TIMELINE_PPS) * 1000
  const maxVisibleMs = Math.max(safeDur, (w / MIN_TIMELINE_PPS) * 1000)

  const startEndMs = params.startScrollMs + params.startVisibleMs

  if (params.edge === 'left') {
    const rawLeft = Math.max(0, params.startScrollMs + params.deltaMs)
    const clampedLeft = Math.min(startEndMs - minVisibleMs, rawLeft)
    const nextVisibleMs = Math.max(minVisibleMs, Math.min(maxVisibleMs, startEndMs - clampedLeft))
    const nextPps = clampTimelinePps((w / nextVisibleMs) * 1000)
    const actualVisibleMs = (w / nextPps) * 1000
    const nextScroll = Math.max(
      0,
      Math.min(maxTimelineScrollMs(safeDur, w, nextPps), startEndMs - actualVisibleMs),
    )
    return { pps: nextPps, scrollMs: nextScroll }
  }

  const rawRight = Math.min(safeDur * 1.1, startEndMs + params.deltaMs)
  const nextVisibleMs = Math.max(
    minVisibleMs,
    Math.min(maxVisibleMs, rawRight - params.startScrollMs),
  )
  const nextPps = clampTimelinePps((w / nextVisibleMs) * 1000)
  const nextScroll = Math.max(
    0,
    Math.min(maxTimelineScrollMs(safeDur, w, nextPps), params.startScrollMs),
  )
  return { pps: nextPps, scrollMs: nextScroll }
}
