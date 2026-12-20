import { AlertTriangle, AudioLines, Clock, Magnet, Radio, Server } from 'lucide-react'
import { isTauriRuntime } from '@/lib/tauri'
import { cn } from '@/lib/utils'
import { useEditorStore } from '@/store/editorStore'
import { usePlaybackStore } from '@/store/playbackStore'
import { useProjectStore } from '@/store/projectStore'
import { STUDIO_TOOLS, useUiStore } from '@/store/uiStore'

export function StatusBar() {
  const view = useUiStore((s) => s.view)
  const activeTool = useUiStore((s) => s.activeTool)
  const snap = useUiStore((s) => s.snap)
  const pps = useUiStore((s) => s.pps)
  const toggleSnap = useUiStore((s) => s.toggleSnap)
  const setAudioDelayOpen = useUiStore((s) => s.setAudioDelayOpen)

  const activeBundle = useProjectStore((s) => s.activeBundle)
  const mediaServerPort = useProjectStore((s) => s.mediaServerPort)

  const audioDelayMs = usePlaybackStore((s) => s.audioDelayMs)
  const stemMode = usePlaybackStore((s) => s.stemMode)

  const doc = useEditorStore((s) => s.doc)
  const dirty = useEditorStore((s) => s.dirty)
  const issueCount = useEditorStore((s) => s.issues.length)
  const jumpToIssue = useEditorStore((s) => s.jumpToIssue)

  const toolMeta = STUDIO_TOOLS.find((t) => t.id === activeTool) ?? STUDIO_TOOLS[0]
  const lines = doc?.lines ?? activeBundle?.doc?.lines ?? []
  const lineCount = lines.length
  const wordCount = lines.reduce((acc, l) => acc + (l.words?.length ?? 0), 0)
  const tauri = isTauriRuntime()

  const stemLabel =
    stemMode === 'mix' ? 'Mix' : stemMode === 'vocals' ? 'Vocals' : '50/50 Blend'

  return (
    <footer className="flex h-6 w-full shrink-0 items-center justify-between border-t border-border bg-surface-recessed px-2.5 text-[10px] text-muted-foreground select-none">
      {/* Left: Active Tool & Studio Hint */}
      <div className="flex min-w-0 items-center gap-2">
        {view === 'workspace' ? (
          <>
            <span className="inline-flex items-center gap-1 rounded border border-border bg-card px-1.5 py-px font-medium text-foreground">
              <span className="font-timecode text-playhead">{toolMeta.key}</span>
              <span>{toolMeta.label}</span>
            </span>
            <span className="hidden truncate text-muted-foreground/80 md:inline">
              {toolMeta.hint}
            </span>
          </>
        ) : (
          <span className="inline-flex items-center gap-1.5 text-muted-foreground">
            <Radio className="size-3 text-track-word" />
            Ready · Drop local audio or video to start a project
          </span>
        )}
      </div>

      {/* Right: Telemetry Chips */}
      <div className="flex shrink-0 items-center gap-2.5">
        {view === 'workspace' && (
          <>
            {issueCount > 0 && (
              <>
                <button
                  type="button"
                  onClick={() => jumpToIssue(1)}
                  className="inline-flex items-center gap-1 rounded bg-status-warn/15 px-1.5 py-px font-medium text-status-warn transition-colors hover:bg-status-warn/25"
                  title="Jump to next timing issue (N)"
                >
                  <AlertTriangle className="size-2.5" />
                  {issueCount} {issueCount === 1 ? 'issue' : 'issues'}
                </button>
                <span className="h-3 w-px bg-border" />
              </>
            )}

            <span className="font-timecode text-muted-foreground" title="Timeline horizontal zoom">
              {pps} px/s
            </span>
            <span className="h-3 w-px bg-border" />
            <button
              type="button"
              onClick={toggleSnap}
              className={cn(
                'inline-flex items-center gap-1 rounded px-1 py-px font-medium transition-colors',
                snap
                  ? 'bg-playhead/15 text-playhead'
                  : 'text-muted-foreground hover:text-foreground',
              )}
              title="Toggle Magnetic Snapping (S)"
            >
              <Magnet className="size-2.5" />
              {snap ? 'SNAP' : 'FREE'}
            </button>
            <span className="h-3 w-px bg-border" />
            <button
              type="button"
              onClick={() => setAudioDelayOpen(true)}
              className="font-timecode inline-flex items-center gap-1 rounded px-1 py-px text-foreground/80 transition-colors hover:bg-accent hover:text-foreground"
              title="Click to calibrate audio stamping delay (ms)"
            >
              <Clock className="size-2.5 text-wave-audio" />
              {audioDelayMs} ms
            </button>
            <span className="h-3 w-px bg-border" />
            <span className="inline-flex items-center gap-1 text-foreground/80" title="Audio stem monitoring mode">
              <AudioLines className="size-2.5 text-wave-vocals" />
              {stemLabel}
            </span>
            <span className="h-3 w-px bg-border" />
            <span
              className={cn(
                'font-timecode',
                dirty ? 'text-status-warn' : 'text-foreground/85',
              )}
              title={dirty ? 'Unsaved changes pending' : 'Document synced to disk'}
            >
              {lineCount} lines · {wordCount} words{dirty ? ' · *' : ''}
            </span>
            <span className="h-3 w-px bg-border" />
          </>
        )}

        <span
          className="font-timecode inline-flex items-center gap-1 text-muted-foreground"
          title={tauri ? 'Local HTTP 206 Range media server' : 'Running in Vite browser preview mode'}
        >
          <Server className="size-2.5 text-muted-foreground/70" />
          {tauri ? (mediaServerPort > 0 ? `HTTP :${mediaServerPort}` : 'Tauri Native') : 'Web Preview'}
        </span>
      </div>
    </footer>
  )
}
