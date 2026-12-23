import type { Line, LineRole, LyricsDoc, Word } from '../types/lyrics.ts'

export const MIN_WORD_MS = 20
export const MIN_LINE_MS = 50
export const OVERLAP_TOLERANCE_MS = 20
const GUESSED_WORD_MS = 350

function roundMs(ms: number): number {
  if (!Number.isFinite(ms)) return 0
  return Math.max(0, Math.round(ms))
}

function cloneWord(w: Word): Word {
  const out: Word = {
    text: w.text,
    start_ms: roundMs(w.start_ms),
  }
  if (w.end_ms != null) {
    out.end_ms = roundMs(w.end_ms)
  }
  if (w._parked === true) {
    out._parked = true
  }
  return out
}

function cloneLine(line: Line): Line {
  const out: Line = {
    text: line.text,
    start_ms: roundMs(line.start_ms),
    end_ms: roundMs(line.end_ms),
  }
  if (line.role != null) {
    out.role = line.role
  }
  if (line._shares_line != null) {
    out._shares_line = line._shares_line
  }
  if (line.words != null) {
    out.words = line.words.map(cloneWord)
  }
  return out
}

function cloneDoc(doc: LyricsDoc): LyricsDoc {
  return {
    version: doc.version,
    metadata: { ...doc.metadata },
    lines: doc.lines.map(cloneLine),
  }
}

function normalizeWordsSpacing(words: Word[]): void {
  for (let i = 0; i < words.length; i++) {
    const clean = words[i].text.trim()
    words[i].text = i < words.length - 1 ? (clean ? `${clean} ` : '') : clean
  }
}

function tokenizeSimple(text: string): string[] {
  const trimmed = text.trim()
  if (!trimmed) return []
  const parts = trimmed.split(/\s+/)
  return parts.map((p, i) => (i < parts.length - 1 ? `${p} ` : p))
}

export function computeSubLanes(lines: Line[]): Array<0 | 1> {
  let lastLane0End = -Infinity
  return lines.map((line) => {
    if (line.role === 'bg' || line.start_ms < lastLane0End - OVERLAP_TOLERANCE_MS) {
      return 1
    }
    lastLane0End = Math.max(lastLane0End, line.end_ms)
    return 0
  })
}

export function getNextPlacedWordIndex(words: Word[], afterIdx: number): number {
  const start = Math.max(0, afterIdx + 1)
  for (let i = start; i < words.length; i++) {
    if (!words[i]._parked) return i
  }
  return -1
}

export function getPrevPlacedWordIndex(words: Word[], beforeIdx: number): number {
  const start = Math.min(words.length - 1, beforeIdx - 1)
  for (let i = start; i >= 0; i--) {
    if (!words[i]._parked) return i
  }
  return -1
}

export function getWordEffectiveEnd(line: Line, wordIdx: number): number {
  const words = line.words ?? []
  const w = words[wordIdx]
  if (!w) return line.end_ms
  if (w.end_ms != null) return w.end_ms
  const nextIdx = getNextPlacedWordIndex(words, wordIdx)
  if (nextIdx !== -1) return words[nextIdx].start_ms
  return line.end_ms
}

export function trimWordRightChained(
  doc: LyricsDoc,
  lineIdx: number,
  wordIdx: number,
  newEndMs: number,
  minWordMs = MIN_WORD_MS,
): LyricsDoc {
  const origLine = doc.lines[lineIdx]
  const origWord = origLine?.words?.[wordIdx]
  if (!origLine || !origWord || origWord._parked === true) return doc

  const nextDoc = cloneDoc(doc)
  const line = nextDoc.lines[lineIdx]
  const words = line.words!
  const w = words[wordIdx]
  const minW = Math.max(1, Math.round(minWordMs))
  const target = roundMs(newEndMs)
  const nextIdx = getNextPlacedWordIndex(words, wordIdx)

  if (nextIdx !== -1) {
    const nextPlaced = words[nextIdx]
    const nextEffectiveEnd = getWordEffectiveEnd(line, nextIdx)
    const minBound = w.start_ms + minW
    const maxBound = nextEffectiveEnd - minW
    if (maxBound < minBound) return doc
    const clamped = Math.max(minBound, Math.min(maxBound, target))
    nextPlaced.start_ms = clamped
    if (nextPlaced.end_ms != null) {
      nextPlaced.end_ms = Math.max(clamped + minW, nextPlaced.end_ms)
    }
    delete w.end_ms
  } else {
    const clamped = Math.max(w.start_ms + minW, target)
    line.end_ms = Math.max(line.start_ms + MIN_LINE_MS, clamped)
    if (w.end_ms != null) {
      w.end_ms = clamped
    }
  }

  return nextDoc
}

