import type { ExportFormat, LyricsDoc } from '../types/lyrics.ts'
import { countTimedWords } from './steps.ts'

export interface MissingTimes {
  /**
   * `none`: nobody timed anything. `lines`: some lines are not timed. `lineOnly`: every line has
   * real times, but the words do not. `words`: only single words are missing.
   */
  kind: 'none' | 'lines' | 'lineOnly' | 'words'
  /** How many lines or words that is. */
  count: number
}

/** What would be made up in the exported file, or null when every time in it is real. */
export function findMissingTimes(doc: LyricsDoc, format: ExportFormat): MissingTimes | null {
  // Words only: there are no times in it.
  if (format === 'txt') return null

  const lines = doc.lines.filter((l) => l.text.trim())
  const guessed = lines.filter((l) => l._untimed).length
  if (guessed > 0) {
    return guessed === lines.length ? { kind: 'none', count: guessed } : { kind: 'lines', count: guessed }
  }
  const unplaced = lines.reduce((n, l) => n + (l.words?.filter((w) => w._parked).length ?? 0), 0)
  if (unplaced > 0) return { kind: 'words', count: unplaced }

  const { timed, total } = countTimedWords(doc)
  // The readable file only has a start and end for each line, and those are real.
  if (format !== 'md' && timed < total) {
    return { kind: 'lineOnly', count: lines.filter((l) => !l.words?.length).length }
  }
  return null
}
