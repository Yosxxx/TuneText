import { useEffect, useState } from 'react'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { save as saveDialog } from '@tauri-apps/plugin-dialog'
import {
  AlertTriangle,
  CheckCircle2,
  CircleDot,
  Clock,
  Command,
  Cpu,
  Download,
  FolderPlus,
  History,
  Home,
  Keyboard,
  LayoutGrid,
  Link2,
  Maximize2,
  Minimize2,
  Minus,
  Redo2,
  RotateCcw,
  Save,
  Settings2,
  Sparkles,
  Undo2,
  Video,
  X,
  Zap,
  ZoomIn,
  ZoomOut,
} from 'lucide-react'
import { toast } from 'sonner'
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { isTauriRuntime, tauriApi } from '@/lib/tauri'
import { cn } from '@/lib/utils'
import { PANEL_META, REQUIRED_PANELS } from '@/lib/workspaceLayout'
import { useEditorStore } from '@/store/editorStore'
import { useJobsStore } from '@/store/jobsStore'
import { useProjectStore } from '@/store/projectStore'
import { useUiStore, type LayoutPreset } from '@/store/uiStore'
import type { ExportFormat } from '@/types/lyrics'
import type { SequencePreset } from '@/types/project'

const LAYOUT_PRESETS: Array<{ id: LayoutPreset; label: string }> = [
  { id: 'sync', label: 'Sync' },
  { id: 'timeline', label: 'Timeline' },
  { id: 'review', label: 'Review' },
]

const EXPORT_ITEMS: Array<{ format: ExportFormat; label: string; ext: string }> = [
  { format: 'yaml', label: 'LyricsFile YAML (Extended)', ext: 'lyricsfile.yaml' },
  { format: 'yaml_strict', label: 'LyricsFile YAML (Strict LRCLIB v1.0)', ext: 'lyricsfile.yaml' },
  { format: 'lrc', label: 'Standard LRC (.lrc)', ext: 'lrc' },
  { format: 'elrc', label: 'Enhanced Word LRC (.elrc)', ext: 'elrc' },
  { format: 'ass', label: 'Styled Karaoke ASS (.ass)', ext: 'ass' },
  { format: 'srt', label: 'SubRip Subtitles (.srt)', ext: 'srt' },
  { format: 'vtt', label: 'WebVTT Subtitles (.vtt)', ext: 'vtt' },
  { format: 'txt', label: 'Plain Lyrics (.txt)', ext: 'txt' },
]

