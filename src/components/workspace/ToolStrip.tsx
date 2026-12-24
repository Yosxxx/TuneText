import type { ReactNode } from 'react'
import {
  ArrowRightToLine,
  AudioLines,
  Compass,
  Magnet,
  Maximize,
  Minus,
  MousePointer2,
  Plus,
  Scissors,
} from 'lucide-react'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { ppsToZoomSlider, zoomSliderToPps } from '@/lib/timelineZoom'
import { cn } from '@/lib/utils'
import { usePlaybackStore, type StemMode } from '@/store/playbackStore'
import { useProjectStore } from '@/store/projectStore'
import { STUDIO_TOOLS, useUiStore, type TimelineTool } from '@/store/uiStore'

const STEM_MODES: Array<{ id: StemMode; label: string }> = [
  { id: 'mix', label: 'Song' },
  { id: 'vocals', label: 'Vocals' },
  { id: 'blend', label: 'Both' },
]

const TOOL_ICONS: Record<TimelineTool, ReactNode> = {
  select: <MousePointer2 className="size-3" />,
  shift: <ArrowRightToLine className="size-3" />,
  split: <Scissors className="size-3" />,
}

/** The same look for everything that is on. */
const ON = 'border-playhead/40 bg-playhead/15 text-playhead'
const OFF = 'border-transparent text-muted-foreground hover:border-border hover:text-foreground'

function ToolButtons() {
  const activeTool = useUiStore((s) => s.activeTool)
  const setTool = useUiStore((s) => s.setTool)
  return (
    <div role="toolbar" aria-label="Tools" className="flex items-center gap-0.5">
      {STUDIO_TOOLS.map((tool) => (
        <Tooltip key={tool.id}>
          <TooltipTrigger
            render={
              <button
                type="button"
                data-tool={tool.id}
                aria-label={`${tool.label} (${tool.key})`}
                aria-pressed={activeTool === tool.id}
                onClick={() => setTool(tool.id)}
                className={cn(
                  'inline-flex h-6 items-center gap-1 rounded border px-1.5 text-[11px] font-medium transition-colors',
                  activeTool === tool.id ? 'border-primary bg-primary text-primary-foreground' : OFF,
                )}
              />
            }
          >
            {TOOL_ICONS[tool.id]}
            <span>{tool.label}</span>
            <span className="font-timecode hidden @[44rem]:inline">{tool.key}</span>
          </TooltipTrigger>
          <TooltipContent side="bottom">{tool.hint}</TooltipContent>
        </Tooltip>
      ))}
    </div>
  )
}

export function ToolStrip({ onFit }: { onFit?: () => void }) {
  const snap = useUiStore((s) => s.snap)
  const follow = useUiStore((s) => s.follow)
  const pps = useUiStore((s) => s.pps)
  const minPps = useUiStore((s) => s.minPps)

  const stemMode = usePlaybackStore((s) => s.stemMode)
  const setStemMode = usePlaybackStore((s) => s.setStemMode)

  const hasVocals = useProjectStore((s) => s.hasVocals)

  const toggleSnap = useUiStore((s) => s.toggleSnap)
  const toggleFollow = useUiStore((s) => s.toggleFollow)
  const setPps = useUiStore((s) => s.setPps)
  const requestFitTimeline = useUiStore((s) => s.requestFitTimeline)
  const zoomSliderVal = ppsToZoomSlider(pps, minPps)

  return (
    <div className="@container flex h-8 w-full shrink-0 items-center justify-between gap-2 overflow-x-auto border-b border-border bg-surface-recessed px-2 select-none">
      {/* Left: Tools, Snap & Follow */}
      <div className="flex items-center gap-1">
        <ToolButtons />
        <span className="mx-1 h-4 w-px bg-border" />
        {/* Snap Toggle */}
        <Tooltip>
          <TooltipTrigger
            render={
              <button
                type="button"
                onClick={toggleSnap}
                className={cn(
                  'inline-flex h-6 items-center gap-1 rounded border px-1.5 text-[11px] font-medium transition-colors',
                  snap ? ON : OFF,
                )}
              />
            }
          >
            <Magnet className="size-3" />
            <span>Snap</span>
            <span className="font-timecode hidden @[44rem]:inline">S</span>
          </TooltipTrigger>
          <TooltipContent side="bottom">
            Snap to nearby edges ({snap ? 'on' : 'off'}). Hold Alt while dragging to skip it.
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
                  follow ? ON : OFF,
                )}
              />
            }
          >
            <Compass className="size-3" />
            <span>Follow</span>
            <span className="font-timecode hidden @[44rem]:inline">F</span>
          </TooltipTrigger>
          <TooltipContent side="bottom">
            Follow playback ({follow ? 'on' : 'off'}). The timeline scrolls as the song plays.
          </TooltipContent>
        </Tooltip>
      </div>

      {/* Right: Audio Stem Switcher + Zoom Controls */}
      <div className="flex shrink-0 items-center gap-2">
        {/* Audio Stem Pill */}
        <div
          className="flex items-center rounded-md border border-border bg-background/70"
          title={
            hasVocals
              ? 'Choose what you hear: the full song, only the vocals, or both'
              : 'You can choose the vocals after AI has timed the song'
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
                  'h-6 rounded-[4px] px-2 text-[11px] font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-35',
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
            className="inline-flex size-6 items-center justify-center rounded text-muted-foreground hover:bg-accent hover:text-foreground"
            title="Zoom out (-)"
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
            onChange={(e) => setPps(zoomSliderToPps(Number(e.target.value), minPps))}
            aria-label="Timeline zoom"
            title="Zoom (Ctrl + scroll)"
            className="h-6 w-24 cursor-pointer accent-playhead"
          />
          <button
            type="button"
            onClick={() => setPps(pps * 1.25)}
            className="inline-flex size-6 items-center justify-center rounded text-muted-foreground hover:bg-accent hover:text-foreground"
            title="Zoom in (+)"
            aria-label="Zoom in timeline"
          >
            <Plus className="size-3" />
          </button>
          <button
            type="button"
            onClick={() => {
              requestFitTimeline()
              onFit?.()
            }}
            className="ml-0.5 inline-flex h-6 items-center gap-1 rounded border border-border bg-card px-1.5 text-[11px] font-medium text-muted-foreground hover:bg-accent hover:text-foreground"
            title="Show the whole song (\)"
          >
            <Maximize className="size-2.5" />
            Whole song
          </button>
        </div>
      </div>
    </div>
  )
}
