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
import { StepsPanel } from '@/components/workspace/panels/StepsPanel'
import { TimelinePanel } from '@/components/workspace/panels/TimelinePanel'
import { ToolsPanel } from '@/components/workspace/panels/ToolsPanel'
import {
  DOCK_STORAGE_KEY,
  LEGACY_DOCK_STORAGE_KEYS,
  PANEL_META,
  REQUIRED_PANELS,
  validateRestorableLayout,
  type StudioPanelId,
} from '@/lib/workspaceLayout'
import { useUiStore } from '@/store/uiStore'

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
  inspector: () => <InspectorPanel />,
  sync: () => <StepsPanel />,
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

function buildDefaultLayout(api: DockviewApi) {
  api.clear()
  const totalW = Math.max(960, api.width || window.innerWidth)
  const totalH = Math.max(600, api.height || window.innerHeight - 60)

  // Top row: [Lyrics | Preview | Sync + Edit tabs]. Bottom row: [Tools | Timeline].
  const lyrics = api.addPanel(panelMetaOptions('lyrics'))
  api.addPanel({
    ...panelMetaOptions('program'),
    position: { referencePanel: 'lyrics', direction: 'right' },
  })
  const sync = api.addPanel({
    ...panelMetaOptions('sync'),
    position: { referencePanel: 'program', direction: 'right' },
  })
  api.addPanel({
    ...panelMetaOptions('inspector'),
    position: { referencePanel: 'sync', direction: 'within' },
  })
  sync.api.setActive()

  const tools = api.addPanel({
    ...panelMetaOptions('tools'),
    position: { direction: 'below' },
  })
  const timeline = api.addPanel({
    ...panelMetaOptions('timeline'),
    position: { referencePanel: 'tools', direction: 'right' },
  })

  lyrics.group.api.setSize({ width: Math.round(totalW * 0.27) })
  sync.group.api.setSize({ width: Math.round(totalW * 0.25) })
  timeline.group.api.setSize({ height: Math.round(totalH * 0.41) })
  tools.group.api.setSize({ width: 52 })
}

function tryRestoreLayout(api: DockviewApi): boolean {
  try {
    const raw = localStorage.getItem(DOCK_STORAGE_KEY)
    for (const key of LEGACY_DOCK_STORAGE_KEYS) localStorage.removeItem(key)
    if (!raw) return false
    const parsed: unknown = JSON.parse(raw)
    if (!validateRestorableLayout(parsed)) return false
    api.fromJSON(parsed as SerializedDockview)
    if (api.panels.length === 0) {
      api.clear()
      return false
    }
    // Saved layouts keep the panel names from when they were saved.
    for (const panel of api.panels) {
      const meta = PANEL_META[panel.id as StudioPanelId]
      if (meta) panel.api.setTitle(meta.title)
    }
    applyPanelConstraints(api)
    return true
  } catch {
    return false
  }
}

export function DockWorkspace() {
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
      buildDefaultLayout(api)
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

  // Rebuild the default layout when the user picks Reset layout
  useEffect(() => {
    if (layoutApplyNonce === appliedNonceRef.current) return
    appliedNonceRef.current = layoutApplyNonce
    const api = apiRef.current
    if (!api) return
    buildDefaultLayout(api)
    try {
      localStorage.setItem(DOCK_STORAGE_KEY, JSON.stringify(api.toJSON()))
    } catch {
      // ignore storage errors
    }
  }, [layoutApplyNonce])

  // Focus or re-open panels requested via Window menu
  useEffect(() => {
    if (!panelFocusRequest || panelFocusRequest.nonce === handledFocusNonceRef.current) return
    handledFocusNonceRef.current = panelFocusRequest.nonce
    const api = apiRef.current
    if (!api) return

    const existing = api.getPanel(panelFocusRequest.id)
    if (panelFocusRequest.onlyIfOpen) {
      if (existing && !api.hasMaximizedGroup()) existing.api.setActive()
      return
    }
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
