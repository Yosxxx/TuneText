import { AlertTriangle, Clock } from 'lucide-react'
import { problemClass } from '@/lib/problemStyle'
import { cn } from '@/lib/utils'
import { useEditorStore } from '@/store/editorStore'
import { usePlaybackStore } from '@/store/playbackStore'
import { useProjectStore } from '@/store/projectStore'
import { STUDIO_TOOLS, useUiStore } from '@/store/uiStore'

export function StatusBar() {
  const view = useUiStore((s) => s.view)
  const activeTool = useUiStore((s) => s.activeTool)
  const setAudioDelayOpen = useUiStore((s) => s.setAudioDelayOpen)

  const activeBundle = useProjectStore((s) => s.activeBundle)

  const audioDelayMs = usePlaybackStore((s) => s.audioDelayMs)

  const doc = useEditorStore((s) => s.doc)
  const dirty = useEditorStore((s) => s.dirty)
  const issueCount = useEditorStore((s) => s.issues.length)
  const hasError = useEditorStore((s) => s.issues.some((i) => i.severity === 'error'))
  const jumpToIssue = useEditorStore((s) => s.jumpToIssue)

  const toolMeta = STUDIO_TOOLS.find((t) => t.id === activeTool) ?? STUDIO_TOOLS[0]
  const lines = doc?.lines ?? activeBundle?.doc?.lines ?? []
  const lineCount = lines.length
  const wordCount = lines.reduce((acc, l) => acc + (l.words?.length ?? 0), 0)

  return (
    <footer className="flex h-7 w-full shrink-0 items-center justify-between border-t border-border bg-surface-recessed px-2.5 text-[11px] text-muted-foreground select-none">
      {/* Left: Active tool and what it does */}
      <div className="flex min-w-0 items-center gap-2">
        {view === 'workspace' ? (
          <>
            <span className="inline-flex items-center gap-1 rounded border border-border bg-card px-1.5 py-px font-medium text-foreground">
              <span className="font-timecode text-playhead">{toolMeta.key}</span>
              <span>{toolMeta.label}</span>
            </span>
            <span className="hidden truncate text-muted-foreground md:inline">
              {toolMeta.hint}
            </span>
          </>
        ) : (
          <span>Open a project, or start a new one.</span>
        )}
      </div>

      {/* Right: Status */}
      <div className="flex shrink-0 items-center gap-2.5">
        {view === 'workspace' && (
          <>
            {issueCount > 0 && (
              <>
                <button
                  type="button"
                  onClick={() => jumpToIssue(1)}
                  className={problemClass(hasError)}
                  title="Go to the next timing problem (N)"
                >
                  <AlertTriangle className="size-2.5" />
                  {issueCount} {issueCount === 1 ? 'problem' : 'problems'}
                </button>
                <span className="h-3 w-px bg-border" />
              </>
            )}

            <button
              type="button"
              onClick={() => setAudioDelayOpen(true)}
              className="font-timecode inline-flex h-6 items-center gap-1 rounded px-1 text-foreground/80 transition-colors hover:bg-accent hover:text-foreground"
              title="Fix audio delay"
            >
              <Clock className="size-2.5 text-wave-audio" />
              Audio delay {audioDelayMs} ms
            </button>
            <span className="h-3 w-px bg-border" />
            <span
              className={cn(
                'font-timecode',
                dirty ? 'text-status-warn' : 'text-foreground/85',
              )}
              title={dirty ? 'Not saved yet' : 'Saved'}
            >
              {lineCount} lines · {wordCount} words{dirty ? ' · *' : ''}
            </span>
          </>
        )}
      </div>
    </footer>
  )
}
