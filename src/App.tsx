import { useEffect, useRef } from 'react'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { toast, Toaster } from 'sonner'
import { AudioDelayDialog } from '@/components/dialogs/AudioDelayDialog'
import { EngineSetupDialog } from '@/components/dialogs/EngineSetupDialog'
import { ExportVideoDialog } from '@/components/dialogs/ExportVideoDialog'
import { LrclibSearchDialog } from '@/components/dialogs/LrclibSearchDialog'
import { LyricsImportDialog } from '@/components/dialogs/LyricsImportDialog'
import { RelinkMediaDialog } from '@/components/dialogs/RelinkMediaDialog'
import { ResyncDialog } from '@/components/dialogs/ResyncDialog'
import { SaveHistoryDialog } from '@/components/dialogs/SaveHistoryDialog'
import { ShortcutsDialog } from '@/components/dialogs/ShortcutsDialog'
import { HomeScreen } from '@/components/home/HomeScreen'
import { CommandPalette } from '@/components/shell/CommandPalette'
import { DownloadProgressWidget } from '@/components/shell/DownloadProgressWidget'
import { StatusBar } from '@/components/shell/StatusBar'
import { StudioContextMenu } from '@/components/shell/StudioContextMenu'
import { Titlebar } from '@/components/shell/Titlebar'
import { TooltipProvider } from '@/components/ui/tooltip'
import { DockWorkspace } from '@/components/workspace/DockWorkspace'
import { installActionLogger } from '@/lib/logger'
import { installStudioShortcuts } from '@/lib/shortcuts'
import { isTauriRuntime } from '@/lib/tauri'
import { useEditorStore } from '@/store/editorStore'
import { useJobsStore } from '@/store/jobsStore'
import { useProjectStore } from '@/store/projectStore'
import { useUiStore } from '@/store/uiStore'