export function trimWordRightBreathGap(
  doc: LyricsDoc,
  lineIdx: number,
  wordIdx: number,
  newEndMs: number,
  minWordMs = MIN_WORD_MS,
): LyricsDoc {
  const origLine = doc.lines[lineIdx]
  const origWord = origLine?.words?.[wordIdx]
  if (!origLine || !origWord || origWord._parked === true) return doc

  const nextDoc = cloneDoc(doc)
  const line = nextDoc.lines[lineIdx]
  const words = line.words!
  const w = words[wordIdx]
  const minW = Math.max(1, Math.round(minWordMs))
  const nextIdx = getNextPlacedWordIndex(words, wordIdx)
  const nextBoundary = nextIdx !== -1 ? words[nextIdx].start_ms : line.end_ms

  if (nextBoundary - w.start_ms < minW) {
    return doc
  }

  const clamped = Math.max(w.start_ms + minW, Math.min(nextBoundary, roundMs(newEndMs)))
  w.end_ms = clamped
  return nextDoc
}

export function glueWordToNext(
  doc: LyricsDoc,
  lineIdx: number,
  wordIdx: number,
): LyricsDoc {
  const origWord = doc.lines[lineIdx]?.words?.[wordIdx]
  if (!origWord || origWord._parked === true) return doc
  if (origWord.end_ms == null) return doc

  const nextDoc = cloneDoc(doc)
  delete nextDoc.lines[lineIdx].words![wordIdx].end_ms
  return nextDoc
}

export function detachWordBreathGap(
  doc: LyricsDoc,
  lineIdx: number,
  wordIdx: number,
  gapMs = 150,
): LyricsDoc {
  const origLine = doc.lines[lineIdx]
  const origWord = origLine?.words?.[wordIdx]
  if (!origLine || !origWord || origWord._parked === true) return doc

  const nextDoc = cloneDoc(doc)
  const line = nextDoc.lines[lineIdx]
  const words = line.words!
  const w = words[wordIdx]
  const nextIdx = getNextPlacedWordIndex(words, wordIdx)
  const nextBoundary = nextIdx !== -1 ? words[nextIdx].start_ms : line.end_ms

  if (nextBoundary - w.start_ms < MIN_WORD_MS) {
    return doc
  }

  const safeGap = Math.max(0, Math.round(gapMs))
  const targetEnd = nextBoundary - safeGap
  w.end_ms = Math.max(w.start_ms + MIN_WORD_MS, Math.min(nextBoundary, targetEnd))
  return nextDoc
}

export function trimWordLeft(
  doc: LyricsDoc,
  lineIdx: number,
  wordIdx: number,
  newStartMs: number,
  minWordMs = MIN_WORD_MS,
): LyricsDoc {
  const origLine = doc.lines[lineIdx]
  const origWord = origLine?.words?.[wordIdx]
  if (!origLine || !origWord || origWord._parked === true) return doc

  const nextDoc = cloneDoc(doc)
  const line = nextDoc.lines[lineIdx]
  const words = line.words!
  const w = words[wordIdx]
  const minW = Math.max(1, Math.round(minWordMs))
  const target = roundMs(newStartMs)
  const oldStart = w.start_ms
  const effectiveEnd = getWordEffectiveEnd(line, wordIdx)
  const prevIdx = getPrevPlacedWordIndex(words, wordIdx)
  const maxStart = effectiveEnd - minW

  if (prevIdx !== -1) {
    const prev = words[prevIdx]
    const minStart = prev.start_ms + minW
    if (maxStart < minStart) return doc
    let clamped = Math.max(minStart, Math.min(maxStart, target))
    if (prev.end_ms != null && clamped < prev.end_ms) {
      prev.end_ms = Math.max(prev.start_ms + minW, clamped)
      clamped = Math.max(clamped, prev.end_ms)
    }
    w.start_ms = clamped
  } else {
    if (maxStart < 0) return doc
    const clamped = Math.max(0, Math.min(maxStart, target))
    w.start_ms = clamped
    const maxLineStart = Math.max(0, line.end_ms - MIN_LINE_MS)
    const hasEarlierParked = words.slice(0, wordIdx).some((pw) => pw._parked === true)
    if (hasEarlierParked || line.start_ms < oldStart) {
      line.start_ms = Math.min(line.start_ms, clamped, maxLineStart)
    } else {
      line.start_ms = Math.min(clamped, maxLineStart)
    }
  }

  return nextDoc
}

