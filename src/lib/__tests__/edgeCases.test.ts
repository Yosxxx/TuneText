import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import type { Line, LyricsDoc, Word } from '../../types/lyrics.ts'
import {
  MIN_LINE_MS,
  MIN_WORD_MS,
  computeSubLanes,
  detachWordBreathGap,
  interpolateRemainingParkedWords,
  mergeLines,
  moveLine,
  moveWord,
  splitLineAt,
  tapStampWord,
  trimLineEdge,
  trimWordLeft,
  trimWordRightBreathGap,
  trimWordRightChained,
} from '../editOps.ts'
import { applyQuickFix, scanIssues } from '../issues.ts'
import { retimeLineFromText } from '../textDiff.ts'

function makeLine(start_ms: number, end_ms: number, words?: Word[], role?: 'bg' | null): Line {
  const line: Line = {
    text: words ? words.map((w) => w.text).join('') : 'sample',
    start_ms,
    end_ms,
    words,
  }
  if (role !== undefined) line.role = role
  return line
}

function makeDoc(lines: Line[]): LyricsDoc {
  return {
    version: '1.0',
    metadata: {
      title: 'Edge Suite',
      artist: 'Challenger',
      album: 'Gate 2',
      duration_ms: 120_000,
      instrumental: false,
      language: 'en',
    },
    lines,
  }
}

