import { Component, type ErrorInfo, type ReactNode } from 'react'
import { AlertTriangle, Home, RotateCcw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { logAction, logError } from '@/lib/logger'
import { useEditorStore } from '@/store/editorStore'
import { useProjectStore } from '@/store/projectStore'
import { useUiStore } from '@/store/uiStore'

export interface ErrorBoundaryProps {
  children: ReactNode
  onBackToHome?: () => void
}

interface ErrorBoundaryState {
  error: Error | null
  /** The last changes could not be saved, so leaving this screen would lose them. */
  saveFailed: boolean
}

/**
 * Top-level React error boundary preventing unrecoverable blank dark screens
 * when a component throws during render.
 */
export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { error: null, saveFailed: false }

  static getDerivedStateFromError(error: Error): Partial<ErrorBoundaryState> {
    return { error }
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    logError('error', 'ErrorBoundary', error, {
      componentStack: info.componentStack,
    })
    // Nothing else saves while this screen is shown.
    void this.saveChanges()
  }

  /** Resolves to true when nothing would be lost by leaving. */
  private saveChanges = async (): Promise<boolean> => {
    if (!useEditorStore.getState().dirty || !useProjectStore.getState().activeProject) return true
    const saved = await useProjectStore.getState().saveActiveProject('exit')
    this.setState({ saveFailed: !saved })
    return saved
  }

  private handleReload = async (): Promise<void> => {
    logAction('ui.action', 'ErrorBoundary.reloadStudio')
    if (!this.state.saveFailed && !(await this.saveChanges())) return
    if (typeof window !== 'undefined' && typeof window.location?.reload === 'function') {
      window.location.reload()
    } else {
      this.setState({ error: null, saveFailed: false })
    }
  }

  private handleBackToHome = async (): Promise<void> => {
    logAction('ui.action', 'ErrorBoundary.backToHome')
    if (!this.state.saveFailed && !(await this.saveChanges())) return
    try {
      if (this.props.onBackToHome) {
        this.props.onBackToHome()
      } else {
        useProjectStore.getState().closeProject()
        useUiStore.getState().setView('home')
      }
    } catch {
      // Ignore secondary store cleanup errors when recovering
    }
    this.setState({ error: null, saveFailed: false })
  }

  render(): ReactNode {
    if (!this.state.error) return this.props.children

    return (
      <div
        role="alert"
        className="flex h-screen w-screen flex-col items-center justify-center gap-4 bg-background p-8 text-center text-foreground"
      >
        <div className="flex size-12 items-center justify-center rounded-full border border-status-err/40 bg-status-err/10 text-status-err">
          <AlertTriangle className="size-6" />
        </div>
        <div className="max-w-lg space-y-1.5">
          <h1 className="text-base font-semibold tracking-tight text-foreground">
            Something went wrong in TuneText
          </h1>
          <p className="text-xs leading-relaxed text-muted-foreground">
            {this.state.error.message || 'An unexpected rendering error occurred.'}
          </p>
          {this.state.saveFailed && (
            <p className="text-xs leading-relaxed text-status-err">
              Your last changes could not be saved. Leaving this screen loses them.
            </p>
          )}
        </div>
        <div className="flex flex-wrap items-center justify-center gap-2">
          <Button type="button" variant="outline" size="sm" onClick={() => void this.handleBackToHome()}>
            <Home className="mr-1.5 size-3.5" />
            {this.state.saveFailed ? 'Back to Home without saving' : 'Back to Home'}
          </Button>
          <Button type="button" size="sm" onClick={() => void this.handleReload()}>
            <RotateCcw className="mr-1.5 size-3.5" />
            {this.state.saveFailed ? 'Reload without saving' : 'Reload TuneText'}
          </Button>
        </div>
      </div>
    )
  }
}