export function moveWord(
  doc: LyricsDoc,
  lineIdx: number,
  wordIdx: number,
  newStartMs: number,
  minWordMs = MIN_WORD_MS,
): LyricsDoc {
  const origLine = doc.lines[lineIdx]
  const origWord = origLine?.words?.[wordIdx]
  if (!origLine || !origWord || origWord._parked === true) return doc

  const nextDoc = cloneDoc(doc)
  const line = nextDoc.lines[lineIdx]
  const words = line.words!
  const w = words[wordIdx]
  const minW = Math.max(1, Math.round(minWordMs))
  const target = roundMs(newStartMs)
  const oldStart = w.start_ms

  const prevIdx = getPrevPlacedWordIndex(words, wordIdx)
  const nextIdx = getNextPlacedWordIndex(words, wordIdx)
  const prev = prevIdx !== -1 ? words[prevIdx] : null
  const minStart = prev ? Math.max(prev.start_ms + minW, prev.end_ms ?? 0) : 0
  const nextBoundary = nextIdx !== -1 ? words[nextIdx].start_ms : line.end_ms

  if (nextBoundary - minStart < minW) return doc

  if (w.end_ms != null) {
    const dur = Math.max(minW, w.end_ms - oldStart)
    const clampedEndMax = Math.max(minStart + minW, nextBoundary)
    const maxStartForDur = Math.max(minStart, clampedEndMax - dur)
    const clampedStart = Math.max(minStart, Math.min(maxStartForDur, target))
    w.start_ms = clampedStart
    w.end_ms = Math.max(clampedStart + minW, Math.min(clampedEndMax, clampedStart + dur))
  } else {
    const maxStart = nextBoundary - minW
    if (maxStart < minStart) return doc
    w.start_ms = Math.max(minStart, Math.min(maxStart, target))
  }

  if (prevIdx === -1) {
    const maxLineStart = Math.max(0, line.end_ms - MIN_LINE_MS)
    const hasEarlierParked = words.slice(0, wordIdx).some((pw) => pw._parked === true)
    if (hasEarlierParked || line.start_ms < oldStart) {
      line.start_ms = Math.min(line.start_ms, w.start_ms, maxLineStart)
    } else {
      line.start_ms = Math.min(w.start_ms, maxLineStart)
    }
  }

  return nextDoc
}

function shiftLineInPlace(line: Line, delta: number): void {
  line.start_ms = roundMs(line.start_ms + delta)
  line.end_ms = Math.max(line.start_ms + MIN_LINE_MS, roundMs(line.end_ms + delta))
  if (line.words) {
    for (const w of line.words) {
      w.start_ms = roundMs(w.start_ms + delta)
      if (w.end_ms != null) {
        w.end_ms = Math.max(w.start_ms + MIN_WORD_MS, roundMs(w.end_ms + delta))
      }
    }
  }
}

function computeSafeNegativeDelta(lines: Line[], requestedDelta: number): number {
  if (requestedDelta >= 0) return requestedDelta
  let minAllowed = 0
  for (const line of lines) {
    minAllowed = Math.min(minAllowed, line.start_ms)
    if (line.words) {
      for (const w of line.words) {
        if (!w._parked) {
          minAllowed = Math.min(minAllowed, w.start_ms)
        }
      }
    }
  }
  // Find minimum timestamp across all moved lines
  let minTs = Infinity
  for (const line of lines) {
    minTs = Math.min(minTs, line.start_ms)
    if (line.words) {
      for (const w of line.words) {
        if (!w._parked) {
          minTs = Math.min(minTs, w.start_ms)
        }
      }
    }
  }
  if (!Number.isFinite(minTs)) return requestedDelta
  return Math.max(requestedDelta, -minTs)
}

export function moveLine(
  doc: LyricsDoc,
  lineIdx: number,
  deltaMs: number,
  rippleFollowing = false,
): LyricsDoc {
  if (lineIdx < 0 || lineIdx >= doc.lines.length) return doc
  const rawDelta = Math.round(deltaMs)
  if (!Number.isFinite(rawDelta) || rawDelta === 0) return doc

  const nextDoc = cloneDoc(doc)
  const affected = rippleFollowing ? nextDoc.lines.slice(lineIdx) : [nextDoc.lines[lineIdx]]
  const safeDelta = computeSafeNegativeDelta(affected, rawDelta)
  if (safeDelta === 0) return doc

  for (const line of affected) {
    shiftLineInPlace(line, safeDelta)
  }
  return nextDoc
}

export function trimLineEdge(
  doc: LyricsDoc,
  lineIdx: number,
  edge: 'start' | 'end',
  newMs: number,
  rippleFollowing = false,
): LyricsDoc {
  if (lineIdx < 0 || lineIdx >= doc.lines.length) return doc

  const nextDoc = cloneDoc(doc)
  const line = nextDoc.lines[lineIdx]
  const target = roundMs(newMs)

  if (edge === 'start') {
    const oldStart = line.start_ms
    const clampedStart = Math.max(0, Math.min(line.end_ms - MIN_LINE_MS, target))
    line.start_ms = clampedStart
    if (line.words && line.words.length > 0) {
      let cursor = clampedStart
      for (const w of line.words) {
        if (w._parked) continue
        if (w.start_ms < cursor) {
          w.start_ms = Math.min(line.end_ms - MIN_WORD_MS, cursor)
        }
        if (w.end_ms != null) {
          w.end_ms = Math.max(w.start_ms + MIN_WORD_MS, Math.min(line.end_ms, w.end_ms))
        }
        cursor = Math.max(w.start_ms + MIN_WORD_MS, w.end_ms ?? w.start_ms + MIN_WORD_MS)
      }
    }
    if (rippleFollowing) {
      const delta = clampedStart - oldStart
      const following = nextDoc.lines.slice(lineIdx + 1)
      const safeDelta = computeSafeNegativeDelta(following, delta)
      for (const fl of following) {
        shiftLineInPlace(fl, safeDelta)
      }
    }
  } else {
    const oldEnd = line.end_ms
    const lastPlacedIdx = line.words ? getPrevPlacedWordIndex(line.words, line.words.length) : -1
    const minFromWord = lastPlacedIdx !== -1 ? line.words![lastPlacedIdx].start_ms + MIN_WORD_MS : 0
    const minEnd = Math.max(line.start_ms + MIN_LINE_MS, minFromWord)
    const clampedEnd = Math.max(minEnd, target)
    line.end_ms = clampedEnd
    if (line.words) {
      for (const w of line.words) {
        if (!w._parked && w.end_ms != null && w.end_ms > clampedEnd) {
          w.end_ms = Math.max(w.start_ms + MIN_WORD_MS, clampedEnd)
        }
      }
    }
    if (rippleFollowing) {
      const delta = clampedEnd - oldEnd
      const following = nextDoc.lines.slice(lineIdx + 1)
      const safeDelta = computeSafeNegativeDelta(following, delta)
      for (const fl of following) {
        shiftLineInPlace(fl, safeDelta)
      }
    }
  }

  return nextDoc
}

