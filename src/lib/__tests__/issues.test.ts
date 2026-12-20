import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import type { Line, LyricsDoc, Word } from '../../types/lyrics.ts'
import { scanIssues, applyQuickFix } from '../issues.ts'

function makeLine(start_ms: number, end_ms: number, words?: Word[], role?: 'bg' | null): Line {
  const line: Line = {
    text: words ? words.map((w) => w.text).join('') : 'sample text',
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
      title: 'Issue Test',
      artist: 'Tester',
      album: 'Suite',
      duration_ms: 120_000,
      instrumental: false,
      language: 'en',
    },
    lines,
  }
}

describe('scanIssues basic checks and thresholds', () => {
  it('returns empty array for null doc or clean lines', () => {
    assert.deepEqual(scanIssues(null), [])
    const clean = makeDoc([
      makeLine(1000, 2000, [
        { text: 'one ', start_ms: 1000 },
        { text: 'two', start_ms: 1500 },
      ]),
      makeLine(2000, 3200, [
        { text: 'three ', start_ms: 2000 },
        { text: 'four', start_ms: 2600 },
      ]),
    ])
    assert.deepEqual(scanIssues(clean), [])
  })

  it('flags short_word (<60ms) and resolves via spread_words', () => {
    const doc = makeDoc([
      makeLine(1000, 1500, [
        { text: 'tiny ', start_ms: 1000 },
        { text: 'word', start_ms: 1059 }, // 59ms
      ]),
    ])
    const issues = scanIssues(doc)
    const shortWord = issues.find((i) => i.kind === 'short_word')
    assert.ok(shortWord)
    assert.equal(shortWord.severity, 'warning')
    assert.equal(shortWord.wordIdx, 0)

    const fix = shortWord.quickFixes.find((f) => f.kind === 'spread_words')
    assert.ok(fix)
    const fixedDoc = applyQuickFix(doc, fix)
    assert.equal(
      scanIssues(fixedDoc).some((i) => i.kind === 'short_word'),
      false,
    )

    // 60ms exact boundary is NOT flagged
    const okDoc = makeDoc([
      makeLine(1000, 1500, [
        { text: 'ok ', start_ms: 1000 },
        { text: 'word', start_ms: 1060 },
      ]),
    ])
    assert.equal(
      scanIssues(okDoc).some((i) => i.kind === 'short_word'),
      false,
    )
  })

  it('flags out_of_order_word (error) and resolves via fix_word_order', () => {
    const doc = makeDoc([
      makeLine(1000, 3000, [
        { text: 'first ', start_ms: 1500 },
        { text: 'second ', start_ms: 1200 },
        { text: 'third', start_ms: 2200 },
      ]),
    ])
    const issues = scanIssues(doc)
    const ooo = issues.find((i) => i.kind === 'out_of_order_word')
    assert.ok(ooo)
    assert.equal(ooo.severity, 'error')

    const fix = ooo.quickFixes.find((f) => f.kind === 'fix_word_order')
    assert.ok(fix)
    const fixedDoc = applyQuickFix(doc, fix)
    assert.equal(
      scanIssues(fixedDoc).some((i) => i.kind === 'out_of_order_word'),
      false,
    )
  })

  it('flags short_line (<300ms) and does not flag 300ms', () => {
    const doc = makeDoc([makeLine(1000, 1299)])
    const issues = scanIssues(doc)
    const shortLine = issues.find((i) => i.kind === 'short_line')
    assert.ok(shortLine)
    assert.equal(shortLine.severity, 'warning')

    const okDoc = makeDoc([makeLine(1000, 1300)])
    assert.equal(
      scanIssues(okDoc).some((i) => i.kind === 'short_line'),
      false,
    )
  })

  it('flags held_last_word (>3500ms) and resolves via cap_held_word', () => {
    const doc = makeDoc([
      makeLine(1000, 5000, [
        { text: 'lead ', start_ms: 1000 },
        { text: 'hold', start_ms: 1499 }, // 3501ms to line.end_ms
      ]),
    ])
    const issues = scanIssues(doc)
    const held = issues.find((i) => i.kind === 'held_last_word')
    assert.ok(held)
    assert.equal(held.severity, 'warning')

    const fix = held.quickFixes.find((f) => f.kind === 'cap_held_word')
    assert.ok(fix)
    const fixedDoc = applyQuickFix(doc, fix)
    assert.equal(
      scanIssues(fixedDoc).some((i) => i.kind === 'held_last_word'),
      false,
    )

    // 3500ms exact is NOT flagged
    const okDoc = makeDoc([
      makeLine(1000, 4500, [{ text: 'hold', start_ms: 1000 }]),
    ])
    assert.equal(
      scanIssues(okDoc).some((i) => i.kind === 'held_last_word'),
      false,
    )
  })

  it('flags crammed_line (<100ms/word for >=2 placed words) and resolves via spread_words', () => {
    const doc = makeDoc([
      makeLine(1000, 1350, [
        { text: 'a ', start_ms: 1000 },
        { text: 'b ', start_ms: 1090 },
        { text: 'c ', start_ms: 1180 },
        { text: 'd', start_ms: 1270 },
      ]), // 350ms / 4 = 87.5ms/word
    ])
    const issues = scanIssues(doc)
    const crammed = issues.find((i) => i.kind === 'crammed_line')
    assert.ok(crammed)
    assert.equal(crammed.severity, 'warning')

    const fix = crammed.quickFixes.find((f) => f.kind === 'spread_words')
    assert.ok(fix)
    const fixedDoc = applyQuickFix(doc, fix)
    assert.equal(
      scanIssues(fixedDoc).some((i) => i.kind === 'crammed_line'),
      false,
    )
  })

  it('flags parked_word and resolves via unpark_word', () => {
    const doc = makeDoc([
      makeLine(1000, 3000, [
        { text: 'a ', start_ms: 1000 },
        { text: 'parked ', start_ms: 1400, _parked: true },
        { text: 'b', start_ms: 2200 },
      ]),
    ])
    const issues = scanIssues(doc)
    const parked = issues.find((i) => i.kind === 'parked_word')
    assert.ok(parked)
    assert.equal(parked.severity, 'warning')

    const fix = parked.quickFixes.find((f) => f.kind === 'unpark_word')
    assert.ok(fix)
    const fixedDoc = applyQuickFix(doc, fix)
    assert.equal(
      scanIssues(fixedDoc).some((i) => i.kind === 'parked_word'),
      false,
    )
  })
})

