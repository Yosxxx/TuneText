import {
  AudioLines,
  Compass,
  Magnet,
  Maximize,
  Minus,
  Plus,
} from 'lucide-react'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { ppsToZoomSlider, zoomSliderToPps } from '@/lib/timelineZoom'
import { cn } from '@/lib/utils'
import { usePlaybackStore, type StemMode } from '@/store/playbackStore'
import { useProjectStore } from '@/store/projectStore'
import { useUiStore } from '@/store/uiStore'

const STEM_MODES: Array<{ id: StemMode; label: string }> = [
  { id: 'mix', label: 'Mix' },
  { id: 'vocals', label: 'Vocals' },
  { id: 'blend', label: '50/50' },
]

export function ToolStrip({ onFit }: { onFit?: () => void }) {
  const snap = useUiStore((s) => s.snap)
  const follow = useUiStore((s) => s.follow)
  const pps = useUiStore((s) => s.pps)

  const stemMode = usePlaybackStore((s) => s.stemMode)
  const setStemMode = usePlaybackStore((s) => s.setStemMode)

  const hasVocals = useProjectStore((s) => s.hasVocals)

  const toggleSnap = useUiStore((s) => s.toggleSnap)
  const toggleFollow = useUiStore((s) => s.toggleFollow)
  const setPps = useUiStore((s) => s.setPps)
  const requestFitTimeline = useUiStore((s) => s.requestFitTimeline)
  const zoomSliderVal = ppsToZoomSlider(pps)

  return (
    <div className="flex h-8 w-full shrink-0 items-center justify-between gap-2 overflow-x-auto border-b border-border bg-surface-recessed px-2 select-none">
      {/* Left: Snap & Follow */}
      <div className="flex items-center gap-1">
        {/* Snap Toggle */}
        <Tooltip>
          <TooltipTrigger
            render={
              <button
                type="button"
                onClick={toggleSnap}
                className={cn(
                  'inline-flex h-6 items-center gap-1 rounded border px-1.5 text-[11px] font-medium transition-colors',
                  snap
                    ? 'border-playhead/40 bg-playhead/15 text-playhead'
                    : 'border-transparent text-muted-foreground hover:border-border hover:text-foreground',
                )}
              />
            }
          >
            <Magnet className="size-3" />
            <span className="hidden sm:inline">Snap</span>
            <span className="font-timecode text-[10px] opacity-75">S</span>
          </TooltipTrigger>
          <TooltipContent side="bottom">
            Magnetic Snapping ({snap ? 'On' : 'Off'}) · Hold Alt while dragging to bypass
          </TooltipContent>
        </Tooltip>

        {/* Follow Playhead Toggle */}
        <Tooltip>
          <TooltipTrigger
            render={
              <button
                type="button"
                onClick={toggleFollow}
                className={cn(
                  'inline-flex h-6 items-center gap-1 rounded border px-1.5 text-[11px] font-medium transition-colors',
                  follow
                    ? 'border-track-word/40 bg-track-word/15 text-track-word'
                    : 'border-transparent text-muted-foreground hover:border-border hover:text-foreground',
                )}
              />
            }
          >
            <Compass className="size-3" />
            <span className="hidden sm:inline">Follow</span>
          </TooltipTrigger>
          <TooltipContent side="bottom">
            Auto-scroll timeline with playhead ({follow ? 'On' : 'Off'})
          </TooltipContent>
        </Tooltip>
      </div>

      {/* Right: Audio Stem Switcher + Zoom Controls */}
      <div className="flex shrink-0 items-center gap-2">
        {/* Audio Stem Pill */}
        <div
          className="flex items-center rounded-md border border-border bg-background/70 p-0.5"
          title={
            hasVocals
              ? 'Switch live monitoring between Original Mix, Isolated Vocals, or 50/50 Blend'
              : 'Run AI Sync to isolate the vocals stem'
          }
        >
          <AudioLines className="mr-1 ml-1 size-3 text-wave-vocals" />
          {STEM_MODES.map((m) => {
            const active = stemMode === m.id
            const disabled = m.id !== 'mix' && !hasVocals
            return (
              <button
                key={m.id}
                type="button"
                disabled={disabled}
                onClick={() => setStemMode(m.id)}
                className={cn(
                  'rounded-[4px] px-1.5 py-0.5 text-[10px] font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-35',
                  active
                    ? 'bg-secondary text-foreground shadow-xs'
                    : 'text-muted-foreground hover:text-foreground',
                )}
              >
                {m.label}
              </button>
            )
          })}
        </div>

        <span className="h-4 w-px bg-border" />

        {/* Horizontal Zoom Controls (Logarithmic, Playhead-Anchored) */}
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setPps(pps * 0.8)}
            className="inline-flex size-5 items-center justify-center rounded text-muted-foreground hover:bg-accent hover:text-foreground"
            title="Zoom out horizontally (-)"
            aria-label="Zoom out timeline"
          >
            <Minus className="size-3" />
          </button>
          <input
            type="range"
            min={0}
            max={100}
            step={0.5}
            value={zoomSliderVal}
            onChange={(e) => setPps(zoomSliderToPps(Number(e.target.value)))}
            aria-label="Timeline horizontal zoom"
            title={`Horizontal zoom: ${pps} px/s (Ctrl/Alt + Scroll)`}
            className="h-1 w-24 cursor-pointer accent-playhead"
          />
          <button
            type="button"
            onClick={() => setPps(pps * 1.25)}
            className="inline-flex size-5 items-center justify-center rounded text-muted-foreground hover:bg-accent hover:text-foreground"
            title="Zoom in horizontally (+)"
            aria-label="Zoom in timeline"
          >
            <Plus className="size-3" />
          </button>
          <span
            className="font-timecode hidden w-12 text-right text-[10px] text-muted-foreground md:inline"
            title="Current horizontal zoom scale"
          >
            {pps}px/s
          </span>
          <button
            type="button"
            onClick={() => {
              requestFitTimeline()
              onFit?.()
            }}
            className="ml-0.5 inline-flex h-5 items-center gap-1 rounded border border-border bg-card px-1.5 text-[10px] font-medium text-muted-foreground hover:bg-accent hover:text-foreground"
            title="Fit full song to timeline width (\)"
          >
            <Maximize className="size-2.5" />
            Fit
          </button>
        </div>
      </div>
    </div>
  )
}
