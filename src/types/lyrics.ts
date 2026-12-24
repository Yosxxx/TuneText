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
  /** Background part written on the same line as the main line before or after it. */
  _shares_line?: 'previous' | 'next' | null
  /** The line times are only spread over the song: nobody has timed this line yet. */
  _untimed?: boolean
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

export type ExportFormat = 'yaml' | 'lrclib' | 'txt' | 'md'

export type ImportLyricsKind = 'yaml' | 'lrc' | 'txt'
