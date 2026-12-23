import { after, before, beforeEach, describe, it } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath, pathToFileURL } from 'node:url'
import type * as ReactTypes from 'react'
import type { ProjectBundle, ProjectSummary } from '../../types/project.ts'
import { DEFAULT_KARAOKE_STYLE, type LyricsDoc } from '../../types/lyrics.ts'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const repoRoot = path.resolve(__dirname, '..', '..', '..')
const require = createRequire(import.meta.url)

interface EsbuildPluginBuild {
  onResolve(
    options: { filter: RegExp },
    callback: (args: { path: string; resolveDir: string }) => { path: string } | undefined,
  ): void
  onLoad(
    options: { filter: RegExp },
    callback: (args: { path: string }) => { contents: string; loader: 'js' } | undefined,
  ): void
}

interface EsbuildModule {
  build(options: Record<string, unknown>): Promise<unknown>
}

interface BundledUiHarness {
  React: typeof ReactTypes
  renderToStaticMarkup: (el: ReactTypes.ReactElement) => string
  Titlebar: ReactTypes.ComponentType<Record<string, unknown>>
  ErrorBoundary: {
    new (props: { children: ReactTypes.ReactNode; onBackToHome?: () => void }): {
      state: { error: Error | null }
      props: { children: ReactTypes.ReactNode; onBackToHome?: () => void }
      componentDidCatch: (error: Error, info: { componentStack?: string }) => void
      render: () => ReactTypes.ReactElement
    }
    getDerivedStateFromError: (error: Error) => { error: Error | null }
  }
  DropdownMenu: ReactTypes.ComponentType<Record<string, unknown>>
  DropdownMenuContent: ReactTypes.ComponentType<Record<string, unknown>>
  DropdownMenuLabel: ReactTypes.ComponentType<Record<string, unknown>>
  HomeScreen: ReactTypes.ComponentType<Record<string, unknown>>
  ProjectCard: ReactTypes.ComponentType<Record<string, unknown>>
  NewProjectModal: ReactTypes.ComponentType<Record<string, unknown>>
  ToolsPanel: ReactTypes.ComponentType<Record<string, unknown>>
  ToolStrip: ReactTypes.ComponentType<Record<string, unknown>>
  DownloadProgressWidget: ReactTypes.ComponentType<Record<string, unknown>>
  selectDownloadJob: (
    jobs: Record<string, unknown>,
    dismissedIds: ReadonlySet<string>,
  ) => { id: string; status: string; progress: number } | null
  ProjectSyncPanel: ReactTypes.ComponentType<Record<string, unknown>>
  EngineSetupDialog: ReactTypes.ComponentType<Record<string, unknown>>
  ProgramPanel: ReactTypes.ComponentType<Record<string, unknown>>
  useProjectStore: {
    setState: (partial: Record<string, unknown>) => void
    getState: () => Record<string, unknown>
  }
  useEditorStore: {
    setState: (partial: Record<string, unknown>) => void
    getState: () => { loadDoc: (doc: LyricsDoc | null, reset?: boolean) => void }
  }
  usePlaybackStore: {
    setState: (partial: Record<string, unknown>) => void
    getState: () => { seekTo: (ms: number) => void; setDurationMs: (ms: number) => void }
  }
  useUiStore: {
    setState: (partial: Record<string, unknown>) => void
    getState: () => Record<string, unknown>
  }
  useJobsStore: {
    setState: (partial: Record<string, unknown>) => void
    getState: () => Record<string, unknown>
  }
  clearAppLogs: () => void
  getAppLogs: () => Array<{ level: string; category: string; action: string; detail?: unknown }>
}

const g = globalThis as Record<string, unknown>

