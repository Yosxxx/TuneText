import { after, before, beforeEach, describe, it } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath, pathToFileURL } from 'node:url'
import type * as ReactTypes from 'react'
import type { ProjectBundle, ProjectSummary } from '../../types/project.ts'
import type { LyricsDoc } from '../../types/lyrics.ts'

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
  StepsPanel: ReactTypes.ComponentType<Record<string, unknown>>
  EngineSetupDialog: ReactTypes.ComponentType<Record<string, unknown>>
  AddLyricsBody: ReactTypes.ComponentType<Record<string, unknown>>
  useLyricsDrafts: { getState: () => { setDraft: (projectId: string, text: string | null) => void } }
  SyncBanner: ReactTypes.ComponentType<Record<string, unknown>>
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

function makeMockBundle(): ProjectBundle {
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
    },
    doc,
    has_vocals: true,
    media_server_port: 0,
  }
}

/** What a user can read: text, tooltips, labels and placeholders, without class names or styles. */
function readableText(html: string): string {
  const attrs = [...html.matchAll(/\s(?:title|aria-label|placeholder)="([^"]*)"/g)].map((m) => m[1])
  const text = html.replace(/<style[\s\S]*?<\/style>/g, ' ').replace(/<[^>]+>/g, ' ')
  return [text, ...attrs].join(' ')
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
      import { StepsPanel } from '@/components/workspace/panels/StepsPanel'
      import { EngineSetupDialog } from '@/components/dialogs/EngineSetupDialog'
      import { AddLyricsBody } from '@/components/dialogs/AddLyricsDialog'
      import { useLyricsDrafts } from '@/lib/lyricsDrafts'
      import { SyncBanner } from '@/components/shell/SyncBanner'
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
        StepsPanel,
        EngineSetupDialog,
        AddLyricsBody,
        useLyricsDrafts,
        SyncBanner,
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
      addLyricsOpen: false,
      pendingExport: null,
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
        ffmpeg_path: null,
      },
    })
    ui.clearAppLogs()
  })

  it('Titlebar menus render without MenuGroupContext crash when activeBundle is null, and ErrorBoundary logs errors', () => {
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

    // Positive check: Titlebar before project creation renders its menus safely
    const html = renderToStaticMarkup(React.createElement(Titlebar))
    assert.match(html, />View</)
    assert.match(html, />Window</)
    assert.match(html, /Reset layout/)
    assert.match(html, /Show whole song/)
    assert.match(html, /Add lyrics…/)
    assert.match(html, /AI ready/)
    assert.match(html, /\.yaml/)
    assert.match(html, /\.md/)
    assert.match(html, /\.txt/)
    assert.doesNotMatch(html, /\.(?:lrc|elrc|ass|srt|vtt|mp4)\b/i)
    assert.doesNotMatch(
      readableText(html),
      /Sequence|Preset|Command Palette|VRAM|NVENC|CUDA|large-v3|stem|studio/i,
    )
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
    assert.match(fallbackHtml, /Something went wrong in TuneText/)
    assert.match(fallbackHtml, /Simulated render crash/)
    assert.match(fallbackHtml, /Back to Home/)
    assert.match(fallbackHtml, /Reload TuneText/)
  })

  it('HomeScreen renders header, NewProjectModal omits Media Storage Mode, and ProjectCard uses object-cover thumbnails', () => {
    const { React, renderToStaticMarkup, HomeScreen, NewProjectModal, ProjectCard } = ui

    const homeHtml = renderToStaticMarkup(React.createElement(HomeScreen))
    assert.match(homeHtml, /Your projects/)
    assert.match(homeHtml, /Recent projects/)
    assert.match(homeHtml, /New project/)
    assert.doesNotMatch(homeHtml, /Legacy LyricSyncer/i)
    assert.doesNotMatch(homeHtml, /Import Legacy|NVENC|dual-stem|karaoke|yt-dlp/i)

    const modalHtml = renderToStaticMarkup(
      React.createElement(NewProjectModal, {
        open: true,
        onOpenChange: () => {},
        onCreate: async () => true,
      }),
    )
    assert.match(modalHtml, /New project/)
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

  it('ToolsPanel renders Select, Shift and Split only, and ToolStrip renders no tools', () => {
    const { React, renderToStaticMarkup, ToolsPanel, ToolStrip } = ui

    const toolsHtml = renderToStaticMarkup(React.createElement(ToolsPanel))
    assert.match(toolsHtml, /role="toolbar"/)
    for (const toolId of ['select', 'shift', 'split']) {
      assert.match(toolsHtml, new RegExp(`data-tool="${toolId}"`))
    }
    for (const key of ['V', 'A', 'C']) {
      assert.match(toolsHtml, new RegExp(`data-shortcut="${key}"`))
    }

    assert.equal(toolsHtml.match(/data-tool=/g)?.length, 3)

    const stripHtml = renderToStaticMarkup(React.createElement(ToolStrip))
    assert.match(stripHtml, /Snap/)
    assert.match(stripHtml, /Follow/)
    assert.match(stripHtml, /Song/)
    assert.match(stripHtml, /Fit/)
    assert.doesNotMatch(stripHtml, /data-tool=/)
    assert.doesNotMatch(readableText(stripHtml), /stem|px\/s/i)
  })

  it('DownloadProgressWidget shows a full progress card straight away, for downloads and the AI setup', () => {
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
    // An old failure stays away once a later download worked and its card closed.
    const failedJob = { ...doneJob, id: 'dl-old', status: 'error' }
    assert.equal(selectDownloadJob({ 'dl-old': failedJob, 'dl-0': doneJob }, new Set(['dl-0'])), null)

    ui.useJobsStore.setState({ jobs: { 'dl-1': runningJob } })

    const expandedHtml = renderToStaticMarkup(React.createElement(DownloadProgressWidget))
    assert.match(expandedHtml, /Downloading song/)
    assert.match(expandedHtml, /role="region"/)
    assert.match(expandedHtml, /role="progressbar"/)
    assert.match(expandedHtml, /aria-valuenow="42"/)
    assert.match(expandedHtml, /width:42%/)
    assert.match(expandedHtml, /Cancel/)
    assert.match(expandedHtml, /Shrink/)

    ui.useJobsStore.setState({
      jobs: { ai: { ...runningJob, id: 'ai', kind: 'setup', project_id: 'engine', progress: 0.6 } },
    })
    const setupHtml = renderToStaticMarkup(React.createElement(DownloadProgressWidget))
    ui.useJobsStore.setState({
      jobs: { f: { ...runningJob, id: 'f', status: 'error', error: 'YouTube refused the download for now.' } },
    })
    const failedHtml = renderToStaticMarkup(React.createElement(DownloadProgressWidget))
    assert.match(failedHtml, /Download failed/)
    assert.match(failedHtml, /refused the download for now/)
    assert.doesNotMatch(failedHtml, /role="progressbar"|Downloading 1080p/)
    assert.match(setupHtml, /Setting up AI/)
    assert.match(setupHtml, /60%/)
  })

  it('StepsPanel asks one thing at a time: lyrics, who times them, then export', () => {
    const { React, renderToStaticMarkup, StepsPanel } = ui
    const render = () => renderToStaticMarkup(React.createElement(StepsPanel))
    const bundle = makeMockBundle()
    const project = { ...bundle.project, synced: false }
    ui.useProjectStore.setState({ activeBundle: { ...bundle, project }, activeProject: project })

    const lyrics = render()
    for (const text of ['Song added', 'Add the lyrics', 'Find them online', 'Paste or type them', 'Open a file']) {
      assert.match(lyrics, new RegExp(`>${text}<`))
    }
    assert.doesNotMatch(lyrics, /Let AI do it|>Title<|disabled=""/)

    const plain = {
      ...bundle.doc!,
      lines: bundle.doc!.lines.map(({ words: _words, ...line }) => ({ ...line, _untimed: true })),
    }
    ui.useEditorStore.getState().loadDoc(plain, true)
    const timing = render()
    for (const text of ['Lyrics added, 2 lines', 'Who times the lyrics\\?', 'Let AI do it', 'Do it myself']) {
      assert.match(timing, new RegExp(`>${text}<`))
    }
    assert.match(timing, /Sung in English\. Quality: Balanced\./)
    assert.doesNotMatch(timing, /Find them online|Play it and check/)
    assert.doesNotMatch(readableText(timing), /whisper|large-v3|turbo|CUDA|VRAM|stem|\bsync/i)

    ui.useUiStore.setState({ handTimingId: project.id })
    assert.match(render(), /Press T each time a word starts/)
    assert.match(readableText(render()), /Next: word 1 of 4/)
    ui.useUiStore.setState({ handTimingId: null })

    // Half done by hand: going on comes first.
    const [first, second] = bundle.doc!.lines
    ui.useEditorStore.getState().loadDoc({ ...plain, lines: [first, { ...second, words: undefined }] }, true)
    const half = readableText(render())
    assert.match(half, /2 of 4 words have times/)
    assert.ok(half.indexOf('Go on myself') < half.indexOf('Let AI do it'))
    ui.useEditorStore.getState().loadDoc(bundle.doc, true)

    ui.useProjectStore.setState({ activeProject: bundle.project })
    const finished = render()
    assert.match(finished, /Lyrics timed/)
    assert.match(finished, /Play it and check/)
    assert.match(finished, /Export/)
  })

  it('StepsPanel offers a link box without a song, then shows the download', () => {
    const { React, renderToStaticMarkup, StepsPanel } = ui
    const render = () => renderToStaticMarkup(React.createElement(StepsPanel))
    const bundle = makeMockBundle()
    const project = { ...bundle.project, media: null }
    ui.useProjectStore.setState({ activeBundle: { ...bundle, project }, activeProject: project })
    assert.match(render(), /Choose song file/)
    assert.match(render(), /Or paste a YouTube link/)
    assert.match(render(), /Video quality/)
    assert.match(render(), />1080p</)

    ui.useJobsStore.setState({
      jobs: {
        d1: {
          id: 'd1',
          kind: 'download',
          project_id: project.id,
          status: 'running',
          progress: 0.42,
          step: 'Downloading the song (42%)',
          log: [],
          error: null,
          elapsed_sec: 4,
        },
      },
    })
    const html = render()
    assert.match(html, /Downloading your song/)
    assert.match(html, /aria-valuenow="42"/)
    assert.doesNotMatch(html, /Choose song file/)
  })

  it('shows progress, the lock notice and Cancel while a sync runs', () => {
    const { React, renderToStaticMarkup, SyncBanner, StepsPanel } = ui
    const bundle = makeMockBundle()
    ui.useProjectStore.setState({ activeBundle: bundle, activeProject: bundle.project })
    ui.useEditorStore.getState().loadDoc(bundle.doc, true)
    assert.equal(renderToStaticMarkup(React.createElement(SyncBanner)), '')

    ui.useJobsStore.setState({
      jobs: {
        s1: {
          id: 's1',
          kind: 'sync',
          project_id: bundle.project.id,
          status: 'running',
          progress: 0.4,
          step: 'Step 3 of 4: Timing the words…',
          log: [],
          error: null,
          elapsed_sec: 5,
        },
      },
    })
    const banner = renderToStaticMarkup(React.createElement(SyncBanner))
    assert.match(banner, /Timing the words/)
    assert.match(banner, /40%/)
    assert.match(banner, /Lyrics are locked/)
    assert.match(banner, /Cancel/)
    assert.match(renderToStaticMarkup(React.createElement(StepsPanel)), /AI is timing the lyrics/)
  })

  it('AI setup is one button with no technical choices', () => {
    const { React, renderToStaticMarkup, EngineSetupDialog } = ui
    ui.useJobsStore.setState({
      engineStatus: { state: 'unconfigured', device: 'auto', model: null, vram_mb: null, ffmpeg_path: null },
    })
    const html = renderToStaticMarkup(
      React.createElement(EngineSetupDialog, { open: true, onOpenChange: () => {} }),
    )
    assert.match(html, /Set up AI/)
    assert.match(html, /about 3 GB and needs 5 GB of disk space/)
    assert.doesNotMatch(html, /Python|CUDA|VRAM|torch|whisper|demucs|LyricSyncer|LRCLIB/i)
  })

  it('Add Lyrics offers paste, file and online search in one window', () => {
    const { React, renderToStaticMarkup, AddLyricsBody } = ui
    g.__TT_KEEP_MOUNTED_TABS__ = true
    const html = renderToStaticMarkup(React.createElement(AddLyricsBody, { onDone: () => {} }))
    assert.match(html, />Paste or type</)
    assert.match(html, />Open a file</)
    assert.match(html, />Find online</)
    assert.match(html, /<textarea/)
    assert.match(html, /Choose a file/)

    // Typed text belongs to the project, so closing the window or changing tabs keeps it.
    ui.useProjectStore.setState({ activeProject: makeMockBundle().project })
    ui.useLyricsDrafts.getState().setDraft(makeMockBundle().project.id, 'typed but not added')
    const again = renderToStaticMarkup(React.createElement(AddLyricsBody, { onDone: () => {} }))
    assert.match(again, /typed but not added/)
  })

  it('ProgramPanel plays, scrubs and highlights only the word being sung', () => {
    const { React, renderToStaticMarkup, ProgramPanel } = ui
    const bundle = makeMockBundle()
    ui.useProjectStore.setState({
      activeBundle: bundle,
      activeProject: bundle.project,
      hasVocals: true,
    })
    ui.useEditorStore.getState().loadDoc(bundle.doc, true)
    ui.usePlaybackStore.getState().setDurationMs(120_000)
    ui.usePlaybackStore.getState().seekTo(1100)

    g.__TT_FORCE_OPEN_SELECTS__ = true
    const html = renderToStaticMarkup(React.createElement(ProgramPanel))
    assert.match(html, /data-testid="program-scrub-bar"/)
    assert.match(html, /role="slider"/)
    assert.match(html, /data-testid="program-duration"/)
    assert.match(html, /02:00\.000/)
    assert.match(html, /aria-label="Current playback timecode"/)
    assert.match(html, /aria-label="Playback speed"/)
    assert.match(html, /0\.5×/)
    assert.match(html, /1\.5×/)

    assert.match(html, /data-testid="program-lyrics-overlay"/)
    assert.match(html, /color:#FACC15">Hello /)
    assert.match(html, /color:#FFFFFF">world/)
    assert.doesNotMatch(readableText(html), /16:9|Karaoke|Aspect|Stem/i)
  })
})
