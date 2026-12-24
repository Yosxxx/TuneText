import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import type { Line, LyricsDoc, Word } from '../../types/lyrics.ts'
import {
  MIN_WORD_MS,
  MIN_LINE_MS,
  OVERLAP_TOLERANCE_MS,
  computeSubLanes,
  getNextPlacedWordIndex,
  getPrevPlacedWordIndex,
  getWordEffectiveEnd,
  trimWordRightChained,
  trimWordRightBreathGap,
  glueWordToNext,
  detachWordBreathGap,
  trimWordLeft,
  moveWord,
  moveLine,
  trimLineEdge,
  moveTrackForward,
  parkWord,
  unparkWordAt,
  interpolateRemainingParkedWords,
  reorderWordInLine,
  moveWordAcrossLines,
  startHandTiming,
  tapStampWord,
  holdStartStampWord,
  holdEndStampWord,
  stampLineEnd,
  nudgeSelection,
  splitLineAt,
  mergeLines,
  addLine,
  deleteLine,
  setLineRole,
} from '../editOps.ts'

function makeLine(start_ms: number, end_ms: number, words?: Word[], role?: 'bg' | null): Line {
  const line: Line = {
    text: words ? words.map((w) => w.text).join('') : 'line',
    start_ms,
    end_ms,
    words,
  }
  if (role !== undefined) line.role = role
  return line
}

function makeDoc(lines: Line[], duration_ms = 60_000): LyricsDoc {
  return {
    version: '1.0',
    metadata: {
      title: 'Test Song',
      artist: 'Test Artist',
      album: 'Test Album',
      duration_ms,
      instrumental: false,
      language: 'en',
    },
    lines,
  }
}

describe('editOps constants and placed-word helpers', () => {
  it('exposes expected minimum thresholds', () => {
    assert.equal(MIN_WORD_MS, 20)
    assert.equal(MIN_LINE_MS, 50)
    assert.equal(OVERLAP_TOLERANCE_MS, 20)
  })

  it('skips _parked words in getNextPlacedWordIndex, getPrevPlacedWordIndex, and getWordEffectiveEnd', () => {
    const line = makeLine(1000, 5000, [
      { text: 'a ', start_ms: 1000 },
      { text: 'p ', start_ms: 1500, _parked: true },
      { text: 'b ', start_ms: 2200, end_ms: 2600 },
      { text: 'c', start_ms: 3000 },
    ])

    assert.equal(getNextPlacedWordIndex(line.words!, 0), 2)
    assert.equal(getNextPlacedWordIndex(line.words!, 3), -1)
    assert.equal(getPrevPlacedWordIndex(line.words!, 2), 0)
    assert.equal(getPrevPlacedWordIndex(line.words!, 0), -1)

    assert.equal(getWordEffectiveEnd(line, 0), 2200)
    assert.equal(getWordEffectiveEnd(line, 2), 2600)
    assert.equal(getWordEffectiveEnd(line, 3), 5000)
  })
})

describe('computeSubLanes', () => {
  const cases: Array<{ name: string; lines: Line[]; expected: Array<0 | 1> }> = [
    {
      name: 'non-overlapping lines stay on lane 0',
      lines: [makeLine(1000, 2000), makeLine(2000, 3000), makeLine(3500, 4500)],
      expected: [0, 0, 0],
    },
    {
      name: '>20ms overlap stacks second line onto lane 1, then returns to lane 0',
      lines: [makeLine(1000, 2500), makeLine(2479, 3500), makeLine(3500, 4500)],
      expected: [0, 1, 0],
    },
    {
      name: '<=20ms micro-touch stays on lane 0',
      lines: [makeLine(1000, 2020), makeLine(2000, 3000), makeLine(2980, 4000)],
      expected: [0, 0, 0],
    },
    {
      name: 'role: bg ad-lib always routes to lane 1 without advancing lastLane0End',
      lines: [
        makeLine(1000, 2000),
        makeLine(2100, 4000, undefined, 'bg'),
        makeLine(2200, 3000),
      ],
      expected: [0, 1, 0],
    },
  ]

  for (const tc of cases) {
    it(tc.name, () => {
      assert.deepEqual(computeSubLanes(tc.lines), tc.expected)
    })
  }
})

