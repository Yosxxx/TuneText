import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  clampTimelinePps,
  computeAnchoredScrollMs,
  computeZoomBarGeometry,
  computeZoomFromEdgeDrag,
  MAX_TIMELINE_PPS,
  lowestZoom,
  ppsToZoomSlider,
  USUAL_MIN_PPS,
  zoomSliderToPps,
  zoomToFit,
} from '../timelineZoom.ts'
import {
  computeTrackLayout,
  DEFAULT_TRACK_HEIGHTS,
  fitTrackHeights,
} from '../../engine/timeline/renderer.ts'

describe('timelineZoom', () => {
  it('maps the zoom to the slider and back, also for songs that zoom out further', () => {
    assert.equal(clampTimelinePps(9999), MAX_TIMELINE_PPS)
    assert.equal(clampTimelinePps(1, USUAL_MIN_PPS), USUAL_MIN_PPS)
    for (const minPps of [USUAL_MIN_PPS, 0.4]) {
      assert.equal(ppsToZoomSlider(minPps, minPps), 0)
      assert.equal(ppsToZoomSlider(MAX_TIMELINE_PPS, minPps), 100)
      assert.ok(Math.abs(zoomSliderToPps(0, minPps) - minPps) < 1e-9)
      for (const pps of [10, 40, 80, 160, 400]) {
        const back = zoomSliderToPps(ppsToZoomSlider(pps, minPps), minPps)
        assert.ok(Math.abs(back - pps) <= pps * 0.02, `expected ~${pps}, got ${back}`)
      }
    }
  })

  it('shows the whole song, however long it is and however small the window', () => {
    for (const minutes of [0.5, 3, 4.3, 15, 60, 180]) {
      for (const width of [600, 1024, 1310, 2500]) {
        const ms = minutes * 60_000
        const pps = clampTimelinePps(zoomToFit(ms, width), lowestZoom(ms, width))
        assert.ok((ms / 1000) * pps <= width, `${minutes} min in ${width} px`)
        assert.ok(minutes < 1 || (ms / 1000) * pps > width * 0.9)
      }
    }
    assert.equal(lowestZoom(60_000, 1300), USUAL_MIN_PPS, 'short songs keep the usual limit')
  })

  it('keeps playhead pinned at its screen pixel when zooming during playback', () => {
    // Playhead at 12_000ms, scrollMs=10_000ms, oldPps=100 => playhead is 200px from left
    const nextScroll = computeAnchoredScrollMs({
      oldPps: 100,
      newPps: 200,
      scrollMs: 10_000,
      viewportWidth: 1000,
      durationMs: 180_000,
      playheadMs: 12_000,
      isPlaying: true,
    })
    // At 200 px/s, 200px = 1_000ms, so scrollMs should become 11_000ms
    assert.equal(Math.round(nextScroll), 11_000)
  })

  it('anchors off-screen playhead at 35% of viewport when zooming while playing', () => {
    const nextScroll = computeAnchoredScrollMs({
      oldPps: 80,
      newPps: 200,
      scrollMs: 0,
      viewportWidth: 1000,
      durationMs: 180_000,
      playheadMs: 60_000,
      isPlaying: true,
    })
    // At 200 px/s, 35% of 1000px = 350px = 1750ms -> scrollMs = 58_250ms
    assert.equal(Math.round(nextScroll), 58_250)
  })

  it('anchors exact timestamp under cursor when wheel zooming', () => {
    // cursorX=250 at 100 px/s -> anchorMs = 5000 + 2500 = 7500ms
    const nextScroll = computeAnchoredScrollMs({
      oldPps: 100,
      newPps: 250,
      scrollMs: 5_000,
      viewportWidth: 1000,
      durationMs: 180_000,
      playheadMs: 1_000,
      isPlaying: false,
      cursorX: 250,
    })
    // At 250 px/s, 250px = 1000ms -> scrollMs = 6500ms
    assert.equal(Math.round(nextScroll), 6_500)
  })

  it('computes Premiere-style zoom bar geometry and edge-handle zoom cleanly', () => {
    const geo = computeZoomBarGeometry(30_000, 1000, 100, 120_000, 45_000)
    // visibleMs = 10_000 / 120_000 = 8.33%
    assert.ok(geo.leftPct > 24 && geo.leftPct < 26)
    assert.ok(geo.widthPct > 8 && geo.widthPct < 9)
    assert.equal(geo.playheadPct, 37.5)

    // Dragging right edge leftwards narrows visibleMs => zooms in (higher pps)
    const zoomedIn = computeZoomFromEdgeDrag({
      edge: 'right',
      startScrollMs: 10_000,
      startVisibleMs: 10_000,
      deltaMs: -5_000,
      viewportWidth: 1000,
      durationMs: 120_000,
    })
    assert.equal(zoomedIn.pps, 200)
    assert.equal(zoomedIn.scrollMs, 10_000)

    // Dragging left edge rightwards narrows visibleMs and advances scrollMs
    const leftZoom = computeZoomFromEdgeDrag({
      edge: 'left',
      startScrollMs: 10_000,
      startVisibleMs: 10_000,
      deltaMs: 5_000,
      viewportWidth: 1000,
      durationMs: 120_000,
    })
    assert.equal(leftZoom.pps, 200)
    assert.equal(leftZoom.scrollMs, 15_000)
  })
})

describe('fitTrackHeights', () => {
  it('leaves the tracks alone when they fit', () => {
    assert.equal(fitTrackHeights(DEFAULT_TRACK_HEIGHTS, 238), DEFAULT_TRACK_HEIGHTS)
    assert.equal(fitTrackHeights(DEFAULT_TRACK_HEIGHTS, 0), DEFAULT_TRACK_HEIGHTS)
  })

  it('keeps every row, including unplaced words, inside a shorter panel', () => {
    for (const available of [237, 212, 180, 140]) {
      const layout = computeTrackLayout(fitTrackHeights(DEFAULT_TRACK_HEIGHTS, available))
      assert.ok(layout.totalHeight <= available, `${layout.totalHeight} > ${available}`)
      assert.ok(layout.totalHeight > layout.parkedY)
    }
  })
})
