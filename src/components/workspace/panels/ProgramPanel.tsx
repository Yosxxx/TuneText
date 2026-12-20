import { useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject } from 'react'
import {
  AudioLines,
  Disc3,
  Pause,
  Play,
  RotateCcw,
  RotateCw,
  SkipBack,
  SkipForward,
  Subtitles,
} from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { soundEngine, soundEngineActiveForStem } from '@/engine/audio/soundEngine'
import { fmtTimeMs } from '@/lib/format'
import { isTauriRuntime, mediaUrl } from '@/lib/tauri'
import { cn } from '@/lib/utils'
import { useEditorStore } from '@/store/editorStore'
import { usePlaybackStore } from '@/store/playbackStore'
import { useProjectStore } from '@/store/projectStore'
import { useUiStore } from '@/store/uiStore'
import type { KaraokeStyle, Line } from '@/types/lyrics'
import type { SequencePreset } from '@/types/project'

interface ActiveLineIndices {
  leadIdx: number | null
  bgIdx: number | null
  nextIdx: number | null
}

function getReadyStemSig(): string {
  return `${soundEngine.isReady('mix') ? '1' : '0'}:${soundEngine.isReady('vocals') ? '1' : '0'}`
}

function getAspectRatio(preset: SequencePreset, width?: number | null, height?: number | null): string {
  switch (preset) {
    case '16:9':
      return '16 / 9'
    case '9:16':
      return '9 / 16'
    case '1:1':
      return '1 / 1'
    case '4:5':
      return '4 / 5'
    case 'custom':
    case 'match':
      if (width && height && width > 0 && height > 0) {
        return `${width} / ${height}`
      }
      return '16 / 9'
  }
}

function findActiveLineIndices(lines: Line[], ms: number): ActiveLineIndices {
  let leadIdx: number | null = null
  let bgIdx: number | null = null
  let nextIdx: number | null = null

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    const inRange = ms >= line.start_ms && ms <= line.end_ms
    if (inRange) {
      if (line.role === 'bg') {
        if (bgIdx === null) bgIdx = i
      } else if (leadIdx === null) {
        leadIdx = i
      }
    } else if (nextIdx === null && line.role !== 'bg' && line.start_ms > ms) {
      nextIdx = i
    }
  }
  return { leadIdx, bgIdx, nextIdx }
}

function applyLineSweepToRefs(
  line: Line | null,
  ms: number,
  style: KaraokeStyle,
  spanRefs: Array<HTMLSpanElement | null>,
  fallbackEl: HTMLDivElement | null,
): void {
  if (!line) return
  const words = line.words ?? []

  if (words.length === 0) {
    if (fallbackEl) {
      const progress =
        line.end_ms > line.start_ms
          ? Math.max(0, Math.min(1, (ms - line.start_ms) / (line.end_ms - line.start_ms)))
          : 1
      fallbackEl.style.color = progress > 0.05 ? style.active_color : style.base_color
    }
    return
  }

  for (let idx = 0; idx < words.length; idx++) {
    const span = spanRefs[idx]
    if (!span) continue
    const w = words[idx]
    let nextPlacedStart: number | undefined
    for (let j = idx + 1; j < words.length; j++) {
      if (!words[j]._parked) {
        nextPlacedStart = words[j].start_ms
        break
      }
    }
    const wEnd = w.end_ms ?? nextPlacedStart ?? line.end_ms
    const dur = Math.max(1, wEnd - w.start_ms)
    const rawProgress = (ms - w.start_ms) / dur
    const pct =
      style.sweep === 'k'
        ? ms >= w.start_ms
          ? 100
          : 0
        : Math.max(0, Math.min(100, rawProgress * 100))

    span.style.backgroundImage = `linear-gradient(90deg, ${style.active_color} ${pct}%, ${style.base_color} ${pct}%)`
  }
}

