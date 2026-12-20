export type LineRole = 'bg'

export interface Word {
  text: string
  start_ms: number
  end_ms?: number | null
  _parked?: boolean
}

export interface Line {
  text: string
  start_ms: number
  end_ms: number
  role?: LineRole | null
  words?: Word[]
}

export interface LyricsMetadata {
  title: string
  artist: string
  album: string
  duration_ms: number
  instrumental: boolean
  language: string
}

export interface LyricsDoc {
  version: string
  metadata: LyricsMetadata
  lines: Line[]
}

export type KaraokeSweep = 'k' | 'kf'
export type KaraokePosition = 'bottom' | 'center' | 'top'

export interface KaraokeStyle {
  sweep: KaraokeSweep
  font_family: string
  font_scale: number
  active_color: string
  base_color: string
  outline_color: string
  outline_px: number
  shadow_px: number
  position: KaraokePosition
  margin_v_pct: number
  show_next_line: boolean
}

export const DEFAULT_KARAOKE_STYLE: KaraokeStyle = {
  sweep: 'kf',
  font_family: 'Inter',
  font_scale: 1.0,
  active_color: '#FACC15',
  base_color: '#FFFFFF',
  outline_color: '#000000',
  outline_px: 3,
  shadow_px: 1,
  position: 'bottom',
  margin_v_pct: 7,
  show_next_line: false,
}

export type ExportFormat =
  | 'yaml'
  | 'yaml_strict'
  | 'lrc'
  | 'elrc'
  | 'ass'
  | 'srt'
  | 'vtt'
  | 'txt'

export type ImportLyricsKind = 'yaml' | 'lrc' | 'txt'
