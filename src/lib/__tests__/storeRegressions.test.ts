import { after, afterEach, before, beforeEach, describe, it } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath, pathToFileURL } from 'node:url'
import type { LyricsDoc } from '../../types/lyrics.ts'
import type { Project, ProjectBundle } from '../../types/project.ts'
import type { EngineStatus, JobInfo } from '../../types/jobs.ts'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const repoRoot = path.resolve(__dirname, '..', '..', '..')
const require = createRequire(import.meta.url)

interface EsbuildPluginBuild {
  onResolve(
    options: { filter: RegExp },
    callback: (args: { path: string; resolveDir: string }) => { path: string } | undefined,
  ): void
}

interface EsbuildModule {
  build(options: Record<string, unknown>): Promise<unknown>
}

interface StoreBundleHarness {
  useJobsStore: {
    getState: () => {
      engineStatus: EngineStatus
      jobs: Record<string, JobInfo>
      upsertJob: (job: JobInfo) => void
    }
    setState: (partial: Record<string, unknown>) => void
  }
  useProjectStore: {
    getState: () => {
      activeProject: Project | null
      activeBundle: ProjectBundle | null
      hasVocals: boolean
      mediaServerPort: number
      relinkMedia: (newPath: string) => Promise<void>
      saveActiveProject: (reason?: string) => Promise<boolean>
      saveLabel: string
      restoreSaveSnapshot: (hash: string) => Promise<boolean>
      deleteProject: (projectId: string) => Promise<void>
      updateMeta: (patch: Record<string, string>) => void
      importLyricsText: (kind: string, text: string) => Promise<boolean>
    }
    setState: (partial: Record<string, unknown>) => void
  }
  useUiStore: {
    getState: () => { relinkMediaOpen: boolean }
    setState: (partial: Record<string, unknown>) => void
  }
  useEditorStore: {
    getState: () => {
      doc: LyricsDoc | null
      dirty: boolean
      locked: boolean
      loadDoc: (doc: LyricsDoc | null, reset?: boolean) => void
      setLocked: (locked: boolean) => void
      mutateDoc: (fn: (doc: LyricsDoc) => LyricsDoc, opts?: { label?: string }) => void
      undo: () => void
      undoStack: unknown[]
      beginTransaction: (label: string) => void
      previewTransaction: (fn: (doc: LyricsDoc) => LyricsDoc) => void
      commitTransaction: () => void
      cancelTransaction: () => void
    }
  }
  startSync: (range?: readonly [number, number]) => Promise<boolean>
  installJobWatcher: () => () => void
  downloadSong: (
    projectId: string,
    link: string,
    opts?: { offerSetup?: boolean },
  ) => Promise<boolean>
  syncWhenReady: () => Promise<void>
  installAutosave: () => () => void
  beginTimingByHand: () => void
  undoTap: () => void
  usePlaybackStore: {
    getState: () => {
      getClockMs: () => number
      setDurationMs: (ms: number) => void
      playSpan: (startMs: number, endMs: number) => void
      seekTo: (ms: number) => void
      setIsPlaying: (playing: boolean) => void
      isPlaying: boolean
      stopAtMs: number | null
    }
  }
  tapStampWord: (doc: LyricsDoc, line: number, word: number, ms: number) => { doc: LyricsDoc }
  startHandTiming: (doc: LyricsDoc, line: number, ms: number) => LyricsDoc
  leaveProject: (target: string) => Promise<void>
  leaveWithoutSaving: (target: string) => Promise<void>
  usePendingLinks: {
    getState: () => {
      links: Record<string, string>
      lastTried: Record<string, string>
      setLink: (projectId: string, url: string | null) => void
      setLastTried: (projectId: string, url: string | null) => void
    }
  }
  soundEngine: {
    loadStems: (mixUrl: string | null, vocalsUrl: string | null) => Promise<void>
  }
  clearAppLogs: () => void
  getAppLogs: () => Array<{
    level: string
    category: string
    action: string
    detail?: Record<string, unknown>
  }>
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

function makeProject(id: string, mediaPath: string): Project {
  return {
    id,
    name: 'Relink Test Project',
    created: 1_766_265_600_000,
    modified: 1_766_265_600_000,
    synced: true,
    media: {
      kind: 'audio',
      mode: 'linked',
      path: mediaPath,
      file_size: 2_048_000,
      duration_ms: 180_000,
      cover_art: null,
      missing: false,
    },
    meta: {
      title: 'Relink Test',
      artist: 'Test Artist',
      album: 'Test Album',
      language: 'en',
    },
  }
}

describe('Store regression checks (jobsStore & projectStore)', () => {
  let tmpDir = ''
  let stores!: StoreBundleHarness

  before(async () => {
    const esbuildPath = require.resolve('esbuild', { paths: [repoRoot] })
    const esbuild = require(esbuildPath) as EsbuildModule

    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tunetext-store-test-'))
    const outFile = path.join(tmpDir, 'store-harness.mjs')

    const entrySource = `
      import { useJobsStore } from '@/store/jobsStore'
      import { useProjectStore } from '@/store/projectStore'
      import { useUiStore } from '@/store/uiStore'
      import { useEditorStore } from '@/store/editorStore'
      import { downloadSong, installJobWatcher, startSync, syncWhenReady } from '@/lib/syncController'
      import { usePendingLinks } from '@/lib/pendingLinks'
      import { installAutosave } from '@/lib/autosave'
      import { beginTimingByHand, undoTap } from '@/lib/handTiming'
      import { usePlaybackStore } from '@/store/playbackStore'
      import { tapStampWord, startHandTiming } from '@/lib/editOps'
      import { leaveProject, leaveWithoutSaving } from '@/lib/leaveProject'
      import { soundEngine } from '@/engine/audio/soundEngine'
      import { clearAppLogs, getAppLogs } from '@/lib/logger'

      export {
        useJobsStore,
        useProjectStore,
        useUiStore,
        useEditorStore,
        installJobWatcher,
        startSync,
        downloadSong,
        syncWhenReady,
        usePendingLinks,
        installAutosave,
        beginTimingByHand,
        undoTap,
        usePlaybackStore,
        tapStampWord,
        startHandTiming,
        leaveProject,
        leaveWithoutSaving,
        soundEngine,
        clearAppLogs,
        getAppLogs,
      }
    `

    const aliasPlugin = {
      name: 'tunetext-store-alias-plugin',
      setup(build: EsbuildPluginBuild) {
        build.onResolve({ filter: /^@\// }, (args) => {
          const target = path.resolve(repoRoot, 'src', args.path.slice(2))
          const resolved = resolveTsFile(target)
          return resolved ? { path: resolved } : undefined
        })
      },
    }

    await esbuild.build({
      stdin: {
        contents: entrySource,
        resolveDir: repoRoot,
        loader: 'ts',
      },
      bundle: true,
      write: true,
      outfile: outFile,
      format: 'esm',
      platform: 'node',
      target: 'node20',
      plugins: [aliasPlugin],
      logLevel: 'silent',
    })

    stores = (await import(pathToFileURL(outFile).href)) as StoreBundleHarness
  })

  after(() => {
    if (tmpDir) {
      fs.rmSync(tmpDir, { recursive: true, force: true })
    }
  })

  beforeEach(() => {
    stores.clearAppLogs()
    stores.useJobsStore.setState({ jobs: {} })
  })

  it('DEFAULT_ENGINE_STATUS defaults to device="auto" and model=null, and upsertJob logs 0..100 percentages', () => {
    const initialStatus = stores.useJobsStore.getState().engineStatus
    assert.equal(initialStatus.device, 'auto')
    assert.equal(initialStatus.model, null)

    const baseJob: JobInfo = {
      id: 'job-dl-1',
      kind: 'download',
      project_id: 'proj-1',
      status: 'running',
      progress: 0.42,
      step: 'Queued',
      elapsed_sec: 0,
      log: [],
      error: null,
    }

    stores.useJobsStore.getState().upsertJob(baseJob)
    stores.useJobsStore.getState().upsertJob({
      ...baseJob,
      status: 'cancelled',
      step: 'Paused',
      progress: 0.42,
    })
    stores.useJobsStore.getState().upsertJob({
      ...baseJob,
      status: 'running',
      step: 'Downloading',
      progress: 0.42,
    })
    stores.useJobsStore.getState().upsertJob({
      ...baseJob,
      status: 'running',
      step: 'Muxing',
      progress: 0.75,
    })
    stores.useJobsStore.getState().upsertJob({
      ...baseJob,
      status: 'running',
      step: 'Clamped',
      progress: 1.5,
    })

    const jobLogs = stores.getAppLogs().filter((e) => e.category === 'jobs')
    const created = jobLogs.find((e) => e.action === 'job:created')
    const running = jobLogs.find((e) => e.action === 'job:running')
    const steps = jobLogs.filter((e) => e.action === 'job:step')

    assert.ok(created, 'expected job:created log entry')
    assert.equal(created.detail?.progress, 42)

    assert.ok(running, 'expected job:running log entry')
    assert.equal(running.detail?.progress, 42)

    assert.equal(steps.length, 2)
    assert.equal(steps[0].detail?.progress, 75)
    assert.equal(steps[1].detail?.progress, 100)
  })

  it('relinkMedia resets hasVocals and activeBundle.has_vocals to false and never passes /vocals to soundEngine.loadStems', async () => {
    const g = globalThis as Record<string, unknown>
    const prevWindow = g.window
    const prevFetch = g.fetch
    const origLoadStems = stores.soundEngine.loadStems.bind(stores.soundEngine)

    const loadStemsCalls: Array<{ mixUrl: string | null; vocalsUrl: string | null }> = []
    const fetchedUrls: string[] = []

    const projectId = 'proj-relink-1'
    const oldProject = makeProject(projectId, 'C:\\Music\\old.flac')
    const relinkedProject = makeProject(projectId, 'C:\\Music\\new.flac')
    const doc: LyricsDoc = {
      version: '1.0',
      metadata: {
        title: 'Relink Test',
        artist: 'Test Artist',
        album: 'Test Album',
        duration_ms: 180_000,
        instrumental: false,
        language: 'en',
      },
      lines: [],
    }

    stores.useUiStore.setState({ relinkMediaOpen: true })
    stores.useProjectStore.setState({
      activeProject: oldProject,
      activeBundle: {
        project: oldProject,
        doc,
        has_vocals: true,
        media_server_port: 41234,
      },
      hasVocals: true,
      mediaServerPort: 41234,
    })

    g.window = {
      __TAURI_INTERNALS__: {
        invoke: async (cmd: string) => {
          if (cmd === 'relink_media') return relinkedProject
          if (cmd === 'list_projects') return []
          return null
        },
      },
    }
    g.fetch = async (input: string | URL | Request) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
      fetchedUrls.push(url)
      return new Response(new ArrayBuffer(0), { status: 200 })
    }
    stores.soundEngine.loadStems = async (mixUrl, vocalsUrl) => {
      loadStemsCalls.push({ mixUrl, vocalsUrl })
      await origLoadStems(mixUrl, vocalsUrl)
    }

    try {
      await stores.useProjectStore.getState().relinkMedia('C:\\Music\\new.flac')

      const state = stores.useProjectStore.getState()
      assert.equal(state.hasVocals, false)
      assert.equal(state.activeBundle?.has_vocals, false)
      assert.equal(state.activeProject?.media?.path, 'C:\\Music\\new.flac')
      assert.equal(stores.useUiStore.getState().relinkMediaOpen, false)

      assert.equal(loadStemsCalls.length, 1)
      assert.equal(
        loadStemsCalls[0].mixUrl,
        `http://127.0.0.1:41234/projects/${encodeURIComponent(projectId)}/media`,
      )
      assert.equal(loadStemsCalls[0].vocalsUrl, null)
      assert.ok(
        fetchedUrls.every((u) => !u.includes('/vocals')),
        `unexpected /vocals fetch in ${JSON.stringify(fetchedUrls)}`,
      )
    } finally {
      stores.soundEngine.loadStems = origLoadStems
      if (prevWindow === undefined) {
        delete g.window
      } else {
        g.window = prevWindow
      }
      if (prevFetch === undefined) {
        delete g.fetch
      } else {
        g.fetch = prevFetch
      }
    }
  })

  describe('sync, lock and undo', () => {
    const g = globalThis as Record<string, unknown>
    const project = makeProject('proj-sync', 'C:\\Music\\song.flac')
    let calls: Array<{ cmd: string; args: Record<string, unknown> }> = []
    let onDisk: LyricsDoc
    let responses: Record<string, (args: Record<string, unknown>) => unknown> = {}
    let stopWatcher = () => {}
    let origLoadStems: StoreBundleHarness['soundEngine']['loadStems']
    let loads = 0

    const makeDoc = (text: string, startMs = 0): LyricsDoc => ({
      version: '1.0',
      metadata: { title: '', artist: '', album: '', duration_ms: 180_000, instrumental: false, language: 'en' },
      lines: [{ text, start_ms: startMs, end_ms: startMs + 1000, words: [{ text, start_ms: startMs }] }],
    })
    const job = (kind: string, status: string): JobInfo =>
      ({ id: `job-${kind}`, kind, status, project_id: project.id, progress: 0.5, step: '', elapsed_sec: 0, log: [], error: null }) as JobInfo
    const settle = () => new Promise((resolve) => setTimeout(resolve, 20))
    const editor = () => stores.useEditorStore.getState()
    const ran = (cmd: string) => calls.filter((c) => c.cmd === cmd)

    beforeEach(() => {
      calls = []
      loads = 0
      onDisk = makeDoc('from disk', 500)
      responses = {
        get_project: () => ({ project, doc: onDisk, has_vocals: false, media_server_port: 41234 }),
        save_project: () => project,
        run_auto_sync: () => job('sync', 'running'),
        run_resync_range: () => job('resync', 'running'),
        list_projects: () => [],
      }
      g.window = {
        __TAURI_INTERNALS__: {
          invoke: async (cmd: string, args: Record<string, unknown>) => {
            calls.push({ cmd, args })
            return responses[cmd]?.(args) ?? null
          },
        },
      }
      origLoadStems = stores.soundEngine.loadStems
      stores.soundEngine.loadStems = async () => {
        loads++
      }
      const doc = makeDoc('mine')
      stores.useProjectStore.setState({
        activeProject: project,
        activeBundle: { project, doc, has_vocals: false, media_server_port: 41234 },
        hasVocals: false,
        mediaServerPort: 41234,
      })
      editor().loadDoc(doc, true)
      editor().setLocked(false)
      stores.useUiStore.setState({ syncQuality: 'balanced', engineSetupOpen: false, syncWhenReadyId: null })
      stopWatcher = stores.installJobWatcher()
    })

    afterEach(() => {
      stopWatcher()
      stores.soundEngine.loadStems = origLoadStems
      delete g.window
    })

    it('locks lyrics during a sync, then shows the result one Undo away from the old timing', async () => {
      editor().mutateDoc((d) => ({ ...d, lines: [{ ...d.lines[0], text: 'edited' }] }), { label: 'Edit' })
      assert.equal(await stores.startSync(), true)

      // The edit is on disk before the sync starts, so the sync reads what is on screen.
      const order = calls.map((c) => c.cmd)
      assert.ok(order.indexOf('save_project') < order.indexOf('run_auto_sync'))
      assert.equal(JSON.stringify(ran('run_auto_sync')[0].args).includes('large-v3-turbo'), true)
      assert.equal(editor().locked, true)

      editor().mutateDoc((d) => ({ ...d, lines: [] }))
      editor().undo()
      assert.equal(editor().doc?.lines[0].text, 'edited')

      stores.useJobsStore.getState().upsertJob(job('sync', 'done'))
      await settle()
      assert.equal(editor().locked, false)
      assert.equal(editor().doc?.lines[0].text, 'from disk')
      assert.equal(editor().dirty, false)
      assert.equal(loads, 0, 'the song must keep playing')

      editor().undo()
      assert.equal(editor().doc?.lines[0].text, 'edited')
    })

    it('unlocks and keeps the lyrics when a sync is cancelled or cannot start', async () => {
      await stores.startSync([0, 0])
      assert.equal(ran('run_resync_range').length, 1)
      stores.useJobsStore.getState().upsertJob(job('resync', 'cancelled'))
      await settle()
      assert.equal(editor().locked, false)
      assert.equal(editor().doc?.lines[0].text, 'mine')

      stores.useJobsStore.setState({ jobs: {} })
      responses.run_auto_sync = () => {
        throw new Error('AI isn\'t set up yet. Click "Set up AI" first.')
      }
      assert.equal(await stores.startSync(), false)
      assert.equal(editor().locked, false)
      assert.equal((stores.useUiStore.getState() as Record<string, unknown>).engineSetupOpen, true)
    })

    it('does not sync when the edits could not be saved', async () => {
      editor().mutateDoc((d) => ({ ...d, lines: [{ ...d.lines[0], text: 'edited' }] }))
      responses.save_project = () => {
        throw new Error('disk full')
      }
      assert.equal(await stores.startSync(), false)
      assert.equal(ran('run_auto_sync').length, 0)
      assert.equal(editor().locked, false)
      assert.equal(editor().doc?.lines[0].text, 'edited')
    })

    it('opens the new song file after a download, but not after AI timing', async () => {
      const version = () => (stores.useProjectStore.getState() as unknown as { mediaVersion: number }).mediaVersion
      const before = version()
      stores.useJobsStore.getState().upsertJob(job('download', 'running'))
      stores.useJobsStore.getState().upsertJob(job('download', 'done'))
      await settle()
      assert.equal(version(), before + 1)
      stores.useJobsStore.getState().upsertJob(job('sync', 'running'))
      stores.useJobsStore.getState().upsertJob(job('sync', 'done'))
      await settle()
      assert.equal(version(), before + 1)
    })

    it('keeps edits made while a song downloads', async () => {
      stores.useJobsStore.getState().upsertJob(job('download', 'running'))
      assert.equal(editor().locked, false)
      editor().mutateDoc((d) => ({ ...d, lines: [{ ...d.lines[0], text: 'typed meanwhile' }] }))
      stores.useJobsStore.getState().upsertJob(job('download', 'done'))
      await settle()
      assert.equal(editor().doc?.lines[0].text, 'typed meanwhile')
      assert.equal(editor().dirty, true)
      assert.equal(loads, 1)
    })

    it('keeps a link added during the AI setup and downloads it when the setup is done', async () => {
      const link = 'https://www.youtube.com/watch?v=abc'
      const waiting = () => stores.usePendingLinks.getState().links
      stores.useProjectStore.setState({ activeProject: { ...project, media: null } })
      responses.download_media_url = () => job('download', 'running')
      responses.get_engine_status = () => ({ state: 'idle', device: 'auto', model: null, vram_mb: null, ffmpeg_path: null })
      stores.useJobsStore.setState({
        engineStatus: { state: 'unconfigured', device: 'auto', model: null, vram_mb: null, ffmpeg_path: null },
        jobs: { 'job-setup': job('setup', 'running') },
      })

      stores.useUiStore.setState({ videoQuality: '144' })
      assert.equal(await stores.downloadSong(project.id, 'not a link'), false)
      assert.equal(await stores.downloadSong(project.id, ` ${link} `), true)
      assert.equal(ran('download_media_url').length, 0)
      assert.equal(waiting()[project.id], link)

      stores.useJobsStore.getState().upsertJob(job('setup', 'done'))
      await settle()
      assert.equal(ran('download_media_url').length, 1, 'starts exactly once')
      assert.equal(ran('download_media_url')[0].args.url, link)
      assert.equal(ran('download_media_url')[0].args.maxHeight, 144)
      assert.equal(waiting()[project.id], link, 'kept until the song is there')

      stores.useJobsStore.getState().upsertJob(job('download', 'error'))
      await settle()
      assert.deepEqual(waiting(), {}, 'only the user starts a failed download again')
      assert.equal(stores.usePendingLinks.getState().lastTried[project.id], link, 'kept for Try again')

      assert.equal(await stores.downloadSong(project.id, link), true)
      stores.useJobsStore.setState({ jobs: { 'job-download': job('download', 'running') } })
      stores.useJobsStore.getState().upsertJob(job('download', 'done'))
      await settle()
      assert.deepEqual(waiting(), {})
      assert.deepEqual(stores.usePendingLinks.getState().lastTried, {})
      stores.useJobsStore.setState({ jobs: {} })
    })

    it('Sync now waits for the setup and the song, then starts by itself once', async () => {
      const ui = () => stores.useUiStore.getState() as unknown as Record<string, unknown>
      const engine = (state: string) => ({ state, device: 'auto', model: null, vram_mb: null, ffmpeg_path: null })
      stores.useProjectStore.setState({ activeProject: { ...project, media: null } })
      responses.download_media_url = () => job('download', 'running')
      responses.get_engine_status = () => engine('idle')
      stores.useJobsStore.setState({ engineStatus: engine('unconfigured'), jobs: {} })

      // Creating a project from a link must not open the AI setup by itself.
      await stores.downloadSong(project.id, 'https://example.com/song', { offerSetup: false })
      assert.equal(ui().engineSetupOpen, false)

      await stores.syncWhenReady()
      assert.equal(ui().engineSetupOpen, true)
      assert.equal(ran('run_auto_sync').length, 0)

      stores.useJobsStore.getState().upsertJob(job('setup', 'running'))
      stores.useJobsStore.getState().upsertJob(job('setup', 'done'))
      await settle()
      assert.equal(ran('download_media_url').length, 1)
      assert.equal(ran('run_auto_sync').length, 0)

      stores.useJobsStore.getState().upsertJob(job('download', 'done'))
      await settle()
      assert.equal(ran('run_auto_sync').length, 1)
      assert.equal(ui().syncWhenReadyId, null)
    })

    it('does not sync by itself after Not now, or after leaving the project', async () => {
      stores.useProjectStore.setState({ activeProject: { ...project, media: null } })
      stores.useJobsStore.setState({ jobs: { 'job-download': job('download', 'running') } })
      stores.useJobsStore.getState().upsertJob(job('download', 'done'))
      await settle()
      assert.equal(ran('run_auto_sync').length, 0)

      stores.useUiStore.setState({ syncWhenReadyId: project.id })
      stores.useProjectStore.setState({ activeProject: null })
      assert.equal((stores.useUiStore.getState() as unknown as Record<string, unknown>).syncWhenReadyId, null)
    })

    it('forgets a waiting link when the user chooses a file instead', () => {
      stores.usePendingLinks.getState().setLink(project.id, 'https://example.com/song')
      stores.useProjectStore.setState({ activeProject: { ...project } })
      assert.deepEqual(stores.usePendingLinks.getState().links, {})
    })

    it('saves unplaced words as unplaced, and makes added lyrics undoable', async () => {
      editor().mutateDoc((d) => ({
        ...d,
        lines: [{ ...d.lines[0], words: [{ text: 'mine', start_ms: 0, _parked: true }] }],
      }))
      await stores.useProjectStore.getState().saveActiveProject('manual')
      assert.match(JSON.stringify(ran('save_project')[0].args), /"_parked":true/)
      assert.equal(editor().doc?.lines[0].words?.[0]._parked, true)

      responses.import_lyrics_text = () => ({ project, doc: makeDoc('added'), has_vocals: false, media_server_port: 41234 })
      assert.equal(await stores.useProjectStore.getState().importLyricsText('txt', 'added'), true)
      assert.equal(editor().doc?.lines[0].text, 'added')
      editor().undo()
      assert.equal(editor().doc?.lines[0].text, 'mine')
    })

    it('separates bracketed background vocals from added lyrics, and saves them that way', async () => {
      // Pasted text comes back from the backend without word times.
      const pasted = makeDoc('one two three (four five)')
      delete pasted.lines[0].words
      responses.import_lyrics_text = () => ({
        project,
        doc: pasted,
        has_vocals: false,
        media_server_port: 41234,
      })
      const savesBefore = ran('save_project').length
      const { importLyricsText } = stores.useProjectStore.getState()
      assert.equal(await importLyricsText('txt', 'one two three (four five)'), true)
      const lines = editor().doc!.lines as Array<{ text: string; role?: string }>
      assert.deepEqual(
        lines.map((l) => [l.role, l.text]),
        [
          [undefined, 'one two three'],
          ['bg', '(four five)'],
        ],
      )
      assert.equal(ran('save_project').length, savesBefore + 1)
      assert.match(JSON.stringify(ran('save_project').at(-1)!.args), /"role":"bg"/)
      assert.equal(editor().dirty, false)
    })

    describe('long songs', () => {
      it('the project that was clicked last wins, however slow the first one is', async () => {
        const open = (stores.useProjectStore.getState() as unknown as { openProject: (id: string) => Promise<void> }).openProject
        const state = () => stores.useProjectStore.getState() as unknown as { activeProject: Project | null; openingId: string | null }
        responses.get_project = async (args) => {
          const id = args.projectId as string
          await new Promise((resolve) => setTimeout(resolve, id === 'long' ? 40 : 5))
          return { project: { ...project, id }, doc: makeDoc(id), has_vocals: false, media_server_port: 41234 }
        }
        const long = open('long')
        assert.equal(state().openingId, 'long')
        const small = open('small')
        await small
        assert.equal(state().activeProject?.id, 'small')
        assert.equal(state().openingId, null)
        editor().mutateDoc((d) => ({ ...d, lines: [{ ...d.lines[0], text: 'edited at once' }] }))
        await long
        assert.equal(state().activeProject?.id, 'small')
        assert.equal(editor().doc?.lines[0].text, 'edited at once')
        assert.equal(editor().dirty, true)
      })

      it('unpacks a long song only for the vocals', async () => {
        stores.soundEngine.loadStems = origLoadStems
        const engine = stores.soundEngine as unknown as {
          loadStems: (mix: string, vocals: string, durationMs: number) => Promise<void>
          setStemMode: (mode: string) => void
        }
        const fetched: string[] = []
        const prevFetch = g.fetch
        g.fetch = async (url: string) => {
          fetched.push(url)
          return new Response(new ArrayBuffer(0))
        }
        try {
          await engine.loadStems('mix', 'vocals', 200_000)
          assert.deepEqual(fetched.splice(0), ['mix', 'vocals'])
          await engine.loadStems('mix', 'vocals', 3_600_000)
          assert.deepEqual(fetched, [])
          engine.setStemMode('vocals')
          assert.deepEqual(fetched.splice(0), ['mix', 'vocals'])
          engine.setStemMode('blend')
          engine.setStemMode('mix')
          assert.deepEqual(fetched, [])
        } finally {
          g.fetch = prevFetch
        }
      })
    })

    describe('guided steps', () => {
      const plain = (text: string, startMs: number) => ({ text, start_ms: startMs, end_ms: startMs + 900, _untimed: true })

      it('goes on by hand at the first word without a time, and Undo rewinds the song', () => {
        const { usePlaybackStore, tapStampWord, startHandTiming } = stores
        usePlaybackStore.getState().setDurationMs(180_000)
        const selection = () => {
          const { selectedLineIdx, selectedWordIdx } = editor() as unknown as Record<string, number | null>
          return [selectedLineIdx, selectedWordIdx]
        }
        editor().loadDoc({ ...makeDoc(''), lines: [plain('one two', 40_000), plain('three four five', 90_000)] }, true)
        stores.beginTimingByHand()
        assert.deepEqual(selection(), [0, 0])
        assert.equal(usePlaybackStore.getState().getClockMs(), 0)

        const taps: Array<[number, number, number]> = [[0, 0, 6000], [0, 1, 6500], [1, 0, 8000]]
        for (const [line, word, ms] of taps) {
          editor().mutateDoc((d) => tapStampWord(startHandTiming(d, line, ms), line, word, ms).doc)
        }
        stores.beginTimingByHand()
        assert.deepEqual(selection(), [1, 1], 'at "four", not at a line after it')
        assert.equal(usePlaybackStore.getState().getClockMs(), 5000)

        ;(editor() as unknown as { selectLine: (l: number, w: number) => void }).selectLine(1, 1)
        editor().mutateDoc((d) => tapStampWord(d, 1, 1, 20_000).doc)
        stores.undoTap()
        assert.equal(editor().doc?.lines[1].words?.[1]._parked, true)
        assert.equal(usePlaybackStore.getState().getClockMs(), 18_000)
      })

      it('plays one part of the song and forgets where to stop when the user takes over', () => {
        const playback = () => stores.usePlaybackStore.getState()
        playback().setDurationMs(180_000)
        playback().playSpan(5000, 6000)
        assert.deepEqual([playback().getClockMs(), playback().isPlaying, playback().stopAtMs], [5000, true, 6000])
        playback().seekTo(9000)
        assert.equal(playback().stopAtMs, null)
        playback().playSpan(5000, 5010)
        assert.equal(playback().stopAtMs, 5080, 'long enough to hear')
        playback().setIsPlaying(false)
        assert.equal(playback().stopAtMs, null)
      })

      it('saves whether the lyrics are timed, also after Undo brought the times back', async () => {
        const synced = () => (ran('save_project').at(-1)!.args.params as { synced: boolean }).synced
        const untimed = { ...project, synced: false }
        stores.useProjectStore.setState({ activeProject: untimed })
        responses.import_lyrics_text = () => ({
          project: untimed,
          doc: { ...makeDoc(''), lines: [plain('other words', 1000)] },
          has_vocals: false,
          media_server_port: 41234,
        })
        await stores.useProjectStore.getState().importLyricsText('txt', 'other words')
        stores.useProjectStore.getState().updateMeta({ title: 'x' })
        await stores.useProjectStore.getState().saveActiveProject('manual')
        assert.equal(synced(), false)
        editor().undo()
        editor().undo()
        await stores.useProjectStore.getState().saveActiveProject('manual')
        assert.equal(synced(), true)
        assert.equal(stores.useProjectStore.getState().activeProject?.synced, true)
      })
    })

    describe('never lose work', () => {
      const ui = () => stores.useUiStore.getState() as unknown as Record<string, unknown>
      const store = () => stores.useProjectStore.getState()
      const type = (text: string) =>
        editor().mutateDoc((d) => ({ ...d, lines: [{ ...d.lines[0], text }] }), { label: 'Edit' })
      const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
      const savedTexts = () =>
        ran('save_project').map(
          (c) => (c.args.params as { doc: LyricsDoc }).doc.lines[0].text,
        )
      const failSaving = () => {
        responses.save_project = () => {
          throw new Error('disk full')
        }
      }

      beforeEach(() => {
        stores.useUiStore.setState({ view: 'workspace', leaveBlocked: null, newProjectOpen: false })
        g.requestAnimationFrame = (fn: () => void) => setTimeout(fn, 0)
        Object.assign((g.window as Record<string, Record<string, unknown>>).__TAURI_INTERNALS__, {
          metadata: { currentWindow: { label: 'main' } },
        })
      })

      it('keeps the project open when the last changes cannot be saved', async () => {
        for (const target of ['home', 'new-project', 'exit']) {
          type(`edited for ${target}`)
          failSaving()
          await stores.leaveProject(target)
          assert.equal(ui().leaveBlocked, target)
          assert.equal(store().activeProject?.id, project.id)
          assert.equal(editor().doc?.lines[0].text, `edited for ${target}`)
          assert.equal(store().saveLabel, 'Not saved')
        }
        assert.equal(ui().newProjectOpen, false)
        assert.equal(ran('plugin:window|close').length, 0)

        responses.save_project = () => project
        await stores.leaveProject('home')
        assert.equal(savedTexts().at(-1), 'edited for exit')
        assert.equal(ui().leaveBlocked, null)
        assert.equal(store().activeProject, null)
      })

      it('leaves without saving only when the user says so', async () => {
        type('edited')
        failSaving()
        await stores.leaveProject('new-project')
        await stores.leaveWithoutSaving('new-project')
        assert.equal(store().activeProject, null)
        assert.equal(ui().newProjectOpen, true)
      })

      it('saves by itself soon after a change, also what is typed while it saves', async () => {
        const stop = stores.installAutosave()
        try {
          responses.save_project = async () => {
            await wait(100)
            return project
          }
          type('first')
          await wait(1550)
          type('second')
          store().updateMeta({ title: 'New title' })
          await wait(150)
          assert.deepEqual(savedTexts(), ['first'])
          assert.equal(store().activeProject?.meta.title, 'New title', 'typed while saving')
          assert.equal(editor().dirty, true)
          await wait(1600)
          assert.deepEqual(savedTexts(), ['first', 'second'])
          assert.equal(editor().dirty, false)

          // A drag is saved when it is done, not in the middle.
          type('third')
          editor().beginTransaction('Move')
          editor().previewTransaction((d) => ({ ...d, lines: [{ ...d.lines[0], start_ms: 5 }] }))
          await wait(1600)
          assert.equal(savedTexts().length, 2)
        } finally {
          editor().cancelTransaction()
          stop()
        }
      })

      it('runs one save at a time', async () => {
        let running = 0
        let most = 0
        responses.save_project = async () => {
          most = Math.max(most, ++running)
          await wait(10)
          running--
          return project
        }
        type('one')
        const first = store().saveActiveProject('autosave')
        type('two')
        const results = await Promise.all([first, store().saveActiveProject('switch'), store().saveActiveProject('exit')])
        assert.deepEqual(results, [true, true, true])
        assert.equal(most, 1)
        assert.deepEqual(savedTexts(), ['one', 'two'])
        assert.equal(editor().dirty, false)
      })

      it('a cancelled drag stays cancelled, and Undo during a drag takes back only the drag', () => {
        type('kept')
        const move = (ms: number) =>
          editor().previewTransaction((d) => ({ ...d, lines: [{ ...d.lines[0], start_ms: ms }] }))
        editor().beginTransaction('Move line')
        move(700)
        editor().cancelTransaction()
        move(900)
        editor().commitTransaction()
        assert.equal(editor().doc?.lines[0].start_ms, 0)

        editor().beginTransaction('Move line')
        move(700)
        editor().undo()
        assert.equal(editor().doc?.lines[0].start_ms, 0)
        assert.equal(editor().doc?.lines[0].text, 'kept')
        assert.equal(editor().undoStack.length, 1)
      })

      it('saves what is on screen before an older version comes back, and Undo returns to it', async () => {
        responses.restore_save_snapshot = () => ({ project, doc: makeDoc('old version'), has_vocals: false, media_server_port: 41234 })
        type('unsaved edit')
        failSaving()
        assert.equal(await store().restoreSaveSnapshot('abc'), false)
        assert.equal(ran('restore_save_snapshot').length, 0)
        assert.equal(editor().doc?.lines[0].text, 'unsaved edit')

        responses.save_project = () => project
        assert.equal(await store().restoreSaveSnapshot('abc'), true)
        assert.equal(savedTexts().at(-1), 'unsaved edit')
        assert.equal(editor().doc?.lines[0].text, 'old version')
        assert.equal(loads, 0, 'the song must keep playing')
        editor().undo()
        assert.equal(editor().doc?.lines[0].text, 'unsaved edit')
      })

      it('starts a cut-off download again once, unless the song is already there', async () => {
        const engine = () => ({ state: 'idle', device: 'auto', model: null, vram_mb: null, ffmpeg_path: null })
        const links = stores.usePendingLinks.getState()
        links.setLink('cut-off', 'https://example.com/a')
        links.setLink('finished', 'https://example.com/b')
        stores.useProjectStore.setState({ activeProject: null, projects: [{ id: 'finished', has_media: true }] })
        responses.list_jobs = () => []
        responses.download_media_url = (args) => ({ ...job('download', 'running'), project_id: args.projectId })
        stores.useJobsStore.setState({ engineStatus: engine() })
        stores.useJobsStore.setState({ engineStatus: engine() })
        await settle()
        assert.deepEqual(ran('download_media_url').map((c) => c.args.projectId), ['cut-off'])
        assert.deepEqual(Object.keys(stores.usePendingLinks.getState().links), ['cut-off'])

        // The backend may still find that the setup is missing. The link then waits, it does not spin.
        stores.useJobsStore.setState({ jobs: {} })
        responses.download_media_url = () => {
          throw new Error('AI isn\'t set up yet. Click "Set up AI" first.')
        }
        stores.useJobsStore.setState({ engineStatus: engine() })
        await settle()
        assert.equal(ran('download_media_url').length, 2)
        assert.deepEqual(Object.keys(stores.usePendingLinks.getState().links), ['cut-off'])

        await store().deleteProject('cut-off')
        assert.deepEqual(stores.usePendingLinks.getState().links, {})
        assert.deepEqual(stores.usePendingLinks.getState().lastTried, {})
      })
    })
  })
})
