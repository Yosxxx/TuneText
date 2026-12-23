import { useCallback, useEffect, useRef, useState } from 'react'
import {
  DockviewReact,
  type DockviewApi,
  type DockviewReadyEvent,
  type DockviewTheme,
  type IDockviewHeaderActionsProps,
  type IDockviewPanelProps,
  type SerializedDockview,
} from 'dockview'
import { Maximize2, Minimize2 } from 'lucide-react'
import { InspectorPanel } from '@/components/workspace/panels/InspectorPanel'
import { LyricsPanel } from '@/components/workspace/panels/LyricsPanel'
import { ProgramPanel } from '@/components/workspace/panels/ProgramPanel'
import { ProjectSyncPanel } from '@/components/workspace/panels/ProjectSyncPanel'
import { TimelinePanel } from '@/components/workspace/panels/TimelinePanel'
import { ToolsPanel } from '@/components/workspace/panels/ToolsPanel'
import { WordBankPanel } from '@/components/workspace/panels/WordBankPanel'
import {
  DOCK_STORAGE_KEY,
  LEGACY_DOCK_STORAGE_KEY,
  PANEL_META,
  REQUIRED_PANELS,
  validateRestorableLayout,
  type StudioPanelId,
} from '@/lib/workspaceLayout'
import { useUiStore, type LayoutPreset } from '@/store/uiStore'

const TUNETEXT_THEME: DockviewTheme = {
  name: 'tunetext',
  className: 'dockview-theme-tunetext',
  gap: 1,
  dndOverlayMounting: 'absolute',
  dndPanelOverlay: 'content',
}

const PANEL_COMPONENTS: Record<StudioPanelId, React.FC<IDockviewPanelProps>> = {
  program: () => <ProgramPanel />,
  timeline: () => <TimelinePanel />,
  tools: () => <ToolsPanel />,
  lyrics: () => <LyricsPanel />,
  wordbank: () => <WordBankPanel />,
  inspector: () => <InspectorPanel />,
  projectSync: () => <ProjectSyncPanel />,
}

function panelMetaOptions(id: StudioPanelId) {
  const meta = PANEL_META[id]
  return {
    id: meta.id,
    component: meta.id,
    title: meta.title,
    minimumWidth: meta.minWidth,
    minimumHeight: meta.minHeight,
  }
}

function applyPanelConstraints(api: DockviewApi) {
  for (const id of REQUIRED_PANELS) {
    const panel = api.getPanel(id)
    if (!panel) continue
    const meta = PANEL_META[id]
    panel.api.setConstraints({
      minimumWidth: meta.minWidth,
      minimumHeight: meta.minHeight,
    })
  }
}

function PanelHeaderActions({ api, containerApi }: IDockviewHeaderActionsProps) {
  const [maximized, setMaximized] = useState(() => api.isMaximized())

  useEffect(() => {
    const disposable = containerApi.onDidMaximizedGroupChange(() => {
      setMaximized(api.isMaximized())
    })
    return () => disposable.dispose()
  }, [api, containerApi])

  return (
    <div className="flex h-full items-center pr-1.5">
      <button
        type="button"
        onClick={() => {
          if (api.isMaximized()) {
            api.exitMaximized()
          } else {
            api.maximize()
          }
        }}
        title={maximized ? 'Restore panel' : 'Maximize panel'}
        className="inline-flex size-5 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
      >
        {maximized ? <Minimize2 className="size-3" /> : <Maximize2 className="size-3" />}
      </button>
    </div>
  )
}

