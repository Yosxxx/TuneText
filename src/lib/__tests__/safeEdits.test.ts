import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import type { Line, LyricsDoc, Word } from '../../types/lyrics.ts'
import {
  addLine,
  deleteLine,
  getEdgeRange,
  setEdgeTime,
  setLineRole,
  setWordText,
  splitLineAt,
  splitLineBeforeWord,
  startHandTiming,
  tapStampWord,
} from '../editOps.ts'
import { applyQuickFix, scanIssues } from '../issues.ts'
import { fmtSeconds, fmtTimeMs, parseTimeMs } from '../format.ts'
import { collectSnapCandidates, findSnapMs } from '../../engine/timeline/snap.ts'
import {
  DEFAULT_TRACK_HEIGHTS,
  TWO_LANE_WORDS_HEIGHT,
  computeTrackLayout,
  fitTrackHeights,
  getWordLane,
} from '../../engine/timeline/renderer.ts'

/** Words given as [text, start] or [text, start, end]. */
function line(start: number, end: number, words: Array<[string, number, number?]>, extra = {}): Line {
  const list: Word[] = words.map(([text, start_ms, end_ms], i) => ({
    text: i < words.length - 1 ? `${text} ` : text,
    start_ms,
    ...(end_ms !== undefined ? { end_ms } : {}),
  }))
  return { text: list.map((w) => w.text).join(''), start_ms: start, end_ms: end, words: list, ...extra }
}
const makeDoc = (...lines: Line[]): LyricsDoc => ({
  version: '1.0',
  metadata: { title: '', artist: '', album: '', duration_ms: 60_000, instrumental: false, language: 'en' },
  lines,
})
const harbor = () =>
  line(4000, 6100, [['Harbor', 4000], ['lights', 4420, 4690], ['morning', 4840], ['fire', 5680]])
const texts = (doc: LyricsDoc) => doc.lines.map((l) => l.text)

describe('typed times', () => {
  it('reads seconds and minutes the way people write them', () => {
    const cases: Array<[string, number | null]> = [
      ['28', 28_000], ['8.5', 8500], ['8,5', 8500], ['0:28.5', 28_500], ['00:27.000', 27_000],
      ['1:02:03', 3_723_000], [' 2.25 s ', 2250], ['.5', 500],
      ['', null], ['abc', null], ['1:75', null], ['-3', null], ['1:2:3:4', null],
    ]
    for (const [text, ms] of cases) assert.equal(parseTimeMs(text), ms, text)
    assert.equal(parseTimeMs(fmtTimeMs(83_456)), 83_456)
    assert.deepEqual([420, 2100, 50].map(fmtSeconds), ['0.42 s', '2.1 s', '0.05 s'])
  })

  it('a new line start moves the line with its words', () => {
    const doc = makeDoc(harbor())
    const moved = setEdgeTime(doc, 0, null, 'start', 8500).lines[0]
    assert.deepEqual([moved.start_ms, moved.end_ms], [8500, 10_600])
    assert.deepEqual(moved.words!.map((w) => w.start_ms), [8500, 8920, 9340, 10_180])
    assert.equal(moved.words![1].end_ms, 9190)
  })

  it('every time inside the allowed range is used as typed and keeps other words long enough', () => {
    const doc = makeDoc(harbor())
    const [first] = doc.lines
    for (const wordIdx of [null, 0, 1, 2, 3]) {
      for (const edge of ['start', 'end'] as const) {
        const { min, max } = getEdgeRange(first, wordIdx, edge)
        for (const ms of [min, Math.min(max, 7000), Math.round((min + Math.min(max, 7000)) / 2)]) {
          const next = setEdgeTime(doc, 0, wordIdx, edge, ms).lines[0]
          const word = wordIdx === null ? null : next.words![wordIdx]
          const nextStart = wordIdx === null ? undefined : next.words![wordIdx + 1]?.start_ms
          const got =
            edge === 'start'
              ? (word ?? next).start_ms
              : word
                ? (word.end_ms ?? nextStart ?? next.end_ms)
                : next.end_ms
          assert.equal(got, ms, `${edge} of ${wordIdx} at ${ms}`)
          assert.equal(
            scanIssues(makeDoc(next)).some((i) => i.kind === 'out_of_order_word'),
            false,
            `${edge} of ${wordIdx} at ${ms}`,
          )
        }
      }
    }
    const later = setEdgeTime(doc, 0, 2, 'start', 4900).lines[0]
    assert.equal(later.words![1].end_ms, 4690, 'the word before keeps its length')
  })
})