describe('long_word breath-gap awareness', () => {
  it('flags non-last chained word (end_ms == null) >2500ms, while suppressing detached word (end_ms != null)', () => {
    const chainedDoc = makeDoc([
      makeLine(1000, 5000, [
        { text: 'long ', start_ms: 1000 },
        { text: 'next', start_ms: 3600 }, // 2600ms chained gap
      ]),
    ])
    const issues = scanIssues(chainedDoc)
    const longIssue = issues.find((i) => i.kind === 'long_word')
    assert.ok(longIssue)
    assert.equal(longIssue.severity, 'warning')

    const fix = longIssue.quickFixes.find((f) => f.kind === 'insert_breath_gap')
    assert.ok(fix)
    const fixedDoc = applyQuickFix(chainedDoc, fix)
    assert.equal(
      scanIssues(fixedDoc).some((i) => i.kind === 'long_word'),
      false,
    )

    // Detached explicit end_ms with exact same 2600ms span to next word is NOT flagged
    const detachedDoc = makeDoc([
      makeLine(1000, 5000, [
        { text: 'long ', start_ms: 1000, end_ms: 1450 },
        { text: 'next', start_ms: 3600 },
      ]),
    ])
    assert.equal(
      scanIssues(detachedDoc).some((i) => i.kind === 'long_word'),
      false,
    )
  })
})

