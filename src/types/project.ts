import type { LyricsDoc } from './lyrics'

export type MediaKind = 'video' | 'audio'
export type MediaMode = 'linked' | 'copied'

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

export interface Project {
  id: string
  name: string
  created: number
  modified: number
  synced: boolean
  media?: MediaInfo | null
  meta: SongMeta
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
  /** The song is in the project folder, so deleting the project deletes it too. */
  media_copied?: boolean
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
  /** What had to be repaired while opening the project. */
  recovered?: Array<'details' | 'lyrics' | 'lyrics-lost'>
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

export interface AppSettings {
  workspace_dir: string
  default_media_mode: MediaMode
  latency_ms: number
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
