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
import { WordBankPanel } from '@/components/workspace/panels/WordBankPanel'
import { useUiStore, type LayoutPreset } from '@/store/uiStore'

const STORAGE_KEY = 'tunetext.dock.v1'
const REQUIRED_PANELS = [
  'program',
  'timeline',
  'lyrics',
  'wordbank',
  'inspector',
  'projectSync',
] as const

const TUNETEXT_THEME: DockviewTheme = {
  name: 'tunetext',
  className: 'dockview-theme-tunetext',
  gap: 1,
  dndOverlayMounting: 'absolute',
  dndPanelOverlay: 'content',
}

const PANEL_COMPONENTS: Record<string, React.FC<IDockviewPanelProps>> = {
  program: () => <ProgramPanel />,
  timeline: () => <TimelinePanel />,
  lyrics: () => <LyricsPanel />,
  wordbank: () => <WordBankPanel />,
  inspector: () => <InspectorPanel />,
  projectSync: () => <ProjectSyncPanel />,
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
    // Top row: [Lyrics + WordBank tabbed | Program | Inspector + Project/AI tabbed]
    // Bottom row: [Timeline]
    const lyrics = api.addPanel({
      id: 'lyrics',
      component: 'lyrics',
      title: 'Lyrics',
    })
    api.addPanel({
      id: 'wordbank',
      component: 'wordbank',
      title: 'Word Bank',
      position: { referencePanel: 'lyrics', direction: 'within' },
    })
    lyrics.api.setActive()

    api.addPanel({
      id: 'program',
      component: 'program',
      title: 'Program',
      position: { referencePanel: 'lyrics', direction: 'right' },
    })

    const inspector = api.addPanel({
      id: 'inspector',
      component: 'inspector',
      title: 'Inspector',
      position: { referencePanel: 'program', direction: 'right' },
    })
    api.addPanel({
      id: 'projectSync',
      component: 'projectSync',
      title: 'Project / AI',
      position: { referencePanel: 'inspector', direction: 'within' },
    })
    inspector.api.setActive()

    const timeline = api.addPanel({
      id: 'timeline',
      component: 'timeline',
      title: 'Timeline',
      position: { direction: 'below' },
    })

    // Deterministic proportions
    lyrics.group.api.setSize({ width: Math.round(totalW * 0.25) })
    inspector.group.api.setSize({ width: Math.round(totalW * 0.26) })
    timeline.group.api.setSize({ height: Math.round(totalH * 0.37) })
    return
  }

  if (preset === 'timeline') {
    // Left column: [Lyrics + WordBank]
    // Right top: [Program | Inspector + Project/AI]
    // Right bottom (tall 55%): [Timeline]
    const lyrics = api.addPanel({
      id: 'lyrics',
      component: 'lyrics',
      title: 'Lyrics',
    })
    api.addPanel({
      id: 'wordbank',
      component: 'wordbank',
      title: 'Word Bank',
      position: { referencePanel: 'lyrics', direction: 'within' },
    })
    lyrics.api.setActive()

    api.addPanel({
      id: 'program',
      component: 'program',
      title: 'Program',
      position: { referencePanel: 'lyrics', direction: 'right' },
    })

    const inspector = api.addPanel({
      id: 'inspector',
      component: 'inspector',
      title: 'Inspector',
      position: { referencePanel: 'program', direction: 'right' },
    })
    api.addPanel({
      id: 'projectSync',
      component: 'projectSync',
      title: 'Project / AI',
      position: { referencePanel: 'inspector', direction: 'within' },
    })
    inspector.api.setActive()

    const timeline = api.addPanel({
      id: 'timeline',
      component: 'timeline',
      title: 'Timeline',
      position: { referencePanel: 'program', direction: 'below' },
    })

    lyrics.group.api.setSize({ width: Math.round(totalW * 0.23) })
    inspector.group.api.setSize({ width: Math.round(totalW * 0.27) })
    timeline.group.api.setSize({ height: Math.round(totalH * 0.55) })
    return
  }

  // preset === 'review'
  // Left: [Program (wide)]
  // Right: [Lyrics + WordBank | Inspector + Project/AI]
  // Bottom compact: [Timeline]
  const program = api.addPanel({
    id: 'program',
    component: 'program',
    title: 'Program',
  })

  const lyrics = api.addPanel({
    id: 'lyrics',
    component: 'lyrics',
    title: 'Lyrics',
    position: { referencePanel: 'program', direction: 'right' },
  })
  api.addPanel({
    id: 'wordbank',
    component: 'wordbank',
    title: 'Word Bank',
    position: { referencePanel: 'lyrics', direction: 'within' },
  })
  lyrics.api.setActive()

  const inspector = api.addPanel({
    id: 'inspector',
    component: 'inspector',
    title: 'Inspector',
    position: { referencePanel: 'lyrics', direction: 'below' },
  })
  api.addPanel({
    id: 'projectSync',
    component: 'projectSync',
    title: 'Project / AI',
    position: { referencePanel: 'inspector', direction: 'within' },
  })
  inspector.api.setActive()

  const timeline = api.addPanel({
    id: 'timeline',
    component: 'timeline',
    title: 'Timeline',
    position: { direction: 'below' },
  })

  program.group.api.setSize({ width: Math.round(totalW * 0.62) })
  timeline.group.api.setSize({ height: Math.round(totalH * 0.27) })
}

function tryRestoreLayout(api: DockviewApi): boolean {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return false
    const parsed = JSON.parse(raw) as SerializedDockview
    api.fromJSON(parsed)
    const present = new Set(api.panels.map((p) => p.id))
    const allPresent = REQUIRED_PANELS.every((id) => present.has(id))
    if (!allPresent) {
      api.clear()
      return false
    }
    return true
  } catch {
    return false
  }
}

export function DockWorkspace() {
  const layoutPreset = useUiStore((s) => s.layoutPreset)
  const layoutApplyNonce = useUiStore((s) => s.layoutApplyNonce)

  const apiRef = useRef<DockviewApi | null>(null)
  const layoutListenerRef = useRef<{ dispose: () => void } | null>(null)
  const appliedNonceRef = useRef<number>(layoutApplyNonce)

  const handleReady = useCallback((event: DockviewReadyEvent) => {
    const api = event.api
    apiRef.current = api

    if (!tryRestoreLayout(api)) {
      buildPresetLayout(api, useUiStore.getState().layoutPreset)
    }

    layoutListenerRef.current?.dispose()
    layoutListenerRef.current = api.onDidLayoutChange(() => {
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(api.toJSON()))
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
      localStorage.setItem(STORAGE_KEY, JSON.stringify(api.toJSON()))
    } catch {
      // ignore storage errors
    }
  }, [layoutApplyNonce, layoutPreset])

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