describe('ad-lib-aware line_overlap detection and quick fixes', () => {
  it('flags consecutive lead lines overlapping >20ms and ignores <=20ms micro-touch', () => {
    const microTouch = makeDoc([
      makeLine(1000, 2020, [{ text: 'a', start_ms: 1000 }]),
      makeLine(2000, 3000, [{ text: 'b', start_ms: 2000 }]),
    ])
    assert.equal(
      scanIssues(microTouch).some((i) => i.kind === 'line_overlap'),
      false,
    )

    const overlap = makeDoc([
      makeLine(1000, 2021, [{ text: 'a', start_ms: 1000 }]),
      makeLine(2000, 3000, [{ text: 'b', start_ms: 2000 }]),
    ])
    const issues = scanIssues(overlap)
    const overlapIssue = issues.find((i) => i.kind === 'line_overlap')
    assert.ok(overlapIssue)
    assert.equal(overlapIssue.lineIdx, 1)

    // Quick fix: trim_overlap
    const trimFix = overlapIssue.quickFixes.find((f) => f.kind === 'trim_overlap')
    assert.ok(trimFix)
    const trimmed = applyQuickFix(overlap, trimFix)
    assert.equal(
      scanIssues(trimmed).some((i) => i.kind === 'line_overlap'),
      false,
    )

    // Quick fix: mark_adlib
    const adlibFix = overlapIssue.quickFixes.find((f) => f.kind === 'mark_adlib')
    assert.ok(adlibFix)
    const marked = applyQuickFix(overlap, adlibFix)
    assert.equal(marked.lines[1].role, 'bg')
    assert.equal(
      scanIssues(marked).some((i) => i.kind === 'line_overlap'),
      false,
    )
  })

  it('suppresses overlaps involving role: bg and still catches lead-to-lead overlap across interleaved bg line', () => {
    const bgOverlapOnly = makeDoc([
      makeLine(1000, 3000, [{ text: 'lead1', start_ms: 1000 }]),
      makeLine(1500, 2500, [{ text: 'adlib', start_ms: 1500 }], 'bg'),
      makeLine(3100, 4200, [{ text: 'lead2', start_ms: 3100 }]),
    ])
    assert.equal(
      scanIssues(bgOverlapOnly).some((i) => i.kind === 'line_overlap'),
      false,
    )

    // Interleaved bg line between line 0 (1000..3000) and line 2 (2500..4000)
    // must still detect lead 0 -> lead 2 overlap!
    const interleavedLeadOverlap = makeDoc([
      makeLine(1000, 3000, [{ text: 'lead1', start_ms: 1000 }]),
      makeLine(1500, 2200, [{ text: 'adlib', start_ms: 1500 }], 'bg'),
      makeLine(2500, 4000, [{ text: 'lead2', start_ms: 2500 }]),
    ])
    const issues = scanIssues(interleavedLeadOverlap)
    const overlapIssue = issues.find((i) => i.kind === 'line_overlap')
    assert.ok(overlapIssue, 'must catch lead-to-lead overlap across interleaved bg line')
    assert.equal(overlapIssue.lineIdx, 2)
    const trimFix = overlapIssue.quickFixes.find((f) => f.kind === 'trim_overlap')
    assert.ok(trimFix)
    assert.equal(trimFix.otherLineIdx, 0)

    const fixed = applyQuickFix(interleavedLeadOverlap, trimFix)
    assert.equal(
      scanIssues(fixed).some((i) => i.kind === 'line_overlap'),
      false,
    )
  })
})

describe('deterministic ordering and immutability', () => {
  it('sorts issues deterministically by seekMs, lineIdx, wordIdx and does not mutate input doc on quick fixes', () => {
    const doc = makeDoc([
      makeLine(3000, 3200, [{ text: 'shortline', start_ms: 3000 }]),
      makeLine(1000, 1200, [{ text: 'earlier', start_ms: 1000 }]),
      makeLine(1100, 2000, [{ text: 'overlap', start_ms: 1100 }]),
    ])
    const snapshot = structuredClone(doc)

    const issues = scanIssues(doc)
    assert.ok(issues.length >= 2)
    for (let i = 1; i < issues.length; i++) {
      const prev = issues[i - 1]
      const curr = issues[i]
      assert.ok(
        prev.seekMs < curr.seekMs ||
          (prev.seekMs === curr.seekMs && prev.lineIdx <= curr.lineIdx),
        'issues must be sorted by seekMs ascending then lineIdx',
      )
    }

    const fixable = issues.find((i) => i.quickFixes.length > 0)
    if (fixable) {
      applyQuickFix(doc, fixable.quickFixes[0])
      assert.deepEqual(doc, snapshot, 'applyQuickFix must not mutate input doc')
    }
  })
})
