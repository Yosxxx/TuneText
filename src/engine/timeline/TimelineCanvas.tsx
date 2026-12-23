import { useCallback, useEffect, useRef, useState } from 'react'
import { soundEngine } from '@/engine/audio/soundEngine'
import { TimelineDragController, type DragContextParams } from '@/engine/timeline/dragController'
import { hitTestTimeline } from '@/engine/timeline/hitTest'
import {
  computeTrackLayout,
  renderTimeline,
  type TrackHeights,
} from '@/engine/timeline/renderer'
import { getWordEffectiveEnd, moveWord, unparkWordAt } from '@/lib/editOps'
import { isTauriRuntime, peaksUrl } from '@/lib/tauri'
import {
  clampTimelinePps,
  computeAnchoredScrollMs,
  computeZoomBarGeometry,
  computeZoomFromEdgeDrag,
  maxTimelineScrollMs,
  MIN_TIMELINE_PPS,
} from '@/lib/timelineZoom'
import { useEditorStore } from '@/store/editorStore'
import { usePlaybackStore } from '@/store/playbackStore'
import { useProjectStore } from '@/store/projectStore'
import { useUiStore } from '@/store/uiStore'

export interface TimelineCanvasProps {
  heights: TrackHeights
  fitNonce: number
}

function decodePeaksBuffer(buf: ArrayBuffer): Float32Array | null {
  if (buf.byteLength === 0) return null
  const u8 = new Uint8Array(buf)
  const out = new Float32Array(u8.length)
  for (let i = 0; i < u8.length; i++) {
    out[i] = u8[i] / 255
  }
  return out
}

function resolveDurationMs(): number {
  const playbackDur = usePlaybackStore.getState().durationMs
  const project = useProjectStore.getState().activeProject
  const doc = useEditorStore.getState().doc
  const lines = doc?.lines ?? []
  let lastLineEnd = 0
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].end_ms > lastLineEnd) lastLineEnd = lines[i].end_ms
  }
  return Math.max(
    playbackDur,
    project?.media?.duration_ms ?? 0,
    doc?.metadata.duration_ms ?? 0,
    lastLineEnd,
    30_000,
  )
}

