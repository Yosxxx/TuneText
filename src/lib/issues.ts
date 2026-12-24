import type { Line, LyricsDoc, Word } from '../types/lyrics.ts'
import {
  MIN_LINE_MS,
  MIN_WORD_MS,
  OVERLAP_TOLERANCE_MS,
  getNextPlacedWordIndex,
  getPrevPlacedWordIndex,
  getWordEffectiveEnd,
  moveLineBefore,
  setLineRole,
  trimWordRightBreathGap,
  unparkWordAt,
} from './editOps.ts'
import { fmtSeconds } from './format.ts'

export type IssueKind =
  | 'short_word'
  | 'out_of_order_word'
  | 'long_word'
  | 'short_line'
  | 'held_last_word'
  | 'crammed_line'
  | 'parked_word'
  | 'line_overlap'

export type IssueSeverity = 'error' | 'warning'

export type QuickFixKind =
  | 'trim_overlap'
  | 'swap_lines'
  | 'mark_adlib'
  | 'cap_held_word'
  | 'insert_breath_gap'
  | 'spread_words'
  | 'fix_word_order'
  | 'unpark_word'

export interface IssueQuickFix {
  kind: QuickFixKind
  label: string
  lineIdx: number
  wordIdx?: number
  otherLineIdx?: number
}

export interface TimingIssue {
  id: string
  kind: IssueKind
  severity: IssueSeverity
  lineIdx: number
  wordIdx?: number
  seekMs: number
  message: string
  quickFixes: IssueQuickFix[]
}

function cloneDoc(doc: LyricsDoc): LyricsDoc {
  return {
    version: doc.version,
    metadata: { ...doc.metadata },
    lines: doc.lines.map((line) => ({
      text: line.text,
      start_ms: Math.max(0, Math.round(line.start_ms)),
      end_ms: Math.max(0, Math.round(line.end_ms)),
      ...(line.role != null ? { role: line.role } : {}),
      ...(line._shares_line != null ? { _shares_line: line._shares_line } : {}),
      ...(line._untimed ? { _untimed: true } : {}),
      ...(line.words != null
        ? {
            words: line.words.map((w) => {
              const cw: Word = {
                text: w.text,
                start_ms: Math.max(0, Math.round(w.start_ms)),
              }
              if (w.end_ms != null) cw.end_ms = Math.max(0, Math.round(w.end_ms))
              if (w._parked === true) cw._parked = true
              return cw
            }),
          }
        : {}),
    })),
  }
}

const SHORT_LINE_MS = 300
const SHORT_WORD_MS = 60
/** Less than this for each word means a line is crammed. */
const CRAMMED_WORD_MS = 100

/** True when a line can end at `ms` without squeezing any of its words. */
function canEndAt(line: Line, ms: number): boolean {
  const placed = (line.words ?? []).filter((w) => !w._parked)
  return (
    ms - line.start_ms >= Math.max(SHORT_LINE_MS, placed.length * CRAMMED_WORD_MS) &&
    placed.every((w) => w.start_ms <= ms - SHORT_WORD_MS)
  )
}

