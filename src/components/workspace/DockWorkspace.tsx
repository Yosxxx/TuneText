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
import {
  DOCK_STORAGE_KEY,
  LEGACY_DOCK_STORAGE_KEYS,
  PANEL_META,
  REQUIRED_PANELS,
  findPanelPlace,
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

interface GroupSize {
  width: number
  height: number
}

/**
 * The sizes the user had, for each set of open panels. A panel that is closed and opened again, or
 * that filled the window for a while, then leaves everything as it was.
 */
const sizesByPanels = new Map<string, Map<string, GroupSize>>()

const openKey = (api: DockviewApi) => api.panels.map((p) => p.id).sort().join()

function rememberSizes(api: DockviewApi): void {
  if (api.hasMaximizedGroup()) return
  sizesByPanels.set(
    openKey(api),
    new Map(api.panels.map((p) => [p.id, { width: p.group.width, height: p.group.height }])),
  )
}

/** Sizes as a part of the window, when the user never had these panels open together. */
const DEFAULT_SIZES: Partial<Record<StudioPanelId, { width?: number; height?: number }>> = {
  lyrics: { width: 0.27 },
  sync: { width: 0.25 },
  inspector: { width: 0.25 },
  timeline: { height: 0.41 },
}

function restoreSizes(api: DockviewApi, sizes: Map<string, GroupSize> | undefined): void {
  const apply = () => {
    for (const panel of api.panels) {
      const known = sizes?.get(panel.id)
      const part = DEFAULT_SIZES[panel.id as StudioPanelId]
      if (known) panel.group.api.setSize(known)
      else if (part?.width) panel.group.api.setSize({ width: Math.round(api.width * part.width) })
      else if (part?.height) panel.group.api.setSize({ height: Math.round(api.height * part.height) })
    }
  }
  apply()
  // Each size moves its neighbours, so the first ones need a second look.
  apply()
}

/** Leave the full window view with the sizes from before. */
function exitMaximized(api: DockviewApi): void {
  const sizes = sizesByPanels.get(openKey(api))
  api.exitMaximizedGroup()
  requestAnimationFrame(() => restoreSizes(api, sizes))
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
            exitMaximized(containerApi)
          } else {
            rememberSizes(containerApi)
            api.maximize()
          }
        }}
        title={maximized ? 'Back to normal size' : 'Make this panel fill the window'}
        aria-label={maximized ? 'Back to normal size' : 'Make this panel fill the window'}
        className="inline-flex size-6 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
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

  // Top row: [Lyrics | Preview | Steps + Edit tabs]. Bottom row: Timeline.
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

  const timeline = api.addPanel({
    ...panelMetaOptions('timeline'),
    position: { direction: 'below' },
  })

  lyrics.group.api.setSize({ width: Math.round(totalW * 0.27) })
  sync.group.api.setSize({ width: Math.round(totalW * 0.25) })
  timeline.group.api.setSize({ height: Math.round(totalH * 0.41) })
}

/** Open a closed panel again where it belongs. */
function reopenPanel(api: DockviewApi, id: StudioPanelId): void {
  const open = api.panels.map((p) => p.id as StudioPanelId)
  const { next, direction } = findPanelPlace(id, open)
  const sizes = sizesByPanels.get([...open, id].sort().join())
  const added = api.addPanel({
    ...panelMetaOptions(id),
    position: next ? { referencePanel: next, direction } : { direction: direction as 'below' | 'right' },
  })
  restoreSizes(api, sizes)
  added.api.setActive()
  added.focus()
}

/** Tell the menus and the download card what is on screen. */
function reportPanels(api: DockviewApi): void {
  useUiStore.getState().setPanels({
    open: api.panels.map((p) => p.id as StudioPanelId),
    visible: api.panels.filter((p) => p.api.isVisible).map((p) => p.id as StudioPanelId),
  })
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

    reportPanels(api)
    layoutListenerRef.current?.dispose()
    layoutListenerRef.current = api.onDidLayoutChange(() => {
      reportPanels(api)
      // A panel that fills the window is not a layout to come back to.
      if (api.hasMaximizedGroup()) return
      rememberSizes(api)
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
        exitMaximized(api)
      }
      existing.api.setActive()
      existing.focus()
      return
    }

    if (api.hasMaximizedGroup()) {
      api.exitMaximizedGroup()
    }
    reopenPanel(api, panelFocusRequest.id)
  }, [panelFocusRequest])

  return (
    <div
      className="relative h-full w-full overflow-hidden bg-background"
      onKeyDown={(e) => {
        // The tabs can be reached with Tab, but only react to the mouse by themselves.
        if (e.key !== 'Enter' && e.key !== ' ') return
        const target = e.target as HTMLElement
        const tab = target.closest('.dv-tab')
        if (!tab || target.closest('.dv-default-tab-action')) return
        const title = tab.textContent?.trim()
        const panel = apiRef.current?.panels.find((p) => p.title === title)
        if (!panel) return
        e.preventDefault()
        panel.api.setActive()
      }}
    >
      <DockviewReact
        theme={TUNETEXT_THEME}
        components={PANEL_COMPONENTS}
        rightHeaderActionsComponent={PanelHeaderActions}
        onReady={handleReady}
      />
    </div>
  )
}
