import { after, before, beforeEach, describe, it } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { DEFAULT_KARAOKE_STYLE, type LyricsDoc } from '../../types/lyrics.ts'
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
    }
    setState: (partial: Record<string, unknown>) => void
  }
  useUiStore: {
    getState: () => { relinkMediaOpen: boolean }
    setState: (partial: Record<string, unknown>) => void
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
    sequence: {
      preset: '16:9',
      width: 1920,
      height: 1080,
      fit: 'contain',
      audio_bg_style: 'blurred-art',
    },
    karaoke_style: { ...DEFAULT_KARAOKE_STYLE },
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
      import { soundEngine } from '@/engine/audio/soundEngine'
      import { clearAppLogs, getAppLogs } from '@/lib/logger'

      export {
        useJobsStore,
        useProjectStore,
        useUiStore,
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
})
