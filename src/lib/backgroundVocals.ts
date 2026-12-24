import type { Line, LyricsDoc, Word } from '../types/lyrics.ts'
import { getWordEffectiveEnd, MIN_LINE_MS } from './editOps.ts'

const GROUP = '[(（][^()（）]*[)）][,.!?;:]*'
const ALL_GROUPS = new RegExp(`^${GROUP}(?:\\s*${GROUP})*$`)
const LEADING = new RegExp(`^${GROUP}(?:\\s*${GROUP})*(?=\\s)`)
const TRAILING = new RegExp(`(?<=\\s)${GROUP}(?:\\s*${GROUP})*$`)
/** "(x2)" and "(2x)" mean "repeat this line". Nobody sings them. */
const REPEAT_MARK = /[(（]\s*(?:[x×]\s*\d+|\d+\s*[x×])\s*[)）]/i

interface Token extends Word {
  end: number
}

function tokensOf(line: Line): Token[] | null {
  if (!line.words || line.words.length === 0) return null
  return line.words.map((w, i) => ({ ...w, end: getWordEffectiveEnd(line, i) }))
}

/** Split one line into its background and main parts, in the order they are written. */
function splitLine(line: Line): Line[] {
  if (line.role === 'bg') return [line]
  const tokens = tokensOf(line)
  const raw = tokens ? tokens.map((t) => t.text).join('') : line.text
  const offset = raw.length - raw.trimStart().length
  const text = raw.trim()
  if (!text || REPEAT_MARK.test(text)) return [line]
  if (ALL_GROUPS.test(text)) return [{ ...line, role: 'bg' }]

  const lead = LEADING.exec(text)
  const trail = TRAILING.exec(text)
  if (!lead && !trail) return [line]

  const mainFrom = lead ? lead[0].length : 0
  const mainTo = trail ? trail.index : text.length
  const parts: Array<{ from: number; to: number; shares?: 'previous' | 'next' }> = []
  if (lead) parts.push({ from: 0, to: mainFrom, shares: 'next' })
  parts.push({ from: mainFrom, to: mainTo })
  if (trail) parts.push({ from: mainTo, to: text.length, shares: 'previous' })

  const duration = line.end_ms - line.start_ms
  const timeAt = (char: number) => Math.round(line.start_ms + (duration * char) / text.length)

  // Which part each word belongs to. A word that crosses a bracket cannot be split safely.
  const wordsByPart: Token[][] = parts.map(() => [])
  if (tokens) {
    let at = -offset
    for (const token of tokens) {
      const first = at + (token.text.length - token.text.trimStart().length)
      const last = at + token.text.trimEnd().length
      at += token.text.length
      const idx = parts.findIndex((p) => first >= p.from && last <= p.to)
      if (idx === -1) return [line]
      wordsByPart[idx].push(token)
    }
    if (wordsByPart.some((words) => words.length === 0)) return [line]
  }

  return parts.map((part, i) => {
    const words = wordsByPart[i]
    const placed = words.filter((w) => !w._parked)
    const start =
      i === 0 ? line.start_ms : placed.length > 0 ? placed[0].start_ms : timeAt(part.from)
    const naturalEnd =
      i === parts.length - 1
        ? line.end_ms
        : placed.length > 0
          ? placed[placed.length - 1].end
          : timeAt(part.to)
    const end = Math.max(naturalEnd, start + MIN_LINE_MS)

    const out: Line = { text: text.slice(part.from, part.to).trim(), start_ms: start, end_ms: end }
    if (part.shares) {
      out.role = 'bg'
      out._shares_line = part.shares
    }
    if (line._untimed) out._untimed = true
    if (tokens) {
      out.words = words.map(({ end: _end, ...word }, wi) => {
        const isLast = wi === words.length - 1
        const next: Word = { ...word, text: isLast ? word.text.trimEnd() : word.text }
        // The line end already says this, so the word stays joined to it in the editor.
        if (isLast && next.end_ms === end) delete next.end_ms
        return next
      })
    }
    return out
  })
}

/**
 * Turn bracketed words into background vocals. "(word word)" on its own becomes a background
 * line. "word word (word)" becomes a main line plus a background line. Returns the same object
 * when nothing needs to change.
 */
export function separateBackgroundVocals(doc: LyricsDoc): LyricsDoc {
  let changed = false
  const lines = doc.lines.flatMap((line) => {
    const parts = splitLine(line)
    if (parts.length !== 1 || parts[0] !== line) changed = true
    return parts
  })
  return changed ? { ...doc, lines } : doc
}

/** Same, for lyrics being added. A file that already marks its background vocals is trusted. */
export function separateAddedLyrics(doc: LyricsDoc): LyricsDoc {
  return doc.lines.some((l) => l.role === 'bg') ? doc : separateBackgroundVocals(doc)
}

function withBrackets(line: Line): Line {
  const { role: _role, _shares_line: _shares, ...plain } = line
  if (line.role !== 'bg' || /[(（]/.test(line.text)) return plain
  const words = line.words?.map((w, i, all) => {
    const open = i === 0 ? '(' : ''
    return { ...w, text: open + (i === all.length - 1 ? `${w.text.trimEnd()})` : w.text) }
  })
  return { ...plain, text: `(${line.text.trim()})`, ...(words ? { words } : {}) }
}

/**
 * Put two parts back on one line. Returns null when their times would run backwards, or when only
 * one of them has word times, because joining would throw those away.
 */
function joinLines(first: Line, second: Line): Line | null {
  if (second.start_ms < first.start_ms) return null
  if (Boolean(first.words?.length) !== Boolean(second.words?.length)) return null
  const joined: Line = {
    text: `${first.text.trim()} ${second.text.trim()}`,
    start_ms: first.start_ms,
    end_ms: Math.max(first.end_ms, second.end_ms),
  }
  const a = first.words ?? []
  const b = second.words ?? []
  if (a.length === 0 || b.length === 0) return joined

  const last = a[a.length - 1]
  if (b[0].start_ms < last.start_ms) return null
  const lastEnd = Math.min(getWordEffectiveEnd(first, a.length - 1), b[0].start_ms)
  joined.words = [
    ...a.slice(0, -1),
    { ...last, text: `${last.text.trimEnd()} `, end_ms: lastEnd },
    ...b.map((w, i) =>
      i === b.length - 1 ? { ...w, end_ms: getWordEffectiveEnd(second, i) } : w,
    ),
  ]
  return joined
}

/**
 * LRCLIB has no field for background vocals, so they are written in brackets. Ones that came
 * from a main line go back onto it, unless they are sung over it and the times would run
 * backwards. Those keep their own line.
 */
export function toBracketedLyrics(doc: LyricsDoc): LyricsDoc {
  const out: Line[] = []
  let pending: Line | null = null
  let previousMain = -1

  for (const line of doc.lines) {
    const plain = withBrackets(line)
    if (line.role === 'bg') {
      if (line._shares_line === 'next') {
        if (pending) out.push(pending)
        pending = plain
        continue
      }
      const joined =
        line._shares_line === 'previous' && previousMain !== -1
          ? joinLines(out[previousMain], plain)
          : null
      if (joined) out[previousMain] = joined
      else out.push(plain)
      previousMain = -1
      continue
    }
    const joined = pending ? joinLines(pending, plain) : null
    if (pending && !joined) out.push(pending)
    pending = null
    out.push(joined ?? plain)
    previousMain = out.length - 1
  }
  if (pending) out.push(pending)

  out.sort((a, b) => a.start_ms - b.start_ms)
  return { ...doc, lines: out }
}
