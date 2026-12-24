/** Format milliseconds as tabular studio timecode: "01:23.456" */
export function fmtTimeMs(ms: number): string {
  const safe = Math.max(0, Math.round(Number.isFinite(ms) ? ms : 0))
  const totalSec = Math.floor(safe / 1000)
  const mins = Math.floor(totalSec / 60)
  const secs = totalSec % 60
  const remMs = safe % 1000
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${String(remMs).padStart(3, '0')}`
}

/** Read a time the user typed: "28.5" (seconds), "0:28.5" or "00:28.500". Null when it is none. */
export function parseTimeMs(text: string): number | null {
  const match = /^(?:(?:(\d+):)?(\d+):)?(\d+(?:\.\d*)?|\.\d+)$/.exec(
    text.trim().replace(',', '.').replace(/\s*s$/i, ''),
  )
  if (!match) return null
  const [, hours, minutes, seconds] = match
  if (minutes !== undefined && Number(seconds) >= 60) return null
  if (hours !== undefined && Number(minutes) >= 60) return null
  return Math.round((Number(hours ?? 0) * 3600 + Number(minutes ?? 0) * 60 + Number(seconds)) * 1000)
}

/** Format a short length as seconds: "0.42 s" */
export function fmtSeconds(ms: number): string {
  return `${Number((ms / 1000).toFixed(3))} s`
}

/** Format milliseconds as compact duration: "3:34" or "1:04:12" */
export function fmtDurationShort(ms: number): string {
  const safe = Math.max(0, Math.round(Number.isFinite(ms) ? ms : 0))
  const totalSec = Math.floor(safe / 1000)
  const hrs = Math.floor(totalSec / 3600)
  const mins = Math.floor((totalSec % 3600) / 60)
  const secs = totalSec % 60
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`
  }
  return `${mins}:${String(secs).padStart(2, '0')}`
}

/** Format epoch timestamp (ms or seconds) as relative time: "just now", "5m ago", "2d ago" */
export function fmtRelativeDate(ts: number): string {
  if (!ts || !Number.isFinite(ts)) return '—'
  const ms = ts < 1e12 ? ts * 1000 : ts
  const diffSec = Math.max(0, Math.floor((Date.now() - ms) / 1000))
  if (diffSec < 45) return 'just now'
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`
  if (diffSec < 86400 * 14) return `${Math.floor(diffSec / 86400)}d ago`
  return new Date(ms).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  })
}

/** Format byte size into human-readable units */
export function fmtFileSize(bytes: number): string {
  if (!bytes || !Number.isFinite(bytes) || bytes <= 0) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  let val = bytes
  let idx = 0
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024
    idx++
  }
  const precision = idx === 0 ? 0 : val >= 100 ? 0 : val >= 10 ? 1 : 2
  return `${val.toFixed(precision)} ${units[idx]}`
}

export const LANGUAGES: ReadonlyArray<[code: string, name: string]> = [
  ['en', 'English'],
  ['id', 'Indonesian'],
  ['ja', 'Japanese'],
  ['ko', 'Korean'],
  ['es', 'Spanish'],
  ['fr', 'French'],
  ['de', 'German'],
  ['pt', 'Portuguese'],
  ['zh', 'Chinese'],
  ['ar', 'Arabic'],
  ['bn', 'Bengali'],
  ['cs', 'Czech'],
  ['da', 'Danish'],
  ['nl', 'Dutch'],
  ['fi', 'Finnish'],
  ['el', 'Greek'],
  ['he', 'Hebrew'],
  ['hi', 'Hindi'],
  ['hu', 'Hungarian'],
  ['it', 'Italian'],
  ['jw', 'Javanese'],
  ['ms', 'Malay'],
  ['no', 'Norwegian'],
  ['fa', 'Persian'],
  ['pl', 'Polish'],
  ['ro', 'Romanian'],
  ['ru', 'Russian'],
  ['su', 'Sundanese'],
  ['sv', 'Swedish'],
  ['tl', 'Tagalog'],
  ['ta', 'Tamil'],
  ['te', 'Telugu'],
  ['th', 'Thai'],
  ['tr', 'Turkish'],
  ['uk', 'Ukrainian'],
  ['ur', 'Urdu'],
  ['vi', 'Vietnamese'],
]

export type SyncQuality = 'fast' | 'balanced' | 'best'

/** What the user picks. `model` is only sent to the AI worker and must never be shown. */
export const SYNC_QUALITIES: ReadonlyArray<{
  id: SyncQuality
  label: string
  hint: string
  model: string
}> = [
  { id: 'fast', label: 'Fast', hint: 'Quickest, a little less exact', model: 'small' },
  { id: 'balanced', label: 'Balanced', hint: 'Good for most songs', model: 'large-v3-turbo' },
  { id: 'best', label: 'Best', hint: 'Slowest, most exact', model: 'large-v3' },
]

export function modelForQuality(quality: SyncQuality): string {
  return (SYNC_QUALITIES.find((q) => q.id === quality) ?? SYNC_QUALITIES[1]).model
}

export type VideoQuality =
  | '144' | '240' | '360' | '480' | '720' | '1080' | '1440' | '2160' | 'max'

/** Picture quality of a downloaded song, by the short side of the video. */
export const VIDEO_QUALITIES: ReadonlyArray<{ id: VideoQuality; label: string }> = [
  { id: '144', label: '144p' },
  { id: '240', label: '240p' },
  { id: '360', label: '360p' },
  { id: '480', label: '480p' },
  { id: '720', label: '720p' },
  { id: '1080', label: '1080p' },
  { id: '1440', label: '1440p' },
  { id: '2160', label: '2160p (4K)' },
  { id: 'max', label: 'Max' },
]

export const DEFAULT_VIDEO_QUALITY: VideoQuality = '1080'

export function parseVideoQuality(value: string | null | undefined): VideoQuality {
  return VIDEO_QUALITIES.find((q) => q.id === value)?.id ?? DEFAULT_VIDEO_QUALITY
}

/** Pixels for the downloader, or null for no limit. */
export function maxHeightFor(quality: VideoQuality): number | null {
  return quality === 'max' ? null : Number(quality)
}