export function TimelineCanvas({ heights, fitNonce }: TimelineCanvasProps) {
  const activeProject = useProjectStore((s) => s.activeProject)
  const hasVocals = useProjectStore((s) => s.hasVocals)
  const mediaServerPort = useProjectStore((s) => s.mediaServerPort)
  const isPlaying = usePlaybackStore((s) => s.isPlaying)

  const [cursorStyle, setCursorStyle] = useState<string>('default')

  const containerRef = useRef<HTMLDivElement | null>(null)
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const zoomBarTrackRef = useRef<HTMLDivElement | null>(null)
  const zoomBarThumbRef = useRef<HTMLDivElement | null>(null)
  const zoomBarPlayheadRef = useRef<HTMLDivElement | null>(null)
  const zoomBarDragRef = useRef<{
    mode: 'pan' | 'left' | 'right'
    startClientX: number
    startScrollMs: number
    startVisibleMs: number
    durationMs: number
    trackWidth: number
  } | null>(null)
  const heightsRef = useRef<TrackHeights>(heights)
  heightsRef.current = heights

  const sizeRef = useRef({ width: 800, height: 240 })
  const scrollMsRef = useRef(0)
  const lastPpsRef = useRef(useUiStore.getState().pps)
  const audioPeaksRef = useRef<Float32Array | null>(null)
  const vocalsPeaksRef = useRef<Float32Array | null>(null)
  const dragRef = useRef<TimelineDragController>(new TimelineDragController())
  const pendingRafRef = useRef<number | null>(null)

  const projectId = activeProject?.id ?? null
  const mediaMissing = activeProject?.media?.missing ?? false
  const hasMedia = Boolean(activeProject?.media && !mediaMissing)

  const drawFrame = useCallback(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    const hts = heightsRef.current
    const layout = computeTrackLayout(hts)
    const dpr = Math.min(window.devicePixelRatio || 1, 2)
    const w = Math.max(100, sizeRef.current.width)
    const h = Math.max(120, sizeRef.current.height, layout.totalHeight)

    const targetW = Math.floor(w * dpr)
    const targetH = Math.floor(h * dpr)
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW
      canvas.height = targetH
    }

    const editor = useEditorStore.getState()
    const playback = usePlaybackStore.getState()
    const ui = useUiStore.getState()
    const project = useProjectStore.getState()
    const currentMs = playback.getClockMs()
    const durationMs = resolveDurationMs()

    // Keep playhead in view when Follow is enabled (mutating scrollMsRef directly: 0 React re-renders)
    if (
      ui.follow &&
      !dragRef.current.isDragging() &&
      dragRef.current.getActiveKind() !== 'pan' &&
      !zoomBarDragRef.current
    ) {
      const visibleMs = (w / Math.max(MIN_TIMELINE_PPS, ui.pps)) * 1000
      if (playback.isPlaying) {
        if (currentMs < scrollMsRef.current || currentMs > scrollMsRef.current + visibleMs * 0.92) {
          scrollMsRef.current = Math.max(0, currentMs - visibleMs * 0.2)
        }
      }
    }

    // Clamp scroll within song bounds so zooming out doesn't strand the viewport in empty space
    const maxScroll = maxTimelineScrollMs(durationMs, w, ui.pps)
    if (scrollMsRef.current > maxScroll) {
      scrollMsRef.current = maxScroll
    }

    // Update bottom horizontal scroll/zoom bar directly via DOM refs (0 React re-renders at 120fps)
    const barGeo = computeZoomBarGeometry(scrollMsRef.current, w, ui.pps, durationMs, currentMs)
    const thumbEl = zoomBarThumbRef.current
    if (thumbEl) {
      thumbEl.style.left = `${barGeo.leftPct}%`
      thumbEl.style.width = `${barGeo.widthPct}%`
    }
    const phEl = zoomBarPlayheadRef.current
    if (phEl) {
      phEl.style.left = `${barGeo.playheadPct}%`
    }

    renderTimeline(ctx, {
      width: w,
      height: h,
      dpr,
      scrollMs: scrollMsRef.current,
      pps: ui.pps,
      durationMs,
      currentMs,
      heights: hts,
      layout,
      lines: editor.doc?.lines ?? [],
      subLanes: editor.subLanes,
      hasAnySubLane: editor.hasAnySubLane,
      issues: editor.issues,
      selectedLineIdx: editor.selectedLineIdx,
      selectedWordIdx: editor.selectedWordIdx,
      rangeAnchorIdx: editor.rangeAnchorIdx,
      rangeEndIdx: editor.rangeEndIdx,
      audioPeaks: audioPeaksRef.current,
      vocalsPeaks: vocalsPeaksRef.current,
      hasMedia: Boolean(project.activeProject?.media && !project.activeProject.media.missing),
      hasVocals: project.hasVocals,
      holdTPreview: ui.holdTPreview,
      loopRange: playback.loopRange,
      snapGuideMs: dragRef.current.getSnapGuideMs(),
      dragParkHover: dragRef.current.isParkHover(),
    })
  }, [])

  const scheduleDraw = useCallback(() => {
    if (pendingRafRef.current !== null) return
    pendingRafRef.current = requestAnimationFrame(() => {
      pendingRafRef.current = null
      drawFrame()
    })
  }, [drawFrame])

  // Cancel any pending rAF on unmount
  useEffect(() => {
    return () => {
      if (pendingRafRef.current !== null) {
        cancelAnimationFrame(pendingRafRef.current)
        pendingRafRef.current = null
      }
    }
  }, [])

  // Redraw when track heights prop changes
  useEffect(() => {
    scheduleDraw()
  }, [heights, scheduleDraw])

  const fitTimelineToWidth = useCallback(() => {
    const w = sizeRef.current.width
    const durationMs = resolveDurationMs()
    if (w <= 0 || durationMs <= 0) return
    const targetPps = clampTimelinePps(((w - 32) / durationMs) * 1000)
    lastPpsRef.current = targetPps
    scrollMsRef.current = 0
    useUiStore.getState().setPps(targetPps)
    scheduleDraw()
  }, [scheduleDraw])

  // Fit song duration to timeline viewport width when Fit button or shortcut is triggered
  const lastFitNonceRef = useRef(fitNonce)
  useEffect(() => {
    if (fitNonce === lastFitNonceRef.current) return
    lastFitNonceRef.current = fitNonce
    fitTimelineToWidth()
  }, [fitNonce, fitTimelineToWidth])

  const lastStoreFitNonceRef = useRef(useUiStore.getState().fitTimelineNonce)
  useEffect(() => {
    return useUiStore.subscribe((state) => {
      if (state.fitTimelineNonce !== lastStoreFitNonceRef.current) {
        lastStoreFitNonceRef.current = state.fitTimelineNonce
        fitTimelineToWidth()
      }
    })
  }, [fitTimelineToWidth])

  // Fetch binary .peaks.bin for audio & vocals stems
  useEffect(() => {
    if (!isTauriRuntime() || !projectId || mediaServerPort <= 0 || !hasMedia) {
      audioPeaksRef.current = null
      vocalsPeaksRef.current = null
      scheduleDraw()
      return
    }

    const controller = new AbortController()

    fetch(peaksUrl(mediaServerPort, projectId, 'audio'), { signal: controller.signal })
      .then((res) => (res.ok ? res.arrayBuffer() : null))
      .then((buf) => {
        audioPeaksRef.current = buf ? decodePeaksBuffer(buf) : null
        scheduleDraw()
      })
      .catch(() => {
        audioPeaksRef.current = null
        scheduleDraw()
      })

    if (hasVocals) {
      fetch(peaksUrl(mediaServerPort, projectId, 'vocals'), { signal: controller.signal })
        .then((res) => (res.ok ? res.arrayBuffer() : null))
        .then((buf) => {
          vocalsPeaksRef.current = buf ? decodePeaksBuffer(buf) : null
          scheduleDraw()
        })
        .catch(() => {
          vocalsPeaksRef.current = null
          scheduleDraw()
        })
    } else {
      vocalsPeaksRef.current = null
      scheduleDraw()
    }

    return () => controller.abort()
  }, [projectId, mediaServerPort, hasMedia, hasVocals, scheduleDraw])

  // Observe container dimensions without triggering per-frame React re-renders
  useEffect(() => {
    const el = containerRef.current
    if (!el) return
    const ro = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect
      if (!rect) return
      sizeRef.current = {
        width: Math.max(100, Math.floor(rect.width)),
        height: Math.max(120, Math.floor(rect.height)),
      }
      scheduleDraw()
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [scheduleDraw])

  // Subscribe to imperative clock + store changes
  useEffect(() => {
    const unsubClock = usePlaybackStore.getState().subscribeClock((ms) => {
      const ui = useUiStore.getState()
      if (ui.follow && !dragRef.current.isDragging() && !zoomBarDragRef.current) {
        const w = sizeRef.current.width
        const visibleMs = (w / Math.max(MIN_TIMELINE_PPS, ui.pps)) * 1000
        if (ms < scrollMsRef.current || ms > scrollMsRef.current + visibleMs * 0.92) {
          scrollMsRef.current = Math.max(0, ms - visibleMs * 0.2)
        }
      }
      scheduleDraw()
    })

    const unsubEditor = useEditorStore.subscribe(() => scheduleDraw())
    const unsubUi = useUiStore.subscribe((state) => {
      if (state.pps !== lastPpsRef.current) {
        const playback = usePlaybackStore.getState()
        scrollMsRef.current = computeAnchoredScrollMs({
          oldPps: lastPpsRef.current,
          newPps: state.pps,
          scrollMs: scrollMsRef.current,
          viewportWidth: sizeRef.current.width,
          durationMs: resolveDurationMs(),
          playheadMs: playback.getClockMs(),
          isPlaying: playback.isPlaying,
        })
        lastPpsRef.current = state.pps
      }
      scheduleDraw()
    })
    const unsubPlayback = usePlaybackStore.subscribe((state, prev) => {
      if (state.loopRange !== prev.loopRange || state.durationMs !== prev.durationMs) {
        scheduleDraw()
      }
    })
    const unsubProject = useProjectStore.subscribe((state, prev) => {
      if (state.activeProject !== prev.activeProject || state.hasVocals !== prev.hasVocals) {
        scheduleDraw()
      }
    })

    scheduleDraw()
    return () => {
      unsubClock()
      unsubEditor()
      unsubUi()
      unsubPlayback()
      unsubProject()
    }
  }, [scheduleDraw])

  // Continuous 120fps rAF draw loop while playing
  useEffect(() => {
    if (!isPlaying) return
    let rafId = 0
    const tick = () => {
      drawFrame()
      rafId = requestAnimationFrame(tick)
    }
    rafId = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(rafId)
  }, [isPlaying, drawFrame])

  // Escape cancels any active drag transaction and restores baselineDoc
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && dragRef.current.isDragging()) {
        if (dragRef.current.cancel()) {
          setCursorStyle(useUiStore.getState().activeTool === 'hand' ? 'grab' : 'default')
          scheduleDraw()
        }
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [scheduleDraw])

  // Native non-passive wheel listener for smooth horizontal scroll & cursor-centered zoom
  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return

    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      const ui = useUiStore.getState()
      const durationMs = resolveDurationMs()
      const oldPps = ui.pps

      if (e.ctrlKey || e.metaKey || e.altKey) {
        const rect = canvas.getBoundingClientRect()
        const anchorX = e.clientX - rect.left
        const factor = e.deltaY < 0 ? 1.18 : 1 / 1.18
        const nextPps = clampTimelinePps(oldPps * factor)
        if (nextPps !== oldPps) {
          const playback = usePlaybackStore.getState()
          scrollMsRef.current = computeAnchoredScrollMs({
            oldPps,
            newPps: nextPps,
            scrollMs: scrollMsRef.current,
            viewportWidth: sizeRef.current.width,
            durationMs,
            playheadMs: playback.getClockMs(),
            isPlaying: playback.isPlaying,
            cursorX: anchorX,
          })
          lastPpsRef.current = nextPps
          ui.setPps(nextPps)
          scheduleDraw()
        }
        return
      }

      const delta = e.shiftKey
        ? e.deltaY !== 0
          ? e.deltaY
          : e.deltaX
        : Math.abs(e.deltaX) > Math.abs(e.deltaY)
          ? e.deltaX
          : e.deltaY
      const shiftMs = (delta / oldPps) * 1000 * 0.9
      const maxScroll = maxTimelineScrollMs(durationMs, sizeRef.current.width, oldPps)
      scrollMsRef.current = Math.max(0, Math.min(maxScroll, scrollMsRef.current + shiftMs))
      scheduleDraw()
    }

    canvas.addEventListener('wheel', onWheel, { passive: false })
    return () => canvas.removeEventListener('wheel', onWheel)
  }, [scheduleDraw])

  const buildDragParams = useCallback(
    (e: {
      clientX: number
      clientY: number
      button: number
      ctrlKey: boolean
      altKey: boolean
      shiftKey: boolean
    }): DragContextParams | null => {
      const canvas = canvasRef.current
      if (!canvas) return null
      const rect = canvas.getBoundingClientRect()
      const ui = useUiStore.getState()
      return {
        localX: e.clientX - rect.left,
        localY: e.clientY - rect.top,
        clientX: e.clientX,
        clientY: e.clientY,
        button: e.button,
        ctrlKey: e.ctrlKey,
        altKey: e.altKey,
        shiftKey: e.shiftKey,
        pps: ui.pps,
        durationMs: resolveDurationMs(),
        tool: ui.activeTool,
        snap: ui.snap,
        heights: heightsRef.current,
        layout: computeTrackLayout(heightsRef.current),
        scrollMsRef,
      }
    },
    [],
  )

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const params = buildDragParams(e)
    if (!params) return
    const result = dragRef.current.pointerDown(params)
    if (result.handled) {
      e.currentTarget.setPointerCapture(e.pointerId)
      if (dragRef.current.getActiveKind() === 'pan') {
        setCursorStyle('grabbing')
      }
    }
    if (result.needsRender) {
      scheduleDraw()
    }
  }

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const params = buildDragParams(e)
    if (!params) return

    if (dragRef.current.isDragging()) {
      const changed = dragRef.current.pointerMove(params)
      if (changed) scheduleDraw()
      return
    }

    // Update hover cursor
    const ui = useUiStore.getState()
    if (ui.activeTool === 'hand') {
      setCursorStyle('grab')
      return
    }
    if (ui.activeTool === 'razor') {
      setCursorStyle('crosshair')
      return
    }
    const hit = dragRef.current.hitTest(params)
    switch (hit.type) {
      case 'line_left':
      case 'line_right':
      case 'word_left':
      case 'word_right':
      case 'word_breath_end':
      case 'playhead':
        setCursorStyle('ew-resize')
        break
      case 'line_body':
      case 'word_body':
      case 'parked_chip':
        setCursorStyle('pointer')
        break
      default:
        setCursorStyle('default')
        break
    }
  }

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId)
    }
    if (dragRef.current.pointerUp()) {
      setCursorStyle(useUiStore.getState().activeTool === 'hand' ? 'grab' : 'default')
      scheduleDraw()
    }
  }

  const handlePointerCancel = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId)
    }
    if (dragRef.current.cancel()) {
      setCursorStyle('default')
      scheduleDraw()
    }
  }

  const handleDoubleClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current
    if (!canvas) return
    const rect = canvas.getBoundingClientRect()
    const localX = e.clientX - rect.left
    const localY = e.clientY - rect.top
    const editor = useEditorStore.getState()
    const playback = usePlaybackStore.getState()
    const ui = useUiStore.getState()
    const layout = computeTrackLayout(heightsRef.current)

    const hit = hitTestTimeline(localX, localY, {
      scrollMs: scrollMsRef.current,
      pps: ui.pps,
      currentMs: playback.getClockMs(),
      heights: heightsRef.current,
      layout,
      lines: editor.doc?.lines ?? [],
      subLanes: editor.subLanes,
      hasAnySubLane: editor.hasAnySubLane,
    })

    if (!editor.doc || hit.lineIdx == null) return
    const line = editor.doc.lines[hit.lineIdx]
    if (!line) return

    if (hit.wordIdx != null) {
      const w = line.words?.[hit.wordIdx]
      if (!w) return
      if (w._parked) {
        editor.mutateDoc((d) => unparkWordAt(d, hit.lineIdx!, hit.wordIdx!, hit.timeMs), {
          label: 'Place parked word',
          selection: { selectedLineIdx: hit.lineIdx, selectedWordIdx: hit.wordIdx },
        })
        return
      }
      const endMs = getWordEffectiveEnd(line, hit.wordIdx)
      editor.selectWord(hit.lineIdx, hit.wordIdx)
      playback.seekTo(w.start_ms)
      soundEngine.auditionSpan(w.start_ms, endMs)
      return
    }

    editor.selectLine(hit.lineIdx, null)
    playback.seekTo(line.start_ms)
    soundEngine.auditionSpan(line.start_ms, line.end_ms)
  }

  const handleContextMenu = (e: React.MouseEvent<HTMLCanvasElement>) => {
    e.preventDefault()
    const canvas = canvasRef.current
    if (!canvas) return
    const rect = canvas.getBoundingClientRect()
    const localX = e.clientX - rect.left
    const localY = e.clientY - rect.top
    const editor = useEditorStore.getState()
    const playback = usePlaybackStore.getState()
    const ui = useUiStore.getState()
    const layout = computeTrackLayout(heightsRef.current)

    const hit = hitTestTimeline(localX, localY, {
      scrollMs: scrollMsRef.current,
      pps: ui.pps,
      currentMs: playback.getClockMs(),
      heights: heightsRef.current,
      layout,
      lines: editor.doc?.lines ?? [],
      subLanes: editor.subLanes,
      hasAnySubLane: editor.hasAnySubLane,
    })

    if (hit.type === 'word_breath_end' && hit.lineIdx != null && hit.wordIdx != null) {
      editor.selectWord(hit.lineIdx, hit.wordIdx)
      ui.openContextMenu({
        kind: 'breath_gap',
        x: e.clientX,
        y: e.clientY,
        lineIdx: hit.lineIdx,
        wordIdx: hit.wordIdx,
        timeMs: hit.timeMs,
      })
      return
    }

    if (hit.breathGap) {
      editor.selectWord(hit.breathGap.lineIdx, hit.breathGap.wordIdx)
      ui.openContextMenu({
        kind: 'breath_gap',
        x: e.clientX,
        y: e.clientY,
        lineIdx: hit.breathGap.lineIdx,
        wordIdx: hit.breathGap.wordIdx,
        timeMs: hit.timeMs,
      })
      return
    }

    if (
      hit.lineIdx != null &&
      hit.wordIdx != null &&
      (hit.type === 'word_left' ||
        hit.type === 'word_right' ||
        hit.type === 'word_body' ||
        hit.type === 'parked_chip')
    ) {
      editor.selectWord(hit.lineIdx, hit.wordIdx)
      ui.openContextMenu({
        kind: 'word',
        x: e.clientX,
        y: e.clientY,
        lineIdx: hit.lineIdx,
        wordIdx: hit.wordIdx,
        timeMs: hit.timeMs,
      })
      return
    }

    if (hit.lineIdx != null) {
      editor.selectLine(hit.lineIdx, null)
      ui.openContextMenu({
        kind: 'line',
        x: e.clientX,
        y: e.clientY,
        lineIdx: hit.lineIdx,
        timeMs: hit.timeMs,
      })
      return
    }

    ui.openContextMenu({
      kind: 'timeline',
      x: e.clientX,
      y: e.clientY,
      timeMs: hit.timeMs,
    })
  }

  const handleDragOver = (e: React.DragEvent<HTMLCanvasElement>) => {
    if (e.dataTransfer.types.includes('application/x-tunetext-word')) {
      e.preventDefault()
      e.dataTransfer.dropEffect = 'move'
    }
  }

  const handleDrop = (e: React.DragEvent<HTMLCanvasElement>) => {
    const raw = e.dataTransfer.getData('application/x-tunetext-word')
    if (!raw) return
    e.preventDefault()

    let payload: { lineIdx?: number; wordIdx?: number }
    try {
      payload = JSON.parse(raw) as { lineIdx?: number; wordIdx?: number }
    } catch {
      return
    }
    const { lineIdx, wordIdx } = payload
    if (typeof lineIdx !== 'number' || typeof wordIdx !== 'number') return

    const canvas = canvasRef.current
    if (!canvas) return
    const rect = canvas.getBoundingClientRect()
    const localX = e.clientX - rect.left
    const ui = useUiStore.getState()
    const durationMs = resolveDurationMs()
    const targetMs = Math.max(
      0,
      Math.min(durationMs, Math.round(scrollMsRef.current + (localX / ui.pps) * 1000)),
    )

    const editor = useEditorStore.getState()
    const word = editor.doc?.lines[lineIdx]?.words?.[wordIdx]
    if (!word) return

    if (word._parked) {
      editor.mutateDoc((d) => unparkWordAt(d, lineIdx, wordIdx, targetMs), {
        label: 'Place word from WordBank',
        selection: { selectedLineIdx: lineIdx, selectedWordIdx: wordIdx },
      })
    } else {
      editor.mutateDoc((d) => moveWord(d, lineIdx, wordIdx, targetMs), {
        label: 'Move word from WordBank',
        selection: { selectedLineIdx: lineIdx, selectedWordIdx: wordIdx },
      })
    }
    scheduleDraw()
  }

  const startZoomBarDrag = (
    mode: 'pan' | 'left' | 'right',
    e: React.PointerEvent<HTMLDivElement>,
  ) => {
    e.stopPropagation()
    e.preventDefault()
    const track = zoomBarTrackRef.current
    if (!track) return
    const rect = track.getBoundingClientRect()
    const ui = useUiStore.getState()
    const durationMs = resolveDurationMs()
    const visibleMs = (sizeRef.current.width / Math.max(MIN_TIMELINE_PPS, ui.pps)) * 1000

    zoomBarDragRef.current = {
      mode,
      startClientX: e.clientX,
      startScrollMs: scrollMsRef.current,
      startVisibleMs: visibleMs,
      durationMs,
      trackWidth: Math.max(40, rect.width),
    }

    const onMove = (ev: PointerEvent) => {
      const drag = zoomBarDragRef.current
      if (!drag) return
      const deltaPx = ev.clientX - drag.startClientX
      const deltaMs = (deltaPx / drag.trackWidth) * drag.durationMs

      if (drag.mode === 'pan') {
        const maxScroll = maxTimelineScrollMs(
          drag.durationMs,
          sizeRef.current.width,
          useUiStore.getState().pps,
        )
        scrollMsRef.current = Math.max(0, Math.min(maxScroll, drag.startScrollMs + deltaMs))
        scheduleDraw()
        return
      }

      const next = computeZoomFromEdgeDrag({
        edge: drag.mode,
        startScrollMs: drag.startScrollMs,
        startVisibleMs: drag.startVisibleMs,
        deltaMs,
        viewportWidth: sizeRef.current.width,
        durationMs: drag.durationMs,
      })
      scrollMsRef.current = next.scrollMs
      if (next.pps !== lastPpsRef.current) {
        lastPpsRef.current = next.pps
        useUiStore.getState().setPps(next.pps)
      }
      scheduleDraw()
    }

    const onUp = () => {
      zoomBarDragRef.current = null
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onUp)
    }

    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onUp)
  }

  const handleZoomBarTrackPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    const track = zoomBarTrackRef.current
    if (!track) return
    const rect = track.getBoundingClientRect()
    const pct = Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)))
    const durationMs = resolveDurationMs()
    const ui = useUiStore.getState()
    const visibleMs = (sizeRef.current.width / Math.max(MIN_TIMELINE_PPS, ui.pps)) * 1000
    const maxScroll = maxTimelineScrollMs(durationMs, sizeRef.current.width, ui.pps)
    scrollMsRef.current = Math.max(0, Math.min(maxScroll, pct * durationMs - visibleMs * 0.5))
    scheduleDraw()
    startZoomBarDrag('pan', e)
  }

  return (
    <div className="flex min-w-0 flex-1 flex-col overflow-hidden bg-[#161616]">
      <div ref={containerRef} className="relative min-h-0 min-w-0 flex-1 overflow-hidden bg-[#161616]">
        <canvas
          ref={canvasRef}
          style={{ cursor: cursorStyle }}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerCancel}
          onDoubleClick={handleDoubleClick}
          onContextMenu={handleContextMenu}
          onDragOver={handleDragOver}
          onDrop={handleDrop}
          className="block size-full"
        />
      </div>

      {/* Premiere-style Horizontal Scroll & Zoom Bar (drag middle to pan, drag ends to zoom) */}
      <div
        ref={zoomBarTrackRef}
        role="group"
        aria-label="Timeline horizontal zoom and scroll bar"
        onPointerDown={handleZoomBarTrackPointerDown}
        onDoubleClick={fitTimelineToWidth}
        title="Drag bar to pan · Drag left/right handles to zoom horizontally · Double-click to Fit"
        className="relative h-4 w-full shrink-0 cursor-pointer border-t border-[#303030] bg-[#141414] select-none"
      >
        {/* Playhead position indicator across full song */}
        <div
          ref={zoomBarPlayheadRef}
          className="pointer-events-none absolute top-0 bottom-0 w-[1.5px] bg-playhead/80"
          style={{ left: '0%' }}
        />

        {/* Draggable viewport thumb with left/right horizontal zoom handles */}
        <div
          ref={zoomBarThumbRef}
          onPointerDown={(e) => startZoomBarDrag('pan', e)}
          className="group/thumb absolute top-[2px] bottom-[2px] flex cursor-grab items-center justify-between rounded-full border border-[#444444] bg-[#2B2B2B]/90 transition-colors hover:border-[#5C5C5C] hover:bg-[#353535] active:cursor-grabbing"
          style={{ left: '0%', width: '100%' }}
        >
          <div
            role="slider"
            aria-label="Zoom timeline from left edge"
            onPointerDown={(e) => startZoomBarDrag('left', e)}
            className="flex h-full w-3 shrink-0 cursor-ew-resize items-center justify-center rounded-l-full"
          >
            <span className="size-1.5 rounded-full bg-muted-foreground/80 group-hover/thumb:bg-foreground" />
          </div>
          <div className="h-[2px] flex-1 rounded-full bg-muted-foreground/20" />
          <div
            role="slider"
            aria-label="Zoom timeline from right edge"
            onPointerDown={(e) => startZoomBarDrag('right', e)}
            className="flex h-full w-3 shrink-0 cursor-ew-resize items-center justify-center rounded-r-full"
          >
            <span className="size-1.5 rounded-full bg-muted-foreground/80 group-hover/thumb:bg-foreground" />
          </div>
        </div>
      </div>
    </div>
  )
}