export function moveTrackForward(
  doc: LyricsDoc,
  fromLineIdx: number,
  deltaMs: number,
): LyricsDoc {
  return moveLine(doc, fromLineIdx, deltaMs, true)
}

export function parkWord(
  doc: LyricsDoc,
  lineIdx: number,
  wordIdx: number,
): LyricsDoc {
  const origWord = doc.lines[lineIdx]?.words?.[wordIdx]
  if (!origWord) return doc

  const nextDoc = cloneDoc(doc)
  const w = nextDoc.lines[lineIdx].words![wordIdx]
  w._parked = true
  delete w.end_ms
  return nextDoc
}

export function unparkWordAt(
  doc: LyricsDoc,
  lineIdx: number,
  wordIdx: number,
  targetMs: number,
): LyricsDoc {
  const origWord = doc.lines[lineIdx]?.words?.[wordIdx]
  if (!origWord) return doc

  const nextDoc = cloneDoc(doc)
  const line = nextDoc.lines[lineIdx]
  const words = line.words!
  const w = words[wordIdx]

  const prevIdx = getPrevPlacedWordIndex(words, wordIdx)
  const nextIdx = getNextPlacedWordIndex(words, wordIdx)
  const minBound = prevIdx !== -1 ? words[prevIdx].start_ms + MIN_WORD_MS : line.start_ms
  const maxBound = nextIdx !== -1 ? words[nextIdx].start_ms - MIN_WORD_MS : line.end_ms - MIN_WORD_MS

  let clamped: number
  if (maxBound < minBound) {
    clamped = roundMs((minBound + maxBound) / 2)
  } else {
    clamped = Math.max(minBound, Math.min(maxBound, roundMs(targetMs)))
  }

  if (prevIdx !== -1 && words[prevIdx].end_ms != null && words[prevIdx].end_ms! > clamped) {
    const prevEnd = Math.max(words[prevIdx].start_ms + MIN_WORD_MS, clamped)
    if (prevEnd <= clamped) {
      words[prevIdx].end_ms = prevEnd
    } else {
      delete words[prevIdx].end_ms
    }
  }

  delete w._parked
  w.start_ms = clamped
  delete w.end_ms
  return nextDoc
}

export function findUnplacedWords(
  doc: LyricsDoc | null,
): Array<{ lineIdx: number; wordIdx: number }> {
  const out: Array<{ lineIdx: number; wordIdx: number }> = []
  doc?.lines.forEach((line, lineIdx) => {
    line.words?.forEach((w, wordIdx) => {
      if (w._parked === true) out.push({ lineIdx, wordIdx })
    })
  })
  return out
}

export function interpolateRemainingParkedWords(doc: LyricsDoc): LyricsDoc {
  const hasParked = doc.lines.some((l) => l.words?.some((w) => w._parked === true))
  if (!hasParked) return doc

  const nextDoc = cloneDoc(doc)
  for (const line of nextDoc.lines) {
    const words = line.words
    if (!words || words.length === 0) continue

    let idx = 0
    while (idx < words.length) {
      if (!words[idx]._parked) {
        idx++
        continue
      }

      const runStart = idx
      let runEnd = idx
      while (runEnd + 1 < words.length && words[runEnd + 1]._parked) {
        runEnd++
      }

      const prevIdx = runStart - 1
      const nextIdx = getNextPlacedWordIndex(words, runEnd)
      const prevWord = prevIdx >= 0 ? words[prevIdx] : null
      const rightBound = nextIdx !== -1 ? words[nextIdx].start_ms : line.end_ms
      const rawLeft = prevWord
        ? (prevWord.end_ms ?? prevWord.start_ms + MIN_WORD_MS)
        : line.start_ms
      const chainedPrev = prevWord != null && prevWord.end_ms == null
      const fallbackLeft = prevWord ? prevWord.start_ms : line.start_ms
      const leftBound = Math.min(
        rightBound,
        rawLeft > rightBound && chainedPrev ? fallbackLeft : rawLeft,
      )
      const span = Math.max(0, rightBound - leftBound)
      const count = runEnd - runStart + 1

      for (let k = 0; k < count; k++) {
        const w = words[runStart + k]
        const ratio = chainedPrev ? (k + 1) / (count + 1) : k / count
        const ts = roundMs(leftBound + ratio * span)
        const prevBound =
          k > 0
            ? words[runStart + k - 1].start_ms
            : prevWord
              ? prevWord.start_ms
              : line.start_ms
        const lower = Math.min(prevBound, rightBound)
        w.start_ms = Math.max(lower, Math.min(rightBound, ts))
        delete w._parked
        delete w.end_ms
      }

      idx = runEnd + 1
    }
  }

  return nextDoc
}