describe('word edge trimming, breath gaps, and glue/detach', () => {
  it('trimWordRightChained moves next placed word start_ms and removes word.end_ms', () => {
    const doc = makeDoc([
      makeLine(1000, 4000, [
        { text: 'one ', start_ms: 1000, end_ms: 1400 },
        { text: 'parked ', start_ms: 1500, _parked: true },
        { text: 'two ', start_ms: 1800, end_ms: 2300 },
        { text: 'three', start_ms: 2500 },
      ]),
    ])
    const snapshot = structuredClone(doc)

    const next = trimWordRightChained(doc, 0, 0, 2000)
    assert.deepEqual(doc, snapshot, 'input doc must not be mutated')
    const words = next.lines[0].words!
    assert.equal(words[0].end_ms, undefined)
    assert.equal(words[2].start_ms, 2000)
    assert.equal(words[2].end_ms, 2300)

    // Clamps to [w.start_ms + MIN_WORD_MS, nextPlacedEnd - MIN_WORD_MS]
    const clampedHigh = trimWordRightChained(next, 0, 0, 2295)
    assert.equal(clampedHigh.lines[0].words![2].start_ms, 2280)

    // Last placed word updates line.end_ms
    const lastTrim = trimWordRightChained(doc, 0, 3, 4500)
    assert.equal(lastTrim.lines[0].end_ms, 4500)
  })

  it('trimWordRightBreathGap sets word.end_ms, clamps within [start+20, nextBoundary], and handles inverted bounds safely', () => {
    const doc = makeDoc([
      makeLine(1000, 3000, [
        { text: 'one ', start_ms: 1000 },
        { text: 'two', start_ms: 2000 },
      ]),
    ])

    const trimmed = trimWordRightBreathGap(doc, 0, 0, 1500)
    assert.equal(trimmed.lines[0].words![0].end_ms, 1500)

    const clampedLow = trimWordRightBreathGap(doc, 0, 0, 1005)
    assert.equal(clampedLow.lines[0].words![0].end_ms, 1020)

    const clampedHigh = trimWordRightBreathGap(doc, 0, 0, 2500)
    assert.equal(clampedHigh.lines[0].words![0].end_ms, 2000)

    // Inverted bounds: nextBoundary - word.start_ms < MIN_WORD_MS (only 10ms gap)
    const tightDoc = makeDoc([
      makeLine(1000, 2000, [
        { text: 'one ', start_ms: 1000 },
        { text: 'two', start_ms: 1010 },
      ]),
    ])
    const safeTight = trimWordRightBreathGap(tightDoc, 0, 0, 1050)
    const w0End = safeTight.lines[0].words![0].end_ms
    assert.ok(w0End == null || w0End <= 1010, 'must never violate word.end_ms <= nextBoundary')
  })

  it('glueWordToNext removes end_ms and detachWordBreathGap sets explicit end_ms', () => {
    const doc = makeDoc([
      makeLine(1000, 3000, [
        { text: 'one ', start_ms: 1000, end_ms: 1400 },
        { text: 'two', start_ms: 2000 },
      ]),
    ])

    const glued = glueWordToNext(doc, 0, 0)
    assert.equal(glued.lines[0].words![0].end_ms, undefined)

    const detached = detachWordBreathGap(glued, 0, 0, 150)
    const endMs = detached.lines[0].words![0].end_ms
    assert.equal(typeof endMs, 'number')
    assert.ok(endMs! >= 1020 && endMs! < 2000)
  })

  it('trimWordLeft updates line.start_ms on word 0 and clamps prevPlaced.end_ms when breath gap overlaps', () => {
    const doc = makeDoc([
      makeLine(1000, 3000, [
        { text: 'one ', start_ms: 1000, end_ms: 1500 },
        { text: 'two', start_ms: 1800 },
      ]),
    ])

    // Trimming word 0 earlier updates line.start_ms
    const left0 = trimWordLeft(doc, 0, 0, 800)
    assert.equal(left0.lines[0].words![0].start_ms, 800)
    assert.ok(left0.lines[0].start_ms <= 800)

    // Trimming word 1 left into prevPlaced's explicit breath gap clamps prevPlaced.end_ms safely
    const left1 = trimWordLeft(doc, 0, 1, 1300)
    const w0 = left1.lines[0].words![0]
    const w1 = left1.lines[0].words![1]
    assert.ok(w0.end_ms! <= w1.start_ms, 'prevPlaced.end_ms <= word.start_ms must hold')
    assert.ok(w0.end_ms! >= w0.start_ms + MIN_WORD_MS)
    assert.ok(w1.start_ms >= 1020 && w1.start_ms <= 2980)
  })

  it('moveWord shifts placed word within valid bounds', () => {
    const doc = makeDoc([
      makeLine(1000, 4000, [
        { text: 'one ', start_ms: 1000, end_ms: 1400 },
        { text: 'two ', start_ms: 1600, end_ms: 2000 },
        { text: 'three', start_ms: 2600 },
      ]),
    ])

    const moved = moveWord(doc, 0, 1, 1900)
    assert.equal(moved.lines[0].words![1].start_ms, 1900)
    assert.ok((moved.lines[0].words![1].end_ms ?? 2600) <= 2600)
  })

  it('treats _parked words as a no-op across trim, move, glue, and detach operations', () => {
    const doc = makeDoc([
      makeLine(1000, 3000, [
        { text: 'a ', start_ms: 1000 },
        { text: 'parked ', start_ms: 1500, _parked: true },
        { text: 'b', start_ms: 2200 },
      ]),
    ])

    assert.deepEqual(trimWordRightChained(doc, 0, 1, 1900), doc)
    assert.deepEqual(trimWordRightBreathGap(doc, 0, 1, 1800), doc)
    assert.deepEqual(glueWordToNext(doc, 0, 1), doc)
    assert.deepEqual(detachWordBreathGap(doc, 0, 1), doc)
    assert.deepEqual(trimWordLeft(doc, 0, 1, 1200), doc)
    assert.deepEqual(moveWord(doc, 0, 1, 1700), doc)
  })
})