describe('setWordText', () => {
  it('keeps the space after the word and the times', () => {
    const doc = setWordText(makeDoc(harbor()), 0, 1, 'light')
    assert.equal(doc.lines[0].text, 'Harbor light morning fire')
    assert.deepEqual(doc.lines[0].words![1], { text: 'light ', start_ms: 4420, end_ms: 4690 })
    assert.equal(setWordText(doc, 0, 1, '  '), doc)
    assert.equal(setWordText(doc, 0, 1, 'light '), doc)
  })

  it('gives several typed words a share of the time each', () => {
    const { text, words } = setWordText(makeDoc(harbor()), 0, 2, 'good morning').lines[0]
    assert.equal(text, 'Harbor lights good morning fire')
    assert.deepEqual(words!.slice(2, 4), [
      { text: 'good ', start_ms: 4840 },
      { text: 'morning ', start_ms: 5260 },
    ])
  })
})

describe('splitting', () => {
  it('cuts at the closest gap and never leaves a part without text', () => {
    const doc = makeDoc(harbor())
    assert.deepEqual(texts(splitLineAt(doc, 0, 4000)), ['Harbor', 'lights morning fire'])
    assert.deepEqual(texts(splitLineAt(doc, 0, 6090)), ['Harbor lights morning', 'fire'])
    const split = splitLineAt(doc, 0, 4900)
    assert.deepEqual(texts(split), ['Harbor lights', 'morning fire'])
    assert.deepEqual(split.lines.map((l) => [l.start_ms, l.end_ms]), [[4000, 4840], [4840, 6100]])
    assert.deepEqual(texts(splitLineBeforeWord(doc, 0, 3)), ['Harbor lights morning', 'fire'])
    assert.equal(splitLineBeforeWord(doc, 0, 0), doc)
  })

  it('splits lyrics without times by their words, and refuses a single word', () => {
    const plain = makeDoc({ text: 'Dancing in the winter', start_ms: 0, end_ms: 4000 })
    assert.deepEqual(texts(splitLineAt(plain, 0, 2100)), ['Dancing in', 'the winter'])
    assert.deepEqual(texts(splitLineAt(plain, 0, 3999)), ['Dancing in the', 'winter'])
    const single = makeDoc(line(0, 1000, [['hey', 0]]))
    assert.equal(splitLineAt(single, 0, 500), single)
  })
})

describe('fixes for overlapping lines', () => {
  const kinds = (doc: LyricsDoc) =>
    scanIssues(doc).find((i) => i.kind === 'line_overlap')?.quickFixes.map((f) => f.kind)

  it('swaps lines that are in the wrong order instead of crushing one', () => {
    const doc = makeDoc(
      harbor(),
      line(4500, 5000, [['(ooh)', 4500]], { role: 'bg', _shares_line: 'previous' }),
      line(1000, 3500, [['Dancing', 1000], ['winter', 2000]]),
    )
    assert.deepEqual(kinds(doc), ['swap_lines', 'mark_adlib'])
    const fix = scanIssues(doc).find((i) => i.kind === 'line_overlap')!.quickFixes[0]
    const fixed = applyQuickFix(doc, fix)
    assert.deepEqual(texts(fixed), ['Dancing winter', 'Harbor lights morning fire', '(ooh)'])
    assert.deepEqual(scanIssues(fixed), [])
  })

  it('offers to end the earlier line sooner only when its words fit', () => {
    const after = (start: number) => makeDoc(harbor(), line(start, start + 2000, [['next', start]]))
    assert.deepEqual(kinds(after(5900)), ['trim_overlap', 'mark_adlib'])
    assert.deepEqual(kinds(after(5000)), ['mark_adlib'])
  })
})

