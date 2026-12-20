import { useEffect, useMemo, useRef, useState } from 'react'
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
import { fmtTimeMs } from '@/lib/format'
import { isTauriRuntime, mediaUrl } from '@/lib/tauri'
import { cn } from '@/lib/utils'
import { useUiStore } from '@/store/uiStore'
import type { KaraokeStyle, Line } from '@/types/lyrics'
import type { SequencePreset } from '@/types/project'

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

export function ProgramPanel() {
  const activeBundle = useUiStore((s) => s.activeBundle)
  const mediaServerPort = useUiStore((s) => s.mediaServerPort)
  const currentMs = useUiStore((s) => s.currentMs)
  const isPlaying = useUiStore((s) => s.isPlaying)
  const stemMode = useUiStore((s) => s.stemMode)
  const karaokePreview = useUiStore((s) => s.karaokePreview)
  const setCurrentMs = useUiStore((s) => s.setCurrentMs)
  const setIsPlaying = useUiStore((s) => s.setIsPlaying)
  const togglePlay = useUiStore((s) => s.togglePlay)
  const toggleKaraokePreview = useUiStore((s) => s.toggleKaraokePreview)
  const selectLine = useUiStore((s) => s.selectLine)

  const mediaRef = useRef<HTMLMediaElement | null>(null)
  const [coverError, setCoverError] = useState(false)

  const project = activeBundle?.project
  const doc = activeBundle?.doc
  const lines = doc?.lines ?? []
  const media = project?.media
  const isVideo = media?.kind === 'video'
  const port = activeBundle?.media_server_port || mediaServerPort
  const hasRealMediaStream = Boolean(isTauriRuntime() && port > 0 && project && media && !media.missing)

  const mediaSrc = hasRealMediaStream && project
    ? mediaUrl(port, project.id, stemMode === 'vocals' && activeBundle?.has_vocals ? 'vocals' : 'media')
    : null
  const coverSrc =
    hasRealMediaStream && project && !isVideo
      ? mediaUrl(port, project.id, 'cover')
      : null

  useEffect(() => {
    setCoverError(false)
  }, [project?.id, coverSrc])

  const durationMs = useMemo(() => {
    const mediaDur = media?.duration_ms ?? 0
    const docDur = doc?.metadata.duration_ms ?? 0
    const lastLineEnd = lines.reduce((m, l) => Math.max(m, l.end_ms), 0)
    return Math.max(mediaDur, docDur, lastLineEnd, 1000)
  }, [media?.duration_ms, doc?.metadata.duration_ms, lines])

  // Sync HTMLMediaElement playback when real stream exists; otherwise simulate smooth rAF clock for preview mode
  useEffect(() => {
    const el = mediaRef.current
    if (hasRealMediaStream && el) {
      if (isPlaying) {
        if (Math.abs(el.currentTime * 1000 - currentMs) > 120) {
          el.currentTime = currentMs / 1000
        }
        el.play().catch(() => setIsPlaying(false))
      } else {
        el.pause()
      }
      return
    }

    if (!isPlaying) return
    let rafId = 0
    let lastTs = performance.now()
    const tick = (now: number) => {
      const dt = now - lastTs
      lastTs = now
      const state = useUiStore.getState()
      if (!state.isPlaying) return
      const next = state.currentMs + dt
      if (next >= durationMs) {
        state.setCurrentMs(durationMs)
        state.setIsPlaying(false)
        return
      }
      state.setCurrentMs(next)
      rafId = requestAnimationFrame(tick)
    }
    rafId = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(rafId)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isPlaying, hasRealMediaStream, durationMs, mediaSrc])

  // Sync external seek into media element when paused or scrubbed
  useEffect(() => {
    const el = mediaRef.current
    if (!hasRealMediaStream || !el) return
    if (Math.abs(el.currentTime * 1000 - currentMs) > 160) {
      el.currentTime = currentMs / 1000
    }
  }, [currentMs, hasRealMediaStream])

  // Active lead/bg lines and optional upcoming line
  const { activeLead, activeBg, nextLead } = useMemo(() => {
    let lead: Line | null = null
    let bg: Line | null = null
    let upcoming: Line | null = null

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i]
      const inRange = currentMs >= line.start_ms && currentMs <= line.end_ms
      if (inRange) {
        if (line.role === 'bg') {
          if (!bg) bg = line
        } else if (!lead) {
          lead = line
        }
      } else if (!upcoming && line.role !== 'bg' && line.start_ms > currentMs) {
        upcoming = line
      }
    }
    return { activeLead: lead, activeBg: bg, nextLead: upcoming }
  }, [lines, currentMs])

  const jumpLine = (dir: -1 | 1) => {
    if (lines.length === 0) return
    if (dir === -1) {
      for (let i = lines.length - 1; i >= 0; i--) {
        if (lines[i].start_ms < currentMs - 150) {
          setCurrentMs(lines[i].start_ms)
          selectLine(i, 0)
          return
        }
      }
      setCurrentMs(lines[0].start_ms)
      selectLine(0, 0)
    } else {
      for (let i = 0; i < lines.length; i++) {
        if (lines[i].start_ms > currentMs + 100) {
          setCurrentMs(lines[i].start_ms)
          selectLine(i, 0)
          return
        }
      }
    }
  }

  if (!project) {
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
  const kStyle = project.karaoke_style

  const overlayPosClass =
    kStyle.position === 'top'
      ? 'justify-start'
      : kStyle.position === 'center'
        ? 'justify-center'
        : 'justify-end'

  return (
    <div className="flex h-full w-full flex-col overflow-hidden bg-surface-recessed">
      {/* Stage Viewport */}
      <div className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden bg-[#08080A] p-3">
        <div
          style={{ aspectRatio: aspect }}
          className="relative flex max-h-full max-w-full items-center justify-center overflow-hidden rounded border border-border/80 bg-[#0D0D12] shadow-2xl"
        >
          {/* Video OR Audio-Only Studio Backdrop */}
          {isVideo && mediaSrc ? (
            <video
              ref={(node) => {
                mediaRef.current = node
              }}
              src={mediaSrc}
              onTimeUpdate={(e) => setCurrentMs(Math.round(e.currentTarget.currentTime * 1000))}
              onEnded={() => setIsPlaying(false)}
              className={cn(
                'size-full bg-black',
                project.sequence.fit === 'cover' ? 'object-cover' : 'object-contain',
              )}
            />
          ) : (
            <>
              {/* Audio element for real Tauri playback */}
              {mediaSrc && (
                <audio
                  ref={(node) => {
                    mediaRef.current = node
                  }}
                  src={mediaSrc}
                  onTimeUpdate={(e) => setCurrentMs(Math.round(e.currentTarget.currentTime * 1000))}
                  onEnded={() => setIsPlaying(false)}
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
                  <div className="absolute inset-0 bg-gradient-to-b from-black/35 via-black/45 to-black/80" />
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
                    currentMs={currentMs}
                    style={kStyle}
                    isBg
                  />
                )}
                {activeLead ? (
                  <KaraokeLinePreview
                    line={activeLead}
                    currentMs={currentMs}
                    style={kStyle}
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
              className="font-timecode border-white/10 bg-black/55 text-[9px] text-white/75 backdrop-blur-xs"
            >
              {project.sequence.preset.toUpperCase()}
            </Badge>
            <Badge
              variant="secondary"
              className="border-white/10 bg-black/55 text-[9px] text-white/75 backdrop-blur-xs"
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
          <span className="font-timecode rounded border border-border bg-surface-recessed px-2 py-0.5 text-xs font-medium text-timecode">
            {fmtTimeMs(currentMs)}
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
            onClick={() => setCurrentMs(Math.max(0, currentMs - 2000))}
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
            onClick={() => setCurrentMs(Math.min(durationMs, currentMs + 2000))}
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
  currentMs,
  style,
  isBg = false,
}: {
  line: Line
  currentMs: number
  style: KaraokeStyle
  isBg?: boolean
}) {
  const words = line.words ?? []
  const basePx = Math.round((isBg ? 15 : 19) * style.font_scale)
  const textShadow = `0 1px ${Math.max(2, style.outline_px * 2)}px ${style.outline_color}, 0 0 ${style.outline_px}px ${style.outline_color}`

  if (words.length === 0) {
    const progress =
      line.end_ms > line.start_ms
        ? Math.max(0, Math.min(1, (currentMs - line.start_ms) / (line.end_ms - line.start_ms)))
        : 1
    return (
      <div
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
        const rawProgress = (currentMs - w.start_ms) / dur
        const pct =
          style.sweep === 'k'
            ? currentMs >= w.start_ms
              ? 100
              : 0
            : Math.max(0, Math.min(100, rawProgress * 100))

        return (
          <span
            key={`${idx}-${w.start_ms}`}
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
