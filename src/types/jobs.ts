export interface LrclibTrack {
  id: number
  trackName: string
  artistName: string
  albumName?: string | null
  duration?: number | null
  instrumental: boolean
  plainLyrics?: string | null
  syncedLyrics?: string | null
}

export type JobStatus = 'running' | 'done' | 'error' | 'cancelled'

export interface JobInfo {
  id: string
  kind: string
  project_id: string
  status: JobStatus
  step: string
  progress: number
  elapsed_sec: number
  log: string[]
  error?: string | null
  result?: Record<string, unknown> | null
}

export type EngineState = 'idle' | 'loading' | 'warm' | 'busy' | 'unconfigured' | 'error'

export interface EngineStatus {
  state: EngineState
  device: string
  model?: string | null
  vram_mb?: number | null
  nvenc_available: boolean
  ffmpeg_path?: string | null
}

export interface PeaksMeta {
  rate: number
  count: number
  url: string
}