export function reorderWordInLine(
  doc: LyricsDoc,
  lineIdx: number,
  fromWordIdx: number,
  toWordIdx: number,
): LyricsDoc {
  const origLine = doc.lines[lineIdx]
  const origWords = origLine?.words
  if (
    !origWords ||
    fromWordIdx < 0 ||
    fromWordIdx >= origWords.length ||
    toWordIdx < 0 ||
    toWordIdx >= origWords.length ||
    fromWordIdx === toWordIdx
  ) {
    return doc
  }

  const nextDoc = cloneDoc(doc)
  const line = nextDoc.lines[lineIdx]
  const words = line.words!
  const slots = words.map((w) => ({
    start_ms: w.start_ms,
    end_ms: w.end_ms,
    _parked: w._parked,
  }))
  const texts = words.map((w) => w.text)
  const [moved] = texts.splice(fromWordIdx, 1)
  texts.splice(toWordIdx, 0, moved)

  for (let i = 0; i < words.length; i++) {
    const slot = slots[i]
    const updated: Word = {
      text: texts[i],
      start_ms: slot.start_ms,
    }
    if (slot.end_ms != null) updated.end_ms = slot.end_ms
    if (slot._parked) updated._parked = true
    words[i] = updated
  }

  normalizeWordsSpacing(words)
  line.text = words.map((w) => w.text).join('')
  return nextDoc
}

export function moveWordAcrossLines(
  doc: LyricsDoc,
  fromLineIdx: number,
  wordIdx: number,
  toLineIdx: number,
  toWordIdx?: number,
): LyricsDoc {
  if (fromLineIdx === toLineIdx) {
    if (toWordIdx == null) return doc
    return reorderWordInLine(doc, fromLineIdx, wordIdx, toWordIdx)
  }

  const srcLine = doc.lines[fromLineIdx]
  const dstLine = doc.lines[toLineIdx]
  if (!srcLine?.words?.[wordIdx] || !dstLine) return doc

  const nextDoc = cloneDoc(doc)
  const fromLine = nextDoc.lines[fromLineIdx]
  const toLine = nextDoc.lines[toLineIdx]
  const fromWords = fromLine.words!
  const toWords = toLine.words ?? (toLine.words = [])

  const [moved] = fromWords.splice(wordIdx, 1)
  delete moved.end_ms

  const insertIdx =
    toWordIdx != null ? Math.max(0, Math.min(toWords.length, toWordIdx)) : toWords.length

  if (!moved._parked) {
    const prevIdx = getPrevPlacedWordIndex(toWords, insertIdx)
    const nextIdx = getNextPlacedWordIndex(toWords, insertIdx - 1)
    const minBound =
      prevIdx !== -1
        ? (toWords[prevIdx].end_ms ?? toWords[prevIdx].start_ms + MIN_WORD_MS)
        : toLine.start_ms
    const maxBound =
      nextIdx !== -1 ? toWords[nextIdx].start_ms - MIN_WORD_MS : toLine.end_ms - MIN_WORD_MS
    if (maxBound >= minBound) {
      moved.start_ms = Math.max(minBound, Math.min(maxBound, moved.start_ms))
    } else {
      moved.start_ms = roundMs((minBound + maxBound) / 2)
    }
    if (prevIdx !== -1 && toWords[prevIdx].end_ms != null && toWords[prevIdx].end_ms! > moved.start_ms) {
      const prevEnd = Math.max(toWords[prevIdx].start_ms + MIN_WORD_MS, moved.start_ms)
      if (prevEnd <= moved.start_ms) {
        toWords[prevIdx].end_ms = prevEnd
      } else {
        delete toWords[prevIdx].end_ms
      }
    }
  }

  toWords.splice(insertIdx, 0, moved)

  normalizeWordsSpacing(fromWords)
  fromLine.text = fromWords.map((w) => w.text).join('')

  normalizeWordsSpacing(toWords)
  toLine.text = toWords.map((w) => w.text).join('')

  return nextDoc
}

