import type { KaraokeStyle, LyricsDoc } from './lyrics'

export type MediaKind = 'video' | 'audio'
export type MediaMode = 'linked' | 'copied'
export type AudioBgStyle = 'blurred-art' | 'dark-card' | 'solid'
export type SequencePreset = 'match' | '16:9' | '9:16' | '1:1' | '4:5' | 'custom'
export type SequenceFit = 'contain' | 'cover'

export interface MediaInfo {
  kind: MediaKind
  mode: MediaMode
  path: string
  file_size: number
  file_mtime_ms?: number | null
  duration_ms: number
  width?: number | null
  height?: number | null
  fps?: number | null
  cover_art?: string | null
  custom_bg?: string | null
  missing?: boolean
}

export interface SongMeta {
  title: string
  artist: string
  album: string
  language: string
}

export interface SequenceConfig {
  preset: SequencePreset
  width?: number | null
  height?: number | null
  fit: SequenceFit
  audio_bg_style: AudioBgStyle
}

export interface Project {
  id: string
  name: string
  created: number
  modified: number
  synced: boolean
  media?: MediaInfo | null
  meta: SongMeta
  sequence: SequenceConfig
  karaoke_style: KaraokeStyle
}

export interface ProjectSummary {
  id: string
  name: string
  title: string
  artist: string
  album: string
  modified: number
  created: number
  has_media: boolean
  media_kind?: MediaKind | null
  media_missing: boolean
  has_lyrics: boolean
  synced: boolean
  duration_ms: number
  cover_art_url?: string | null
}

export interface ProjectBundle {
  project: Project
  doc: LyricsDoc | null
  has_vocals: boolean
  media_server_port: number
}

export type SaveReason =
  | 'manual'
  | 'autosave'
  | 'exit'
  | 'leave-tab'
  | 'switch'
  | 'before-action'
  | 'restore'

export interface SaveHistoryEntry {
  time: number
  reason: string
  lines: number
  words: number
  hash?: string | null
}

export type AutosaveMode = 'off' | 'change' | number

export interface AppSettings {
  workspace_dir: string
  default_media_mode: MediaMode
  python_env_mode: 'linked' | 'managed'
  linked_python_path: string
  latency_ms: number
  autosave_mode: AutosaveMode
  prefer_nvenc: boolean
  vram_idle_unload_sec: number
}

export interface ExtractedTags {
  title?: string | null
  artist?: string | null
  album?: string | null
  duration_ms: number
  has_cover_art: boolean
  width?: number | null
  height?: number | null
  fps?: number | null
  kind: MediaKind
}

export interface LegacyProjectInfo {
  id: string
  name: string
  path: string
  title: string
  artist: string
  has_video: boolean
  has_lyrics: boolean
  has_vocals: boolean
  synced: boolean
  duration_ms: number
}
