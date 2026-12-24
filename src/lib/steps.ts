import type { LyricsDoc } from '../types/lyrics.ts'
import { countWords } from './editOps.ts'

export type StepId = 'song' | 'lyrics' | 'timing'

export interface StepState {
  done: Record<StepId, boolean>
  /** The step to work on now, or null when everything is done. */
  current: StepId | null
}

/** How many lines have text. */
export function countLines(doc: LyricsDoc | null): number {
  return doc?.lines.filter((l) => l.text.trim()).length ?? 0
}

/** How many words have a real time, out of all words. */
export function countTimedWords(doc: LyricsDoc | null): { timed: number; total: number } {
  let timed = 0
  let total = 0
  for (const line of doc?.lines ?? []) {
    if (!line.text.trim()) continue
    total += countWords(line)
    timed += line.words?.filter((w) => !w._parked).length ?? 0
  }
  return { timed, total }
}

/** The first word that still needs a time. */
export function findUntimedWord(
  doc: LyricsDoc | null,
): { lineIdx: number; wordIdx: number } | null {
  const lines = doc?.lines ?? []
  for (let lineIdx = 0; lineIdx < lines.length; lineIdx++) {
    const { text, words } = lines[lineIdx]
    if (!text.trim()) continue
    const wordIdx = words && words.length > 0 ? words.findIndex((w) => w._parked) : 0
    if (wordIdx !== -1) return { lineIdx, wordIdx }
  }
  return null
}

/** Which word of the whole song this is, counted from 1. */
export function wordNumber(doc: LyricsDoc, lineIdx: number, wordIdx: number): number {
  const before = doc.lines
    .slice(0, lineIdx)
    .reduce((sum, line) => sum + (line.text.trim() ? countWords(line) : 0), 0)
  return before + wordIdx + 1
}

/**
 * Work this out from the lyrics, so Undo and Redo change it too. `synced` says that the song was
 * timed before: then a word that the user unplaced on purpose does not undo the step.
 */
export function isTimed(doc: LyricsDoc | null, synced: boolean): boolean {
  const lines = doc?.lines.filter((l) => l.text.trim()) ?? []
  return (
    lines.length > 0 &&
    lines.every((l) => l.words && l.words.length > 0) &&
    (synced || lines.every((l) => l.words!.every((w) => !w._parked)))
  )
}

export function getSteps(input: {
  hasSong: boolean
  /** The song is downloading or waits for the AI setup, so the user can go on meanwhile. */
  songOnItsWay: boolean
  doc: LyricsDoc | null
  /** The project was timed before. */
  synced: boolean
}): StepState {
  const done = {
    song: input.hasSong,
    lyrics: countLines(input.doc) > 0,
    timing: isTimed(input.doc, input.synced),
  }
  let current: StepId | null = null
  if (!done.song && !input.songOnItsWay) current = 'song'
  else if (!done.lyrics) current = 'lyrics'
  else if (!done.timing) current = 'timing'
  else if (!done.song) current = 'song'
  return { done, current }
}

const VIDEO_EXTRAS =
  /\s*[([][^()[\]]*\b(?:official|video|audio|lyrics?|visuali[sz]er|mv|m\/v|hd|hq|4k|remaster(?:ed)?)\b[^()[\]]*[)\]]/gi

/** Turn a video title such as "Artist - Song (Official Video)" into the song's own title. */
export function songTitleForSearch(title: string, artist: string): string {
  let out = title.replace(VIDEO_EXTRAS, '').trim()
  const prefix = artist.trim().toLowerCase()
  const dash = out.search(/\s[-–—]\s/)
  if (prefix && dash !== -1 && out.slice(0, dash).trim().toLowerCase() === prefix) {
    out = out.slice(dash).replace(/^\s[-–—]\s/, '').trim()
  }
  return out || title.trim()
}
