import { create } from 'zustand'
import { listen, type UnlistenFn } from '@tauri-apps/api/event'
import type { EngineStatus, JobInfo } from '@/types/jobs'
import { isTauriRuntime, tauriApi } from '@/lib/tauri'
import { explainError, type ErrorContext } from '@/lib/errors'
import { logAction, logError } from '@/lib/logger'

export interface JobsStoreState {
  engineStatus: EngineStatus
  jobs: Record<string, JobInfo>
  initListeners: () => Promise<() => void>
  refreshJobs: () => Promise<void>
  upsertJob: (job: JobInfo) => void
  removeJob: (jobId: string) => void
  cancelJob: (jobId: string) => Promise<void>
  setEngineStatus: (status: EngineStatus) => void
}

const JOB_CONTEXT: Record<string, ErrorContext> = { setup: 'setup', download: 'download' }

/** The log keeps the original error, everything on screen gets a plain sentence. */
function withPlainError(job: JobInfo): JobInfo {
  if (!job.error) return job
  return { ...job, error: explainError(job.error, JOB_CONTEXT[job.kind] ?? 'ai') }
}

function logJobTransition(prev: JobInfo | undefined, next: JobInfo): void {
  if (!prev) {
    if (next.status === 'error') {
      logError('jobs', 'job:error', next.error ?? 'Job failed', {
        id: next.id,
        kind: next.kind,
        project_id: next.project_id,
        step: next.step,
      })
    } else {
      logAction('jobs', 'job:created', {
        id: next.id,
        kind: next.kind,
        project_id: next.project_id,
        status: next.status,
        step: next.step,
        progress: Math.round(Math.max(0, Math.min(1, next.progress)) * 100),
      })
    }
    return
  }

  if (prev.status !== next.status) {
    if (next.status === 'done') {
      logAction('jobs', 'job:done', {
        id: next.id,
        kind: next.kind,
        project_id: next.project_id,
        elapsed_sec: next.elapsed_sec,
      })
    } else if (next.status === 'cancelled') {
      logAction('jobs', 'job:cancelled', {
        id: next.id,
        kind: next.kind,
        project_id: next.project_id,
        elapsed_sec: next.elapsed_sec,
      })
    } else if (next.status === 'error') {
      logError('jobs', 'job:error', next.error ?? 'Job failed', {
        id: next.id,
        kind: next.kind,
        project_id: next.project_id,
        step: next.step,
        elapsed_sec: next.elapsed_sec,
      })
    } else {
      logAction('jobs', 'job:running', {
        id: next.id,
        kind: next.kind,
        project_id: next.project_id,
        step: next.step,
        progress: Math.round(Math.max(0, Math.min(1, next.progress)) * 100),
      })
    }
    return
  }

  if (prev.step !== next.step) {
    logAction('jobs', 'job:step', {
      id: next.id,
      kind: next.kind,
      project_id: next.project_id,
      step: next.step,
      progress: Math.round(Math.max(0, Math.min(1, next.progress)) * 100),
    })
  }
}

const DEFAULT_ENGINE_STATUS: EngineStatus = {
  state: 'idle',
  device: 'auto',
  model: null,
  vram_mb: null,
  ffmpeg_path: null,
}

export const useJobsStore = create<JobsStoreState>((set, get) => ({
  engineStatus: DEFAULT_ENGINE_STATUS,
  jobs: {},

  initListeners: async () => {
    if (!isTauriRuntime()) {
      return () => {}
    }

    const unlisteners: UnlistenFn[] = []

    try {
      const unlistenJob = await listen<JobInfo>('job://update', (event) => {
        const job = event.payload
        if (!job?.id) return
        get().upsertJob(job)
      })
      unlisteners.push(unlistenJob)

      const unlistenEngine = await listen<EngineStatus>('engine://status', (event) => {
        if (event.payload) {
          get().setEngineStatus(event.payload)
        }
      })
      unlisteners.push(unlistenEngine)
    } catch (err) {
      // Safely ignore listener registration errors outside Tauri WebView
      logError('jobs', 'initListeners:error', err)
    }

    void get().refreshJobs()

    return () => {
      for (const unlisten of unlisteners) {
        try {
          unlisten()
        } catch {
          // ignore
        }
      }
    }
  },

  refreshJobs: async () => {
    if (!isTauriRuntime()) return
    try {
      const list = await tauriApi.listJobs()
      const prevJobs = get().jobs
      const next: Record<string, JobInfo> = {}
      for (const job of list) {
        if (!job?.id) continue
        logJobTransition(prevJobs[job.id], job)
        next[job.id] = withPlainError(job)
      }
      set({ jobs: next })
    } catch (err) {
      logError('jobs', 'refreshJobs:error', err)
    }
  },

  upsertJob: (job) => {
    if (!job?.id) return
    const prev = get().jobs[job.id]
    logJobTransition(prev, job)
    set((s) => ({
      jobs: {
        ...s.jobs,
        [job.id]: withPlainError(job),
      },
    }))
  },

  removeJob: (jobId) => {
    const existing = get().jobs[jobId]
    if (!existing) return
    logAction('jobs', 'job:removed', { id: jobId, kind: existing.kind, status: existing.status })
    set((s) => {
      const { [jobId]: _removed, ...rest } = s.jobs
      return { jobs: rest }
    })
  },

  cancelJob: async (jobId) => {
    logAction('jobs', 'cancelJob', { jobId })
    if (!isTauriRuntime()) return
    try {
      await tauriApi.cancelJob(jobId)
    } catch (err) {
      logError('jobs', 'cancelJob:error', err, { jobId })
    }
  },

  setEngineStatus: (engineStatus) => {
    const prev = get().engineStatus
    if (
      prev.state !== engineStatus.state ||
      prev.device !== engineStatus.device ||
      prev.model !== engineStatus.model
    ) {
      logAction('jobs', 'engine:status', {
        state: engineStatus.state,
        device: engineStatus.device,
        model: engineStatus.model ?? null,
      })
    }
    set({ engineStatus })
  },
}))