export function Titlebar() {
  const view = useUiStore((s) => s.view)
  const layoutPreset = useUiStore((s) => s.layoutPreset)
  const snap = useUiStore((s) => s.snap)
  const follow = useUiStore((s) => s.follow)
  const karaokePreview = useUiStore((s) => s.karaokePreview)

  const applyLayoutPreset = useUiStore((s) => s.applyLayoutPreset)
  const resetLayout = useUiStore((s) => s.resetLayout)
  const focusPanel = useUiStore((s) => s.focusPanel)
  const toggleSnap = useUiStore((s) => s.toggleSnap)
  const toggleFollow = useUiStore((s) => s.toggleFollow)
  const toggleKaraokePreview = useUiStore((s) => s.toggleKaraokePreview)
  const setNewProjectOpen = useUiStore((s) => s.setNewProjectOpen)
  const setAudioDelayOpen = useUiStore((s) => s.setAudioDelayOpen)
  const setSaveHistoryOpen = useUiStore((s) => s.setSaveHistoryOpen)
  const setShortcutsOpen = useUiStore((s) => s.setShortcutsOpen)
  const setRelinkMediaOpen = useUiStore((s) => s.setRelinkMediaOpen)
  const setCommandPaletteOpen = useUiStore((s) => s.setCommandPaletteOpen)
  const setExportVideoOpen = useUiStore((s) => s.setExportVideoOpen)
  const setEngineSetupOpen = useUiStore((s) => s.setEngineSetupOpen)
  const pps = useUiStore((s) => s.pps)
  const setPps = useUiStore((s) => s.setPps)
  const requestFitTimeline = useUiStore((s) => s.requestFitTimeline)

  const activeBundle = useProjectStore((s) => s.activeBundle)
  const saveLabel = useProjectStore((s) => s.saveLabel)
  const closeProject = useProjectStore((s) => s.closeProject)
  const saveActiveProject = useProjectStore((s) => s.saveActiveProject)
  const updateSequence = useProjectStore((s) => s.updateSequence)

  const dirty = useEditorStore((s) => s.dirty)
  const canUndo = useEditorStore((s) => s.canUndo())
  const canRedo = useEditorStore((s) => s.canRedo())
  const undo = useEditorStore((s) => s.undo)
  const redo = useEditorStore((s) => s.redo)
  const issueCount = useEditorStore((s) => s.issues.length)
  const jumpToIssue = useEditorStore((s) => s.jumpToIssue)

  const engineStatus = useJobsStore((s) => s.engineStatus)

  const [isMaximized, setIsMaximized] = useState(false)
  const tauri = isTauriRuntime()

  useEffect(() => {
    if (!tauri) return
    const win = getCurrentWindow()
    let unlisten: (() => void) | undefined
    win.isMaximized().then(setIsMaximized).catch(() => {})
    win
      .onResized(() => {
        win.isMaximized().then(setIsMaximized).catch(() => {})
      })
      .then((fn) => {
        unlisten = fn
      })
      .catch(() => {})
    return () => {
      unlisten?.()
    }
  }, [tauri])

  const handleMinimize = () => {
    if (!tauri) return
    void getCurrentWindow().minimize()
  }

  const handleToggleMaximize = () => {
    if (!tauri) return
    void getCurrentWindow().toggleMaximize()
  }

  const handleClose = () => {
    if (!tauri) return
    void getCurrentWindow().close()
  }

  const handleCloseToHome = async () => {
    if (useEditorStore.getState().dirty && useProjectStore.getState().activeProject) {
      await saveActiveProject('switch')
    }
    closeProject()
  }

  const handleExport = async (format: ExportFormat, ext: string) => {
    if (!activeBundle) {
      toast.info('Open a project to export lyrics.')
      return
    }
    if (!tauri) {
      toast.info(`Export ${ext} requires the native Tauri runtime.`)
      return
    }
    try {
      const safeName = (activeBundle.project.meta.title || activeBundle.project.name || 'lyrics')
        .replace(/[<>:"/\\|?*]+/g, '_')
        .trim()
      const filePath = await saveDialog({
        defaultPath: `${safeName}.${ext}`,
        filters: [{ name: ext.toUpperCase(), extensions: [ext.split('.').pop() ?? 'txt'] }],
      })
      if (!filePath) return
      await tauriApi.exportLyricsText(activeBundle.project.id, format, filePath)
      toast.success(`Exported ${ext}`)
    } catch (err) {
      toast.error(`Export failed: ${String(err)}`)
    }
  }

  const handleSequencePreset = (preset: SequencePreset) => {
    if (!activeBundle) return
    const dims: Record<SequencePreset, { width: number | null; height: number | null }> = {
      match: { width: null, height: null },
      '16:9': { width: 1920, height: 1080 },
      '9:16': { width: 1080, height: 1920 },
      '1:1': { width: 1080, height: 1080 },
      '4:5': { width: 1080, height: 1350 },
      custom: {
        width: activeBundle.project.sequence.width ?? 1920,
        height: activeBundle.project.sequence.height ?? 1080,
      },
    }
    updateSequence({ preset, ...dims[preset] })
    toast.success(`Sequence framing set to ${preset}`)
  }

  const enginePillText = (() => {
    if (engineStatus.state === 'warm') {
      const gb = engineStatus.vram_mb ? ` ${(engineStatus.vram_mb / 1024).toFixed(1)} GB` : ''
      return `GPU Warm${gb}`
    }
    if (engineStatus.state === 'loading' || engineStatus.state === 'busy') {
      return 'AI Busy…'
    }
    if (engineStatus.state === 'error') {
      return 'AI Error'
    }
    return 'AI Idle'
  })()

  const menuTriggerClass =
    'inline-flex h-6 items-center rounded px-2 text-[11px] font-medium text-muted-foreground transition-colors outline-none hover:bg-accent/70 hover:text-foreground data-popup-open:bg-accent data-popup-open:text-foreground'

  return (
    <header className="flex h-9 w-full shrink-0 items-center justify-between border-b border-border bg-background pr-0 pl-2.5 select-none">
      {/* Left: Brand Mark + Compact Studio Menubar */}
      <div className="flex min-w-0 items-center gap-1">
        <button
          type="button"
          onClick={() => {
            if (view === 'workspace') void handleCloseToHome()
          }}
          className="group mr-1 flex items-center gap-1.5 rounded px-1.5 py-1 transition-colors hover:bg-accent/50"
          title={view === 'workspace' ? 'Return to Home Screen' : 'TuneText Studio'}
        >
          <span className="flex size-4 items-center justify-center rounded-[4px] bg-gradient-to-br from-track-lead via-playhead to-track-word shadow-[0_0_8px_rgba(59,130,246,0.35)]">
            <svg viewBox="0 0 16 16" className="size-3 text-white" fill="none">
              <path
                d="M2.5 10.5V5.5M5.25 12.5V3.5M8 11V5M10.75 13V3M13.5 9.5V6.5"
                stroke="currentColor"
                strokeWidth="1.6"
                strokeLinecap="round"
              />
            </svg>
          </span>
          <span className="text-[12px] font-semibold tracking-tight text-foreground">
            TuneText
          </span>
        </button>

        {/* Menubar */}
        <nav className="flex items-center gap-0.5" aria-label="Studio Menu">
          {/* File */}
          <DropdownMenu>
            <DropdownMenuTrigger className={menuTriggerClass}>File</DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="min-w-64 w-max">
              <DropdownMenuItem
                onClick={() => {
                  void (async () => {
                    if (view !== 'home') await handleCloseToHome()
                    setNewProjectOpen(true)
                  })()
                }}
              >
                <FolderPlus />
                New Project…
                <DropdownMenuShortcut>Ctrl+N</DropdownMenuShortcut>
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                disabled={!activeBundle}
                onClick={() => void saveActiveProject('manual')}
              >
                <Save />
                Save Project
                <DropdownMenuShortcut>Ctrl+S</DropdownMenuShortcut>
              </DropdownMenuItem>
              <DropdownMenuItem
                disabled={!activeBundle}
                onClick={() => setSaveHistoryOpen(true)}
              >
                <History />
                Save History &amp; Snapshots…
              </DropdownMenuItem>
              <DropdownMenuItem
                disabled={!activeBundle}
                onClick={() => setRelinkMediaOpen(true)}
              >
                <Link2 />
                Relink Source Media…
              </DropdownMenuItem>
              <DropdownMenuSub>
                <DropdownMenuSubTrigger disabled={!activeBundle}>
                  <Download />
                  Export Lyrics
                </DropdownMenuSubTrigger>
                <DropdownMenuSubContent className="min-w-64 w-max">
                  {EXPORT_ITEMS.map((item) => (
                    <DropdownMenuItem
                      key={item.format}
                      onClick={() => void handleExport(item.format, item.ext)}
                    >
                      {item.label}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuSubContent>
              </DropdownMenuSub>
              <DropdownMenuItem
                disabled={!activeBundle}
                onClick={() => setExportVideoOpen(true)}
              >
                <Video />
                Export Karaoke Video (.mp4)…
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem onClick={() => setEngineSetupOpen(true)}>
                <Settings2 />
                AI Engine &amp; VRAM Setup…
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                disabled={view === 'home'}
                onClick={() => void handleCloseToHome()}
              >
                <Home />
                Close to Home Screen
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>

          {/* Edit */}
          <DropdownMenu>
            <DropdownMenuTrigger className={menuTriggerClass}>Edit</DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="min-w-60 w-max">
              <DropdownMenuItem
                disabled={!activeBundle || !canUndo}
                onClick={() => undo()}
              >
                <Undo2 />
                Undo
                <DropdownMenuShortcut>Ctrl+Z</DropdownMenuShortcut>
              </DropdownMenuItem>
              <DropdownMenuItem
                disabled={!activeBundle || !canRedo}
                onClick={() => redo()}
              >
                <Redo2 />
                Redo
                <DropdownMenuShortcut>Ctrl+Shift+Z</DropdownMenuShortcut>
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                disabled={!activeBundle || issueCount === 0}
                onClick={() => jumpToIssue(1)}
              >
                <AlertTriangle />
                Next Timing Issue
                <DropdownMenuShortcut>N</DropdownMenuShortcut>
              </DropdownMenuItem>
              <DropdownMenuItem
                disabled={!activeBundle || issueCount === 0}
                onClick={() => jumpToIssue(-1)}
              >
                <AlertTriangle />
                Previous Timing Issue
                <DropdownMenuShortcut>Shift+N</DropdownMenuShortcut>
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuCheckboxItem checked={snap} onCheckedChange={toggleSnap}>
                Magnetic Snapping
                <DropdownMenuShortcut>S</DropdownMenuShortcut>
              </DropdownMenuCheckboxItem>
              <DropdownMenuCheckboxItem checked={follow} onCheckedChange={toggleFollow}>
                Follow Playhead
                <DropdownMenuShortcut>F</DropdownMenuShortcut>
              </DropdownMenuCheckboxItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem onClick={() => setAudioDelayOpen(true)}>
                <Clock />
                Audio Delay Calibration…
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>

          {/* View */}
          <DropdownMenu>
            <DropdownMenuTrigger className={menuTriggerClass}>View</DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="min-w-56 w-max">
              <DropdownMenuItem
                disabled={view !== 'workspace'}
                onClick={() => setCommandPaletteOpen(true)}
              >
                <Command />
                Command Palette…
                <DropdownMenuShortcut>Ctrl+K</DropdownMenuShortcut>
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuCheckboxItem
                checked={karaokePreview}
                onCheckedChange={toggleKaraokePreview}
              >
                Karaoke Stage Overlay
                <DropdownMenuShortcut>K</DropdownMenuShortcut>
              </DropdownMenuCheckboxItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                disabled={view !== 'workspace'}
                onClick={() => setPps(pps * 1.25)}
              >
                <ZoomIn />
                Zoom In Timeline
                <DropdownMenuShortcut>+</DropdownMenuShortcut>
              </DropdownMenuItem>
              <DropdownMenuItem
                disabled={view !== 'workspace'}
                onClick={() => setPps(pps * 0.8)}
              >
                <ZoomOut />
                Zoom Out Timeline
                <DropdownMenuShortcut>-</DropdownMenuShortcut>
              </DropdownMenuItem>
              <DropdownMenuItem
                disabled={view !== 'workspace'}
                onClick={() => requestFitTimeline()}
              >
                <Maximize2 />
                Fit Timeline to Song
                <DropdownMenuShortcut>\</DropdownMenuShortcut>
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>

          {/* Sequence */}
          <DropdownMenu>
            <DropdownMenuTrigger className={menuTriggerClass}>Sequence</DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="min-w-48 w-max">
              <DropdownMenuGroup>
                <DropdownMenuLabel>Stage Aspect Preset</DropdownMenuLabel>
                {(['match', '16:9', '9:16', '1:1', '4:5'] as SequencePreset[]).map((preset) => (
                  <DropdownMenuCheckboxItem
                    key={preset}
                    disabled={!activeBundle}
                    checked={activeBundle?.project.sequence.preset === preset}
                    onCheckedChange={() => handleSequencePreset(preset)}
                  >
                    {preset === 'match' ? 'Match Source' : preset}
                  </DropdownMenuCheckboxItem>
                ))}
              </DropdownMenuGroup>
            </DropdownMenuContent>
          </DropdownMenu>

          {/* Window */}
          <DropdownMenu>
            <DropdownMenuTrigger className={menuTriggerClass}>Window</DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="min-w-56 w-max">
              <DropdownMenuGroup>
                <DropdownMenuLabel>Panels</DropdownMenuLabel>
                {REQUIRED_PANELS.map((panelId) => (
                  <DropdownMenuItem
                    key={panelId}
                    disabled={view !== 'workspace'}
                    onClick={() => focusPanel(panelId)}
                  >
                    <LayoutGrid />
                    {PANEL_META[panelId].title}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuGroup>
              <DropdownMenuSeparator />
              <DropdownMenuGroup>
                <DropdownMenuLabel>Workspace Presets</DropdownMenuLabel>
                {LAYOUT_PRESETS.map((preset) => (
                  <DropdownMenuCheckboxItem
                    key={preset.id}
                    checked={layoutPreset === preset.id}
                    disabled={view !== 'workspace'}
                    onCheckedChange={() => applyLayoutPreset(preset.id)}
                  >
                    {preset.label} Layout
                  </DropdownMenuCheckboxItem>
                ))}
              </DropdownMenuGroup>
              <DropdownMenuSeparator />
              <DropdownMenuItem disabled={view !== 'workspace'} onClick={resetLayout}>
                <RotateCcw />
                Reset Dock Layout
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>

          {/* Help */}
          <DropdownMenu>
            <DropdownMenuTrigger className={menuTriggerClass}>Help</DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="min-w-52 w-max">
              <DropdownMenuItem onClick={() => setShortcutsOpen(true)}>
                <Keyboard />
                Keyboard Shortcuts
                <DropdownMenuShortcut>?</DropdownMenuShortcut>
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                onClick={() =>
                  toast.info('TuneText Studio v0.1.0 — Tauri v2 + React 19 + Dockview')
                }
              >
                About TuneText
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </nav>
      </div>

      {/* Center: Active Project Pill + Save State (non-interactive drag spacers around it) */}
      <div className="flex min-w-0 flex-1 items-center justify-center gap-2 px-3">
        <div data-tauri-drag-region className="h-9 min-w-4 flex-1" />
        {view === 'workspace' && activeBundle ? (
          <div className="flex max-w-full shrink-0 items-center gap-2 rounded-md border border-border bg-surface-recessed px-2.5 py-0.5">
            <span className="truncate text-[11px] font-medium text-foreground">
              {activeBundle.project.meta.title || activeBundle.project.name}
            </span>
            {activeBundle.project.meta.artist && (
              <span className="hidden truncate text-[11px] text-muted-foreground sm:inline">
                — {activeBundle.project.meta.artist}
              </span>
            )}
            <span className="h-3 w-px bg-border" />
            <button
              type="button"
              onClick={() => void saveActiveProject('manual')}
              className={cn(
                'inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-medium transition-colors',
                dirty
                  ? 'bg-status-warn/15 text-status-warn hover:bg-status-warn/25'
                  : 'text-muted-foreground hover:bg-accent hover:text-foreground',
              )}
              title="Click to save project (Ctrl+S)"
            >
              {dirty ? (
                <CircleDot className="size-2.5" />
              ) : (
                <CheckCircle2 className="size-2.5 text-track-word" />
              )}
              {saveLabel}
            </button>
            {issueCount > 0 && (
              <>
                <span className="h-3 w-px bg-border" />
                <button
                  type="button"
                  onClick={() => jumpToIssue(1)}
                  className="inline-flex items-center gap-1 rounded bg-status-warn/15 px-1.5 py-0.5 text-[10px] font-medium text-status-warn transition-colors hover:bg-status-warn/25"
                  title="Jump to next timing issue (N)"
                >
                  <AlertTriangle className="size-2.5" />
                  {issueCount}
                </button>
              </>
            )}
          </div>
        ) : (
          <span
            data-tauri-drag-region
            className="shrink-0 text-[11px] font-medium tracking-wide text-muted-foreground/70"
          >
            Lyric Synchronization &amp; Karaoke Studio
          </span>
        )}
        <div data-tauri-drag-region className="h-9 min-w-4 flex-1" />
      </div>

      {/* Right: Command Palette Trigger + Layout Preset Switcher + Engine VRAM/NVENC Pill + Native Window Controls */}
      <div className="flex shrink-0 items-center gap-2">
        {view === 'workspace' && (
          <>
            <button
              type="button"
              onClick={() => setCommandPaletteOpen(true)}
              className="hidden items-center gap-1.5 rounded-md border border-border bg-surface-recessed px-2 py-0.5 text-[10px] text-muted-foreground transition-colors hover:bg-accent hover:text-foreground xl:inline-flex"
              title="Open Command Palette (Ctrl+K)"
            >
              <Command className="size-2.5 text-playhead" />
              <span>Commands</span>
              <kbd className="font-timecode rounded border border-border bg-card px-1 text-[9px]">
                Ctrl+K
              </kbd>
            </button>

            <div
              className="hidden items-center rounded-md border border-border bg-surface-recessed p-0.5 md:flex"
              role="group"
              aria-label="Workspace Layout Preset"
            >
              {LAYOUT_PRESETS.map((preset) => {
                const active = layoutPreset === preset.id
                return (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => applyLayoutPreset(preset.id)}
                    className={cn(
                      'rounded-[4px] px-2 py-0.5 text-[10px] font-medium transition-colors',
                      active
                        ? 'bg-secondary text-foreground shadow-xs'
                        : 'text-muted-foreground hover:text-foreground',
                    )}
                  >
                    {preset.label}
                  </button>
                )
              })}
            </div>
          </>
        )}

        {/* GPU / AI Engine Status Pill */}
        <Tooltip>
          <TooltipTrigger
            render={
              <button
                type="button"
                onClick={() => setEngineSetupOpen(true)}
                className="hidden cursor-pointer items-center gap-1.5 rounded-md border border-border bg-surface-recessed px-2 py-0.5 text-[10px] font-medium text-muted-foreground transition-colors hover:border-playhead/50 hover:text-foreground lg:flex"
              />
            }
          >
            <span
              className={cn(
                'size-1.5 rounded-full',
                engineStatus.state === 'warm'
                  ? 'bg-track-word shadow-[0_0_6px_var(--track-word)]'
                  : engineStatus.state === 'busy' || engineStatus.state === 'loading'
                    ? 'animate-pulse bg-playhead'
                    : engineStatus.state === 'error'
                      ? 'bg-status-err'
                      : 'bg-muted-foreground/60',
              )}
            />
            <span className="text-foreground/85">{enginePillText}</span>
            {engineStatus.nvenc_available && (
              <>
                <span className="h-2.5 w-px bg-border" />
                <span className="inline-flex items-center gap-0.5 text-track-word">
                  <Zap className="size-2.5" />
                  NVENC
                </span>
              </>
            )}
          </TooltipTrigger>
          <TooltipContent side="bottom">
            <div className="flex items-center gap-2">
              <Cpu className="size-3 text-playhead" />
              <span>
                Device: {engineStatus.device || 'CPU'} · Model:{' '}
                {engineStatus.model || 'large-v3-turbo'}
              </span>
              {engineStatus.nvenc_available && (
                <span className="inline-flex items-center gap-0.5 text-track-word">
                  <Sparkles className="size-3" />
                  h264_nvenc ready
                </span>
              )}
            </div>
          </TooltipContent>
        </Tooltip>

        {/* Native Window Controls (Minimize / Maximize / Close) */}
        <div className="ml-1 flex h-9 items-stretch border-l border-border/60">
          <button
            type="button"
            onClick={handleMinimize}
            disabled={!tauri}
            aria-label="Minimize window"
            className="inline-flex w-10 items-center justify-center text-muted-foreground transition-colors hover:bg-accent/70 hover:text-foreground disabled:opacity-35"
          >
            <Minus className="size-3.5" />
          </button>
          <button
            type="button"
            onClick={handleToggleMaximize}
            disabled={!tauri}
            aria-label={isMaximized ? 'Restore window' : 'Maximize window'}
            className="inline-flex w-10 items-center justify-center text-muted-foreground transition-colors hover:bg-accent/70 hover:text-foreground disabled:opacity-35"
          >
            {isMaximized ? (
              <Minimize2 className="size-3" />
            ) : (
              <Maximize2 className="size-3" />
            )}
          </button>
          <button
            type="button"
            onClick={handleClose}
            disabled={!tauri}
            aria-label="Close window"
            className="inline-flex w-10 items-center justify-center text-muted-foreground transition-colors hover:bg-status-err hover:text-white disabled:opacity-35"
          >
            <X className="size-3.5" />
          </button>
        </div>
      </div>
    </header>
  )
}
