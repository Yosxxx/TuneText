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

/**
 * ASS sweep mode stored in `project.json`:
 * - `'k'`  -> Highlight by Word (entire active word highlighted for `[start_ms, end_ms)`)
 * - `'kf'` -> Karaoke Mode (progressive sweep fill across `[start_ms, end_ms]`)
 */
export type KaraokeSweep = 'k' | 'kf'
export type KaraokePosition = 'bottom' | 'center' | 'top'

/** Wire-compatible karaoke & lyric preview configuration stored in `project.json`. */
export interface KaraokeStyle {
  /** `'k'` (Highlight by Word) or `'kf'` (Karaoke Mode). */
  sweep: KaraokeSweep
  font_family: string
  font_scale: number
  active_color: string
  /** Base/unhighlighted lyric text color (defaults to white `#FFFFFF`). */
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
  outline_px: 0,
  shadow_px: 2,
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
