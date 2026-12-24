import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MutableRefObject,
  type PointerEvent as ReactPointerEvent,
} from 'react'
import {
  Disc3,
  Pause,
  Play,
  SkipBack,
  SkipForward,
  Subtitles,
} from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { soundEngine, soundEngineActiveForStem } from '@/engine/audio/soundEngine'
import { fmtTimeMs } from '@/lib/format'
import type { TimingIssue } from '@/lib/issues'
import { logAction, logError } from '@/lib/logger'
import { isWordActive } from '@/lib/lyricSync'
import { isTauriRuntime, mediaUrl } from '@/lib/tauri'
import { cn } from '@/lib/utils'
import { useEditorStore } from '@/store/editorStore'
import { usePlaybackStore } from '@/store/playbackStore'
import { useProjectStore } from '@/store/projectStore'
import { useUiStore } from '@/store/uiStore'
import type { Line } from '@/types/lyrics'

interface ActiveLineIndices {
  leadIdx: number | null
  bgIdx: number | null
}

type WordSpan = HTMLSpanElement | null

const LYRIC_COLOR = '#FFFFFF'
const ACTIVE_LYRIC_COLOR = '#FACC15'
const SPEED_OPTIONS = [0.5, 1, 1.5, 2] as const
const SCRUB_PAD = 10
const SCRUB_RULER_BASE = 14
const SCRUB_TRACK_Y = 23

function getReadyStemSig(): string {
  return `${soundEngine.isReady('mix') ? '1' : '0'}:${soundEngine.isReady('vocals') ? '1' : '0'}`
}

function findActiveLineIndices(lines: Line[], ms: number): ActiveLineIndices {
  let leadIdx: number | null = null
  let bgIdx: number | null = null

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    const inRange = ms >= line.start_ms && ms <= line.end_ms
    if (inRange) {
      if (line.role === 'bg') {
        if (bgIdx === null) bgIdx = i
      } else if (leadIdx === null) {
        leadIdx = i
      }
    }
  }
  return { leadIdx, bgIdx }
}

function getWordEndMs(line: Line, wordIdx: number): number {
  const words = line.words ?? []
  const w = words[wordIdx]
  if (!w) return line.end_ms
  let nextPlacedStart: number | undefined
  for (let j = wordIdx + 1; j < words.length; j++) {
    if (!words[j]._parked) {
      nextPlacedStart = words[j].start_ms
      break
    }
  }
  return w.end_ms ?? nextPlacedStart ?? line.end_ms
}

function parseTimecodeToMs(raw: string): number | null {
  const trimmed = raw.trim()
  if (!trimmed) return null
  const m = trimmed.match(/^(?:(\d+):)?(?:(\d+):)?(\d+(?:\.\d+)?)$/)
  if (!m) return null
  let secs = 0
  if (m[1] !== undefined && m[2] !== undefined) {
    secs = Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3])
  } else if (m[1] !== undefined) {
    secs = Number(m[1]) * 60 + Number(m[3])
  } else {
    secs = Number(m[3])
  }
  return Number.isFinite(secs) ? Math.round(secs * 1000) : null
}

function readCssToken(name: string, fallback: string): string {
  if (typeof window === 'undefined' || typeof document === 'undefined') return fallback
  const val = getComputedStyle(document.documentElement).getPropertyValue(name).trim()
  return val || fallback
}

function highlightLine(
  line: Line | null,
  ms: number,
  spans: WordSpan[],
  lineEl: HTMLDivElement | null,
): void {
  if (!line) return
  const words = line.words ?? []
  if (words.length === 0) {
    if (lineEl) {
      const active = ms >= line.start_ms && ms < line.end_ms
      lineEl.style.color = active ? ACTIVE_LYRIC_COLOR : LYRIC_COLOR
    }
    return
  }
  for (let idx = 0; idx < words.length; idx++) {
    const span = spans[idx]
    if (!span) continue
    const active = isWordActive(words[idx], getWordEndMs(line, idx), ms)
    span.style.color = active ? ACTIVE_LYRIC_COLOR : LYRIC_COLOR
  }
}

