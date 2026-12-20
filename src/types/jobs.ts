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

export interface PythonEnvReport {
  python_path: string
  exists: boolean
  python_version?: string | null
  torch_version?: string | null
  cuda_available: boolean
  gpu_name?: string | null
  vram_total_mb?: number | null
  has_demucs: boolean
  has_stable_ts: boolean
  has_faster_whisper: boolean
  has_yt_dlp: boolean
  error?: string | null
}

export interface VideoExportResult {
  file_path: string
  file_name: string
  size_bytes: number
  encoder: string
  width: number
  height: number
}
