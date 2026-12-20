import { create } from 'zustand'
import { listen, type UnlistenFn } from '@tauri-apps/api/event'
import type { EngineStatus, JobInfo } from '@/types/jobs'
import { isTauriRuntime, tauriApi } from '@/lib/tauri'

export interface JobsStoreState {
  engineStatus: EngineStatus
  jobs: Record<string, JobInfo>
  initListeners: () => Promise<() => void>
  refreshJobs: () => Promise<void>
  cancelJob: (jobId: string) => Promise<void>
  setEngineStatus: (status: EngineStatus) => void
}

const DEFAULT_ENGINE_STATUS: EngineStatus = {
  state: 'idle',
  device: 'CUDA',
  model: 'large-v3-turbo',
  vram_mb: null,
  nvenc_available: true,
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
        set((s) => ({
          jobs: {
            ...s.jobs,
            [job.id]: job,
          },
        }))
      })
      unlisteners.push(unlistenJob)

      const unlistenEngine = await listen<EngineStatus>('engine://status', (event) => {
        if (event.payload) {
          set({ engineStatus: event.payload })
        }
      })
      unlisteners.push(unlistenEngine)
    } catch {
      // Safely ignore listener registration errors outside Tauri WebView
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
      const next: Record<string, JobInfo> = {}
      for (const job of list) {
        next[job.id] = job
      }
      set({ jobs: next })
    } catch {
      // Ignore job refresh failure during startup/teardown
    }
  },

  cancelJob: async (jobId) => {
    if (!isTauriRuntime()) return
    try {
      await tauriApi.cancelJob(jobId)
    } catch {
      // Ignore cancellation failure if job already completed
    }
  },

  setEngineStatus: (engineStatus) => set({ engineStatus }),
}))
