import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ToolStrip } from '@/components/workspace/ToolStrip'
import { isTauriRuntime, peaksUrl } from '@/lib/tauri'
import { cn } from '@/lib/utils'
import { useUiStore } from '@/store/uiStore'
import type { Line } from '@/types/lyrics'

const DEFAULT_TRACK_HEIGHTS = {
  ruler: 24,
  audio: 50,
  vocals: 44,
  lines: 54,
  words: 38,
  parked: 28,
}

type TrackKey = keyof typeof DEFAULT_TRACK_HEIGHTS

function chooseTickStepMs(pps: number): { major: number; minor: number } {
  const candidates = [
    { major: 500, minor: 100 },
    { major: 1000, minor: 250 },
    { major: 2000, minor: 500 },
    { major: 5000, minor: 1000 },
    { major: 10000, minor: 2000 },
    { major: 30000, minor: 5000 },
    { major: 60000, minor: 10000 },
  ]
  for (const c of candidates) {
    if ((c.major / 1000) * pps >= 72) return c
  }
  return candidates[candidates.length - 1]
}

function fmtRulerLabel(ms: number): string {
  const sec = Math.floor(ms / 1000)
  const mins = Math.floor(sec / 60)
  const rem = sec % 60
  const frac = Math.round((ms % 1000) / 100)
  if (frac > 0 && ms < 60_000) {
    return `${mins}:${String(rem).padStart(2, '0')}.${frac}`
  }
  return `${mins}:${String(rem).padStart(2, '0')}`
}

function computeSubLanes(lines: Line[]): Array<0 | 1> {
  let lastLane0End = -Infinity
  return lines.map((line) => {
    if (line.role === 'bg' || line.start_ms < lastLane0End - 20) {
      return 1
    }
    lastLane0End = Math.max(lastLane0End, line.end_ms)
    return 0
  })
}

/** Parse binary peaks file (supports Float32Array or Uint8Array) into normalized [0..1] peaks */
function decodePeaksBuffer(buf: ArrayBuffer): Float32Array | null {
  if (buf.byteLength === 0) return null
  // Heuristic: if divisible by 4 and values look like floats in [0..1], read as Float32Array; otherwise Uint8Array
  if (buf.byteLength >= 4 && buf.byteLength % 4 === 0) {
    const f32 = new Float32Array(buf)
    let sane = true
    const probe = Math.min(f32.length, 64)
    for (let i = 0; i < probe; i++) {
      if (!Number.isFinite(f32[i]) || f32[i] < -0.05 || f32[i] > 1.5) {
        sane = false
        break
      }
    }
    if (sane) return f32
  }
  const u8 = new Uint8Array(buf)
  const out = new Float32Array(u8.length)
  for (let i = 0; i < u8.length; i++) {
    out[i] = u8[i] / 255
  }
  return out
}