export function ProgramPanel() {
  const activeProject = useProjectStore((s) => s.activeProject)
  const activeBundle = useProjectStore((s) => s.activeBundle)
  const mediaServerPort = useProjectStore((s) => s.mediaServerPort)

  const doc = useEditorStore((s) => s.doc)
  const selectLine = useEditorStore((s) => s.selectLine)

  const isPlaying = usePlaybackStore((s) => s.isPlaying)
  const stemMode = usePlaybackStore((s) => s.stemMode)
  const playbackRate = usePlaybackStore((s) => s.playbackRate)
  const storeDurationMs = usePlaybackStore((s) => s.durationMs)
  const seekNonce = usePlaybackStore((s) => s.seekNonce)
  const setIsPlaying = usePlaybackStore((s) => s.setIsPlaying)
  const togglePlay = usePlaybackStore((s) => s.togglePlay)
  const seekTo = usePlaybackStore((s) => s.seekTo)

  const karaokePreview = useUiStore((s) => s.karaokePreview)
  const toggleKaraokePreview = useUiStore((s) => s.toggleKaraokePreview)
  const openContextMenu = useUiStore((s) => s.openContextMenu)

  const mediaRef = useRef<HTMLMediaElement | null>(null)
  const timecodeRef = useRef<HTMLSpanElement | null>(null)
  const startedStemsSigRef = useRef<string | null>(null)
  const lastLoopWrapPerfRef = useRef<number>(-Infinity)

  const leadWordRefs = useRef<Array<HTMLSpanElement | null>>([])
  const bgWordRefs = useRef<Array<HTMLSpanElement | null>>([])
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
    hasRealMediaStream && project ? mediaUrl(port, project.id, 'media') : null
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

  const kStyle = project?.karaoke_style

  const linesRef = useRef(lines)
  linesRef.current = lines
  const kStyleRef = useRef(kStyle)
  kStyleRef.current = kStyle
  const activeIndicesRef = useRef(activeIndices)
  activeIndicesRef.current = activeIndices

  const syncVisualsToClock = useCallback((ms: number) => {
    if (timecodeRef.current) {
      timecodeRef.current.textContent = fmtTimeMs(ms)
    }

    const currentLines = linesRef.current
    const next = findActiveLineIndices(currentLines, ms)
    const prev = activeIndicesRef.current

    if (
      next.leadIdx !== prev.leadIdx ||
      next.bgIdx !== prev.bgIdx ||
      next.nextIdx !== prev.nextIdx
    ) {
      activeIndicesRef.current = next
      setActiveIndices(next)
    }

    const style = kStyleRef.current
    if (style) {
      applyLineSweepToRefs(
        next.leadIdx !== null ? currentLines[next.leadIdx] ?? null : null,
        ms,
        style,
        leadWordRefs.current,
        leadFallbackRef.current,
      )
      applyLineSweepToRefs(
        next.bgIdx !== null ? currentLines[next.bgIdx] ?? null : null,
        ms,
        style,
        bgWordRefs.current,
        bgFallbackRef.current,
      )
    }
  }, [])

  // Subscribe to imperative playback clock (zero per-frame React re-renders)
  useEffect(() => {
    syncVisualsToClock(usePlaybackStore.getState().getClockMs())
    return usePlaybackStore.getState().subscribeClock(syncVisualsToClock)
  }, [syncVisualsToClock])

  // Re-sync visuals whenever lines or karaoke style change while paused/playing
  useEffect(() => {
    syncVisualsToClock(usePlaybackStore.getState().getClockMs())
  }, [lines, kStyle, activeIndices.leadIdx, activeIndices.bgIdx, syncVisualsToClock])

  // Keep HTMLMediaElement muted when soundEngine is active for the stem & handle mid-playback handoff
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
          if (!enginePlaying || needsBlendResync) {
            soundEngine.playFrom(pb.getClockMs(), pb.playbackRate)
            startedStemsSigRef.current = soundEngine.getPlaybackMs() !== null ? readySig : null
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
      el.play().catch(() => {
        if (!soundEngineActiveForStem(usePlaybackStore.getState().stemMode)) {
          usePlaybackStore.getState().setIsPlaying(false)
        }
      })
    }

    if (engineActive) {
      const readySig = getReadyStemSig()
      soundEngine.playFrom(startMs, pbStart.playbackRate)
      startedStemsSigRef.current = soundEngine.getPlaybackMs() !== null ? readySig : null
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
          return
        }
      }
      seekTo(lines[0].start_ms)
      selectLine(0, 0)
    } else {
      for (let i = 0; i < lines.length; i++) {
        if (lines[i].start_ms > currentMs + 100) {
          seekTo(lines[i].start_ms)
          selectLine(i, 0)
          return
        }
      }
    }
  }

  if (!project || !kStyle) {
    return (
      <div className="flex h-full items-center justify-center bg-surface-recessed text-xs text-muted-foreground">
        No project loaded
      </div>
    )
  }

  const aspect = getAspectRatio(
    project.sequence.preset,
    project.sequence.width ?? media?.width,
    project.sequence.height ?? media?.height,
  )

  const overlayPosClass =
    kStyle.position === 'top'
      ? 'justify-start'
      : kStyle.position === 'center'
        ? 'justify-center'
        : 'justify-end'

  const activeLead = activeIndices.leadIdx !== null ? lines[activeIndices.leadIdx] ?? null : null
  const activeBg = activeIndices.bgIdx !== null ? lines[activeIndices.bgIdx] ?? null : null
  const nextLead = activeIndices.nextIdx !== null ? lines[activeIndices.nextIdx] ?? null : null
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
          style={{ aspectRatio: aspect }}
          className="relative flex max-h-full max-w-full items-center justify-center overflow-hidden rounded border border-border/80 bg-[#1A1A1A] shadow-2xl"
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
              onEnded={() => {
                if (!soundEngineActiveForStem(usePlaybackStore.getState().stemMode)) {
                  setIsPlaying(false)
                }
              }}
              className={cn(
                'size-full bg-[#141414]',
                project.sequence.fit === 'cover' ? 'object-cover' : 'object-contain',
              )}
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
                  onEnded={() => {
                    if (!soundEngineActiveForStem(usePlaybackStore.getState().stemMode)) {
                      setIsPlaying(false)
                    }
                  }}
                  className="hidden"
                />
              )}

              {/* Blurred Ambient Album Art Stage */}
              {project.sequence.audio_bg_style !== 'solid' && (
                <div className="pointer-events-none absolute inset-0 overflow-hidden">
                  {coverSrc && !coverError ? (
                    <img
                      src={coverSrc}
                      alt=""
                      onError={() => setCoverError(true)}
                      className={cn(
                        'size-full scale-125 object-cover',
                        project.sequence.audio_bg_style === 'blurred-art'
                          ? 'opacity-40 blur-2xl saturate-125'
                          : 'opacity-15 blur-xl',
                      )}
                    />
                  ) : (
                    <div className="size-full bg-[radial-gradient(circle_at_30%_25%,rgba(59,130,246,0.22),transparent_55%),radial-gradient(circle_at_75%_75%,rgba(16,185,129,0.16),transparent_50%)]" />
                  )}
                  <div className="absolute inset-0 bg-gradient-to-b from-[#141414]/30 via-[#141414]/45 to-[#141414]/80" />
                </div>
              )}

              {/* Centered Sharp Cover Card */}
              <div className="relative z-10 flex -translate-y-4 flex-col items-center gap-2.5 px-4 text-center">
                {coverSrc && !coverError ? (
                  <img
                    src={coverSrc}
                    alt={project.meta.title || project.name}
                    onError={() => setCoverError(true)}
                    className="size-28 rounded-lg border border-white/15 object-cover shadow-2xl sm:size-32"
                  />
                ) : (
                  <div className="flex size-24 items-center justify-center rounded-xl border border-white/10 bg-card/75 shadow-2xl backdrop-blur-md">
                    <Disc3
                      className={cn(
                        'size-10 text-playhead/85',
                        isPlaying && 'animate-[spin_6s_linear_infinite]',
                      )}
                    />
                  </div>
                )}
                <div className="max-w-[260px]">
                  <div className="truncate text-xs font-semibold text-white/95">
                    {project.meta.title || project.name}
                  </div>
                  <div className="truncate text-[11px] text-white/60">
                    {project.meta.artist || 'Audio Stage'}
                  </div>
                </div>
              </div>
            </>
          )}

          {/* Live Karaoke Overlay Preview */}
          {karaokePreview && (
            <div
              className={cn(
                'pointer-events-none absolute inset-0 z-20 flex flex-col items-center px-5 text-center',
                overlayPosClass,
              )}
              style={{
                paddingTop: `${kStyle.margin_v_pct}%`,
                paddingBottom: `${kStyle.margin_v_pct}%`,
              }}
            >
              <div className="flex max-w-[92%] flex-col items-center gap-1">
                {activeBg && (
                  <KaraokeLinePreview
                    line={activeBg}
                    initialMs={initialClockMs}
                    style={kStyle}
                    isBg
                    spanRefs={bgWordRefs}
                    fallbackRef={bgFallbackRef}
                  />
                )}
                {activeLead ? (
                  <KaraokeLinePreview
                    line={activeLead}
                    initialMs={initialClockMs}
                    style={kStyle}
                    spanRefs={leadWordRefs}
                    fallbackRef={leadFallbackRef}
                  />
                ) : (
                  <span className="text-[11px] font-medium text-white/25">
                    {lines.length > 0 ? '• • •' : 'No synced lines yet'}
                  </span>
                )}
                {kStyle.show_next_line && nextLead && (
                  <div
                    className="truncate text-white/45"
                    style={{
                      fontFamily: kStyle.font_family,
                      fontSize: `${Math.round(13 * kStyle.font_scale)}px`,
                    }}
                  >
                    {nextLead.text}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Subtle Framing Badge */}
          <div className="pointer-events-none absolute top-2 left-2 z-20 flex items-center gap-1">
            <Badge
              variant="secondary"
              className="font-timecode border-white/10 bg-[#1C1C1C]/80 text-[9px] text-white/75 backdrop-blur-xs"
            >
              {project.sequence.preset.toUpperCase()}
            </Badge>
            <Badge
              variant="secondary"
              className="border-white/10 bg-[#1C1C1C]/80 text-[9px] text-white/75 backdrop-blur-xs"
            >
              {kStyle.sweep === 'kf' ? '\\kf Sweep' : '\\k Instant'}
            </Badge>
          </div>
        </div>
      </div>

      {/* Transport Bar */}
      <div className="flex h-10 shrink-0 items-center justify-between gap-2 border-t border-border bg-card px-2.5">
        {/* Left: Timecode Readout */}
        <div className="flex items-center gap-1.5">
          <span
            ref={timecodeRef}
            className="font-timecode rounded border border-border bg-surface-recessed px-2 py-0.5 text-xs font-medium text-timecode"
          >
            {fmtTimeMs(initialClockMs)}
          </span>
          <span className="font-timecode hidden text-[10px] text-muted-foreground sm:inline">
            / {fmtTimeMs(durationMs)}
          </span>
        </div>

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
            onClick={() => seekTo(Math.max(0, usePlaybackStore.getState().getClockMs() - 2000))}
            title="Back 2 seconds"
          >
            <RotateCcw className="size-3" />
          </Button>
          <Button
            variant="default"
            size="icon-sm"
            onClick={togglePlay}
            className="mx-1 size-7 rounded-full"
            title="Play / Pause (Space)"
          >
            {isPlaying ? <Pause className="size-3.5" /> : <Play className="ml-0.5 size-3.5" />}
          </Button>
          <Button
            variant="ghost"
            size="icon-sm"
            onClick={() =>
              seekTo(Math.min(durationMs, usePlaybackStore.getState().getClockMs() + 2000))
            }
            title="Forward 2 seconds"
          >
            <RotateCw className="size-3" />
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

        {/* Right: Karaoke Toggle & Stem Indicator */}
        <div className="flex items-center gap-1.5">
          <Button
            variant={karaokePreview ? 'secondary' : 'ghost'}
            size="xs"
            onClick={toggleKaraokePreview}
            title="Toggle live karaoke subtitle preview"
          >
            <Subtitles className={cn('size-3', karaokePreview && 'text-playhead')} />
            <span className="hidden xl:inline">Karaoke</span>
          </Button>
          <span className="hidden items-center gap-1 rounded border border-border bg-surface-recessed px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground md:inline-flex">
            <AudioLines className="size-2.5 text-wave-vocals" />
            {stemMode === 'mix' ? 'Mix' : stemMode === 'vocals' ? 'Vocals' : '50/50'}
          </span>
        </div>
      </div>
    </div>
  )
}

function KaraokeLinePreview({
  line,
  initialMs,
  style,
  isBg = false,
  spanRefs,
  fallbackRef,
}: {
  line: Line
  initialMs: number
  style: KaraokeStyle
  isBg?: boolean
  spanRefs: MutableRefObject<Array<HTMLSpanElement | null>>
  fallbackRef: MutableRefObject<HTMLDivElement | null>
}) {
  const words = line.words ?? []
  const basePx = Math.round((isBg ? 15 : 19) * style.font_scale)
  const textShadow = `0 1px ${Math.max(2, style.outline_px * 2)}px ${style.outline_color}, 0 0 ${style.outline_px}px ${style.outline_color}`

  spanRefs.current.length = words.length

  if (words.length === 0) {
    const progress =
      line.end_ms > line.start_ms
        ? Math.max(0, Math.min(1, (initialMs - line.start_ms) / (line.end_ms - line.start_ms)))
        : 1
    return (
      <div
        ref={fallbackRef}
        className={cn('font-semibold leading-snug', isBg && 'italic opacity-85')}
        style={{
          fontFamily: style.font_family,
          fontSize: `${basePx}px`,
          color: progress > 0.05 ? style.active_color : style.base_color,
          textShadow,
        }}
      >
        {line.text}
      </div>
    )
  }

  return (
    <div
      className={cn(
        'flex flex-wrap justify-center font-semibold leading-snug',
        isBg && 'italic opacity-85',
      )}
      style={{
        fontFamily: style.font_family,
        fontSize: `${basePx}px`,
        textShadow,
      }}
    >
      {words.map((w, idx) => {
        const nextPlaced = words.slice(idx + 1).find((nw) => !nw._parked)
        const wEnd = w.end_ms ?? nextPlaced?.start_ms ?? line.end_ms
        const dur = Math.max(1, wEnd - w.start_ms)
        const rawProgress = (initialMs - w.start_ms) / dur
        const pct =
          style.sweep === 'k'
            ? initialMs >= w.start_ms
              ? 100
              : 0
            : Math.max(0, Math.min(100, rawProgress * 100))

        return (
          <span
            key={`${idx}-${w.start_ms}`}
            ref={(el) => {
              spanRefs.current[idx] = el
            }}
            className="whitespace-pre"
            style={{
              backgroundImage: `linear-gradient(90deg, ${style.active_color} ${pct}%, ${style.base_color} ${pct}%)`,
              WebkitBackgroundClip: 'text',
              WebkitTextFillColor: 'transparent',
            }}
          >
            {w.text}
          </span>
        )
      })}
    </div>
  )
}