export function ProgramPanel() {
  const activeProject = useProjectStore((s) => s.activeProject)
  const activeBundle = useProjectStore((s) => s.activeBundle)
  const mediaServerPort = useProjectStore((s) => s.mediaServerPort)
  const mediaVersion = useProjectStore((s) => s.mediaVersion)

  const doc = useEditorStore((s) => s.doc)
  const issues = useEditorStore((s) => s.issues)
  const selectLine = useEditorStore((s) => s.selectLine)

  const isPlaying = usePlaybackStore((s) => s.isPlaying)
  const stemMode = usePlaybackStore((s) => s.stemMode)
  const playbackRate = usePlaybackStore((s) => s.playbackRate)
  const storeDurationMs = usePlaybackStore((s) => s.durationMs)
  const seekNonce = usePlaybackStore((s) => s.seekNonce)
  const setIsPlaying = usePlaybackStore((s) => s.setIsPlaying)
  const togglePlay = usePlaybackStore((s) => s.togglePlay)
  const seekTo = usePlaybackStore((s) => s.seekTo)
  const setPlaybackRate = usePlaybackStore((s) => s.setPlaybackRate)

  const karaokePreview = useUiStore((s) => s.karaokePreview)
  const toggleKaraokePreview = useUiStore((s) => s.toggleKaraokePreview)
  const openContextMenu = useUiStore((s) => s.openContextMenu)

  const mediaRef = useRef<HTMLMediaElement | null>(null)
  const tcInputRef = useRef<HTMLInputElement | null>(null)
  const scrubBoxRef = useRef<HTMLDivElement | null>(null)
  const scrubCanvasRef = useRef<HTMLCanvasElement | null>(null)
  const scrubFillRef = useRef<HTMLDivElement | null>(null)
  const scrubPlayheadRef = useRef<HTMLDivElement | null>(null)
  const scrubTipRef = useRef<HTMLDivElement | null>(null)
  const scrubDraggingRef = useRef(false)
  const startedStemsSigRef = useRef<string | null>(null)
  const startedRateRef = useRef<number>(1)
  const lastLoopWrapPerfRef = useRef<number>(-Infinity)

  const leadWordRefs = useRef<WordSpan[]>([])
  const bgWordRefs = useRef<WordSpan[]>([])
  const leadFallbackRef = useRef<HTMLDivElement | null>(null)
  const bgFallbackRef = useRef<HTMLDivElement | null>(null)

  const [coverError, setCoverError] = useState(false)
  const [activeIndices, setActiveIndices] = useState<ActiveLineIndices>(() =>
    findActiveLineIndices(doc?.lines ?? [], usePlaybackStore.getState().getClockMs()),
  )

  const project = activeProject ?? activeBundle?.project ?? null
  const lines = doc?.lines ?? []
  const media = project?.media
  const isVideo = media?.kind === 'video'
  const port = activeBundle?.media_server_port || mediaServerPort
  const hasRealMediaStream = Boolean(isTauriRuntime() && port > 0 && project && media && !media.missing)

  // Always point HTML <video>/<audio> to the primary 'media' endpoint; Web Audio handles stem mixing.
  const mediaSrc =
    hasRealMediaStream && project ? `${mediaUrl(port, project.id, 'media')}?v=${mediaVersion}` : null
  const coverSrc =
    hasRealMediaStream && project && !isVideo ? mediaUrl(port, project.id, 'cover') : null

  useEffect(() => {
    setCoverError(false)
  }, [project?.id, coverSrc])

  const durationMs = useMemo(() => {
    const mediaDur = media?.duration_ms ?? 0
    const docDur = doc?.metadata.duration_ms ?? 0
    const lastLineEnd = lines.reduce((m, l) => Math.max(m, l.end_ms), 0)
    return Math.max(storeDurationMs, mediaDur, docDur, lastLineEnd, 1000)
  }, [storeDurationMs, media?.duration_ms, doc?.metadata.duration_ms, lines])

  const linesRef = useRef(lines)
  linesRef.current = lines
  const issuesRef = useRef<TimingIssue[]>(issues)
  issuesRef.current = issues
  const durationMsRef = useRef(durationMs)
  durationMsRef.current = durationMs
  const activeIndicesRef = useRef(activeIndices)
  activeIndicesRef.current = activeIndices

  const drawScrubBar = useCallback(() => {
    const box = scrubBoxRef.current
    const cv = scrubCanvasRef.current
    if (!box || !cv) return
    const w = box.clientWidth
    const h = box.clientHeight
    if (!w || !h) return

    const ctx = typeof cv.getContext === 'function' ? cv.getContext('2d') : null
    if (!ctx) return

    const dpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1
    const targetW = Math.round(w * dpr)
    const targetH = Math.round(h * dpr)
    if (cv.width !== targetW || cv.height !== targetH) {
      cv.width = targetW
      cv.height = targetH
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.clearRect(0, 0, w, h)

    const tw = Math.max(1, w - SCRUB_PAD * 2)
    const durSec = Math.max(0.001, durationMsRef.current / 1000)
    const pps = tw / durSec
    const xAtSec = (sec: number) => SCRUB_PAD + sec * pps

    const mutedFg = readCssToken('--muted-foreground', '#9A9A9A')
    const trackBg = readCssToken('--secondary', '#282828')
    const errCol = readCssToken('--status-err', '#F43F5E')
    const warnCol = readCssToken('--status-warn', '#F59E0B')
    const lineTickCol = readCssToken('--playhead', '#60A5FA')
    const cardBg = readCssToken('--card', '#1E1E1E')

    // Adaptive ruler ticks (Premiere-style fine ticks)
    const steps = [1, 2, 5, 10, 15, 30, 60, 120, 300]
    const major = steps.find((s) => s * pps >= 56) ?? 300
    const minor = major / 5

    if (minor * pps >= 5) {
      ctx.strokeStyle = mutedFg
      ctx.globalAlpha = 0.4
      ctx.lineWidth = 1
      ctx.beginPath()
      for (let t = 0; t <= durSec + 0.001; t += minor) {
        const px = Math.round(xAtSec(t)) + 0.5
        ctx.moveTo(px, SCRUB_RULER_BASE - 4)
        ctx.lineTo(px, SCRUB_RULER_BASE)
      }
      ctx.stroke()
    }

    ctx.globalAlpha = 0.85
    ctx.strokeStyle = mutedFg
    ctx.lineWidth = 1
    ctx.beginPath()
    for (let t = 0; t <= durSec + 0.001; t += major) {
      const px = Math.round(xAtSec(t)) + 0.5
      ctx.moveTo(px, SCRUB_RULER_BASE - 8)
      ctx.lineTo(px, SCRUB_RULER_BASE)
    }
    ctx.stroke()

    // Flat track
    ctx.globalAlpha = 1
    ctx.fillStyle = trackBg
    ctx.beginPath()
    if (typeof ctx.roundRect === 'function') {
      ctx.roundRect(SCRUB_PAD, SCRUB_TRACK_Y - 2, tw, 4, 2)
    } else {
      ctx.rect(SCRUB_PAD, SCRUB_TRACK_Y - 2, tw, 4)
    }
    ctx.fill()

    // Lyric line tick markers (amber/red for lines with issues)
    const currentLines = linesRef.current
    if (currentLines.length > 0) {
      const sevMap = new Map<number, 'error' | 'warning'>()
      for (const issue of issuesRef.current) {
        if (sevMap.get(issue.lineIdx) !== 'error') {
          sevMap.set(issue.lineIdx, issue.severity)
        }
      }
      for (let i = 0; i < currentLines.length; i++) {
        const l = currentLines[i]
        const sev = sevMap.get(i)
        const px = Math.max(
          SCRUB_PAD,
          Math.min(w - SCRUB_PAD, Math.round(xAtSec(l.start_ms / 1000))),
        )
        if (sev) {
          ctx.fillStyle = sev === 'error' ? errCol : warnCol
          ctx.globalAlpha = 1
          ctx.fillRect(px, SCRUB_TRACK_Y - 5, 2, 10)
        } else {
          ctx.fillStyle = lineTickCol
          ctx.globalAlpha = 0.6
          ctx.fillRect(px, SCRUB_TRACK_Y - 3, 1, 6)
          ctx.globalAlpha = 1
        }
      }
    }

    // Round end caps
    ctx.strokeStyle = mutedFg
    ctx.lineWidth = 1.5
    ctx.fillStyle = cardBg
    for (const cx of [SCRUB_PAD - 1, w - SCRUB_PAD + 1]) {
      ctx.beginPath()
      ctx.arc(cx, SCRUB_TRACK_Y, 4, 0, Math.PI * 2)
      ctx.fill()
      ctx.stroke()
    }
  }, [])

  const syncVisualsToClock = useCallback((ms: number) => {
    const tcEl = tcInputRef.current
    if (tcEl && (typeof document === 'undefined' || document.activeElement !== tcEl)) {
      tcEl.value = fmtTimeMs(ms)
    }

    const box = scrubBoxRef.current
    if (box) {
      const tw = Math.max(1, box.clientWidth - SCRUB_PAD * 2)
      const dur = durationMsRef.current
      const f = dur > 0 ? Math.max(0, Math.min(1, ms / dur)) : 0
      if (scrubPlayheadRef.current) {
        scrubPlayheadRef.current.style.transform = `translateX(${SCRUB_PAD + f * tw}px)`
      }
      if (scrubFillRef.current) {
        scrubFillRef.current.style.width = `${f * tw}px`
      }
    }

    const currentLines = linesRef.current
    const next = findActiveLineIndices(currentLines, ms)
    const prev = activeIndicesRef.current

    if (
      next.leadIdx !== prev.leadIdx ||
      next.bgIdx !== prev.bgIdx
    ) {
      activeIndicesRef.current = next
      setActiveIndices(next)
    }

    highlightLine(
      next.leadIdx !== null ? currentLines[next.leadIdx] ?? null : null,
      ms,
      leadWordRefs.current,
      leadFallbackRef.current,
    )
    highlightLine(
      next.bgIdx !== null ? currentLines[next.bgIdx] ?? null : null,
      ms,
      bgWordRefs.current,
      bgFallbackRef.current,
    )
  }, [])

  // Subscribe to imperative playback clock (zero per-frame React re-renders)
  useEffect(() => {
    syncVisualsToClock(usePlaybackStore.getState().getClockMs())
    return usePlaybackStore.getState().subscribeClock(syncVisualsToClock)
  }, [syncVisualsToClock])

  // Re-sync visuals whenever lines change while paused/playing
  useEffect(() => {
    syncVisualsToClock(usePlaybackStore.getState().getClockMs())
  }, [lines, activeIndices.leadIdx, activeIndices.bgIdx, syncVisualsToClock])

  // Redraw scrub canvas on ResizeObserver & data changes
  useEffect(() => {
    drawScrubBar()
    const box = scrubBoxRef.current
    if (!box || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(() => {
      drawScrubBar()
      syncVisualsToClock(usePlaybackStore.getState().getClockMs())
    })
    ro.observe(box)
    return () => ro.disconnect()
  }, [lines, issues, durationMs, drawScrubBar, syncVisualsToClock])

  // Keep HTMLMediaElement muted when soundEngine is active & handle mid-playback stem/rate changes
  useEffect(() => {
    const syncAudioHandoff = () => {
      const pb = usePlaybackStore.getState()
      const engineActive = soundEngineActiveForStem(pb.stemMode)
      const el = mediaRef.current
      if (el) {
        el.muted = engineActive
        el.playbackRate = pb.playbackRate
      }

      if (pb.isPlaying) {
        if (engineActive) {
          const readySig = getReadyStemSig()
          const enginePlaying = soundEngine.getPlaybackMs() !== null
          const needsBlendResync =
            pb.stemMode === 'blend' &&
            enginePlaying &&
            startedStemsSigRef.current !== readySig
          const rateChanged = enginePlaying && startedRateRef.current !== pb.playbackRate
          if (!enginePlaying || needsBlendResync || rateChanged) {
            soundEngine.playFrom(pb.getClockMs(), pb.playbackRate)
            startedStemsSigRef.current = soundEngine.getPlaybackMs() !== null ? readySig : null
            startedRateRef.current = pb.playbackRate
          }
        } else {
          if (soundEngine.getPlaybackMs() !== null) {
            soundEngine.stop()
          }
          startedStemsSigRef.current = null
          if (el && hasRealMediaStream) {
            const clockMs = pb.getClockMs()
            if (Math.abs(el.currentTime * 1000 - clockMs) > 120) {
              el.currentTime = clockMs / 1000
            }
            if (el.paused) {
              el.play().catch(() => {})
            }
          }
        }
      }
    }

    syncAudioHandoff()
    return soundEngine.subscribeReady(syncAudioHandoff)
  }, [stemMode, playbackRate, hasRealMediaStream, mediaSrc])

  /** The song file could not be opened. The clock must not run on in silence. */
  const unplayableRef = useRef(false)
  const stopUnplayable = useCallback(() => {
    // The separate sound may still work.
    if (!unplayableRef.current || soundEngineActiveForStem(usePlaybackStore.getState().stemMode)) {
      return
    }
    setIsPlaying(false)
    toast.error(
      "TuneText can't play this song file. Choose another one with File > Choose song file.",
      { id: 'song-not-playable', duration: 15_000 },
    )
  }, [setIsPlaying])

  useEffect(() => {
    if (isPlaying) stopUnplayable()
  }, [isPlaying, stopUnplayable])

  const mediaPath = project?.media?.path
  useEffect(() => {
    unplayableRef.current = false
  }, [project?.id, mediaPath])

  /** A newly opened file starts at 0: go to where the song is, and play if it is playing. */
  const handleMediaLoaded = () => {
    const el = mediaRef.current
    const pb = usePlaybackStore.getState()
    if (!el) return
    unplayableRef.current = false
    if (Math.abs(el.currentTime * 1000 - pb.getClockMs()) > 60) {
      el.currentTime = pb.getClockMs() / 1000
    }
    if (pb.isPlaying && el.paused) el.play().catch(() => {})
  }

  // After a read error the picture stays frozen until the file is opened again.
  const lastReloadRef = useRef(-Infinity)
  const handleMediaError = () => {
    const now = performance.now()
    logError('program', 'media:error', mediaRef.current?.error?.message ?? 'Unknown media error')
    if (now - lastReloadRef.current < 5000) {
      // Opening it again did not help.
      unplayableRef.current = true
      stopUnplayable()
      return
    }
    lastReloadRef.current = now
    useProjectStore.getState().reloadMedia()
  }

  // Perform ONE explicit seek when seekNonce increments
  useEffect(() => {
    const pb = usePlaybackStore.getState()
    const targetMs = pb.seekTargetMs
    const el = mediaRef.current
    if (el && hasRealMediaStream) {
      el.currentTime = targetMs / 1000
    }
    if (pb.isPlaying && soundEngineActiveForStem(pb.stemMode)) {
      const readySig = getReadyStemSig()
      soundEngine.playFrom(targetMs, pb.playbackRate)
      startedStemsSigRef.current = soundEngine.getPlaybackMs() !== null ? readySig : null
      startedRateRef.current = pb.playbackRate
    }
  }, [seekNonce, hasRealMediaStream])

  // Single requestAnimationFrame playback loop (drives soundEngine / media / preview clock passively)
  useEffect(() => {
    const el = mediaRef.current

    if (!isPlaying) {
      startedStemsSigRef.current = null
      lastLoopWrapPerfRef.current = -Infinity
      soundEngine.stop()
      if (el && !el.paused) {
        el.pause()
      }
      return
    }

    const pbStart = usePlaybackStore.getState()
    const startMs = pbStart.getClockMs()
    const engineActive = soundEngineActiveForStem(pbStart.stemMode)

    if (el && hasRealMediaStream) {
      el.muted = engineActive
      el.playbackRate = pbStart.playbackRate
      if (Math.abs(el.currentTime * 1000 - startMs) > 60) {
        el.currentTime = startMs / 1000
      }
      el.play().catch((err: unknown) => {
        // A broken or replaced file is opened again by handleMediaError, which then goes on playing.
        const blocked = err instanceof DOMException && err.name === 'NotAllowedError'
        if (blocked && !soundEngineActiveForStem(usePlaybackStore.getState().stemMode)) {
          usePlaybackStore.getState().setIsPlaying(false)
        }
      })
    }

    if (engineActive) {
      const readySig = getReadyStemSig()
      soundEngine.playFrom(startMs, pbStart.playbackRate)
      startedStemsSigRef.current = soundEngine.getPlaybackMs() !== null ? readySig : null
      startedRateRef.current = pbStart.playbackRate
    }

    let rafId = 0
    let lastPerf = performance.now()

    const tick = (now: number) => {
      const pb = usePlaybackStore.getState()
      if (!pb.isPlaying) return

      const dt = now - lastPerf
      lastPerf = now

      const activeEngine = soundEngineActiveForStem(pb.stemMode)
      const engineMs = activeEngine ? soundEngine.getPlaybackMs() : null
      const mediaEl = mediaRef.current

      let nextMs: number
      if (engineMs !== null) {
        nextMs = engineMs
        if (
          mediaEl &&
          hasRealMediaStream &&
          isVideo &&
          Math.abs(mediaEl.currentTime * 1000 - nextMs) > 250
        ) {
          mediaEl.currentTime = nextMs / 1000
        }
      } else if (mediaEl && hasRealMediaStream && !mediaEl.paused) {
        nextMs = mediaEl.currentTime * 1000
      } else {
        nextMs = pb.getClockMs() + dt * pb.playbackRate
      }

      if (pb.loopRange && nextMs >= pb.loopRange.endMs) {
        const isWrapCooldown = now - lastLoopWrapPerfRef.current < 80
        const isFallbackSeeking = engineMs === null && Boolean(mediaEl?.seeking)
        if (!isWrapCooldown && !isFallbackSeeking) {
          lastLoopWrapPerfRef.current = now
          pb.seekTo(pb.loopRange.startMs)
        }
        lastPerf = now
        rafId = requestAnimationFrame(tick)
        return
      }

      if (pb.stopAtMs !== null && nextMs >= pb.stopAtMs) {
        pb.setClockMsPassive(pb.stopAtMs)
        pb.setIsPlaying(false)
        return
      }

      if (durationMs > 0 && nextMs >= durationMs) {
        pb.setClockMsPassive(durationMs)
        pb.setIsPlaying(false)
        return
      }

      pb.setClockMsPassive(nextMs)
      rafId = requestAnimationFrame(tick)
    }

    rafId = requestAnimationFrame(tick)

    return () => {
      cancelAnimationFrame(rafId)
      startedStemsSigRef.current = null
      lastLoopWrapPerfRef.current = -Infinity
      soundEngine.stop()
      if (mediaRef.current && !mediaRef.current.paused) {
        mediaRef.current.pause()
      }
    }
  }, [isPlaying, hasRealMediaStream, isVideo, durationMs, mediaSrc])

  const jumpLine = (dir: -1 | 1) => {
    if (lines.length === 0) return
    const currentMs = usePlaybackStore.getState().getClockMs()
    if (dir === -1) {
      for (let i = lines.length - 1; i >= 0; i--) {
        if (lines[i].start_ms < currentMs - 150) {
          seekTo(lines[i].start_ms)
          selectLine(i, 0)
          logAction('program', 'jumpPreviousLine', { lineIdx: i })
          return
        }
      }
      seekTo(lines[0].start_ms)
      selectLine(0, 0)
      logAction('program', 'jumpPreviousLine', { lineIdx: 0 })
    } else {
      for (let i = 0; i < lines.length; i++) {
        if (lines[i].start_ms > currentMs + 100) {
          seekTo(lines[i].start_ms)
          selectLine(i, 0)
          logAction('program', 'jumpNextLine', { lineIdx: i })
          return
        }
      }
    }
  }

  const scrubMsFromClientX = (clientX: number): number => {
    const box = scrubBoxRef.current
    if (!box) return 0
    const rect = box.getBoundingClientRect()
    const tw = Math.max(1, box.clientWidth - SCRUB_PAD * 2)
    const frac = Math.max(0, Math.min(1, (clientX - rect.left - SCRUB_PAD) / tw))
    return Math.round(frac * durationMsRef.current)
  }

  const handleScrubPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return
    e.preventDefault()
    scrubDraggingRef.current = true
    e.currentTarget.setPointerCapture?.(e.pointerId)
    const ms = scrubMsFromClientX(e.clientX)
    seekTo(ms)
    if (!usePlaybackStore.getState().isPlaying) {
      soundEngine.scrubGrain(ms, 70)
    }
  }

  const handleScrubPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const box = scrubBoxRef.current
    const tip = scrubTipRef.current
    const ms = scrubMsFromClientX(e.clientX)

    if (box && tip) {
      const rect = box.getBoundingClientRect()
      const relX = Math.max(16, Math.min(rect.width - 16, e.clientX - rect.left))
      tip.textContent = fmtTimeMs(ms)
      tip.style.display = 'block'
      tip.style.left = `${relX}px`
    }

    if (scrubDraggingRef.current) {
      seekTo(ms)
      if (!usePlaybackStore.getState().isPlaying) {
        soundEngine.scrubGrain(ms, 70)
      }
    }
  }

  const handleScrubPointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!scrubDraggingRef.current) return
    scrubDraggingRef.current = false
    try {
      e.currentTarget.releasePointerCapture?.(e.pointerId)
    } catch {
      // ignore if capture was already released
    }
    logAction('program', 'scrubBarSeek', { ms: Math.round(usePlaybackStore.getState().getClockMs()) })
  }

  const handleScrubPointerLeave = () => {
    if (!scrubDraggingRef.current && scrubTipRef.current) {
      scrubTipRef.current.style.display = 'none'
    }
  }

  const handleTimecodePointerDown = (e: ReactPointerEvent<HTMLInputElement>) => {
    const el = tcInputRef.current
    if (!el || e.button !== 0 || document.activeElement === el) return
    e.preventDefault()

    let lastX = e.clientX
    let moved = false
    let curMs = usePlaybackStore.getState().getClockMs()
    if (usePlaybackStore.getState().isPlaying) {
      setIsPlaying(false)
    }
    if (typeof document !== 'undefined') {
      document.body.style.cursor = 'ew-resize'
    }

    const onMove = (ev: PointerEvent) => {
      const dx = ev.clientX - lastX
      lastX = ev.clientX
      if (!dx) return
      moved = true
      const per = ev.ctrlKey || ev.altKey ? 100 : ev.shiftKey ? 10 : 1
      curMs = Math.max(0, Math.min(durationMsRef.current, curMs + dx * per))
      seekTo(curMs)
      soundEngine.scrubGrain(curMs, 70)
      if (tcInputRef.current) {
        tcInputRef.current.value = fmtTimeMs(curMs)
      }
    }

    const onUp = () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      if (typeof document !== 'undefined') {
        document.body.style.cursor = ''
      }
      if (!moved) {
        el.focus()
        el.select()
      } else {
        logAction('program', 'scrubTimecode', { ms: Math.round(curMs) })
      }
    }

    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
  }

  const commitTimecodeInput = () => {
    const el = tcInputRef.current
    if (!el) return
    const parsed = parseTimecodeToMs(el.value)
    if (parsed !== null) {
      const clamped = Math.max(0, Math.min(durationMsRef.current, parsed))
      seekTo(clamped)
      logAction('program', 'editTimecode', { ms: clamped })
      el.value = fmtTimeMs(clamped)
    } else {
      el.value = fmtTimeMs(usePlaybackStore.getState().getClockMs())
    }
  }

  if (!project) {
    return (
      <div className="flex h-full items-center justify-center bg-surface-recessed text-xs text-muted-foreground">
        Open a project first.
      </div>
    )
  }

  const activeLead = activeIndices.leadIdx !== null ? lines[activeIndices.leadIdx] ?? null : null
  const activeBg = activeIndices.bgIdx !== null ? lines[activeIndices.bgIdx] ?? null : null
  const initialClockMs = usePlaybackStore.getState().getClockMs()
  const initialMuted = soundEngineActiveForStem(stemMode)

  return (
    <div className="flex h-full w-full flex-col overflow-hidden bg-surface-recessed">
      {/* Stage Viewport */}
      <div
        onContextMenu={(e) => {
          e.preventDefault()
          openContextMenu({ kind: 'monitor', x: e.clientX, y: e.clientY })
        }}
        className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden bg-[#141414] p-3"
      >
        <div
          className="preview-stage relative flex size-full items-center justify-center overflow-hidden rounded bg-[#1A1A1A] shadow-2xl"
        >
          {/* Video OR Audio-Only Studio Backdrop */}
          {isVideo && mediaSrc ? (
            <video
              ref={(node) => {
                mediaRef.current = node
                if (node) {
                  node.muted = soundEngineActiveForStem(usePlaybackStore.getState().stemMode)
                }
              }}
              src={mediaSrc}
              muted={initialMuted}
              onLoadedMetadata={handleMediaLoaded}
              onError={handleMediaError}
              onEnded={() => {
                if (!soundEngineActiveForStem(usePlaybackStore.getState().stemMode)) {
                  setIsPlaying(false)
                }
              }}
              className="size-full bg-[#141414] object-contain"
            />
          ) : (
            <>
              {/* Audio element for fallback playback when Web Audio is decoding or unavailable */}
              {mediaSrc && (
                <audio
                  ref={(node) => {
                    mediaRef.current = node
                    if (node) {
                      node.muted = soundEngineActiveForStem(usePlaybackStore.getState().stemMode)
                    }
                  }}
                  src={mediaSrc}
                  muted={initialMuted}
                  onLoadedMetadata={handleMediaLoaded}
                  onError={handleMediaError}
                  onEnded={() => {
                    if (!soundEngineActiveForStem(usePlaybackStore.getState().stemMode)) {
                      setIsPlaying(false)
                    }
                  }}
                  className="hidden"
                />
              )}

              {/* Soft backdrop from the cover art */}
              <div className="pointer-events-none absolute inset-0 overflow-hidden">
                {coverSrc && !coverError ? (
                  <img
                    src={coverSrc}
                    alt=""
                    onError={() => setCoverError(true)}
                    className="size-full scale-125 object-cover opacity-45 blur-2xl saturate-125"
                  />
                ) : (
                  <div className="size-full bg-[radial-gradient(circle_at_30%_25%,rgba(59,130,246,0.22),transparent_55%),radial-gradient(circle_at_75%_75%,rgba(16,185,129,0.16),transparent_50%)]" />
                )}
              </div>

              {/* Centered Sharp Cover Card */}
              <div
                data-lyrics={karaokePreview && lines.length > 0}
                className="preview-card relative z-10 flex -translate-y-4 flex-col items-center gap-2.5 px-4 text-center"
              >
                {coverSrc && !coverError ? (
                  <img
                    src={coverSrc}
                    alt={project.meta.title || project.name}
                    onError={() => setCoverError(true)}
                    className="size-28 rounded-lg object-cover shadow-2xl sm:size-32"
                  />
                ) : (
                  <div className="flex size-24 items-center justify-center rounded-xl bg-card/75 shadow-2xl backdrop-blur-md">
                    <Disc3
                      className={cn(
                        'size-10 text-playhead/85',
                        isPlaying && 'animate-[spin_6s_linear_infinite]',
                      )}
                    />
                  </div>
                )}
                <div className="max-w-[260px]">
                  <div className="truncate text-xs font-medium text-white">
                    {project.meta.title || project.name}
                  </div>
                  <div className="truncate text-[11px] text-white/80">{project.meta.artist}</div>
                </div>
              </div>
            </>
          )}

          {/* Lyrics, with the word being sung highlighted */}
          {karaokePreview && (
            <div
              data-testid="program-lyrics-overlay"
              className="pointer-events-none absolute inset-0 z-20 flex flex-col items-center justify-end px-5 pb-[6%] text-center"
            >
              <div className="flex max-w-[92%] flex-col items-center gap-1">
                {activeBg && (
                  <LyricLine
                    line={activeBg}
                    initialMs={initialClockMs}
                    isBg
                    spanRefs={bgWordRefs}
                    lineRef={bgFallbackRef}
                  />
                )}
                {activeLead ? (
                  <LyricLine
                    line={activeLead}
                    initialMs={initialClockMs}
                    spanRefs={leadWordRefs}
                    lineRef={leadFallbackRef}
                  />
                ) : (
                  <span className="text-[11px] text-white">
                    {lines.length > 0 ? '• • •' : 'Your lyrics show here'}
                  </span>
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Time Bar + Interactive Scrub Bar */}
      <div className="flex shrink-0 flex-col gap-0.5 border-t border-border bg-card px-3 pt-1.5">
        <div className="flex items-center gap-2">
          <input
            ref={tcInputRef}
            type="text"
            aria-label="Current playback timecode"
            defaultValue={fmtTimeMs(initialClockMs)}
            spellCheck={false}
            autoComplete="off"
            title="Click to type a time, or drag sideways to move through the song"
            onPointerDown={handleTimecodePointerDown}
            onBlur={commitTimecodeInput}
            onKeyDown={(e) => {
              e.stopPropagation()
              const el = tcInputRef.current
              if (!el) return
              if (e.key === 'Enter') {
                commitTimecodeInput()
                el.blur()
              } else if (e.key === 'Escape') {
                el.value = fmtTimeMs(usePlaybackStore.getState().getClockMs())
                el.blur()
              } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
                e.preventDefault()
                const step = e.ctrlKey || e.altKey ? 100 : e.shiftKey ? 10 : 1
                const nextMs = Math.max(
                  0,
                  Math.min(
                    durationMsRef.current,
                    usePlaybackStore.getState().getClockMs() + (e.key === 'ArrowUp' ? step : -step),
                  ),
                )
                seekTo(nextMs)
                soundEngine.scrubGrain(nextMs, 70)
                el.value = fmtTimeMs(nextMs)
              }
            }}
            className="font-timecode h-6 w-[4.65rem] cursor-ew-resize rounded border border-transparent bg-transparent px-1 text-center text-xs font-medium text-timecode tabular-nums outline-none hover:bg-surface-recessed focus:cursor-text focus:border-border focus:bg-surface-recessed"
          />

          <span className="flex-1" />

          <Select
            value={String(playbackRate)}
            onValueChange={(val) => {
              const next = Number(val)
              if (Number.isFinite(next)) {
                setPlaybackRate(next)
              }
            }}
          >
            <SelectTrigger
              size="sm"
              className="font-timecode w-[4.25rem] shrink-0"
              aria-label="Playback speed"
              title="Playback speed (0.5× to 2×)"
            >
              <SelectValue>{`${playbackRate}×`}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              {SPEED_OPTIONS.map((rate) => (
                <SelectItem key={rate} value={String(rate)}>
                  {`${rate}×`}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          <span
            data-testid="program-duration"
            title="Total duration"
            className="font-timecode min-w-[5.25rem] text-right text-xs text-muted-foreground tabular-nums"
          >
            {fmtTimeMs(durationMs)}
          </span>
        </div>

        {/* Interactive Canvas Scrub Bar */}
        <div
          ref={scrubBoxRef}
          data-testid="program-scrub-bar"
          role="slider"
          aria-label="Playback scrub bar"
          aria-valuemin={0}
          aria-valuemax={durationMs}
          aria-valuenow={Math.round(initialClockMs)}
          title="Click or drag to move through the song. Marks show where lines start; orange and red ones have a timing problem."
          onPointerDown={handleScrubPointerDown}
          onPointerMove={handleScrubPointerMove}
          onPointerUp={handleScrubPointerUp}
          onPointerCancel={handleScrubPointerUp}
          onPointerLeave={handleScrubPointerLeave}
          className="relative h-8 w-full cursor-pointer select-none"
        >
          <canvas ref={scrubCanvasRef} className="pointer-events-none absolute inset-0 size-full" />
          <div
            ref={scrubFillRef}
            className="pointer-events-none absolute rounded-full bg-playhead/80"
            style={{
              left: `${SCRUB_PAD}px`,
              top: `${SCRUB_TRACK_Y - 2}px`,
              height: '4px',
              width: '0px',
            }}
          />
          <div
            ref={scrubPlayheadRef}
            className="pointer-events-none absolute top-0 bottom-0 left-0 z-10 w-0"
            style={{ transform: `translateX(${SCRUB_PAD}px)` }}
          >
            <div className="absolute top-[13px] bottom-[6px] -left-px w-0.5 bg-timecode/80" />
            <div
              className="absolute top-0.5 -left-[5px] h-3 w-[10px] rounded-t-xs bg-timecode"
              style={{ clipPath: 'polygon(0 0, 100% 0, 100% 55%, 50% 100%, 0 55%)' }}
            />
          </div>
          <div
            ref={scrubTipRef}
            className="font-timecode pointer-events-none absolute -top-6 z-20 hidden -translate-x-1/2 rounded border border-border bg-popover px-1.5 py-0.5 text-[11px] text-popover-foreground shadow-md"
          />
        </div>
      </div>

      {/* Transport Bar */}
      <div className="flex h-10 shrink-0 items-center justify-between gap-2 bg-card px-2.5 pb-0.5">
        <div className="w-24" />

        {/* Center: Play / Step Controls */}
        <div className="flex items-center gap-0.5">
          <Button
            variant="ghost"
            size="icon-sm"
            onClick={() => jumpLine(-1)}
            title="Previous line"
          >
            <SkipBack className="size-3.5" />
          </Button>
          <Button
            variant="ghost"
            size="icon-sm"
            onClick={() => {
              const target = Math.max(0, usePlaybackStore.getState().getClockMs() - 2000)
              seekTo(target)
              logAction('program', 'seekBack2s', { ms: target })
            }}
            title="Back 2 seconds"
            aria-label="Back 2 seconds"
            className="font-timecode w-auto px-1 text-[11px]"
          >
            −2 s
          </Button>
          <Button
            variant="default"
            size="icon-sm"
            onClick={() => {
              togglePlay()
              logAction('program', 'togglePlay', { playing: !isPlaying })
            }}
            className="mx-1 size-7 rounded-full"
            title="Play / Pause (Space)"
          >
            {isPlaying ? <Pause className="size-3.5" /> : <Play className="ml-0.5 size-3.5" />}
          </Button>
          <Button
            variant="ghost"
            size="icon-sm"
            onClick={() => {
              const target = Math.min(durationMs, usePlaybackStore.getState().getClockMs() + 2000)
              seekTo(target)
              logAction('program', 'seekFwd2s', { ms: target })
            }}
            title="Forward 2 seconds"
            aria-label="Forward 2 seconds"
            className="font-timecode w-auto px-1 text-[11px]"
          >
            +2 s
          </Button>
          <Button
            variant="ghost"
            size="icon-sm"
            onClick={() => jumpLine(1)}
            title="Next line"
          >
            <SkipForward className="size-3.5" />
          </Button>
        </div>

        <Button
          variant={karaokePreview ? 'secondary' : 'outline'}
          size="xs"
          className="w-24"
          onClick={toggleKaraokePreview}
          title="Show or hide the lyrics here (K)"
        >
          <Subtitles className={cn('size-3', karaokePreview && 'text-playhead')} />
          {karaokePreview ? 'Hide lyrics' : 'Show lyrics'}
        </Button>
      </div>
    </div>
  )
}

function LyricLine({
  line,
  initialMs,
  isBg = false,
  spanRefs,
  lineRef,
}: {
  line: Line
  initialMs: number
  isBg?: boolean
  spanRefs: MutableRefObject<WordSpan[]>
  lineRef: MutableRefObject<HTMLDivElement | null>
}) {
  const words = line.words ?? []
  spanRefs.current.length = words.length
  const lineActive = initialMs >= line.start_ms && initialMs < line.end_ms

  return (
    <div
      ref={lineRef}
      className={cn(
        'leading-snug whitespace-pre-wrap [text-shadow:0_1px_4px_rgba(0,0,0,0.65)]',
        isBg ? 'text-base italic' : 'text-xl',
      )}
      style={{ color: words.length === 0 && lineActive ? ACTIVE_LYRIC_COLOR : LYRIC_COLOR }}
    >
      {words.length === 0
        ? line.text
        : words.map((w, idx) => (
            <span
              key={`${idx}-${w.start_ms}`}
              ref={(el) => {
                spanRefs.current[idx] = el
              }}
              style={{
                color: isWordActive(w, getWordEndMs(line, idx), initialMs)
                  ? ACTIVE_LYRIC_COLOR
                  : LYRIC_COLOR,
              }}
            >
              {w.text}
            </span>
          ))}
    </div>
  )
}
