import { invoke } from '@tauri-apps/api/core'
import type {
  ExportFormat,
  ImportLyricsKind,
  KaraokeStyle,
  LyricsDoc,
} from '@/types/lyrics'
import type {
  AppSettings,
  ExtractedTags,
  LegacyProjectInfo,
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

export const tauriApi = {
  // Settings & server info
  getSettings: () => invoke<AppSettings>('get_settings'),
  saveSettings: (settings: AppSettings) => invoke<AppSettings>('save_settings', { settings }),
  getMediaServerPort: () => invoke<number>('get_media_server_port'),
  getEngineStatus: () => invoke<EngineStatus>('get_engine_status'),

  // Projects CRUD
  listProjects: () => invoke<ProjectSummary[]>('list_projects'),
  getProject: (projectId: string) => invoke<ProjectBundle>('get_project', { projectId }),
  createProject: (params: {
    name: string
    meta: Partial<SongMeta>
    mediaPath?: string | null
    mediaMode?: MediaMode | null
  }) => invoke<ProjectBundle>('create_project', { params }),
  saveProject: (params: {
    projectId: string
    doc?: LyricsDoc | null
    meta?: SongMeta | null
    sequence?: SequenceConfig | null
    karaokeStyle?: KaraokeStyle | null
    synced?: boolean | null
    reason?: SaveReason | null
  }) => invoke<Project>('save_project', { params }),
  renameProject: (projectId: string, name: string) =>
    invoke<Project>('rename_project', { projectId, name }),
  deleteProject: (projectId: string) => invoke<void>('delete_project', { projectId }),

  // Save history & snapshots
  getSaveHistory: (projectId: string) =>
    invoke<SaveHistoryEntry[]>('get_save_history', { projectId }),
  restoreSaveSnapshot: (projectId: string, hash: string) =>
    invoke<ProjectBundle>('restore_save_snapshot', { projectId, hash }),

  // Media, tags, waveforms
  extractMediaTags: (path: string) => invoke<ExtractedTags>('extract_media_tags', { path }),
  attachMedia: (projectId: string, path: string, mode: MediaMode) =>
    invoke<Project>('attach_media', { projectId, path, mode }),
  relinkMedia: (projectId: string, newPath: string) =>
    invoke<Project>('relink_media', { projectId, newPath }),
  generatePeaks: (projectId: string, src: 'audio' | 'vocals') =>
    invoke<PeaksMeta>('generate_peaks', { projectId, src }),

  // Legacy LyricSyncer / LRCLIB SYNC migration
  scanLegacyProjects: (dirPath?: string | null) =>
    invoke<LegacyProjectInfo[]>('scan_legacy_projects', { dirPath: dirPath ?? null }),
  importLegacyProject: (sourceDir: string, mediaMode?: MediaMode | null) =>
    invoke<ProjectBundle>('import_legacy_project', {
      sourceDir,
      mediaMode: mediaMode ?? 'linked',
    }),

  // Lyrics import / export, video render & LRCLIB.net
  importLyricsText: (projectId: string, kind: ImportLyricsKind, text: string) =>
    invoke<ProjectBundle>('import_lyrics_text', { projectId, kind, text }),
  exportLyricsText: (projectId: string, format: ExportFormat, savePath?: string | null) =>
    invoke<string>('export_lyrics_text', {
      projectId,
      format,
      savePath: savePath ?? null,
    }),
  exportKaraokeVideo: (params: {
    projectId: string
    height?: number | null
    useNvenc?: boolean | null
    outputPath?: string | null
  }) => invoke<JobInfo>('export_karaoke_video', { params }),
  searchLrclib: (params: {
    query?: string | null
    trackName?: string | null
    artistName?: string | null
  }) => invoke<LrclibTrack[]>('search_lrclib', { params }),

  // Warm AI Worker, Engine Setup & URL Download
  detectPythonEnvs: () => invoke<string[]>('detect_python_envs'),
  inspectEngineEnv: (pythonPath?: string | null) =>
    invoke<PythonEnvReport>('inspect_engine_env', { pythonPath: pythonPath ?? null }),
  installWorkerPackages: (pythonPath: string, packages: string[]) =>
    invoke<JobInfo>('install_worker_packages', { pythonPath, packages }),
  setupManagedEngine: (useCuda: boolean) =>
    invoke<JobInfo>('setup_managed_engine', { useCuda }),
  freeVram: () => invoke<EngineStatus>('free_vram'),
  separateVocalsOnly: (projectId: string, device?: string | null) =>
    invoke<JobInfo>('separate_vocals_only', { projectId, device: device ?? null }),
  runAutoSync: (params: {
    projectId: string
    model?: string | null
    language?: string | null
    device?: string | null
  }) => invoke<JobInfo>('run_auto_sync', { params }),
  runResyncRange: (params: {
    projectId: string
    firstLine: number
    lastLine: number
    padMs?: number | null
    model?: string | null
    language?: string | null
    device?: string | null
  }) => invoke<JobInfo>('run_resync_range', { params }),
  downloadMediaUrl: (projectId: string, url: string) =>
    invoke<JobInfo>('download_media_url', { projectId, url }),

  // Jobs
  listJobs: () => invoke<JobInfo[]>('list_jobs'),
  getJob: (jobId: string) => invoke<JobInfo>('get_job', { jobId }),
  cancelJob: (jobId: string) => invoke<void>('cancel_job', { jobId }),
}

export function mediaUrl(port: number, projectId: string, kind: 'media' | 'vocals' | 'cover'): string {
  return `http://127.0.0.1:${port}/projects/${encodeURIComponent(projectId)}/${kind}`
}

export function peaksUrl(port: number, projectId: string, src: 'audio' | 'vocals'): string {
  return `http://127.0.0.1:${port}/projects/${encodeURIComponent(projectId)}/peaks?src=${src}`
}