function buildPresetLayout(api: DockviewApi, preset: LayoutPreset) {
  api.clear()
  const totalW = Math.max(960, api.width || window.innerWidth)
  const totalH = Math.max(600, api.height || window.innerHeight - 60)

  if (preset === 'sync') {
    // Top row: [Lyrics + WordBank tabbed (~24%) | Program (~48%) | Inspector + Project/AI tabbed (~28%)]
    // Bottom row: [Tools (narrow vertical rail ~52px) | Timeline (~36% height)]
    const lyrics = api.addPanel(panelMetaOptions('lyrics'))
    api.addPanel({
      ...panelMetaOptions('wordbank'),
      position: { referencePanel: 'lyrics', direction: 'within' },
    })
    lyrics.api.setActive()

    api.addPanel({
      ...panelMetaOptions('program'),
      position: { referencePanel: 'lyrics', direction: 'right' },
    })

    const inspector = api.addPanel({
      ...panelMetaOptions('inspector'),
      position: { referencePanel: 'program', direction: 'right' },
    })
    api.addPanel({
      ...panelMetaOptions('projectSync'),
      position: { referencePanel: 'inspector', direction: 'within' },
    })
    inspector.api.setActive()

    const tools = api.addPanel({
      ...panelMetaOptions('tools'),
      position: { direction: 'below' },
    })

    const timeline = api.addPanel({
      ...panelMetaOptions('timeline'),
      position: { referencePanel: 'tools', direction: 'right' },
    })

    // Deterministic proportions
    lyrics.group.api.setSize({ width: Math.round(totalW * 0.24) })
    inspector.group.api.setSize({ width: Math.round(totalW * 0.28) })
    timeline.group.api.setSize({ height: Math.round(totalH * 0.36) })
    tools.group.api.setSize({ width: 52 })
    return
  }

  if (preset === 'timeline') {
    // Left column: [Lyrics + WordBank]
    // Right top: [Program | Inspector + Project/AI]
    // Right bottom (tall 55%): [Tools (narrow vertical rail) | Timeline]
    const lyrics = api.addPanel(panelMetaOptions('lyrics'))
    api.addPanel({
      ...panelMetaOptions('wordbank'),
      position: { referencePanel: 'lyrics', direction: 'within' },
    })
    lyrics.api.setActive()

    api.addPanel({
      ...panelMetaOptions('program'),
      position: { referencePanel: 'lyrics', direction: 'right' },
    })

    const tools = api.addPanel({
      ...panelMetaOptions('tools'),
      position: { referencePanel: 'program', direction: 'below' },
    })

    const timeline = api.addPanel({
      ...panelMetaOptions('timeline'),
      position: { referencePanel: 'tools', direction: 'right' },
    })

    const inspector = api.addPanel({
      ...panelMetaOptions('inspector'),
      position: { referencePanel: 'program', direction: 'right' },
    })
    api.addPanel({
      ...panelMetaOptions('projectSync'),
      position: { referencePanel: 'inspector', direction: 'within' },
    })
    inspector.api.setActive()

    lyrics.group.api.setSize({ width: Math.round(totalW * 0.23) })
    inspector.group.api.setSize({ width: Math.round(totalW * 0.27) })
    timeline.group.api.setSize({ height: Math.round(totalH * 0.55) })
    tools.group.api.setSize({ width: 52 })
    return
  }

  // preset === 'review'
  // Left: [Program (wide)]
  // Right: [Lyrics + WordBank | Inspector + Project/AI]
  // Bottom compact: [Tools | Timeline]
  const program = api.addPanel(panelMetaOptions('program'))

  const lyrics = api.addPanel({
    ...panelMetaOptions('lyrics'),
    position: { referencePanel: 'program', direction: 'right' },
  })
  api.addPanel({
    ...panelMetaOptions('wordbank'),
    position: { referencePanel: 'lyrics', direction: 'within' },
  })
  lyrics.api.setActive()

  const inspector = api.addPanel({
    ...panelMetaOptions('inspector'),
    position: { referencePanel: 'lyrics', direction: 'below' },
  })
  api.addPanel({
    ...panelMetaOptions('projectSync'),
    position: { referencePanel: 'inspector', direction: 'within' },
  })
  inspector.api.setActive()

  const tools = api.addPanel({
    ...panelMetaOptions('tools'),
    position: { direction: 'below' },
  })

  const timeline = api.addPanel({
    ...panelMetaOptions('timeline'),
    position: { referencePanel: 'tools', direction: 'right' },
  })

  program.group.api.setSize({ width: Math.round(totalW * 0.6) })
  timeline.group.api.setSize({ height: Math.round(totalH * 0.27) })
  tools.group.api.setSize({ width: 52 })
}

