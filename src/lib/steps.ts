import type { LyricsDoc } from '../types/lyrics.ts'

export type StepId = 'song' | 'lyrics' | 'timing'

export interface StepState {
  done: Record<StepId, boolean>
  /** The step to work on now, or null when everything is done. */
  current: StepId | null
}

/** How many lines have their words split up and timed, out of all lines with text. */
export function countTimedLines(doc: LyricsDoc | null): { timed: number; total: number } {
  const lines = doc?.lines.filter((l) => l.text.trim()) ?? []
  return { timed: lines.filter((l) => (l.words?.length ?? 0) > 0).length, total: lines.length }
}

export function getSteps(input: {
  hasSong: boolean
  /** The song is downloading or waits for the AI setup, so the user can go on meanwhile. */
  songOnItsWay: boolean
  doc: LyricsDoc | null
  /** Set by an AI run, a file with word times, or by finishing the timing by hand. */
  synced: boolean
}): StepState {
  const { timed, total } = countTimedLines(input.doc)
  const done = {
    song: input.hasSong,
    lyrics: total > 0,
    timing: input.synced && total > 0 && timed === total,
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
