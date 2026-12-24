import type { ImportLyricsKind } from '../types/lyrics.ts'

/** Work out what kind of lyrics the user gave us, so they never have to choose a format. */
export function detectLyricsKind(text: string, fileName?: string | null): ImportLyricsKind {
  const lower = (fileName ?? '').toLowerCase()
  if (lower.endsWith('.yaml') || lower.endsWith('.yml')) return 'yaml'
  if (/^\s*\[\d+:\d+(?:[.:]\d+)?\]/m.test(text)) return 'lrc'
  if (/^lines:\s*(?:\[\s*\]\s*)?$/m.test(text) && /^\s*(?:-\s+)?start_ms:\s*\d+/m.test(text)) {
    return 'yaml'
  }
  return 'txt'
}