describe('Gate 2 boundary, scaling, and edge-case checks (passing)', () => {
  it('handles empty docs, all-parked lines, and zero-duration lines safely', () => {
    assert.deepEqual(computeSubLanes([]), [])
    assert.deepEqual(scanIssues(makeDoc([])), [])

    const allParked = makeDoc([
      makeLine(1000, 2000, [
        { text: 'one ', start_ms: 1000, _parked: true },
        { text: 'two', start_ms: 1500, _parked: true },
      ]),
    ])
    assert.deepEqual(
      scanIssues(allParked).map((i) => i.kind),
      ['parked_word', 'parked_word'],
    )
    assert.deepEqual(trimWordRightChained(allParked, 0, 0, 1800), allParked)

    const tapped = tapStampWord(allParked, 0, 0, 1100)
    assert.equal(tapped.doc.lines[0].words![0]._parked, undefined)
    assert.equal(tapped.doc.lines[0].words![0].start_ms, 1100)
    // The next word is the next one sung, also when it has no time yet.
    assert.deepEqual([tapped.nextLineIdx, tapped.nextWordIdx], [0, 1])

    const zeroDur = makeDoc([makeLine(1000, 1000, [])])
    assert.deepEqual(
      scanIssues(zeroDur).map((i) => i.kind),
      ['short_line'],
    )
    assert.deepEqual(splitLineAt(zeroDur, 0, 1000), zeroDur)
  })

  it('sanitizes negative and NaN timestamps without producing NaN or negative values', () => {
    const doc = makeDoc([
      makeLine(1000, 2000, [
        { text: 'a ', start_ms: 1000, end_ms: 1400 },
        { text: 'b', start_ms: 1600 },
      ]),
    ])

    const ops: LyricsDoc[] = [
      trimWordRightChained(doc, 0, 0, NaN),
      trimWordRightChained(doc, 0, 0, -500),
      trimWordRightBreathGap(doc, 0, 0, NaN),
      trimWordLeft(doc, 0, 0, NaN),
      moveWord(doc, 0, 0, NaN),
      trimLineEdge(doc, 0, 'start', NaN),
      trimLineEdge(doc, 0, 'end', NaN),
      moveLine(doc, 0, NaN),
      tapStampWord(doc, 0, 0, NaN).doc,
    ]

    for (const out of ops) {
      for (const l of out.lines) {
        assert.ok(Number.isInteger(l.start_ms) && l.start_ms >= 0)
        assert.ok(Number.isInteger(l.end_ms) && l.end_ms >= 0)
        for (const w of l.words ?? []) {
          assert.ok(Number.isInteger(w.start_ms) && w.start_ms >= 0)
          if (w.end_ms != null) {
            assert.ok(Number.isInteger(w.end_ms) && w.end_ms >= 0)
          }
        }
      }
    }
  })

  it('clamps breath gaps against next placed word while skipping _parked neighbors', () => {
    const doc = makeDoc([
      makeLine(1000, 3000, [
        { text: 'a ', start_ms: 1000 },
        { text: 'parked ', start_ms: 1100, _parked: true },
        { text: 'b', start_ms: 2000 },
      ]),
    ])

    const detached = detachWordBreathGap(doc, 0, 0, 150)
    assert.equal(detached.lines[0].words![0].end_ms, 1850)

    const clamped = trimWordRightBreathGap(doc, 0, 0, 2500)
    assert.equal(clamped.lines[0].words![0].end_ms, 2000)
  })

  it('handles repeated identical tokens in LCS ("la la la" -> "la la")', () => {
    const line = makeLine(1000, 4000, [
      { text: 'la ', start_ms: 1000 },
      { text: 'la ', start_ms: 2000 },
      { text: 'la', start_ms: 3000 },
    ])
    const shortened = retimeLineFromText(line, 'la la')
    assert.equal(shortened.words?.length, 2)
    assert.equal(shortened.words?.[0]?.start_ms, 1000)
    assert.equal(shortened.words?.[1]?.start_ms, 2000)
    assert.equal(shortened.words?.[1]?.end_ms, undefined)
  })

  it('preserves _parked flags and explicit end_ms when splitting and merging cleanly', () => {
    const doc = makeDoc([
      makeLine(1000, 4000, [
        { text: 'a ', start_ms: 1000, end_ms: 1400 },
        { text: 'p1 ', start_ms: 0, _parked: true },
        { text: 'b ', start_ms: 2000, end_ms: 2500 },
        { text: 'p2 ', start_ms: 0, _parked: true },
        { text: 'c', start_ms: 3000 },
      ]),
    ])
    const split = splitLineAt(doc, 0, 2000)
    assert.equal(split.lines.length, 2)
    assert.equal(split.lines[0].words?.[1]._parked, true)
    assert.equal(split.lines[1].words?.[1]._parked, true)

    const merged = mergeLines(split, 0)
    assert.equal(merged.lines.length, 1)
    assert.equal(merged.lines[0].words?.length, 5)
    assert.equal(merged.lines[0].words?.[0].end_ms, 1400)
    assert.equal(merged.lines[0].words?.[2].end_ms, 2500)
  })

  it('treats applyQuickFix as idempotent (deepEqual) and immutable across all fix kinds', () => {
    const messy = makeDoc([
      makeLine(1000, 8000, [
        { text: 'a ', start_ms: 1000 },
        { text: 'p ', start_ms: 0, _parked: true },
        { text: 'b ', start_ms: 4000 },
        { text: 'c ', start_ms: 3900 },
        { text: 'd', start_ms: 4050 },
      ]),
      makeLine(7500, 9000, [{ text: 'overlap', start_ms: 7500 }]),
      makeLine(9100, 9250, [
        { text: 'c1 ', start_ms: 9100 },
        { text: 'c2 ', start_ms: 9150 },
        { text: 'c3', start_ms: 9200 },
      ]),
    ])
    const snapshot = structuredClone(messy)
    for (const iss of scanIssues(messy)) {
      for (const fix of iss.quickFixes) {
        const once = applyQuickFix(messy, fix)
        const twice = applyQuickFix(once, fix)
        assert.deepEqual(twice, once, `quick fix ${fix.kind} should be idempotent`)
      }
    }
    assert.deepEqual(messy, snapshot)
  })

  it('scales computeSubLanes, scanIssues (600 lines) and LCS DP (500 words) within budget', () => {
    const lines: Line[] = Array.from({ length: 600 }, (_, i) => {
      const s = i * 1000
      return makeLine(s, s + 1200, [
        { text: 'w1 ', start_ms: s },
        { text: 'w2 ', start_ms: s + 400 },
        { text: 'w3', start_ms: s + 800 },
      ])
    })
    const bigWords: Word[] = Array.from({ length: 500 }, (_, i) => ({
      text: `w${i}${i < 499 ? ' ' : ''}`,
      start_ms: i * 100,
    }))
    const bigLine = makeLine(0, 50_000, bigWords)
    const newBigText = Array.from({ length: 500 }, (_, i) => (i % 20 === 0 ? `alt${i}` : `w${i}`)).join(' ')

    const t0 = performance.now()
    const lanes = computeSubLanes(lines)
    const issues = scanIssues(makeDoc(lines))
    const retimed = retimeLineFromText(bigLine, newBigText)
    const elapsedMs = performance.now() - t0

    assert.equal(lanes.length, 600)
    assert.ok(issues.length > 0)
    assert.equal(retimed.words?.length, 500)
    assert.ok(elapsedMs < 1000, `expected < 1000ms, took ${elapsedMs.toFixed(2)}ms`)
  })
})