function tryRestoreLayout(api: DockviewApi): boolean {
  try {
    const raw = localStorage.getItem(DOCK_STORAGE_KEY)
    if (!raw) {
      localStorage.removeItem(LEGACY_DOCK_STORAGE_KEY)
      return false
    }
    const parsed: unknown = JSON.parse(raw)
    if (!validateRestorableLayout(parsed)) {
      localStorage.removeItem(LEGACY_DOCK_STORAGE_KEY)
      return false
    }
    api.fromJSON(parsed as SerializedDockview)
    if (api.panels.length === 0) {
      api.clear()
      return false
    }
    applyPanelConstraints(api)
    return true
  } catch {
    return false
  }
}

export function DockWorkspace() {
  const layoutPreset = useUiStore((s) => s.layoutPreset)
  const layoutApplyNonce = useUiStore((s) => s.layoutApplyNonce)
  const panelFocusRequest = useUiStore((s) => s.panelFocusRequest)

  const apiRef = useRef<DockviewApi | null>(null)
  const layoutListenerRef = useRef<{ dispose: () => void } | null>(null)
  const appliedNonceRef = useRef<number>(layoutApplyNonce)
  const handledFocusNonceRef = useRef<number>(panelFocusRequest?.nonce ?? 0)

  const handleReady = useCallback((event: DockviewReadyEvent) => {
    const api = event.api
    apiRef.current = api

    if (!tryRestoreLayout(api)) {
      buildPresetLayout(api, useUiStore.getState().layoutPreset)
      try {
        localStorage.setItem(DOCK_STORAGE_KEY, JSON.stringify(api.toJSON()))
      } catch {
        // ignore storage quota errors
      }
    }

    layoutListenerRef.current?.dispose()
    layoutListenerRef.current = api.onDidLayoutChange(() => {
      try {
        localStorage.setItem(DOCK_STORAGE_KEY, JSON.stringify(api.toJSON()))
      } catch {
        // ignore storage quota errors
      }
    })
  }, [])

  useEffect(() => {
    return () => {
      layoutListenerRef.current?.dispose()
      layoutListenerRef.current = null
    }
  }, [])

  // Apply preset deterministically whenever user clicks a preset or Reset Layout
  useEffect(() => {
    if (layoutApplyNonce === appliedNonceRef.current) return
    appliedNonceRef.current = layoutApplyNonce
    const api = apiRef.current
    if (!api) return
    buildPresetLayout(api, layoutPreset)
    try {
      localStorage.setItem(DOCK_STORAGE_KEY, JSON.stringify(api.toJSON()))
    } catch {
      // ignore storage errors
    }
  }, [layoutApplyNonce, layoutPreset])

  // Focus or re-open panels requested via Window menu
  useEffect(() => {
    if (!panelFocusRequest || panelFocusRequest.nonce === handledFocusNonceRef.current) return
    handledFocusNonceRef.current = panelFocusRequest.nonce
    const api = apiRef.current
    if (!api) return

    const existing = api.getPanel(panelFocusRequest.id)
    if (existing) {
      if (api.hasMaximizedGroup() && !existing.api.isMaximized()) {
        api.exitMaximizedGroup()
      }
      existing.api.setActive()
      existing.focus()
      return
    }

    if (api.hasMaximizedGroup()) {
      api.exitMaximizedGroup()
    }
    const added = api.addPanel(panelMetaOptions(panelFocusRequest.id))
    added.api.setActive()
    added.focus()
  }, [panelFocusRequest])

  return (
    <div className="relative h-full w-full overflow-hidden bg-background">
      <DockviewReact
        theme={TUNETEXT_THEME}
        components={PANEL_COMPONENTS}
        rightHeaderActionsComponent={PanelHeaderActions}
        onReady={handleReady}
      />
    </div>
  )
}
