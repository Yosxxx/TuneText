import { useEffect } from 'react'
import { Toaster } from 'sonner'
import { HomeScreen } from '@/components/home/HomeScreen'
import { StatusBar } from '@/components/shell/StatusBar'
import { Titlebar } from '@/components/shell/Titlebar'
import { TooltipProvider } from '@/components/ui/tooltip'
import { DockWorkspace } from '@/components/workspace/DockWorkspace'
import { useUiStore } from '@/store/uiStore'

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  const tag = target.tagName
  return (
    tag === 'INPUT' ||
    tag === 'TEXTAREA' ||
    tag === 'SELECT' ||
    target.isContentEditable
  )
}

export function App() {
  const view = useUiStore((s) => s.view)
  const initApp = useUiStore((s) => s.initApp)

  useEffect(() => {
    void initApp()
  }, [initApp])

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const state = useUiStore.getState()
      const mod = e.ctrlKey || e.metaKey

      // Ctrl/Cmd+S: Save active project
      if (mod && e.key.toLowerCase() === 's') {
        if (state.view === 'workspace' && state.activeBundle) {
          e.preventDefault()
          void state.saveActiveProject('manual')
        }
        return
      }

      // Ctrl/Cmd+N: New project dialog
      if (mod && e.key.toLowerCase() === 'n') {
        e.preventDefault()
        if (state.view !== 'home') state.closeProject()
        state.setNewProjectOpen(true)
        return
      }

      if (mod || e.altKey || isEditableTarget(e.target)) return
      if (state.view !== 'workspace') return

      switch (e.key.toLowerCase()) {
        case 'v':
          e.preventDefault()
          state.setTool('select')
          break
        case 'a':
          e.preventDefault()
          state.setTool('forward')
          break
        case 'b':
          e.preventDefault()
          state.setTool('ripple')
          break
        case 'c':
          e.preventDefault()
          state.setTool('razor')
          break
        case 'h':
          e.preventDefault()
          state.setTool('hand')
          break
        case 's':
          e.preventDefault()
          state.toggleSnap()
          break
        case ' ':
          e.preventDefault()
          state.togglePlay()
          break
      }
    }

    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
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
      <Toaster
        theme="dark"
        position="bottom-right"
        toastOptions={{
          classNames: {
            toast: '!bg-popover !border-border !text-popover-foreground !text-xs',
          },
        }}
      />
    </TooltipProvider>
  )
}