describe('park, unpark, interpolation, and word reordering', () => {
  it('parkWord marks _parked and removes end_ms; unparkWordAt clamps within placed neighbors', () => {
    const doc = makeDoc([
      makeLine(1000, 4000, [
        { text: 'a ', start_ms: 1000 },
        { text: 'b ', start_ms: 1500, end_ms: 1900 },
        { text: 'c', start_ms: 2500 },
      ]),
    ])

    const parked = parkWord(doc, 0, 1)
    assert.equal(parked.lines[0].words![1]._parked, true)
    assert.equal(parked.lines[0].words![1].end_ms, undefined)

    // Unpark at an out-of-bounds low timestamp -> clamped >= prevPlaced.start_ms + 20
    const unparkedLow = unparkWordAt(parked, 0, 1, 500)
    assert.equal(unparkedLow.lines[0].words![1]._parked, undefined)
    assert.equal(unparkedLow.lines[0].words![1].start_ms, 1020)

    // Unpark at an out-of-bounds high timestamp -> clamped <= nextPlaced.start_ms - 20
    const unparkedHigh = unparkWordAt(parked, 0, 1, 3000)
    assert.equal(unparkedHigh.lines[0].words![1].start_ms, 2480)
  })

  it('interpolateRemainingParkedWords distributes contiguous parked runs and strips _parked', () => {
    const doc = makeDoc([
      makeLine(1000, 4000, [
        { text: 'a ', start_ms: 1000, end_ms: 1400 },
        { text: 'p1 ', start_ms: 0, _parked: true },
        { text: 'p2 ', start_ms: 0, _parked: true },
        { text: 'b', start_ms: 2600 },
      ]),
    ])

    const finalized = interpolateRemainingParkedWords(doc)
    const words = finalized.lines[0].words!
    for (const w of words) {
      assert.notEqual(w._parked, true)
    }
    assert.ok(words[1].start_ms >= 1400)
    assert.ok(words[1].start_ms < words[2].start_ms)
    assert.ok(words[2].start_ms < 2600)
  })

  it('reorderWordInLine and moveWordAcrossLines update words and text without mutating input', () => {
    const doc = makeDoc([
      makeLine(1000, 3000, [
        { text: 'first ', start_ms: 1000 },
        { text: 'second', start_ms: 2000 },
      ]),
      makeLine(3500, 5000, [{ text: 'third', start_ms: 3500 }]),
    ])
    const snapshot = structuredClone(doc)

    const reordered = reorderWordInLine(doc, 0, 0, 1)
    assert.deepEqual(doc, snapshot)
    assert.equal(reordered.lines[0].words?.length, 2)
    assert.match(reordered.lines[0].text, /second.*first/)

    const movedAcross = moveWordAcrossLines(doc, 0, 1, 1, 0)
    assert.equal(movedAcross.lines[0].words?.length, 1)
    assert.equal(movedAcross.lines[1].words?.length, 2)
  })
})

