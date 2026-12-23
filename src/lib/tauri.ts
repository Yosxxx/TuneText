import { invoke } from '@tauri-apps/api/core'
import { logAction, logError } from '@/lib/logger'
import type {
  ExportFormat,
  ImportLyricsKind,
  KaraokeStyle,
  LyricsDoc,
} from '@/types/lyrics'
import type {
  AppSettings,
  ExtractedTags,
  MediaMode,
  Project,
  ProjectBundle,
  ProjectSummary,
  SaveHistoryEntry,
  SaveReason,
  SequenceConfig,
  SongMeta,
} from '@/types/project'
import type {
  EngineStatus,
  JobInfo,
  LrclibTrack,
  PeaksMeta,
  PythonEnvReport,
} from '@/types/jobs'

export function isTauriRuntime(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window
}

async function tracedInvoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now())
  const start = now()
  logAction('ipc', `${cmd}:start`)
  try {
    const res = args !== undefined ? await invoke<T>(cmd, args) : await invoke<T>(cmd)
    const elapsedMs = Math.max(0, Math.round(now() - start))
    logAction('ipc', `${cmd}:ok`, { elapsedMs })
    return res
  } catch (err) {
    const elapsedMs = Math.max(0, Math.round(now() - start))
    logError('ipc', `${cmd}:error`, err, { elapsedMs })
    throw err
  }
}

export const tauriApi = {
  // Settings & server info
  getSettings: () => tracedInvoke<AppSettings>('get_settings'),
  saveSettings: (settings: AppSettings) =>
    tracedInvoke<AppSettings>('save_settings', { settings }),
  getMediaServerPort: () => tracedInvoke<number>('get_media_server_port'),
  getEngineStatus: () => tracedInvoke<EngineStatus>('get_engine_status'),

  // Projects CRUD
  listProjects: () => tracedInvoke<ProjectSummary[]>('list_projects'),
  getProject: (projectId: string) =>
    tracedInvoke<ProjectBundle>('get_project', { projectId }),
  createProject: (params: {
    name: string
    meta: Partial<SongMeta>
    mediaPath?: string | null
    mediaMode?: MediaMode | null
  }) => tracedInvoke<ProjectBundle>('create_project', { params }),
  saveProject: (params: {
    projectId: string
    doc?: LyricsDoc | null
    meta?: SongMeta | null
    sequence?: SequenceConfig | null
    karaokeStyle?: KaraokeStyle | null
    synced?: boolean | null
    reason?: SaveReason | null
  }) => tracedInvoke<Project>('save_project', { params }),
  renameProject: (projectId: string, name: string) =>
    tracedInvoke<Project>('rename_project', { projectId, name }),
  deleteProject: (projectId: string) =>
    tracedInvoke<void>('delete_project', { projectId }),

  // Save history & snapshots
  getSaveHistory: (projectId: string) =>
    tracedInvoke<SaveHistoryEntry[]>('get_save_history', { projectId }),
  restoreSaveSnapshot: (projectId: string, hash: string) =>
    tracedInvoke<ProjectBundle>('restore_save_snapshot', { projectId, hash }),

  // Media, tags, waveforms
  extractMediaTags: (path: string) =>
    tracedInvoke<ExtractedTags>('extract_media_tags', { path }),
  attachMedia: (projectId: string, path: string, mode: MediaMode) =>
    tracedInvoke<Project>('attach_media', { projectId, path, mode }),
  relinkMedia: (projectId: string, newPath: string) =>
    tracedInvoke<Project>('relink_media', { projectId, newPath }),
  generatePeaks: (projectId: string, src: 'audio' | 'vocals') =>
    tracedInvoke<PeaksMeta>('generate_peaks', { projectId, src }),

  // Lyrics import / export, video render & LRCLIB.net
  importLyricsText: (projectId: string, kind: ImportLyricsKind, text: string) =>
    tracedInvoke<ProjectBundle>('import_lyrics_text', { projectId, kind, text }),
  exportLyricsText: (projectId: string, format: ExportFormat, savePath?: string | null) =>
    tracedInvoke<string>('export_lyrics_text', {
      projectId,
      format,
      savePath: savePath ?? null,
    }),
  exportKaraokeVideo: (params: {
    projectId: string
    height?: number | null
    useNvenc?: boolean | null
    outputPath?: string | null
  }) => tracedInvoke<JobInfo>('export_karaoke_video', { params }),
  searchLrclib: (params: {
    query?: string | null
    trackName?: string | null
    artistName?: string | null
  }) => tracedInvoke<LrclibTrack[]>('search_lrclib', { params }),

  // Warm AI Worker, Engine Setup & URL Download
  detectPythonEnvs: () => tracedInvoke<string[]>('detect_python_envs'),
  inspectEngineEnv: (pythonPath?: string | null) =>
    tracedInvoke<PythonEnvReport>('inspect_engine_env', { pythonPath: pythonPath ?? null }),
  installWorkerPackages: (pythonPath: string, packages: string[]) =>
    tracedInvoke<JobInfo>('install_worker_packages', { pythonPath, packages }),
  setupManagedEngine: (useCuda: boolean) =>
    tracedInvoke<JobInfo>('setup_managed_engine', { useCuda }),
  freeVram: () => tracedInvoke<EngineStatus>('free_vram'),
  separateVocalsOnly: (projectId: string, device?: string | null) =>
    tracedInvoke<JobInfo>('separate_vocals_only', { projectId, device: device ?? null }),
  runAutoSync: (params: {
    projectId: string
    model?: string | null
    language?: string | null
    device?: string | null
  }) => tracedInvoke<JobInfo>('run_auto_sync', { params }),
  runResyncRange: (params: {
    projectId: string
    firstLine: number
    lastLine: number
    padMs?: number | null
    model?: string | null
    language?: string | null
    device?: string | null
  }) => tracedInvoke<JobInfo>('run_resync_range', { params }),
  downloadMediaUrl: (projectId: string, url: string) =>
    tracedInvoke<JobInfo>('download_media_url', { projectId, url }),

  // Jobs
  listJobs: () => tracedInvoke<JobInfo[]>('list_jobs'),
  getJob: (jobId: string) => tracedInvoke<JobInfo>('get_job', { jobId }),
  cancelJob: (jobId: string) => tracedInvoke<void>('cancel_job', { jobId }),
}

export function mediaUrl(port: number, projectId: string, kind: 'media' | 'vocals' | 'cover'): string {
  return `http://127.0.0.1:${port}/projects/${encodeURIComponent(projectId)}/${kind}`
}

export function peaksUrl(port: number, projectId: string, src: 'audio' | 'vocals'): string {
  return `http://127.0.0.1:${port}/projects/${encodeURIComponent(projectId)}/peaks?src=${src}`
}