export function TimelinePanel() {
  const activeBundle = useUiStore((s) => s.activeBundle)
  const mediaServerPort = useUiStore((s) => s.mediaServerPort)
  const activeTool = useUiStore((s) => s.activeTool)
  const pps = useUiStore((s) => s.pps)
  const follow = useUiStore((s) => s.follow)
  const currentMs = useUiStore((s) => s.currentMs)
  const selectedLineIdx = useUiStore((s) => s.selectedLineIdx)
  const selectedWordIdx = useUiStore((s) => s.selectedWordIdx)
  const setPps = useUiStore((s) => s.setPps)
  const setCurrentMs = useUiStore((s) => s.setCurrentMs)
  const selectLine = useUiStore((s) => s.selectLine)
  const selectWord = useUiStore((s) => s.selectWord)

  const [headerWidth, setHeaderWidth] = useState(112)
  const [heights, setHeights] = useState(DEFAULT_TRACK_HEIGHTS)
  const [scrollMs, setScrollMs] = useState(0)
  const [canvasSize, setCanvasSize] = useState({ width: 800, height: 240 })

  const [audioPeaks, setAudioPeaks] = useState<Float32Array | null>(null)
  const [vocalsPeaks, setVocalsPeaks] = useState<Float32Array | null>(null)

  const containerRef = useRef<HTMLDivElement | null>(null)
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const dragRef = useRef<{
    mode: 'scrub' | 'pan' | null
    startX: number
    startScrollMs: number
  }>({ mode: null, startX: 0, startScrollMs: 0 })

  const project = activeBundle?.project
  const lines = activeBundle?.doc?.lines ?? []
  const port = activeBundle?.media_server_port || mediaServerPort
  const hasVocals = activeBundle?.has_vocals ?? false

  const durationMs = useMemo(() => {
    const mediaDur = project?.media?.duration_ms ?? 0
    const docDur = activeBundle?.doc?.metadata.duration_ms ?? 0
    const lastLineEnd = lines.reduce((m, l) => Math.max(m, l.end_ms), 0)
    return Math.max(mediaDur, docDur, lastLineEnd, 30_000)
  }, [project?.media?.duration_ms, activeBundle?.doc?.metadata.duration_ms, lines])

  const subLanes = useMemo(() => computeSubLanes(lines), [lines])
  const hasAnySubLane = useMemo(() => subLanes.some((l) => l === 1), [subLanes])

  // Fetch binary .peaks.bin when running in Tauri with media server
  useEffect(() => {
    if (!isTauriRuntime() || !project || port <= 0 || !project.media || project.media.missing) {
      setAudioPeaks(null)
      setVocalsPeaks(null)
      return
    }
    const controller = new AbortController()
    fetch(peaksUrl(port, project.id, 'audio'), { signal: controller.signal })
      .then((res) => (res.ok ? res.arrayBuffer() : null))
      .then((buf) => setAudioPeaks(buf ? decodePeaksBuffer(buf) : null))
      .catch(() => setAudioPeaks(null))

    if (hasVocals) {
      fetch(peaksUrl(port, project.id, 'vocals'), { signal: controller.signal })
        .then((res) => (res.ok ? res.arrayBuffer() : null))
        .then((buf) => setVocalsPeaks(buf ? decodePeaksBuffer(buf) : null))
        .catch(() => setVocalsPeaks(null))
    } else {
      setVocalsPeaks(null)
    }

    return () => controller.abort()
  }, [project?.id, project?.media?.missing, port, hasVocals, project])

  // Observe canvas container dimensions
  useEffect(() => {
    const el = containerRef.current
    if (!el) return
    const ro = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect
      if (!rect) return
      setCanvasSize({
        width: Math.max(100, Math.floor(rect.width)),
        height: Math.max(120, Math.floor(rect.height)),
      })
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  // Keep playhead in view when Follow is enabled
  useEffect(() => {
    if (!follow) return
    const visibleMs = (canvasSize.width / pps) * 1000
    if (currentMs < scrollMs || currentMs > scrollMs + visibleMs * 0.92) {
      setScrollMs(Math.max(0, currentMs - visibleMs * 0.2))
    }
  }, [currentMs, follow, canvasSize.width, pps, scrollMs])

  const handleFit = useCallback(() => {
    if (canvasSize.width <= 0 || durationMs <= 0) return
    const targetPps = Math.max(15, Math.min(400, ((canvasSize.width - 32) / durationMs) * 1000))
    setPps(targetPps)
    setScrollMs(0)
  }, [canvasSize.width, durationMs, setPps])

  // Compute track Y offsets
  const trackLayout = useMemo(() => {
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
  }, [heights])

  // High-DPI Canvas Render Loop (reactive to state changes)
  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    const dpr = Math.min(window.devicePixelRatio || 1, 2)
    const w = canvasSize.width
    const h = Math.max(canvasSize.height, trackLayout.totalHeight)

    if (canvas.width !== Math.floor(w * dpr) || canvas.height !== Math.floor(h * dpr)) {
      canvas.width = Math.floor(w * dpr)
      canvas.height = Math.floor(h * dpr)
    }

    ctx.save()
    ctx.scale(dpr, dpr)

    const msToX = (ms: number) => ((ms - scrollMs) / 1000) * pps
    const visibleStartMs = scrollMs
    const visibleEndMs = scrollMs + (w / pps) * 1000

    // Base recessed well background
    ctx.fillStyle = '#0F0F13'
    ctx.fillRect(0, 0, w, h)

    // Track lane backgrounds & crisp 1px separators
    const lanes: Array<{ y: number; h: number; bg: string }> = [
      { y: trackLayout.rulerY, h: heights.ruler, bg: '#131318' },
      { y: trackLayout.audioY, h: heights.audio, bg: '#0E0E12' },
      { y: trackLayout.vocalsY, h: heights.vocals, bg: '#0D0E11' },
      { y: trackLayout.linesY, h: heights.lines, bg: '#121217' },
      { y: trackLayout.wordsY, h: heights.words, bg: '#101015' },
      { y: trackLayout.parkedY, h: heights.parked, bg: '#0E0D13' },
    ]

    for (const lane of lanes) {
      ctx.fillStyle = lane.bg
      ctx.fillRect(0, lane.y, w, lane.h)
      ctx.fillStyle = '#26262C'
      ctx.fillRect(0, lane.y + lane.h - 1, w, 1)
    }

    // 1. Adaptive Time Ruler + subtle vertical grid
    const { major, minor } = chooseTickStepMs(pps)
    const firstMinor = Math.floor(visibleStartMs / minor) * minor
    ctx.font = '10px "JetBrains Mono", ui-monospace, monospace'
    ctx.textBaseline = 'top'

    for (let t = Math.max(0, firstMinor); t <= visibleEndMs + minor; t += minor) {
      const x = Math.round(msToX(t)) + 0.5
      if (x < -10 || x > w + 10) continue
      const isMajor = t % major === 0
      // Vertical gridline
      ctx.strokeStyle = isMajor ? 'rgba(255,255,255,0.05)' : 'rgba(255,255,255,0.018)'
      ctx.beginPath()
      ctx.moveTo(x, heights.ruler)
      ctx.lineTo(x, trackLayout.totalHeight)
      ctx.stroke()

      // Ruler tick
      ctx.strokeStyle = isMajor ? 'rgba(255,255,255,0.32)' : 'rgba(255,255,255,0.14)'
      ctx.beginPath()
      ctx.moveTo(x, isMajor ? heights.ruler - 10 : heights.ruler - 5)
      ctx.lineTo(x, heights.ruler - 1)
      ctx.stroke()

      if (isMajor) {
        ctx.fillStyle = 'rgba(220,222,235,0.68)'
        ctx.fillText(fmtRulerLabel(t), x + 4, 4)
      }
    }

    // 2. Mix & Vocals Waveforms
    const drawWaveform = (
      peaks: Float32Array | null,
      y: number,
      laneH: number,
      color: string,
      seedOffset: number,
      active: boolean,
    ) => {
      const midY = y + laneH / 2
      const maxAmp = Math.max(4, laneH * 0.42)
      ctx.fillStyle = 'rgba(255,255,255,0.04)'
      ctx.fillRect(0, Math.round(midY), w, 1)

      if (!active) return

      ctx.fillStyle = color
      const stepPx = 2
      for (let px = 0; px < w; px += stepPx) {
        const tMs = visibleStartMs + (px / pps) * 1000
        if (tMs < 0 || tMs > durationMs) continue

        let amp = 0
        if (peaks && peaks.length > 0) {
          // 1000 peaks/sec standard
          const idx = Math.min(peaks.length - 1, Math.max(0, Math.floor(tMs)))
          amp = Math.pow(Math.max(0, Math.min(1, peaks[idx])), 0.6)
        } else {
          // Deterministic subtle waveform preview when peaks are not yet generated
          const s = tMs / 1000
          const env =
            0.35 +
            0.35 * Math.abs(Math.sin(s * 1.9 + seedOffset)) +
            0.25 * Math.abs(Math.sin(s * 7.3 + seedOffset * 2.1))
          const detail = 0.4 + 0.6 * Math.abs(Math.sin(s * 23.1 + seedOffset))
          amp = Math.min(0.92, env * detail * (seedOffset > 0 ? 0.72 : 0.82))
        }
        const barH = Math.max(1.5, amp * maxAmp * 2)
        ctx.fillRect(px, midY - barH / 2, 1.35, barH)
      }
    }

    drawWaveform(
      audioPeaks,
      trackLayout.audioY,
      heights.audio,
      'rgba(56, 189, 248, 0.78)',
      0,
      Boolean(project?.media),
    )
    drawWaveform(
      vocalsPeaks,
      trackLayout.vocalsY,
      heights.vocals,
      hasVocals ? 'rgba(52, 211, 153, 0.78)' : 'rgba(52, 211, 153, 0.22)',
      1.7,
      hasVocals,
    )

    // 3. Auto-Sub-Laned Lines Track
    const linePad = 3
    const laneSlotH = hasAnySubLane
      ? Math.max(16, Math.floor((heights.lines - linePad * 3) / 2))
      : Math.max(20, heights.lines - linePad * 2)

    if (hasAnySubLane) {
      ctx.fillStyle = 'rgba(255,255,255,0.045)'
      ctx.fillRect(0, trackLayout.linesY + Math.floor(heights.lines / 2), w, 1)
    }

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i]
      if (line.end_ms < visibleStartMs || line.start_ms > visibleEndMs) continue

      const x1 = msToX(line.start_ms)
      const x2 = msToX(line.end_ms)
      const clipW = Math.max(6, x2 - x1)
      const subLane = subLanes[i]
      const clipY =
        trackLayout.linesY + linePad + (hasAnySubLane ? subLane * (laneSlotH + linePad) : 0)
      const isSelected = selectedLineIdx === i
      const isBg = line.role === 'bg'

      ctx.save()
      ctx.fillStyle = isBg
        ? isSelected
          ? 'rgba(99, 102, 241, 0.38)'
          : 'rgba(99, 102, 241, 0.22)'
        : isSelected
          ? 'rgba(37, 99, 235, 0.44)'
          : 'rgba(37, 99, 235, 0.26)'
      ctx.strokeStyle = isBg
        ? isSelected
          ? '#A5B4FC'
          : 'rgba(99, 102, 241, 0.78)'
        : isSelected
          ? '#93C5FD'
          : 'rgba(37, 99, 235, 0.82)'
      ctx.lineWidth = isSelected ? 1.5 : 1
      if (isBg) ctx.setLineDash([4, 2])

      ctx.beginPath()
      ctx.roundRect(x1, clipY, clipW, laneSlotH, 3)
      ctx.fill()
      ctx.stroke()
      ctx.setLineDash([])

      if (clipW > 24) {
        ctx.beginPath()
        ctx.rect(x1 + 4, clipY, clipW - 8, laneSlotH)
        ctx.clip()
        ctx.font = '500 11px "Inter", "Segoe UI", sans-serif'
        ctx.fillStyle = isSelected ? '#FFFFFF' : 'rgba(235, 238, 248, 0.9)'
        ctx.textBaseline = 'middle'
        ctx.fillText(line.text, x1 + 6, clipY + laneSlotH / 2)
      }
      ctx.restore()
    }

    // 4. Words Track + Breath-Gap Hatch Connectors + Parked Row
    const wordPad = 4
    const wordH = Math.max(18, heights.words - wordPad * 2)
    const parkedPad = 4
    const parkedH = Math.max(16, heights.parked - parkedPad * 2)

    for (let li = 0; li < lines.length; li++) {
      const line = lines[li]
      if (line.end_ms < visibleStartMs - 2000 || line.start_ms > visibleEndMs + 2000) continue
      const words = line.words ?? []

      for (let wi = 0; wi < words.length; wi++) {
        const word = words[wi]
        if (word._parked) {
          const px = msToX(word.start_ms)
          const pw = Math.max(28, word.text.trim().length * 7 + 12)
          if (px + pw < 0 || px > w) continue
          const isSel = selectedLineIdx === li && selectedWordIdx === wi
          ctx.fillStyle = isSel ? 'rgba(168, 85, 247, 0.45)' : 'rgba(168, 85, 247, 0.25)'
          ctx.strokeStyle = isSel ? '#E9D5FF' : 'rgba(168, 85, 247, 0.78)'
          ctx.lineWidth = isSel ? 1.5 : 1
          ctx.beginPath()
          ctx.roundRect(px, trackLayout.parkedY + parkedPad, pw, parkedH, 3)
          ctx.fill()
          ctx.stroke()

          ctx.font = '500 10px "Inter", sans-serif'
          ctx.fillStyle = '#F3E8FF'
          ctx.textBaseline = 'middle'
          ctx.fillText(word.text.trim(), px + 5, trackLayout.parkedY + parkedPad + parkedH / 2)
          continue
        }

        const nextPlaced = words.slice(wi + 1).find((nw) => !nw._parked)
        const nextBoundary = nextPlaced?.start_ms ?? line.end_ms
        const wEnd = word.end_ms ?? nextBoundary
        const x1 = msToX(word.start_ms)
        const x2 = msToX(wEnd)
        const cw = Math.max(4, x2 - x1)
        if (x2 < -20 || x1 > w + 20) continue

        const isSel = selectedLineIdx === li && selectedWordIdx === wi
        const wy = trackLayout.wordsY + wordPad

        // Draw explicit breath gap hatch connector when word.end_ms < nextBoundary
        if (word.end_ms != null && word.end_ms < nextBoundary - 15) {
          const gx1 = x2
          const gx2 = msToX(nextBoundary)
          const gw = Math.max(2, gx2 - gx1)
          ctx.save()
          ctx.fillStyle = 'rgba(16, 185, 129, 0.08)'
          ctx.fillRect(gx1, wy + 2, gw, wordH - 4)
          ctx.strokeStyle = 'rgba(16, 185, 129, 0.32)'
          ctx.lineWidth = 1
          ctx.beginPath()
          for (let hx = gx1 - wordH; hx < gx2; hx += 6) {
            ctx.moveTo(Math.max(gx1, hx), wy + wordH - 2)
            ctx.lineTo(Math.min(gx2, hx + wordH), wy + 2)
          }
          ctx.stroke()
          ctx.restore()
        }

        ctx.save()
        ctx.fillStyle = isSel ? 'rgba(16, 185, 129, 0.42)' : 'rgba(16, 185, 129, 0.22)'
        ctx.strokeStyle = isSel ? '#6EE7B7' : 'rgba(16, 185, 129, 0.78)'
        ctx.lineWidth = isSel ? 1.5 : 1
        ctx.beginPath()
        ctx.roundRect(x1, wy, cw, wordH, 3)
        ctx.fill()
        ctx.stroke()

        if (cw > 18) {
          ctx.beginPath()
          ctx.rect(x1 + 3, wy, cw - 6, wordH)
          ctx.clip()
          ctx.font = '500 10.5px "Inter", sans-serif'
          ctx.fillStyle = isSel ? '#FFFFFF' : 'rgba(232, 248, 240, 0.92)'
          ctx.textBaseline = 'middle'
          ctx.fillText(word.text.trim(), x1 + 5, wy + wordH / 2)
        }
        ctx.restore()
      }
    }

    // 5. Playhead Line & Top Handle
    const phX = Math.round(msToX(currentMs)) + 0.5
    if (phX >= -6 && phX <= w + 6) {
      ctx.strokeStyle = '#60A5FA'
      ctx.lineWidth = 1.5
      ctx.beginPath()
      ctx.moveTo(phX, 0)
      ctx.lineTo(phX, trackLayout.totalHeight)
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
  }, [
    canvasSize,
    trackLayout,
    heights,
    scrollMs,
    pps,
    durationMs,
    audioPeaks,
    vocalsPeaks,
    hasVocals,
    project,
    lines,
    subLanes,
    hasAnySubLane,
    selectedLineIdx,
    selectedWordIdx,
    currentMs,
  ])

  const xToMs = (clientX: number): number => {
    const rect = canvasRef.current?.getBoundingClientRect()
    if (!rect) return currentMs
    const localX = clientX - rect.left
    return Math.max(0, Math.min(durationMs, scrollMs + (localX / pps) * 1000))
  }

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect()
    const localY = e.clientY - rect.top
    const ms = xToMs(e.clientX)

    if (activeTool === 'hand' || e.button === 1) {
      dragRef.current = { mode: 'pan', startX: e.clientX, startScrollMs: scrollMs }
      e.currentTarget.setPointerCapture(e.pointerId)
      return
    }

    // Hit-test lines row
    if (localY >= trackLayout.linesY && localY < trackLayout.wordsY) {
      const hitIdx = lines.findIndex((l) => ms >= l.start_ms && ms <= l.end_ms)
      if (hitIdx >= 0) {
        selectLine(hitIdx, null)
        setCurrentMs(ms)
        return
      }
    }

    // Hit-test words row
    if (localY >= trackLayout.wordsY && localY < trackLayout.parkedY) {
      for (let li = 0; li < lines.length; li++) {
        const words = lines[li].words ?? []
        for (let wi = 0; wi < words.length; wi++) {
          const w = words[wi]
          if (w._parked) continue
          const next = words.slice(wi + 1).find((nw) => !nw._parked)
          const wEnd = w.end_ms ?? next?.start_ms ?? lines[li].end_ms
          if (ms >= w.start_ms && ms <= wEnd) {
            selectWord(li, wi)
            setCurrentMs(w.start_ms)
            return
          }
        }
      }
    }

    // Default: scrub playhead
    setCurrentMs(ms)
    dragRef.current = { mode: 'scrub', startX: e.clientX, startScrollMs: scrollMs }
    e.currentTarget.setPointerCapture(e.pointerId)
  }

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!dragRef.current.mode) return
    if (dragRef.current.mode === 'scrub') {
      setCurrentMs(xToMs(e.clientX))
    } else if (dragRef.current.mode === 'pan') {
      const dx = e.clientX - dragRef.current.startX
      const nextScroll = Math.max(0, dragRef.current.startScrollMs - (dx / pps) * 1000)
      setScrollMs(nextScroll)
    }
  }

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (dragRef.current.mode) {
      dragRef.current.mode = null
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId)
      }
    }
  }

  const handleWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    if (e.ctrlKey || e.metaKey) {
      e.preventDefault()
      const factor = e.deltaY < 0 ? 1.15 : 0.87
      setPps(Math.round(pps * factor))
      return
    }
    const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY
    const shiftMs = (delta / pps) * 1000 * 0.9
    setScrollMs((prev) => Math.max(0, Math.min(durationMs, prev + shiftMs)))
  }

  const startHeaderResize = (e: React.MouseEvent) => {
    e.preventDefault()
    const startX = e.clientX
    const startW = headerWidth
    const onMove = (ev: MouseEvent) => {
      setHeaderWidth(Math.max(88, Math.min(180, startW + ev.clientX - startX)))
    }
    const onUp = () => {
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
    }
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
  }

  const startTrackResize = (key: TrackKey, e: React.MouseEvent) => {
    e.preventDefault()
    const startY = e.clientY
    const startH = heights[key]
    const onMove = (ev: MouseEvent) => {
      setHeights((prev) => ({
        ...prev,
        [key]: Math.max(22, Math.min(120, startH + ev.clientY - startY)),
      }))
    }
    const onUp = () => {
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
    }
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
  }

  const trackMeta: Array<{
    key: TrackKey
    label: string
    sub?: string
    dotClass: string
  }> = [
    { key: 'ruler', label: 'Ruler', dotClass: 'bg-playhead' },
    { key: 'audio', label: 'Mix Audio', dotClass: 'bg-wave-audio' },
    { key: 'vocals', label: 'Vocals', sub: hasVocals ? 'Stem' : 'Idle', dotClass: 'bg-wave-vocals' },
    { key: 'lines', label: 'Lines', sub: 'A/B', dotClass: 'bg-track-lead' },
    { key: 'words', label: 'Words', dotClass: 'bg-track-word' },
    { key: 'parked', label: 'Parked', dotClass: 'bg-track-parked' },
  ]

  return (
    <div className="flex h-full w-full flex-col overflow-hidden bg-card">
      {/* Integrated Tool Strip Header */}
      <ToolStrip onFit={handleFit} />

      {/* Main Split: Pinned Left Track Headers + High-DPI Canvas */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {/* Left Track Headers */}
        <div
          style={{ width: headerWidth }}
          className="relative flex shrink-0 flex-col border-r border-border bg-surface-recessed select-none"
        >
          {trackMeta.map((t) => (
            <div
              key={t.key}
              style={{ height: heights[t.key] }}
              className="relative flex items-center justify-between border-b border-border px-2 text-[10px]"
            >
              <div className="flex min-w-0 items-center gap-1.5">
                <span className={cn('size-1.5 shrink-0 rounded-full', t.dotClass)} />
                <span className="truncate font-medium text-foreground/85">{t.label}</span>
              </div>
              {t.sub && (
                <span className="font-timecode shrink-0 rounded bg-card px-1 py-px text-[9px] text-muted-foreground">
                  {t.sub}
                </span>
              )}

              {/* Bottom resize handle per track */}
              {t.key !== 'ruler' && (
                <div
                  onMouseDown={(e) => startTrackResize(t.key, e)}
                  onDoubleClick={() =>
                    setHeights((prev) => ({ ...prev, [t.key]: DEFAULT_TRACK_HEIGHTS[t.key] }))
                  }
                  title="Drag to resize track · Double-click to reset"
                  className="absolute right-0 bottom-0 left-0 h-1 cursor-ns-resize hover:bg-playhead/60"
                />
              )}
            </div>
          ))}

          {/* Right edge resize sash for header column */}
          <div
            onMouseDown={startHeaderResize}
            onDoubleClick={() => setHeaderWidth(112)}
            title="Drag to resize track headers"
            className="absolute top-0 right-0 bottom-0 w-1 cursor-ew-resize hover:bg-playhead/60"
          />
        </div>

        {/* High-DPI Canvas Viewport */}
        <div ref={containerRef} className="relative min-w-0 flex-1 overflow-hidden bg-surface-recessed">
          <canvas
            ref={canvasRef}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onWheel={handleWheel}
            className={cn(
              'block size-full',
              activeTool === 'hand' ? 'cursor-grab active:cursor-grabbing' : 'cursor-crosshair',
            )}
          />
        </div>
      </div>
    </div>
  )
}