describe('stamping, line operations, split/merge, and immutability', () => {
  it('tapStampWord updates line.start_ms on word 0, clears _parked, and advances selection', () => {
    const doc = makeDoc([
      makeLine(2000, 4000, [
        { text: 'one ', start_ms: 2000, _parked: true },
        { text: 'two', start_ms: 2500 },
      ]),
      makeLine(5000, 7000, [{ text: 'three', start_ms: 5000 }]),
    ])
    const snapshot = structuredClone(doc)

    const step1 = tapStampWord(doc, 0, 0, 1800)
    assert.deepEqual(doc, snapshot)
    assert.equal(step1.doc.lines[0].words![0].start_ms, 1800)
    assert.equal(step1.doc.lines[0].words![0]._parked, undefined)
    assert.equal(step1.doc.lines[0].start_ms, 1800)
    assert.equal(step1.nextLineIdx, 0)
    assert.equal(step1.nextWordIdx, 1)

    const step2 = tapStampWord(step1.doc, 0, 1, 2400)
    assert.equal(step2.nextLineIdx, 1)
    assert.equal(step2.nextWordIdx, 0)

    const step3 = tapStampWord(step2.doc, 1, 0, 5200)
    assert.equal(step3.nextLineIdx, null)
    assert.equal(step3.nextWordIdx, null)
  })

  it('holdStartStampWord, holdEndStampWord, stampLineEnd, and nudgeSelection work accurately', () => {
    const doc = makeDoc([
      makeLine(1000, 3000, [
        { text: 'one ', start_ms: 1000, _parked: true },
        { text: 'two', start_ms: 2200 },
      ]),
    ])

    const started = holdStartStampWord(doc, 0, 0, 1100)
    assert.equal(started.lines[0].words![0].start_ms, 1100)
    assert.equal(started.lines[0].words![0]._parked, undefined)

    // holdEndStampWord with breath gap (< nextPlaced.start_ms - 15)
    const endedGap = holdEndStampWord(started, 0, 0, 1100, 1600)
    assert.equal(endedGap.doc.lines[0].words![0].start_ms, 1100)
    assert.equal(endedGap.doc.lines[0].words![0].end_ms, 1600)
    assert.equal(endedGap.nextLineIdx, 0)
    assert.equal(endedGap.nextWordIdx, 1)

    // holdEndStampWord near nextPlaced (>= nextPlaced.start_ms - 15) chains cleanly
    const endedChain = holdEndStampWord(started, 0, 0, 1100, 2195)
    assert.equal(endedChain.doc.lines[0].words![0].end_ms, undefined)

    const stampedEnd = stampLineEnd(endedGap.doc, 0, 3500)
    assert.equal(stampedEnd.lines[0].end_ms, 3500)

    const nudged = nudgeSelection(stampedEnd, 0, 1, 100)
    assert.equal(nudged.lines[0].words![1].start_ms, 2300)
  })

  it('moveLine, trimLineEdge, moveTrackForward, addLine, deleteLine, setLineRole maintain invariants', () => {
    const doc = makeDoc([
      makeLine(1000, 2000, [{ text: 'a', start_ms: 1000 }]),
      makeLine(2500, 3500, [{ text: 'b', start_ms: 2500 }]),
    ])
    const snapshot = structuredClone(doc)

    const movedRipple = moveLine(doc, 0, 300, true)
    assert.deepEqual(doc, snapshot)
    assert.equal(movedRipple.lines[0].start_ms, 1300)
    assert.equal(movedRipple.lines[1].start_ms, 2800)

    const trimmedLine = trimLineEdge(doc, 0, 'end', 2200, true)
    assert.equal(trimmedLine.lines[0].end_ms, 2200)
    assert.equal(trimmedLine.lines[1].start_ms, 2700)

    const trackFwd = moveTrackForward(doc, 1, 500)
    assert.equal(trackFwd.lines[0].start_ms, 1000)
    assert.equal(trackFwd.lines[1].start_ms, 3000)

    const added = addLine(doc, 4000, 'new line')
    assert.equal(added.doc.lines.length, 3)
    assert.equal(added.lineIdx, 2)

    const withBg = setLineRole(added.doc, 2, 'bg')
    assert.equal(withBg.lines[2].role, 'bg')

    const deleted = deleteLine(withBg, 2)
    assert.equal(deleted.lines.length, 2)
  })

  it('splitLineAt and mergeLines split and recombine lines immutably', () => {
    const doc = makeDoc([
      makeLine(1000, 4000, [
        { text: 'hello ', start_ms: 1000 },
        { text: 'big ', start_ms: 2000 },
        { text: 'world', start_ms: 3000 },
      ]),
    ])
    const snapshot = structuredClone(doc)

    const split = splitLineAt(doc, 0, 2000)
    assert.deepEqual(doc, snapshot, 'input doc must not be mutated by splitLineAt')
    assert.equal(split.lines.length, 2)
    assert.equal(split.lines[0].words?.length, 1)
    assert.equal(split.lines[1].words?.length, 2)
    assert.ok(split.lines[0].end_ms <= split.lines[1].start_ms)

    const merged = mergeLines(split, 0)
    assert.equal(merged.lines.length, 1)
    assert.equal(merged.lines[0].words?.length, 3)
    assert.equal(merged.lines[0].start_ms, split.lines[0].start_ms)
    assert.equal(merged.lines[0].end_ms, split.lines[1].end_ms)
  })
})