describe('Gate 2 reproducible edge-case regressions', () => {
  it('splitLineAt must not clamp leftWords[i].end_ms past leftLine.end_ms (splitMs)', () => {
    const doc = makeDoc([
      makeLine(1000, 2000, [
        { text: 'hello ', start_ms: 1000, end_ms: 1200 },
        { text: 'world', start_ms: 1490, end_ms: 1800 },
      ]),
    ])
    const split = splitLineAt(doc, 0, 1500)
    const leftLine = split.lines[0]
    for (const w of leftLine.words ?? []) {
      if (!w._parked && w.end_ms != null) {
        assert.ok(
          w.end_ms <= leftLine.end_ms,
          `left word end_ms (${w.end_ms}) exceeded leftLine.end_ms (${leftLine.end_ms})`,
        )
      }
    }
  })

  it('interpolateRemainingParkedWords must keep start_ms <= nextPlaced.start_ms when gap < MIN_WORD_MS', () => {
    const doc = makeDoc([
      makeLine(1000, 2000, [
        { text: 'a ', start_ms: 1000 },
        { text: 'p ', start_ms: 0, _parked: true },
        { text: 'b', start_ms: 1010 },
      ]),
    ])
    const finalized = interpolateRemainingParkedWords(doc)
    const words = finalized.lines[0].words!
    assert.ok(
      words[1].start_ms <= words[2].start_ms,
      `interpolated word start_ms (${words[1].start_ms}) exceeded next word start_ms (${words[2].start_ms})`,
    )
    assert.equal(
      scanIssues(finalized).some((i) => i.kind === 'out_of_order_word'),
      false,
    )
  })

  it('trimWordLeft and moveWord on word 0 must not shrink line below MIN_LINE_MS', () => {
    const doc = makeDoc([
      makeLine(1000, 1200, [{ text: 'hello', start_ms: 1000 }]),
    ])
    const trimmed = trimWordLeft(doc, 0, 0, 1180)
    assert.ok(
      trimmed.lines[0].end_ms - trimmed.lines[0].start_ms >= MIN_LINE_MS,
      `trimWordLeft shrunk line to ${trimmed.lines[0].end_ms - trimmed.lines[0].start_ms}ms < MIN_LINE_MS`,
    )

    const moved = moveWord(doc, 0, 0, 1180)
    assert.ok(
      moved.lines[0].end_ms - moved.lines[0].start_ms >= MIN_LINE_MS,
      `moveWord shrunk line to ${moved.lines[0].end_ms - moved.lines[0].start_ms}ms < MIN_LINE_MS`,
    )
  })

  it('applyQuickFix trim_overlap must not orphan words past prevLine.end_ms (and scanIssues must detect start_ms > line.end_ms)', () => {
    const doc = makeDoc([
      makeLine(1000, 3000, [
        { text: 'a ', start_ms: 1000 },
        { text: 'b', start_ms: 2800 },
      ]),
      makeLine(2500, 4000, [{ text: 'c', start_ms: 2500 }]),
    ])
    const overlapIssue = scanIssues(doc).find((i) => i.kind === 'line_overlap')
    assert.ok(overlapIssue)
    // Word b starts after the next line, so the fix would crush it and is not offered.
    assert.equal(overlapIssue.quickFixes.some((f) => f.kind === 'trim_overlap'), false)
    const trimFix = { kind: 'trim_overlap' as const, label: '', lineIdx: 1, otherLineIdx: 0 }
    const fixed = applyQuickFix(doc, trimFix)
    const prevLine = fixed.lines[0]
    const lastWord = prevLine.words![1]
    assert.ok(
      lastWord.start_ms + MIN_WORD_MS <= prevLine.end_ms ||
        scanIssues(fixed).some((i) => i.kind === 'out_of_order_word' || i.kind === 'short_word'),
      `trim_overlap left word.start_ms=${lastWord.start_ms} > prevLine.end_ms=${prevLine.end_ms} with 0 issues reported`,
    )
  })
})