export function App() {
  const view = useUiStore((s) => s.view)
  const audioDelayOpen = useUiStore((s) => s.audioDelayOpen)
  const setAudioDelayOpen = useUiStore((s) => s.setAudioDelayOpen)
  const lyricsImportOpen = useUiStore((s) => s.lyricsImportOpen)
  const setLyricsImportOpen = useUiStore((s) => s.setLyricsImportOpen)
  const lrclibSearchOpen = useUiStore((s) => s.lrclibSearchOpen)
  const setLrclibSearchOpen = useUiStore((s) => s.setLrclibSearchOpen)

  const dirty = useEditorStore((s) => s.dirty)
  const autosaveMode = useProjectStore((s) => s.autosaveMode)
  const activeProjectId = useProjectStore((s) => s.activeProject?.id ?? null)
  const jobsMap = useJobsStore((s) => s.jobs)
  const handledJobsRef = useRef<Set<string>>(new Set())

  // Initialize backend listeners, settings, media server port, and project list
  useEffect(() => {
    void useProjectStore.getState().initApp()
  }, [])

  // Install studio keyboard shortcuts (T tap/hold, V/A/B/C/H, Ctrl+Z/Y, Ctrl+K, Ctrl+S, etc.)
  useEffect(() => {
    return installStudioShortcuts()
  }, [])

  // Install global UI click & error action logger
  useEffect(() => {
    return installActionLogger()
  }, [])

  // Global Ctrl/Cmd+N shortcut to open New Project dialog
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey
      if (!mod || e.altKey || e.shiftKey || e.key.toLowerCase() !== 'n') return

      const ui = useUiStore.getState()
      const anyModalOpen =
        ui.newProjectOpen ||
        ui.audioDelayOpen ||
        ui.saveHistoryOpen ||
        ui.commandPaletteOpen ||
        ui.shortcutsOpen ||
        ui.relinkMediaOpen ||
        ui.lyricsImportOpen ||
        ui.lrclibSearchOpen ||
        ui.resyncOpen ||
        ui.exportVideoOpen ||
        ui.engineSetupOpen
      if (anyModalOpen) return

      e.preventDefault()
      void (async () => {
        if (ui.view !== 'home') {
          if (useEditorStore.getState().dirty && useProjectStore.getState().activeProject) {
            await useProjectStore.getState().saveActiveProject('switch')
          }
          useProjectStore.getState().closeProject()
        }
        useUiStore.getState().setNewProjectOpen(true)
      })()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  // Autosave scheduler ('change' -> 1200ms debounce; number -> N minutes interval; 'off' -> disabled)
  useEffect(() => {
    if (!activeProjectId || autosaveMode === 'off') return

    const triggerAutosave = () => {
      const editor = useEditorStore.getState()
      const project = useProjectStore.getState()
      if (!editor.dirty || !project.activeProject || project.saveLabel === 'Saving…') return
      void project.saveActiveProject('autosave')
    }

    if (autosaveMode === 'change') {
      if (!dirty) return
      const timer = window.setTimeout(triggerAutosave, 1200)
      return () => window.clearTimeout(timer)
    }

    if (typeof autosaveMode === 'number' && autosaveMode > 0) {
      const intervalMs = Math.max(1, autosaveMode) * 60_000
      const interval = window.setInterval(triggerAutosave, intervalMs)
      return () => window.clearInterval(interval)
    }
  }, [dirty, autosaveMode, activeProjectId])

  // Auto-reload active project when background sync / separate / download jobs finish
  useEffect(() => {
    const activeId = useProjectStore.getState().activeProject?.id
    if (!activeId) return

    for (const job of Object.values(jobsMap)) {
      if (job.status === 'running') continue
      if (handledJobsRef.current.has(job.id)) continue
      if (!['sync', 'separate', 'download'].includes(job.kind)) continue
      handledJobsRef.current.add(job.id)

      if (job.status === 'done' && job.project_id === activeId) {
        void useProjectStore.getState().openProject(activeId)
        if (job.kind === 'sync') {
          const sec =
            typeof job.result?.elapsed_sec === 'number'
              ? ` in ${job.result.elapsed_sec.toFixed(1)}s`
              : ''
          toast.success(`Auto-Sync complete${sec}`)
        } else if (job.kind === 'separate') {
          toast.success('Vocals stem isolated and waveform ready')
        } else if (job.kind === 'download') {
          toast.success('Media downloaded and attached to project')
        }
      } else if (job.status === 'error' && job.project_id === activeId) {
        toast.error(`${job.kind} failed: ${job.error ?? 'Unknown error'}`)
      }
    }
  }, [jobsMap])

  // Re-entrant Tauri close guard: flush dirty project before closing window
  useEffect(() => {
    if (!isTauriRuntime()) return
    const allowCloseRef = { current: false }
    let unlisten: (() => void) | undefined
    let disposed = false

    void getCurrentWindow()
      .onCloseRequested(async (event) => {
        if (allowCloseRef.current) return
        const { dirty: isDirty } = useEditorStore.getState()
        const { activeProject, saveActiveProject } = useProjectStore.getState()
        if (!isDirty || !activeProject) return

        event.preventDefault()
        try {
          await saveActiveProject('exit')
        } catch {
          // Ensure window still closes if exit save throws
        } finally {
          allowCloseRef.current = true
          await getCurrentWindow().close()
        }
      })
      .then((fn) => {
        if (disposed) {
          fn()
        } else {
          unlisten = fn
        }
      })
      .catch(() => {})

    return () => {
      disposed = true
      unlisten?.()
    }
  }, [])

  return (
    <TooltipProvider delay={250}>
      <div className="flex h-screen w-screen flex-col overflow-hidden bg-background text-foreground">
        <Titlebar />
        <main className="relative min-h-0 flex-1 overflow-hidden">
          {view === 'home' ? <HomeScreen /> : <DockWorkspace />}
        </main>
        <StatusBar />
      </div>

      {/* Global Studio Dialogs & Menus */}
      <AudioDelayDialog open={audioDelayOpen} onOpenChange={setAudioDelayOpen} />
      <LyricsImportDialog open={lyricsImportOpen} onOpenChange={setLyricsImportOpen} />
      <LrclibSearchDialog open={lrclibSearchOpen} onOpenChange={setLrclibSearchOpen} />
      <ResyncDialog />
      <ExportVideoDialog />
      <EngineSetupDialog />
      <SaveHistoryDialog />
      <RelinkMediaDialog />
      <ShortcutsDialog />
      <CommandPalette />
      <StudioContextMenu />
      <DownloadProgressWidget />

      <Toaster
        theme="dark"
        position="bottom-left"
        toastOptions={{
          classNames: {
            toast: '!bg-popover !border-border !text-popover-foreground !text-xs',
          },
        }}
      />
    </TooltipProvider>
  )
}