describe('startHandTiming', () => {
  const plainDoc = (): LyricsDoc => ({
    version: '1.0',
    metadata: { title: '', artist: '', album: '', duration_ms: 60000, instrumental: false, language: 'en' },
    lines: [
      { text: 'one two', start_ms: 5000, end_ms: 9000 },
      { text: 'three four', start_ms: 30000, end_ms: 34000 },
    ],
  })

  it('lets pasted lyrics be timed with T, line after line', () => {
    let doc = startHandTiming(plainDoc(), 0, 1000)
    // Nothing counts as timed before T was pressed for it.
    assert.deepEqual(doc.lines[0].words!.map((w) => w._parked), [true, true])

    const first = tapStampWord(doc, 0, 0, 1000)
    assert.deepEqual([first.nextLineIdx, first.nextWordIdx], [0, 1])
    const second = tapStampWord(first.doc, 0, 1, 1500)
    assert.equal(second.nextLineIdx, 1)

    doc = tapStampWord(startHandTiming(second.doc, 1, 2200), 1, 0, 2200).doc
    const [a, b] = doc.lines
    assert.deepEqual(a.words!.map((w) => [w.text, w.start_ms, w._parked]), [
      ['one ', 1000, undefined],
      ['two', 1500, undefined],
    ])
    assert.deepEqual([a.start_ms, a.end_ms], [1000, 2200])
    assert.equal(b.start_ms, 2200)
    assert.ok(b.end_ms < 5000, 'the guessed place at 30 seconds is gone')
    const last = tapStampWord(doc, 1, 1, 9000).doc.lines[1]
    assert.equal(last.end_ms, 9350, 'a late last word still gets a normal length')
  })

  it('does not touch lines that already have words, or empty lines', () => {
    const timed = startHandTiming(plainDoc(), 0, 1000)
    assert.equal(startHandTiming(timed, 0, 4000), timed)
    const empty = plainDoc()
    empty.lines[0].text = ' '
    assert.equal(startHandTiming(empty, 0, 1000), empty)
  })
})
