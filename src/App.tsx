import { useEffect } from 'react'
import { Toaster } from 'sonner'
import { AddLyricsDialog } from '@/components/dialogs/AddLyricsDialog'
import { AudioDelayDialog } from '@/components/dialogs/AudioDelayDialog'
import { EngineSetupDialog } from '@/components/dialogs/EngineSetupDialog'
import { ExportWarningDialog } from '@/components/dialogs/ExportWarningDialog'
import { RelinkMediaDialog } from '@/components/dialogs/RelinkMediaDialog'
import { ResyncDialog } from '@/components/dialogs/ResyncDialog'
import { SaveHistoryDialog } from '@/components/dialogs/SaveHistoryDialog'
import { ShortcutsDialog } from '@/components/dialogs/ShortcutsDialog'
import { UnsavedChangesDialog } from '@/components/dialogs/UnsavedChangesDialog'
import { UserGuideDialog } from '@/components/dialogs/UserGuideDialog'
import { HomeScreen } from '@/components/home/HomeScreen'
import { DownloadProgressWidget } from '@/components/shell/DownloadProgressWidget'
import { SyncBanner } from '@/components/shell/SyncBanner'
import { StatusBar } from '@/components/shell/StatusBar'
import { StudioContextMenu } from '@/components/shell/StudioContextMenu'
import { Titlebar } from '@/components/shell/Titlebar'
import { TooltipProvider } from '@/components/ui/tooltip'
import { DockWorkspace } from '@/components/workspace/DockWorkspace'
import { installAutosave } from '@/lib/autosave'
import { installCloseGuard, leaveProject } from '@/lib/leaveProject'
import { installActionLogger } from '@/lib/logger'
import { installStudioShortcuts, isModalDialogOpen } from '@/lib/shortcuts'
import { installJobWatcher } from '@/lib/syncController'
import { isTauriRuntime } from '@/lib/tauri'
import { useProjectStore } from '@/store/projectStore'
import { useUiStore } from '@/store/uiStore'

export function App() {
  const view = useUiStore((s) => s.view)
  const audioDelayOpen = useUiStore((s) => s.audioDelayOpen)
  const setAudioDelayOpen = useUiStore((s) => s.setAudioDelayOpen)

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
      e.preventDefault()
      void leaveProject('new-project')
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  // Save changes by themselves
  useEffect(() => {
    return installAutosave()
  }, [])

  // Apply finished syncs and downloads, and lock the lyrics while a sync runs
  useEffect(() => {
    return installJobWatcher()
  }, [])

  // Save before the window closes
  useEffect(() => {
    if (!isTauriRuntime()) return
    return installCloseGuard()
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
      <SaveHistoryDialog />
      <RelinkMediaDialog />
      <ShortcutsDialog />
      <UnsavedChangesDialog />
      <UserGuideDialog />
      <StudioContextMenu />
      <DownloadProgressWidget />

      <Toaster
        theme="dark"
        // Over the picture: at the bottom, messages covered the timeline.
        position="top-center"
        offset={72}
        toastOptions={{
          classNames: {
            toast: '!bg-popover !border-border !text-popover-foreground !text-xs',
          },
        }}
      />
    </TooltipProvider>
  )
}