function findNextPlayableTarget(
  doc: LyricsDoc,
  lineIdx: number,
  wordIdx: number,
): { nextLineIdx: number | null; nextWordIdx: number | null } {
  const words = doc.lines[lineIdx]?.words
  if (words) {
    const sameLineNext = getNextPlacedWordIndex(words, wordIdx)
    if (sameLineNext !== -1) {
      return { nextLineIdx: lineIdx, nextWordIdx: sameLineNext }
    }
  }
  for (let li = lineIdx + 1; li < doc.lines.length; li++) {
    const lw = doc.lines[li].words
    if (!lw || lw.length === 0) {
      // Pasted lyrics get their words when T starts timing the line.
      if (doc.lines[li].text.trim()) return { nextLineIdx: li, nextWordIdx: null }
      continue
    }
    const firstPlaced = getNextPlacedWordIndex(lw, -1)
    if (firstPlaced !== -1) {
      return { nextLineIdx: li, nextWordIdx: firstPlaced }
    }
  }
  return { nextLineIdx: null, nextWordIdx: null }
}

/**
 * Get a line without word times ready to be timed by hand from `stampMs`. Its words get a guess
 * that T then corrects one by one. The line before it ends here at the latest.
 */
export function startHandTiming(doc: LyricsDoc, lineIdx: number, stampMs: number): LyricsDoc {
  const line = doc.lines[lineIdx]
  if (!line || (line.words && line.words.length > 0)) return doc
  const tokens = tokenizeSimple(line.text)
  if (tokens.length === 0) return doc

  const start = roundMs(stampMs)
  const nextDoc = cloneDoc(doc)
  const target = nextDoc.lines[lineIdx]
  target.start_ms = start
  target.end_ms = start + tokens.length * GUESSED_WORD_MS
  target.words = tokens.map((text, i) => ({ text, start_ms: start + i * GUESSED_WORD_MS }))

  const previous = nextDoc.lines[lineIdx - 1]
  const lastWord = previous?.words?.filter((w) => !w._parked).at(-1)
  if (previous && lastWord && lastWord.start_ms < start) {
    const sungUntil = lastWord.end_ms ?? Math.min(start, lastWord.start_ms + 1000)
    previous.end_ms = Math.max(lastWord.start_ms + MIN_WORD_MS, Math.min(start, sungUntil))
  }
  return nextDoc
}

export function tapStampWord(
  doc: LyricsDoc,
  lineIdx: number,
  wordIdx: number,
  stampMs: number,
): { doc: LyricsDoc; nextLineIdx: number | null; nextWordIdx: number | null } {
  const origLine = doc.lines[lineIdx]
  const origWord = origLine?.words?.[wordIdx]
  if (!origLine || !origWord) {
    return { doc, nextLineIdx: null, nextWordIdx: null }
  }

  const nextDoc = cloneDoc(doc)
  const line = nextDoc.lines[lineIdx]
  const words = line.words!
  const w = words[wordIdx]

  const prevIdx = getPrevPlacedWordIndex(words, wordIdx)
  let clampedStamp = roundMs(stampMs)
  if (prevIdx !== -1) {
    const prev = words[prevIdx]
    clampedStamp = Math.max(prev.start_ms + MIN_WORD_MS, clampedStamp)
    if (prev.end_ms != null && prev.end_ms > clampedStamp) {
      prev.end_ms = Math.max(prev.start_ms + MIN_WORD_MS, clampedStamp)
    }
  }

  w.start_ms = clampedStamp
  delete w._parked
  if (w.end_ms != null && w.end_ms < clampedStamp + MIN_WORD_MS) {
    w.end_ms = clampedStamp + MIN_WORD_MS
  }

  let cursorMinNext =
    w.end_ms != null ? Math.max(w.start_ms + MIN_WORD_MS, w.end_ms) : w.start_ms + MIN_WORD_MS
  for (let i = wordIdx + 1; i < words.length; i++) {
    const fw = words[i]
    if (fw._parked) continue
    if (fw.start_ms < cursorMinNext) {
      fw.start_ms = cursorMinNext
      if (fw.end_ms != null && fw.end_ms < fw.start_ms + MIN_WORD_MS) {
        fw.end_ms = fw.start_ms + MIN_WORD_MS
      }
      cursorMinNext =
        fw.end_ms != null ? Math.max(fw.start_ms + MIN_WORD_MS, fw.end_ms) : fw.start_ms + MIN_WORD_MS
    } else {
      break
    }
  }

  if (prevIdx === -1) {
    line.start_ms = clampedStamp
  } else {
    line.start_ms = Math.min(line.start_ms, clampedStamp)
  }

  const lastPlacedIdx = getPrevPlacedWordIndex(words, words.length)
  const minLineEnd =
    lastPlacedIdx !== -1
      ? (words[lastPlacedIdx].end_ms ?? words[lastPlacedIdx].start_ms + MIN_WORD_MS)
      : clampedStamp + MIN_WORD_MS
  // The last word was marked after the line's guessed end: give it a normal length.
  const lastWordEnd =
    lastPlacedIdx === wordIdx && w.end_ms == null && line.end_ms < minLineEnd
      ? clampedStamp + GUESSED_WORD_MS
      : 0
  line.end_ms = Math.max(line.end_ms, line.start_ms + MIN_LINE_MS, minLineEnd, lastWordEnd)

  const { nextLineIdx, nextWordIdx } = findNextPlayableTarget(nextDoc, lineIdx, wordIdx)
  return { doc: nextDoc, nextLineIdx, nextWordIdx }
}