function makeMockBundle(sweep: 'k' | 'kf' = 'kf'): ProjectBundle {
  const doc: LyricsDoc = {
    version: '1.0',
    metadata: {
      title: 'Test Track',
      artist: 'Test Artist',
      album: 'Test Album',
      duration_ms: 120_000,
      instrumental: false,
      language: 'en',
    },
    lines: [
      {
        text: 'Hello world',
        start_ms: 1000,
        end_ms: 3000,
        words: [
          { text: 'Hello ', start_ms: 1000 },
          { text: 'world', start_ms: 2000 },
        ],
      },
      {
        text: '(ooh yeah)',
        start_ms: 1200,
        end_ms: 2800,
        role: 'bg',
        words: [
          { text: '(ooh ', start_ms: 1200 },
          { text: 'yeah)', start_ms: 1900 },
        ],
      },
    ],
  }

  return {
    project: {
      id: 'proj-test-1',
      name: 'Test Track',
      created: 1_766_265_600_000,
      modified: 1_766_265_600_000,
      synced: true,
      media: {
        kind: 'audio',
        mode: 'linked',
        path: 'C:\\Music\\track.mp3',
        file_size: 4_000_000,
        duration_ms: 120_000,
        cover_art: null,
        missing: false,
      },
      meta: {
        title: 'Test Track',
        artist: 'Test Artist',
        album: 'Test Album',
        language: 'en',
      },
      sequence: {
        preset: '16:9',
        width: 1920,
        height: 1080,
        fit: 'contain',
        audio_bg_style: 'blurred-art',
      },
      karaoke_style: {
        ...DEFAULT_KARAOKE_STYLE,
        sweep,
      },
    },
    doc,
    has_vocals: true,
    media_server_port: 0,
  }
}

function resolveTsFile(basePath: string): string | null {
  const candidates = [
    basePath,
    `${basePath}.ts`,
    `${basePath}.tsx`,
    path.join(basePath, 'index.ts'),
    path.join(basePath, 'index.tsx'),
  ]
  for (const candidate of candidates) {
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      return candidate
    }
  }
  return null
}

