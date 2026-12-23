import { useEffect, useState } from 'react'
import { getCurrentWindow } from '@tauri-apps/api/window'
import {
  AlertTriangle,
  CheckCircle2,
  CircleDot,
  Clock,
  Download,
  FileUp,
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
  Sparkles,
  MicVocal,
  Undo2,
  X,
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
import { AI_STATUS_LABEL, getAiStatus } from '@/lib/aiStatus'
import { separateBackgroundVocals } from '@/lib/backgroundVocals'
import { EXPORT_ITEMS, requestExport } from '@/lib/exportLyrics'
import { isTauriRuntime } from '@/lib/tauri'
import { cn } from '@/lib/utils'
import { PANEL_META, REQUIRED_PANELS } from '@/lib/workspaceLayout'
import { useEditorStore } from '@/store/editorStore'
import { useJobsStore } from '@/store/jobsStore'
import { useProjectStore } from '@/store/projectStore'
import { useUiStore } from '@/store/uiStore'

export function Titlebar() {
  const view = useUiStore((s) => s.view)
  const snap = useUiStore((s) => s.snap)
  const follow = useUiStore((s) => s.follow)
  const karaokePreview = useUiStore((s) => s.karaokePreview)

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
  const setAddLyricsOpen = useUiStore((s) => s.setAddLyricsOpen)
  const setEngineSetupOpen = useUiStore((s) => s.setEngineSetupOpen)
  const pps = useUiStore((s) => s.pps)
  const setPps = useUiStore((s) => s.setPps)
  const requestFitTimeline = useUiStore((s) => s.requestFitTimeline)

  const activeBundle = useProjectStore((s) => s.activeBundle)
  const saveLabel = useProjectStore((s) => s.saveLabel)
  const closeProject = useProjectStore((s) => s.closeProject)
  const saveActiveProject = useProjectStore((s) => s.saveActiveProject)

  const dirty = useEditorStore((s) => s.dirty)
  const canUndo = useEditorStore((s) => s.canUndo())
  const canRedo = useEditorStore((s) => s.canRedo())
  const undo = useEditorStore((s) => s.undo)
  const redo = useEditorStore((s) => s.redo)
  const issueCount = useEditorStore((s) => s.issues.length)
  const jumpToIssue = useEditorStore((s) => s.jumpToIssue)

  const aiStatus = useJobsStore((s) => getAiStatus(s.engineStatus, s.jobs))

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

  const handleSeparateBackground = () => {
    const editor = useEditorStore.getState()
    const before = editor.doc
    editor.mutateDoc(separateBackgroundVocals, { label: 'Separate background vocals' })
    if (editor.locked) return
    if (useEditorStore.getState().doc === before) {
      toast.info('No words in brackets to separate.')
    } else {
      toast.success('Words in brackets are now background vocals.')
    }
  }

  const exportItems = EXPORT_ITEMS.map((item) => (
    <DropdownMenuItem key={item.format} onClick={() => void requestExport(item.format)}>
      <span className="flex flex-col">
        <span>{item.label}</span>
        <span className="text-[10px] text-muted-foreground">{item.hint}</span>
      </span>
    </DropdownMenuItem>
  ))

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
          title={view === 'workspace' ? 'Back to your projects' : 'TuneText'}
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
        <nav className="flex items-center gap-0.5" aria-label="Menu">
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
                New project…
                <DropdownMenuShortcut>Ctrl+N</DropdownMenuShortcut>
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                disabled={!activeBundle}
                onClick={() => void saveActiveProject('manual')}
              >
                <Save />
                Save
                <DropdownMenuShortcut>Ctrl+S</DropdownMenuShortcut>
              </DropdownMenuItem>
              <DropdownMenuItem
                disabled={!activeBundle}
                onClick={() => setSaveHistoryOpen(true)}
              >
                <History />
                Save history…
              </DropdownMenuItem>
              <DropdownMenuItem
                disabled={!activeBundle}
                onClick={() => setRelinkMediaOpen(true)}
              >
                <Link2 />
                Choose song file…
              </DropdownMenuItem>
              <DropdownMenuItem disabled={!activeBundle} onClick={() => setAddLyricsOpen(true)}>
                <FileUp />
                Add lyrics…
              </DropdownMenuItem>
              <DropdownMenuSub>
                <DropdownMenuSubTrigger disabled={!activeBundle}>
                  <Download />
                  Export lyrics
                </DropdownMenuSubTrigger>
                <DropdownMenuSubContent className="min-w-64 w-max">
                  {exportItems}
                </DropdownMenuSubContent>
              </DropdownMenuSub>
              <DropdownMenuSeparator />
              <DropdownMenuItem onClick={() => setEngineSetupOpen(true)}>
                <Sparkles />
                Set up AI…
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                disabled={view === 'home'}
                onClick={() => void handleCloseToHome()}
              >
                <Home />
                Close project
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
                Next timing problem
                <DropdownMenuShortcut>N</DropdownMenuShortcut>
              </DropdownMenuItem>
              <DropdownMenuItem
                disabled={!activeBundle || issueCount === 0}
                onClick={() => jumpToIssue(-1)}
              >
                <AlertTriangle />
                Previous timing problem
                <DropdownMenuShortcut>Shift+N</DropdownMenuShortcut>
              </DropdownMenuItem>
              <DropdownMenuItem disabled={!activeBundle} onClick={handleSeparateBackground}>
                <MicVocal />
                Separate background vocals
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuCheckboxItem checked={snap} onCheckedChange={toggleSnap}>
                Snap
                <DropdownMenuShortcut>S</DropdownMenuShortcut>
              </DropdownMenuCheckboxItem>
              <DropdownMenuCheckboxItem checked={follow} onCheckedChange={toggleFollow}>
                Follow playback
                <DropdownMenuShortcut>F</DropdownMenuShortcut>
              </DropdownMenuCheckboxItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem onClick={() => setAudioDelayOpen(true)}>
                <Clock />
                Fix audio delay…
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>

          {/* View */}
          <DropdownMenu>
            <DropdownMenuTrigger className={menuTriggerClass}>View</DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="min-w-56 w-max">
              <DropdownMenuCheckboxItem
                checked={karaokePreview}
                onCheckedChange={toggleKaraokePreview}
              >
                Show lyrics on preview
                <DropdownMenuShortcut>K</DropdownMenuShortcut>
              </DropdownMenuCheckboxItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                disabled={view !== 'workspace'}
                onClick={() => setPps(pps * 1.25)}
              >
                <ZoomIn />
                Zoom in
                <DropdownMenuShortcut>+</DropdownMenuShortcut>
              </DropdownMenuItem>
              <DropdownMenuItem
                disabled={view !== 'workspace'}
                onClick={() => setPps(pps * 0.8)}
              >
                <ZoomOut />
                Zoom out
                <DropdownMenuShortcut>-</DropdownMenuShortcut>
              </DropdownMenuItem>
              <DropdownMenuItem
                disabled={view !== 'workspace'}
                onClick={() => requestFitTimeline()}
              >
                <Maximize2 />
                Show whole song
                <DropdownMenuShortcut>\</DropdownMenuShortcut>
              </DropdownMenuItem>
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
              <DropdownMenuItem disabled={view !== 'workspace'} onClick={resetLayout}>
                <RotateCcw />
                Reset layout
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>

          {/* Help */}
          <DropdownMenu>
            <DropdownMenuTrigger className={menuTriggerClass}>Help</DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="min-w-52 w-max">
              <DropdownMenuItem onClick={() => setShortcutsOpen(true)}>
                <Keyboard />
                Keyboard shortcuts
                <DropdownMenuShortcut>?</DropdownMenuShortcut>
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                onClick={() =>
                  toast.info('TuneText 0.1.0. Times song lyrics word by word.')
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
              title="Save (Ctrl+S)"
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
                  title="Go to the next timing problem (N)"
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
            Time song lyrics, word by word
          </span>
        )}
        <div data-tauri-drag-region className="h-9 min-w-4 flex-1" />
      </div>

      {/* Right: Export, AI status, window controls */}
      <div className="flex shrink-0 items-center gap-2">
        {view === 'workspace' && (
          <DropdownMenu>
            <DropdownMenuTrigger
              disabled={!activeBundle}
              className="inline-flex h-6 items-center gap-1.5 rounded-md bg-primary px-2.5 text-[11px] font-medium text-primary-foreground transition-colors outline-none hover:bg-primary/85 focus-visible:ring-2 focus-visible:ring-ring"
            >
              <Download className="size-3" />
              Export
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="min-w-64 w-max">
              {exportItems}
            </DropdownMenuContent>
          </DropdownMenu>
        )}

        <button
          type="button"
          onClick={() => setEngineSetupOpen(true)}
          className="flex cursor-pointer items-center gap-1.5 rounded-md border border-border bg-surface-recessed px-2 py-0.5 text-[10px] font-medium text-foreground/85 transition-colors hover:border-playhead/50 hover:text-foreground"
        >
          <span
            className={cn(
              'size-1.5 rounded-full',
              aiStatus === 'ready'
                ? 'bg-track-word'
                : aiStatus === 'working'
                  ? 'animate-pulse bg-playhead'
                  : 'bg-status-warn',
            )}
          />
          {AI_STATUS_LABEL[aiStatus]}
        </button>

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