export function holdStartStampWord(
  doc: LyricsDoc,
  lineIdx: number,
  wordIdx: number,
  startMs: number,
): LyricsDoc {
  return tapStampWord(doc, lineIdx, wordIdx, startMs).doc
}

export function holdEndStampWord(
  doc: LyricsDoc,
  lineIdx: number,
  wordIdx: number,
  startMs: number,
  endMs: number,
): { doc: LyricsDoc; nextLineIdx: number | null; nextWordIdx: number | null } {
  const stamped = tapStampWord(doc, lineIdx, wordIdx, startMs)
  if (!stamped.doc.lines[lineIdx]?.words?.[wordIdx]) {
    return stamped
  }

  const line = stamped.doc.lines[lineIdx]
  const words = line.words!
  const w = words[wordIdx]
  const s = w.start_ms
  const e = Math.max(s + MIN_WORD_MS, roundMs(endMs))

  const nextIdx = getNextPlacedWordIndex(words, wordIdx)
  if (nextIdx !== -1) {
    const nextWord = words[nextIdx]
    if (e >= nextWord.start_ms - 15) {
      delete w.end_ms
      if (e > nextWord.start_ms) {
        nextWord.start_ms = e
        if (nextWord.end_ms != null && nextWord.end_ms < e + MIN_WORD_MS) {
          nextWord.end_ms = e + MIN_WORD_MS
        }
        let cursorMinNext =
          nextWord.end_ms != null
            ? Math.max(nextWord.start_ms + MIN_WORD_MS, nextWord.end_ms)
            : nextWord.start_ms + MIN_WORD_MS
        for (let i = nextIdx + 1; i < words.length; i++) {
          const fw = words[i]
          if (fw._parked) continue
          if (fw.start_ms < cursorMinNext) {
            fw.start_ms = cursorMinNext
            if (fw.end_ms != null && fw.end_ms < fw.start_ms + MIN_WORD_MS) {
              fw.end_ms = fw.start_ms + MIN_WORD_MS
            }
            cursorMinNext =
              fw.end_ms != null
                ? Math.max(fw.start_ms + MIN_WORD_MS, fw.end_ms)
                : fw.start_ms + MIN_WORD_MS
          } else {
            break
          }
        }
      }
    } else {
      w.end_ms = e
    }
  } else {
    w.end_ms = e
  }

  const lastPlacedIdx = getPrevPlacedWordIndex(words, words.length)
  const minLineEnd =
    lastPlacedIdx !== -1
      ? (words[lastPlacedIdx].end_ms ?? words[lastPlacedIdx].start_ms + MIN_WORD_MS)
      : e
  line.end_ms = Math.max(line.end_ms, line.start_ms + MIN_LINE_MS, e, minLineEnd)

  return stamped
}

export function stampLineEnd(
  doc: LyricsDoc,
  lineIdx: number,
  endMs: number,
): LyricsDoc {
  const origLine = doc.lines[lineIdx]
  if (!origLine) return doc

  const nextDoc = cloneDoc(doc)
  const line = nextDoc.lines[lineIdx]
  const lastPlacedIdx = line.words ? getPrevPlacedWordIndex(line.words, line.words.length) : -1
  const minFromWord = lastPlacedIdx !== -1 ? line.words![lastPlacedIdx].start_ms + MIN_WORD_MS : 0
  const clampedEnd = Math.max(line.start_ms + MIN_LINE_MS, minFromWord, roundMs(endMs))
  line.end_ms = clampedEnd

  if (line.words) {
    for (const w of line.words) {
      if (!w._parked && w.end_ms != null && w.end_ms > clampedEnd) {
        w.end_ms = Math.max(w.start_ms + MIN_WORD_MS, clampedEnd)
      }
    }
  }

  return nextDoc
}

export function nudgeSelection(
  doc: LyricsDoc,
  lineIdx: number,
  wordIdx: number | null,
  deltaMs: number,
): LyricsDoc {
  if (lineIdx < 0 || lineIdx >= doc.lines.length) return doc
  const delta = Math.round(deltaMs)
  if (!Number.isFinite(delta) || delta === 0) return doc

  if (wordIdx != null) {
    const w = doc.lines[lineIdx].words?.[wordIdx]
    if (!w || w._parked === true) return doc
    return moveWord(doc, lineIdx, wordIdx, w.start_ms + delta)
  }

  return moveLine(doc, lineIdx, delta, false)
}

