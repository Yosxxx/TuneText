import type { LyricsDoc } from '../types/lyrics.ts'

const HEADING = /^\s*\[[^\]]*\]\s*(?:[x×]\s*\d+)?\s*$/i

/** Take out lines such as [Chorus]: they name a part of the song, nobody sings them. */
export function removeHeadings(text: string): { text: string; headings: string[] } {
  const headings: string[] = []
  const kept = text.split(/\r?\n/).filter((line) => {
    if (!HEADING.test(line)) return true
    headings.push(line.trim())
    return false
  })
  return { text: kept.join('\n'), headings }
}

/** What the user should know after lyrics were added. */
export function describeAddedLyrics(doc: LyricsDoc | null, headings: readonly string[]): string {
  const parts = ['Lyrics added.']
  if (headings.length === 1) parts.push(`Left out the heading ${headings[0]}.`)
  if (headings.length > 1) parts.push(`Left out ${headings.length} headings such as ${headings[0]}.`)

  const lines = doc?.lines.filter((l) => l.text.trim()) ?? []
  const untimed = lines.filter((l) => l._untimed).length
  if (untimed > 0 && untimed < lines.length) {
    parts.push(
      untimed === 1 ? '1 line has no time in the file.' : `${untimed} lines have no time in the file.`,
    )
  }
  return parts.join(' ')
}