export function scanIssues(doc: LyricsDoc | null): TimingIssue[] {
  if (!doc || doc.lines.length === 0) return []

  const issues: TimingIssue[] = []
  let prevLeadIdx: number | null = null
  // While whole lines still wait for their times, a word without one is work to do, not a problem.
  const inProgress = doc.lines.some((l) => l.text.trim() && !l.words?.length)

  for (let lineIdx = 0; lineIdx < doc.lines.length; lineIdx++) {
    const line = doc.lines[lineIdx]
    // Guessed times cannot be wrong yet.
    if (line._untimed) continue
    const lineDur = line.end_ms - line.start_ms

    if (line.role !== 'bg') {
      if (prevLeadIdx !== null) {
        const prevLead = doc.lines[prevLeadIdx]
        const overlapMs = prevLead.end_ms - line.start_ms
        if (overlapMs > OVERLAP_TOLERANCE_MS) {
          issues.push({
            id: `line_overlap:${lineIdx}`,
            kind: 'line_overlap',
            severity: 'warning',
            lineIdx,
            seekMs: Math.max(0, Math.round(line.start_ms)),
            message: `Line ${lineIdx + 1} starts before line ${prevLeadIdx + 1} ends (${fmtSeconds(overlapMs)})`,
            quickFixes: [
              ...(line.start_ms < prevLead.start_ms
                ? [
                    {
                      kind: 'swap_lines' as const,
                      label: 'Put this line first',
                      lineIdx,
                      otherLineIdx: prevLeadIdx,
                    },
                  ]
                : []),
              ...(canEndAt(prevLead, line.start_ms)
                ? [
                    {
                      kind: 'trim_overlap' as const,
                      label: 'End the earlier line sooner',
                      lineIdx,
                      otherLineIdx: prevLeadIdx,
                    },
                  ]
                : []),
              {
                kind: 'mark_adlib',
                label: 'Mark as background vocal',
                lineIdx,
              },
            ],
          })
        }
      }
      prevLeadIdx = lineIdx
    }

    if (lineDur < SHORT_LINE_MS) {
      issues.push({
        id: `short_line:${lineIdx}`,
        kind: 'short_line',
        severity: 'warning',
        lineIdx,
        seekMs: Math.max(0, Math.round(line.start_ms)),
        message: `Line ${lineIdx + 1} is very short (${fmtSeconds(lineDur)})`,
        quickFixes: [],
      })
    }

    const words = line.words ?? []
    const placedCount = words.reduce((acc, w) => (w._parked ? acc : acc + 1), 0)
    if (placedCount >= 2 && lineDur / placedCount < CRAMMED_WORD_MS) {
      issues.push({
        id: `crammed_line:${lineIdx}`,
        kind: 'crammed_line',
        severity: 'warning',
        lineIdx,
        seekMs: Math.max(0, Math.round(line.start_ms)),
        message: `Line ${lineIdx + 1} has too many words for its length`,
        quickFixes: [
          {
            kind: 'spread_words',
            label: 'Space words evenly',
            lineIdx,
          },
        ],
      })
    }

    for (let wordIdx = 0; wordIdx < words.length; wordIdx++) {
      const w = words[wordIdx]
      if (w._parked === true) {
        if (inProgress) continue
        issues.push({
          id: `parked_word:${lineIdx}:${wordIdx}`,
          kind: 'parked_word',
          severity: 'warning',
          lineIdx,
          wordIdx,
          seekMs: Math.max(0, Math.round(line.start_ms)),
          message: `Word "${w.text.trim()}" has no time yet`,
          quickFixes: [
            {
              kind: 'unpark_word',
              label: 'Place word',
              lineIdx,
              wordIdx,
            },
          ],
        })
        continue
      }

      const prevIdx = getPrevPlacedWordIndex(words, wordIdx)
      const nextIdx = getNextPlacedWordIndex(words, wordIdx)
      const prevPlaced = prevIdx !== -1 ? words[prevIdx] : null
      const nextPlaced = nextIdx !== -1 ? words[nextIdx] : null
      const effectiveEnd = getWordEffectiveEnd(line, wordIdx)
      const wordDur = effectiveEnd - w.start_ms
      const isLastPlaced = nextPlaced == null

      const isOutOfOrder =
        w.start_ms < line.start_ms ||
        w.start_ms > line.end_ms ||
        (prevPlaced != null && w.start_ms < prevPlaced.start_ms) ||
        (w.end_ms != null &&
          (w.end_ms < w.start_ms ||
            w.end_ms > line.end_ms ||
            (nextPlaced != null && w.end_ms > nextPlaced.start_ms)))

      if (isOutOfOrder) {
        issues.push({
          id: `out_of_order_word:${lineIdx}:${wordIdx}`,
          kind: 'out_of_order_word',
          severity: 'error',
          lineIdx,
          wordIdx,
          seekMs: Math.max(0, Math.round(w.start_ms)),
          message: `Word "${w.text.trim()}" is out of order`,
          quickFixes: [
            {
              kind: 'fix_word_order',
              label: 'Fix word order',
              lineIdx,
              wordIdx,
            },
          ],
        })
      }

      if (wordDur >= 0 && wordDur < SHORT_WORD_MS) {
        issues.push({
          id: `short_word:${lineIdx}:${wordIdx}`,
          kind: 'short_word',
          severity: 'warning',
          lineIdx,
          wordIdx,
          seekMs: Math.max(0, Math.round(w.start_ms)),
          message: `Word "${w.text.trim()}" is very short (${fmtSeconds(wordDur)})`,
          quickFixes: [
            {
              kind: 'spread_words',
              label: 'Space words evenly',
              lineIdx,
            },
          ],
        })
      }

      if (!isLastPlaced && w.end_ms == null && wordDur > 2500) {
        issues.push({
          id: `long_word:${lineIdx}:${wordIdx}`,
          kind: 'long_word',
          severity: 'warning',
          lineIdx,
          wordIdx,
          seekMs: Math.max(0, Math.round(w.start_ms)),
          message: `Word "${w.text.trim()}" lasts ${(wordDur / 1000).toFixed(1)} s. Is there a pause after it?`,
          quickFixes: [
            {
              kind: 'insert_breath_gap',
              label: 'Add pause after word',
              lineIdx,
              wordIdx,
            },
          ],
        })
      }

      if (isLastPlaced && wordDur > 3500) {
        issues.push({
          id: `held_last_word:${lineIdx}:${wordIdx}`,
          kind: 'held_last_word',
          severity: 'warning',
          lineIdx,
          wordIdx,
          seekMs: Math.max(0, Math.round(w.start_ms)),
          message: `Last word "${w.text.trim()}" is held for ${(wordDur / 1000).toFixed(1)} s`,
          quickFixes: [
            {
              kind: 'cap_held_word',
              label: 'Shorten it',
              lineIdx,
              wordIdx,
            },
          ],
        })
      }
    }
  }

  issues.sort((a, b) => {
    if (a.seekMs !== b.seekMs) return a.seekMs - b.seekMs
    if (a.lineIdx !== b.lineIdx) return a.lineIdx - b.lineIdx
    const aw = a.wordIdx ?? -1
    const bw = b.wordIdx ?? -1
    if (aw !== bw) return aw - bw
    return a.kind.localeCompare(b.kind)
  })

  return issues
}