export function splitLineAt(
  doc: LyricsDoc,
  lineIdx: number,
  splitMs: number,
): LyricsDoc {
  const origLine = doc.lines[lineIdx]
  if (!origLine) return doc
  if (origLine.end_ms - origLine.start_ms < MIN_LINE_MS * 2) return doc

  const nextDoc = cloneDoc(doc)
  const line = nextDoc.lines[lineIdx]
  const clampedSplit = Math.max(
    line.start_ms + MIN_LINE_MS,
    Math.min(line.end_ms - MIN_LINE_MS, roundMs(splitMs)),
  )

  const leftLine: Line = {
    text: line.text,
    start_ms: line.start_ms,
    end_ms: clampedSplit,
  }
  const rightLine: Line = {
    text: '',
    start_ms: clampedSplit,
    end_ms: line.end_ms,
  }
  if (line.role != null) {
    leftLine.role = line.role
    rightLine.role = line.role
  }

  if (line.words && line.words.length > 0) {
    const words = line.words
    let splitWordIdx = words.length
    for (let i = 0; i < words.length; i++) {
      if (!words[i]._parked && words[i].start_ms >= clampedSplit) {
        splitWordIdx = i
        break
      }
    }

    const leftWords = words.slice(0, splitWordIdx)
    const rightWords = words.slice(splitWordIdx)

    for (const w of leftWords) {
      if (!w._parked && w.end_ms != null && w.end_ms > clampedSplit) {
        if (clampedSplit - w.start_ms >= MIN_WORD_MS) {
          w.end_ms = clampedSplit
        } else {
          delete w.end_ms
        }
      }
    }

    normalizeWordsSpacing(leftWords)
    normalizeWordsSpacing(rightWords)

    leftLine.words = leftWords
    leftLine.text = leftWords.map((w) => w.text).join('')
    rightLine.words = rightWords
    rightLine.text = rightWords.map((w) => w.text).join('')
  }

  nextDoc.lines.splice(lineIdx, 1, leftLine, rightLine)
  return nextDoc
}

export function mergeLines(doc: LyricsDoc, firstLineIdx: number): LyricsDoc {
  if (firstLineIdx < 0 || firstLineIdx >= doc.lines.length - 1) return doc

  const nextDoc = cloneDoc(doc)
  const first = nextDoc.lines[firstLineIdx]
  const second = nextDoc.lines[firstLineIdx + 1]

  const startMs = Math.min(first.start_ms, second.start_ms)
  const endMs = Math.max(first.end_ms, second.end_ms, startMs + MIN_LINE_MS)
  const merged: Line = {
    text: '',
    start_ms: startMs,
    end_ms: endMs,
  }
  if (first.role != null) {
    merged.role = first.role
  }

  if (first.words || second.words) {
    const firstWords: Word[] =
      first.words && first.words.length > 0
        ? first.words
        : first.text.trim()
          ? [{ text: first.text.trim(), start_ms: first.start_ms }]
          : []
    const secondWords: Word[] =
      second.words && second.words.length > 0
        ? second.words
        : second.text.trim()
          ? [{ text: second.text.trim(), start_ms: second.start_ms }]
          : []
    const combined = [...firstWords, ...secondWords]
    normalizeWordsSpacing(combined)
    merged.words = combined
    merged.text = combined.map((w) => w.text).join('')
  } else {
    merged.text = [first.text.trim(), second.text.trim()].filter(Boolean).join(' ')
  }

  nextDoc.lines.splice(firstLineIdx, 2, merged)
  return nextDoc
}

export function addLine(
  doc: LyricsDoc,
  startMs: number,
  text = 'New line',
): { doc: LyricsDoc; lineIdx: number } {
  const nextDoc = cloneDoc(doc)
  const start = roundMs(startMs)
  const end = start + 2000
  const tokens = tokenizeSimple(text)
  const words: Word[] = tokens.map((tok, i) => ({
    text: tok,
    start_ms: Math.round(start + (i / tokens.length) * (end - start)),
  }))

  const newLine: Line = {
    text: tokens.join(''),
    start_ms: start,
    end_ms: end,
    words,
  }

  let insertIdx = nextDoc.lines.findIndex((l) => l.start_ms > start)
  if (insertIdx === -1) {
    insertIdx = nextDoc.lines.length
  }
  nextDoc.lines.splice(insertIdx, 0, newLine)
  return { doc: nextDoc, lineIdx: insertIdx }
}

export function deleteLine(doc: LyricsDoc, lineIdx: number): LyricsDoc {
  if (lineIdx < 0 || lineIdx >= doc.lines.length) return doc
  const nextDoc = cloneDoc(doc)
  nextDoc.lines.splice(lineIdx, 1)
  return nextDoc
}

export function setLineRole(
  doc: LyricsDoc,
  lineIdx: number,
  role: LineRole | null,
): LyricsDoc {
  if (lineIdx < 0 || lineIdx >= doc.lines.length) return doc
  const nextDoc = cloneDoc(doc)
  if (role === 'bg') {
    nextDoc.lines[lineIdx].role = 'bg'
  } else {
    delete nextDoc.lines[lineIdx].role
    delete nextDoc.lines[lineIdx]._shares_line
  }
  return nextDoc
}
