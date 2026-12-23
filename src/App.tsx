import { useEffect } from 'react'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { Toaster } from 'sonner'
import { AddLyricsDialog } from '@/components/dialogs/AddLyricsDialog'
import { AudioDelayDialog } from '@/components/dialogs/AudioDelayDialog'
import { EngineSetupDialog } from '@/components/dialogs/EngineSetupDialog'
import { ExportWarningDialog } from '@/components/dialogs/ExportWarningDialog'
import { RelinkMediaDialog } from '@/components/dialogs/RelinkMediaDialog'
import { ResyncDialog } from '@/components/dialogs/ResyncDialog'
import { SaveHistoryDialog } from '@/components/dialogs/SaveHistoryDialog'
import { ShortcutsDialog } from '@/components/dialogs/ShortcutsDialog'
import { SyncPromptDialog } from '@/components/dialogs/SyncPromptDialog'
import { HomeScreen } from '@/components/home/HomeScreen'
import { DownloadProgressWidget } from '@/components/shell/DownloadProgressWidget'
import { SyncBanner } from '@/components/shell/SyncBanner'
import { StatusBar } from '@/components/shell/StatusBar'
import { StudioContextMenu } from '@/components/shell/StudioContextMenu'
import { Titlebar } from '@/components/shell/Titlebar'
import { TooltipProvider } from '@/components/ui/tooltip'
import { DockWorkspace } from '@/components/workspace/DockWorkspace'
import { installActionLogger } from '@/lib/logger'
import { installStudioShortcuts, isModalDialogOpen } from '@/lib/shortcuts'
import { installJobWatcher } from '@/lib/syncController'
import { isTauriRuntime } from '@/lib/tauri'
import { useEditorStore } from '@/store/editorStore'
import { useProjectStore } from '@/store/projectStore'
import { useUiStore } from '@/store/uiStore'

export function App() {
  const view = useUiStore((s) => s.view)
  const audioDelayOpen = useUiStore((s) => s.audioDelayOpen)
  const setAudioDelayOpen = useUiStore((s) => s.setAudioDelayOpen)

  const dirty = useEditorStore((s) => s.dirty)
  const autosaveMode = useProjectStore((s) => s.autosaveMode)
  const activeProjectId = useProjectStore((s) => s.activeProject?.id ?? null)

  // Initialize backend listeners, settings, media server port, and project list
  useEffect(() => {
    void useProjectStore.getState().initApp()
  }, [])

  // Install studio keyboard shortcuts (T, V/A/C, Ctrl+Z/Y, Ctrl+S, etc.)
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

      if (isModalDialogOpen()) return
      const ui = useUiStore.getState()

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

  // Apply finished syncs and downloads, and lock the lyrics while a sync runs
  useEffect(() => {
    return installJobWatcher()
  }, [])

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
        {view === 'workspace' && <SyncBanner />}
        <main className="relative min-h-0 flex-1 overflow-hidden">
          {view === 'home' ? <HomeScreen /> : <DockWorkspace />}
        </main>
        <StatusBar />
      </div>

      {/* Global Studio Dialogs & Menus */}
      <AudioDelayDialog open={audioDelayOpen} onOpenChange={setAudioDelayOpen} />
      <AddLyricsDialog />
      <ResyncDialog />
      <ExportWarningDialog />
      <EngineSetupDialog />
      <SyncPromptDialog />
      <SaveHistoryDialog />
      <RelinkMediaDialog />
      <ShortcutsDialog />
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