export function applyQuickFix(doc: LyricsDoc, fix: IssueQuickFix): LyricsDoc {
  switch (fix.kind) {
    case 'trim_overlap': {
      const otherIdx = fix.otherLineIdx ?? fix.lineIdx - 1
      if (
        otherIdx < 0 ||
        otherIdx >= doc.lines.length ||
        fix.lineIdx < 0 ||
        fix.lineIdx >= doc.lines.length
      ) {
        return doc
      }
      const nextDoc = cloneDoc(doc)
      const targetStart = nextDoc.lines[fix.lineIdx].start_ms
      const prevLine = nextDoc.lines[otherIdx]
      const newEnd = Math.max(prevLine.start_ms + MIN_LINE_MS, targetStart)
      prevLine.end_ms = newEnd
      if (prevLine.words) {
        let ceiling = newEnd
        for (let i = prevLine.words.length - 1; i >= 0; i--) {
          const w = prevLine.words[i]
          if (w._parked) continue
          const maxStart = Math.max(prevLine.start_ms, ceiling - MIN_WORD_MS)
          if (w.start_ms > maxStart) {
            w.start_ms = maxStart
          }
          if (w.end_ms != null && w.end_ms > ceiling) {
            if (ceiling - w.start_ms >= MIN_WORD_MS) {
              w.end_ms = ceiling
            } else {
              delete w.end_ms
            }
          }
          ceiling = w.start_ms
        }
      }
      return nextDoc
    }

    case 'swap_lines': {
      const line = doc.lines[fix.lineIdx]
      const other = fix.otherLineIdx != null ? doc.lines[fix.otherLineIdx] : undefined
      if (!line || !other || line.start_ms >= other.start_ms) return doc
      return moveLineBefore(doc, fix.lineIdx, fix.otherLineIdx!)
    }

    case 'mark_adlib': {
      return setLineRole(doc, fix.lineIdx, 'bg')
    }

    case 'cap_held_word': {
      const line = doc.lines[fix.lineIdx]
      if (!line?.words || line.words.length === 0) return doc
      const wi = fix.wordIdx ?? getPrevPlacedWordIndex(line.words, line.words.length)
      if (wi < 0 || wi >= line.words.length) return doc
      const nextDoc = cloneDoc(doc)
      const targetLine = nextDoc.lines[fix.lineIdx]
      const targetWord = targetLine.words![wi]
      const capped = targetWord.start_ms + 2500
      if (targetWord.end_ms != null) {
        targetWord.end_ms = Math.min(targetWord.end_ms, capped)
      }
      targetLine.end_ms = Math.max(
        targetLine.start_ms + MIN_LINE_MS,
        Math.min(targetLine.end_ms, capped),
      )
      return nextDoc
    }

    case 'insert_breath_gap': {
      const line = doc.lines[fix.lineIdx]
      if (!line?.words || fix.wordIdx == null) return doc
      const w = line.words[fix.wordIdx]
      if (!w || w._parked) return doc
      const nextIdx = getNextPlacedWordIndex(line.words, fix.wordIdx)
      const nextBoundary = nextIdx !== -1 ? line.words[nextIdx].start_ms : line.end_ms
      const targetEnd = Math.min(nextBoundary, w.start_ms + 1200)
      return trimWordRightBreathGap(doc, fix.lineIdx, fix.wordIdx, targetEnd)
    }

    case 'spread_words': {
      const origLine = doc.lines[fix.lineIdx]
      if (!origLine?.words || origLine.words.length === 0) return doc
      const nextDoc = cloneDoc(doc)
      const line = nextDoc.lines[fix.lineIdx]
      const words = line.words!
      const placedIndices: number[] = []
      for (let i = 0; i < words.length; i++) {
        if (!words[i]._parked) placedIndices.push(i)
      }
      if (placedIndices.length === 0) return doc

      const count = placedIndices.length
      const minSpan = Math.max(MIN_LINE_MS, count * 100)
      if (line.end_ms - line.start_ms < minSpan) {
        line.end_ms = line.start_ms + minSpan
      }
      const span = line.end_ms - line.start_ms
      for (let k = 0; k < count; k++) {
        const w = words[placedIndices[k]]
        w.start_ms = Math.round(line.start_ms + (k / count) * span)
        delete w.end_ms
      }
      return nextDoc
    }

    case 'fix_word_order': {
      const origLine = doc.lines[fix.lineIdx]
      if (!origLine?.words || origLine.words.length === 0) return doc
      const nextDoc = cloneDoc(doc)
      const line = nextDoc.lines[fix.lineIdx]
      const words = line.words!

      let prevPlaced: Word | null = null
      for (const w of words) {
        if (w._parked) continue
        if (w.start_ms < line.start_ms) {
          w.start_ms = line.start_ms
        }
        if (prevPlaced != null) {
          const minStart = prevPlaced.start_ms + MIN_WORD_MS
          if (w.start_ms < minStart) {
            w.start_ms = minStart
          }
          if (prevPlaced.end_ms != null && prevPlaced.end_ms > w.start_ms) {
            prevPlaced.end_ms = Math.max(prevPlaced.start_ms + MIN_WORD_MS, w.start_ms)
            if (w.start_ms < prevPlaced.end_ms) {
              w.start_ms = prevPlaced.end_ms
            }
          }
        }
        if (w.end_ms != null && w.end_ms < w.start_ms + MIN_WORD_MS) {
          w.end_ms = w.start_ms + MIN_WORD_MS
        }
        prevPlaced = w
      }

      if (prevPlaced != null) {
        const tailEnd = prevPlaced.end_ms ?? prevPlaced.start_ms + MIN_WORD_MS
        line.end_ms = Math.max(line.end_ms, line.start_ms + MIN_LINE_MS, tailEnd)
      }
      return nextDoc
    }

    case 'unpark_word': {
      const line = doc.lines[fix.lineIdx]
      if (!line?.words || fix.wordIdx == null) return doc
      const w = line.words[fix.wordIdx]
      if (!w) return doc
      const prevIdx = getPrevPlacedWordIndex(line.words, fix.wordIdx)
      const nextIdx = getNextPlacedWordIndex(line.words, fix.wordIdx)
      const left =
        prevIdx !== -1
          ? (line.words[prevIdx].end_ms ?? line.words[prevIdx].start_ms + MIN_WORD_MS)
          : line.start_ms
      const right = nextIdx !== -1 ? line.words[nextIdx].start_ms : line.end_ms
      const targetMs = Math.round((left + right) / 2)
      return unparkWordAt(doc, fix.lineIdx, fix.wordIdx, targetMs)
    }
  }
}