describe('lines nobody has timed', () => {
  const guess = (text: string, start: number): Line => ({ text, start_ms: start, end_ms: start + 900, _untimed: true })

  it('stay marked until somebody gives them a time', () => {
    const doc = makeDoc(guess('one two', 5000), guess('three four', 4000))
    assert.deepEqual(scanIssues(doc), [], 'guesses are no timing problems')
    assert.equal(setEdgeTime(doc, 0, null, 'start', 7000).lines[0]._untimed, undefined)
    assert.equal(setEdgeTime(doc, 0, null, 'end', 7000).lines[0]._untimed, undefined)
    assert.ok(splitLineAt(doc, 0, 5400).lines.slice(0, 2).every((l) => l._untimed))

    const tapped = tapStampWord(startHandTiming(doc, 0, 1200), 0, 0, 1200).doc.lines[0]
    assert.equal(tapped._untimed, undefined)
    assert.deepEqual(tapped.words!.map((w) => w._parked === true), [false, true])

    // The rest of the line is a problem only once every line has been started.
    const kinds = (d: LyricsDoc) => scanIssues(d).map((i) => i.kind)
    assert.deepEqual(kinds(makeDoc(tapped, guess('later', 9000))), [])
    assert.ok(kinds(makeDoc(tapped)).includes('parked_word'))
  })

  it('new lines get word times only in lyrics that are timed', () => {
    const added = addLine(makeDoc(guess('one two', 1000)), 9000, 'New line', true).doc.lines[1]
    assert.deepEqual([added.words, added._untimed], [undefined, true])
    const timed = addLine(makeDoc(harbor()), 9000, 'New line', true).doc.lines[1]
    assert.equal(timed.words?.length, 2)
  })
})

describe('several lines at once', () => {
  it('deletes and marks the whole range', () => {
    const doc = makeDoc(...[1, 2, 3, 4, 5].map((n) => line(n * 1000, n * 1000 + 900, [[`l${n}`, n * 1000]])))
    assert.deepEqual(texts(deleteLine(doc, 1, 3)), ['l1', 'l5'])
    assert.deepEqual(setLineRole(doc, 1, 'bg', 3).lines.map((l) => l.role ?? 'main'), ['main', 'bg', 'bg', 'bg', 'main'])
    assert.equal(deleteLine(doc, 3, 9), doc)
  })
})

describe('snapping', () => {
  const doc = makeDoc(harbor(), line(6500, 7500, [['next', 6500]]))
  const PPS = 80

  it('never holds a small correction back or turns it around', () => {
    const start = 4840
    const near = collectSnapCandidates(doc, start, { lineIdx: 0, wordIdx: 2 })
    for (const px of [-3, -5, -7, 3, 5, 7]) {
      const raw = start + (px / PPS) * 1000
      const { ms } = findSnapMs(raw, near, PPS, true, start)
      assert.ok((ms - start) * px > 0, `${px} px gave ${ms - start} ms`)
    }
    // Towards the end of the word before it, it still snaps.
    assert.equal(findSnapMs(4700, near, PPS, true, start).ms, 4690)
    assert.equal(findSnapMs(4700, near, PPS, false, start).ms, 4700)
  })

  it('leaves out whatever moves along', () => {
    const body = collectSnapCandidates(doc, 100, { lineIdx: 0, wholeLine: true })
    assert.deepEqual(body.sort((a, b) => a - b), [0, 100, 6500, 7500])
    assert.deepEqual(collectSnapCandidates(doc, 100, { lineIdx: 0, wholeLine: true, following: true }), [0, 100])
    // The edge of a line may still snap to its own words.
    assert.ok(collectSnapCandidates(doc, 100, { lineIdx: 0 }).includes(4420))
  })
})

describe('Words row with overlapping lines', () => {
  it('gives each line its own row inside the track', () => {
    const wide = { ...DEFAULT_TRACK_HEIGHTS, words: TWO_LANE_WORDS_HEIGHT }
    for (const available of [400, 232, 180]) {
      const heights = fitTrackHeights(wide, available)
      const layout = computeTrackLayout(heights)
      const [top, bottom] = [getWordLane(heights, layout, true, 0), getWordLane(heights, layout, true, 1)]
      assert.ok(top.y >= layout.wordsY)
      assert.ok(top.y + top.height < bottom.y)
      assert.ok(bottom.y + bottom.height <= layout.parkedY, `fits at ${available}`)
    }
  })
})