describe('UI component interaction and regression checks (real React SSR via esbuild)', () => {
  let tmpDir = ''
  let ui!: BundledUiHarness

  before(async () => {
    const esbuildPath = require.resolve('esbuild', { paths: [repoRoot] })
    const esbuild = require(esbuildPath) as EsbuildModule

    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tunetext-ui-test-'))
    const outFile = path.join(tmpDir, 'ui-harness.mjs')

    const entrySource = `
      import * as React from 'react'
      import { renderToStaticMarkup } from 'react-dom/server'
      import { Titlebar } from '@/components/shell/Titlebar'
      import { ErrorBoundary } from '@/components/shell/ErrorBoundary'
      import {
        DropdownMenu,
        DropdownMenuContent,
        DropdownMenuLabel,
      } from '@/components/ui/dropdown-menu'
      import { HomeScreen, ProjectCard, NewProjectModal } from '@/components/home/HomeScreen'
      import { ToolsPanel } from '@/components/workspace/panels/ToolsPanel'
      import { ToolStrip } from '@/components/workspace/ToolStrip'
      import {
        DownloadProgressWidget,
        selectDownloadJob,
      } from '@/components/shell/DownloadProgressWidget'
      import { ProjectSyncPanel } from '@/components/workspace/panels/ProjectSyncPanel'
      import { EngineSetupDialog } from '@/components/dialogs/EngineSetupDialog'
      import { ProgramPanel } from '@/components/workspace/panels/ProgramPanel'
      import { useProjectStore } from '@/store/projectStore'
      import { useEditorStore } from '@/store/editorStore'
      import { usePlaybackStore } from '@/store/playbackStore'
      import { useUiStore } from '@/store/uiStore'
      import { useJobsStore } from '@/store/jobsStore'
      import { clearAppLogs, getAppLogs } from '@/lib/logger'

      export {
        React,
        renderToStaticMarkup,
        Titlebar,
        ErrorBoundary,
        DropdownMenu,
        DropdownMenuContent,
        DropdownMenuLabel,
        HomeScreen,
        ProjectCard,
        NewProjectModal,
        ToolsPanel,
        ToolStrip,
        DownloadProgressWidget,
        selectDownloadJob,
        ProjectSyncPanel,
        EngineSetupDialog,
        ProgramPanel,
        useProjectStore,
        useEditorStore,
        usePlaybackStore,
        useUiStore,
        useJobsStore,
        clearAppLogs,
        getAppLogs,
      }
    `

    const aliasAndSsrPortalPlugin = {
      name: 'tunetext-ssr-test-plugin',
      setup(build: EsbuildPluginBuild) {
        build.onResolve({ filter: /^@\// }, (args) => {
          const target = path.resolve(repoRoot, 'src', args.path.slice(2))
          const resolved = resolveTsFile(target)
          return resolved ? { path: resolved } : undefined
        })

        // Ensure Zustand SSR snapshot reflects dynamic test setState() calls
        build.onLoad({ filter: /zustand[\\/]esm[\\/]react\.mjs$/ }, (args) => {
          const src = fs.readFileSync(args.path, 'utf8')
          const patched = src.replace(
            '() => selector(api.getInitialState())',
            '() => selector(api.getState())',
          )
          return { loader: 'js', contents: patched }
        })

        // Render Base UI FloatingPortal inline during SSR so real Menu/Dialog/Select trees execute
        build.onLoad({ filter: /@base-ui[\\/]react[\\/]utils[\\/]popups[\\/]portal[\\/]FloatingPortal\.mjs$/ }, () => ({
          loader: 'js',
          contents: `
            import * as React from 'react'
            const PortalContext = React.createContext(null)
            export const usePortalContext = () => React.useContext(PortalContext)
            export function useFloatingPortalNode() {
              return { node: null, nodeId: undefined, subtree: null }
            }
            export const FloatingPortal = React.forwardRef(function FloatingPortal(props, _ref) {
              return React.createElement(
                PortalContext.Provider,
                { value: { portalNode: null } },
                props.children,
              )
            })
          `,
        }))

        build.onLoad({ filter: /@base-ui[\\/]react[\\/]menu[\\/]portal[\\/]MenuPortal\.mjs$/ }, (args) => {
          const src = fs.readFileSync(args.path, 'utf8')
          const patched = src
            .replace(
              'const shouldRender = mounted || keepMounted;',
              'const forceOpen = Boolean(globalThis.__TT_FORCE_OPEN_MENUS__); const shouldRender = mounted || keepMounted || forceOpen;',
            )
            .replace(
              'value: keepMounted,',
              'value: keepMounted || forceOpen,',
            )
          return { loader: 'js', contents: patched }
        })

        build.onLoad({ filter: /@base-ui[\\/]react[\\/]tabs[\\/]panel[\\/]TabsPanel\.mjs$/ }, (args) => {
          const src = fs.readFileSync(args.path, 'utf8')
          const patched = src.replace(
            'if (!keepMounted && !mounted) {',
            'if (!keepMounted && !mounted && !globalThis.__TT_KEEP_MOUNTED_TABS__) {',
          )
          return { loader: 'js', contents: patched }
        })

        build.onLoad({ filter: /@base-ui[\\/]react[\\/]select[\\/]portal[\\/]SelectPortal\.mjs$/ }, (args) => {
          const src = fs.readFileSync(args.path, 'utf8')
          const patched = src.replace(
            'const shouldRender = mounted || forceMount;',
            'const shouldRender = mounted || forceMount || Boolean(globalThis.__TT_FORCE_OPEN_SELECTS__);',
          )
          return { loader: 'js', contents: patched }
        })
      },
    }

    await esbuild.build({
      stdin: {
        contents: entrySource,
        resolveDir: repoRoot,
        loader: 'tsx',
      },
      bundle: true,
      write: true,
      outfile: outFile,
      format: 'esm',
      platform: 'node',
      target: 'node20',
      jsx: 'automatic',
      define: {
        'process.env.NODE_ENV': '"development"',
      },
      banner: {
        js: "import { createRequire as __ttCreateRequire } from 'node:module'; const require = __ttCreateRequire(import.meta.url);",
      },
      plugins: [aliasAndSsrPortalPlugin],
      logLevel: 'silent',
    })

    ui = (await import(pathToFileURL(outFile).href)) as BundledUiHarness
  })

  after(() => {
    delete g.__TT_FORCE_OPEN_MENUS__
    delete g.__TT_KEEP_MOUNTED_TABS__
    delete g.__TT_FORCE_OPEN_SELECTS__
    if (tmpDir) {
      fs.rmSync(tmpDir, { recursive: true, force: true })
    }
  })

  beforeEach(() => {
    g.__TT_FORCE_OPEN_MENUS__ = false
    g.__TT_KEEP_MOUNTED_TABS__ = false
    g.__TT_FORCE_OPEN_SELECTS__ = false
    ui.useProjectStore.setState({
      projects: [],
      projectsLoading: false,
      activeProject: null,
      activeBundle: null,
      hasVocals: false,
      mediaServerPort: 0,
      saveLabel: 'Saved',
    })
    ui.useEditorStore.getState().loadDoc(null, true)
    ui.usePlaybackStore.setState({
      isPlaying: false,
      durationMs: 0,
      stemMode: 'mix',
      playbackRate: 1,
    })
    ui.useUiStore.setState({
      view: 'home',
      activeTool: 'select',
      lyricSyncerSource: 'both',
      karaokePreview: true,
      newProjectOpen: false,
      engineSetupOpen: false,
    })
    ui.useJobsStore.setState({
      jobs: {},
      engineStatus: {
        state: 'idle',
        device: 'CUDA',
        model: 'large-v3-turbo',
        vram_mb: null,
        nvenc_available: true,
        ffmpeg_path: null,
      },
    })
    ui.clearAppLogs()
  })

  it('Titlebar View/Sequence/Window menus render without MenuGroupContext crash when activeBundle is null, and ErrorBoundary logs errors', () => {
    const {
      React,
      renderToStaticMarkup,
      Titlebar,
      ErrorBoundary,
      DropdownMenu,
      DropdownMenuContent,
      DropdownMenuLabel,
    } = ui

    g.__TT_FORCE_OPEN_MENUS__ = true

    // Negative check: confirm real Base UI throws if DropdownMenuLabel is NOT inside DropdownMenuGroup
    assert.throws(() => {
      renderToStaticMarkup(
        React.createElement(
          DropdownMenu,
          { open: true },
          React.createElement(
            DropdownMenuContent,
            null,
            React.createElement(DropdownMenuLabel, null, 'Ungrouped Label'),
          ),
        ),
      )
    }, /MenuGroupContext is missing/)

    // Positive check: Titlebar before project creation renders View, Sequence, and Window menus safely
    const html = renderToStaticMarkup(React.createElement(Titlebar))
    assert.match(html, />View</)
    assert.match(html, />Sequence</)
    assert.match(html, />Window</)
    assert.match(html, /Workspace Presets/)
    assert.match(html, /Stage Aspect Preset/)
    assert.match(html, /Reset Dock Layout/)
    assert.match(html, /Tools/)
    assert.match(html, /Fit Timeline to Song/)
    assert.doesNotMatch(html, /Legacy LyricSyncer/i)

    // ErrorBoundary catches render errors via getDerivedStateFromError + logs via componentDidCatch
    const boom = new Error('Simulated render crash')
    const derived = ErrorBoundary.getDerivedStateFromError(boom)
    assert.equal(derived.error, boom)

    const boundary = new ErrorBoundary({ children: null })
    boundary.state = derived
    boundary.componentDidCatch(boom, { componentStack: 'at BrokenView' })

    const logs = ui.getAppLogs()
    assert.equal(logs.length, 1)
    assert.equal(logs[0].level, 'error')
    assert.equal(logs[0].category, 'error')
    assert.equal(logs[0].action, 'ErrorBoundary')

    const fallbackHtml = renderToStaticMarkup(boundary.render())
    assert.match(fallbackHtml, /Something went wrong in TuneText Studio/)
    assert.match(fallbackHtml, /Simulated render crash/)
    assert.match(fallbackHtml, /Back to Home/)
    assert.match(fallbackHtml, /Reload Studio/)
  })

  it('HomeScreen renders header, NewProjectModal omits Media Storage Mode, and ProjectCard uses object-cover thumbnails', () => {
    const { React, renderToStaticMarkup, HomeScreen, NewProjectModal, ProjectCard } = ui

    const homeHtml = renderToStaticMarkup(React.createElement(HomeScreen))
    assert.match(homeHtml, /Studio Projects/)
    assert.match(homeHtml, /Recent Projects/)
    assert.match(homeHtml, /New Project/)
    assert.doesNotMatch(homeHtml, /Legacy LyricSyncer/i)
    assert.doesNotMatch(homeHtml, /Import Legacy/i)

    const modalHtml = renderToStaticMarkup(
      React.createElement(NewProjectModal, {
        open: true,
        onOpenChange: () => {},
        onCreate: async () => {},
      }),
    )
    assert.match(modalHtml, /New Studio Project/)
    assert.doesNotMatch(modalHtml, /Media Storage Mode/i)
    assert.doesNotMatch(modalHtml, /Copy into project/i)

    const projectSummary: ProjectSummary = {
      id: 'proj-thumb-1',
      name: 'Neon Sky',
      title: 'Neon Sky',
      artist: 'Lumen',
      album: 'Night Drive',
      duration_ms: 185_000,
      media_kind: 'audio',
      has_media: true,
      media_missing: false,
      has_lyrics: true,
      synced: true,
      created: 1_766_265_600_000,
      modified: 1_766_265_600_000,
      cover_art_url: 'http://127.0.0.1:4321/cover.jpg',
    }
    const cardHtml = renderToStaticMarkup(
      React.createElement(ProjectCard, {
        project: projectSummary,
        mediaServerPort: 4321,
        confirmingDelete: false,
        onOpen: () => {},
        onRequestDelete: () => {},
        onConfirmDelete: () => {},
      }),
    )
    assert.match(cardHtml, /<img[^>]+src="http:\/\/127\.0\.0\.1:4321\/cover\.jpg"/)
    assert.match(cardHtml, /size-full object-cover/)
    assert.doesNotMatch(cardHtml, /h-20 w-20/)
  })

  it('ToolsPanel renders V A B C H independently and ToolStrip does NOT render V A B C H', () => {
    const { React, renderToStaticMarkup, ToolsPanel, ToolStrip } = ui

    const toolsHtml = renderToStaticMarkup(React.createElement(ToolsPanel))
    assert.match(toolsHtml, /role="toolbar"/)
    for (const toolId of ['select', 'forward', 'ripple', 'razor', 'hand']) {
      assert.match(toolsHtml, new RegExp(`data-tool="${toolId}"`))
    }
    for (const key of ['V', 'A', 'B', 'C', 'H']) {
      assert.match(toolsHtml, new RegExp(`data-shortcut="${key}"`))
    }

    const stripHtml = renderToStaticMarkup(React.createElement(ToolStrip))
    assert.match(stripHtml, /Snap/)
    assert.match(stripHtml, /Follow/)
    assert.match(stripHtml, /Mix/)
    assert.match(stripHtml, /Fit/)
    assert.doesNotMatch(stripHtml, /data-tool=/)
    assert.doesNotMatch(stripHtml, /Track Forward/)
    assert.doesNotMatch(stripHtml, /Ripple Trim/)
    assert.doesNotMatch(stripHtml, /Razor Split/)
    assert.doesNotMatch(stripHtml, /Hand Pan/)
  })

  it('DownloadProgressWidget renders collapsed bottom-right circular progress ring by default and percentage bar when expanded', () => {
    const { React, renderToStaticMarkup, DownloadProgressWidget, selectDownloadJob } = ui

    const runningJob = {
      id: 'dl-1',
      kind: 'download',
      project_id: 'proj-1',
      status: 'running',
      progress: 0.42,
      step: 'Downloading 1080p MP4…',
      log: [],
      error: null,
      elapsed_sec: 4,
    }
    const doneJob = {
      id: 'dl-0',
      kind: 'download',
      project_id: 'proj-0',
      status: 'done',
      progress: 1,
      step: 'Done',
      log: [],
      error: null,
      elapsed_sec: 9,
    }

    // Multi-job selection prefers running download job and respects dismissedIds
    assert.equal(selectDownloadJob({ 'dl-0': doneJob, 'dl-1': runningJob }, new Set())?.id, 'dl-1')
    assert.equal(selectDownloadJob({ 'dl-0': doneJob }, new Set(['dl-0'])), null)

    ui.useJobsStore.setState({ jobs: { 'dl-1': runningJob } })

    const collapsedHtml = renderToStaticMarkup(React.createElement(DownloadProgressWidget))
    assert.match(collapsedHtml, /right-4/)
    assert.match(collapsedHtml, /bottom-8/)
    assert.match(collapsedHtml, /rounded-full/)
    assert.match(collapsedHtml, /<svg/)
    assert.match(collapsedHtml, /<circle/)
    assert.match(collapsedHtml, /42%/)
    assert.doesNotMatch(collapsedHtml, /role="progressbar"/)

    const expandedHtml = renderToStaticMarkup(
      React.createElement(DownloadProgressWidget, { defaultExpanded: true }),
    )
    assert.match(expandedHtml, /role="region"/)
    assert.match(expandedHtml, /role="progressbar"/)
    assert.match(expandedHtml, /aria-valuenow="42"/)
    assert.match(expandedHtml, /width:42%/)
    assert.match(expandedHtml, /Cancel/)
    assert.match(expandedHtml, /Dismiss/)
  })

  it('ProjectSyncPanel, EngineSetupDialog, and ProgramPanel render Lyric Settings, syncer choice, simplified setup, scrub bar, and normal preview lyrics', () => {
    const {
      React,
      renderToStaticMarkup,
      ProjectSyncPanel,
      EngineSetupDialog,
      ProgramPanel,
    } = ui

    const bundle = makeMockBundle('k')
    ui.useProjectStore.setState({
      activeBundle: bundle,
      activeProject: bundle.project,
      hasVocals: true,
    })
    ui.useEditorStore.getState().loadDoc(bundle.doc, true)
    ui.usePlaybackStore.getState().setDurationMs(120_000)
    ui.usePlaybackStore.getState().seekTo(1250)

    g.__TT_KEEP_MOUNTED_TABS__ = true
    const syncPanelHtml = renderToStaticMarkup(React.createElement(ProjectSyncPanel))
    assert.match(syncPanelHtml, /Lyric Syncer Source/)
    assert.match(syncPanelHtml, />Both</)
    assert.match(syncPanelHtml, />Custom</)
    assert.match(syncPanelHtml, />LRCLIB</)
    assert.match(syncPanelHtml, /background vocals/)
    assert.match(syncPanelHtml, /Lyric Settings/)
    assert.match(syncPanelHtml, /#FFFFFF/)
    assert.match(syncPanelHtml, /Highlight by Word/)
    assert.match(syncPanelHtml, /Karaoke Mode/)
    assert.doesNotMatch(syncPanelHtml, /Compute Device/)

    const engineHtml = renderToStaticMarkup(
      React.createElement(EngineSetupDialog, { open: true, onOpenChange: () => {} }),
    )
    assert.match(engineHtml, /AI Alignment Engine/)
    assert.match(engineHtml, /Auto-free: 5 min/)
    assert.match(engineHtml, /Python Environment/)
    assert.match(engineHtml, /Save/)

    // ProgramPanel in Highlight by Word ('k') mode
    g.__TT_FORCE_OPEN_SELECTS__ = true
    const programWordHtml = renderToStaticMarkup(React.createElement(ProgramPanel))
    assert.match(programWordHtml, /data-testid="program-scrub-bar"/)
    assert.match(programWordHtml, /role="slider"/)
    assert.match(programWordHtml, /data-testid="program-duration"/)
    assert.match(programWordHtml, /02:00\.000/)
    assert.match(programWordHtml, /aria-label="Current playback timecode"/)
    assert.match(programWordHtml, /aria-label="Playback speed"/)
    assert.match(programWordHtml, /0\.5×/)
    assert.match(programWordHtml, /1\.5×/)
    assert.match(programWordHtml, /2×/)

    const overlayStart = programWordHtml.indexOf('data-testid="program-lyrics-overlay"')
    assert.ok(overlayStart !== -1, 'program lyrics overlay must render')
    const overlaySnippet = programWordHtml.slice(overlayStart, overlayStart + 2500)
    assert.match(overlaySnippet, /font-normal/)
    assert.match(overlaySnippet, /font-weight:400/)
    assert.doesNotMatch(overlaySnippet, /text-white\/25|text-white\/45|opacity-85/)
    assert.doesNotMatch(overlaySnippet, /-webkit-text-fill-color/i)

    // ProgramPanel in Karaoke ('kf') mode must never combine -webkit-text-fill-color:transparent with text-shadow
    const karaokeBundle = makeMockBundle('kf')
    ui.useProjectStore.setState({
      activeBundle: karaokeBundle,
      activeProject: karaokeBundle.project,
    })
    const programKaraokeHtml = renderToStaticMarkup(React.createElement(ProgramPanel))
    assert.match(programKaraokeHtml, /clip-path:inset\(/)
    assert.doesNotMatch(programKaraokeHtml, /-webkit-text-fill-color/i)
  })
})
