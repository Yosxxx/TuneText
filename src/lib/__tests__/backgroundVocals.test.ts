import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import type { Line, LyricsDoc, Word } from '../../types/lyrics.ts'
import {
  separateAddedLyrics,
  separateBackgroundVocals,
  toBracketedLyrics,
} from '../backgroundVocals.ts'

const METADATA = {
  title: 'T',
  artist: 'A',
  album: '',
  duration_ms: 60000,
  instrumental: false,
  language: 'en',
}
const docOf = (...lines: Line[]): LyricsDoc => ({ version: '1.0', metadata: METADATA, lines })

/** A line whose words are 500 ms apart, starting at `start`. */
function timed(text: string, start: number, extra: Partial<Line> = {}): Line {
  const tokens = text.split(' ')
  const words: Word[] = tokens.map((t, i) => ({
    text: i < tokens.length - 1 ? `${t} ` : t,
    start_ms: start + i * 500,
  }))
  return { text, start_ms: start, end_ms: start + tokens.length * 500, words, ...extra }
}
const plain = (text: string): Line => ({ text, start_ms: 0, end_ms: 3000 })
const shape = (doc: LyricsDoc) => doc.lines.map((l) => [l.role ?? 'main', l.text])

function assertWordsMatchText(doc: LyricsDoc) {
  for (const line of doc.lines) {
    if (line.words) assert.equal(line.words.map((w) => w.text).join(''), line.text)
  }
}

describe('separateBackgroundVocals', () => {
  it('splits "word word word (word word)" and keeps every word time', () => {
    const doc = separateBackgroundVocals(docOf(timed('one two three (four five)', 1000)))
    assert.deepEqual(shape(doc), [
      ['main', 'one two three'],
      ['bg', '(four five)'],
    ])
    assert.deepEqual(
      doc.lines.map((l) => [l.start_ms, l.end_ms]),
      [
        [1000, 2500],
        [2500, 3500],
      ],
    )
    assert.deepEqual(
      doc.lines.flatMap((l) => l.words!.map((w) => w.start_ms)),
      [1000, 1500, 2000, 2500, 3000],
    )
    assertWordsMatchText(doc)
  })

  it('makes "(word word word)" a background line', () => {
    const doc = separateBackgroundVocals(docOf(timed('(one two three)', 0), plain('(ooh) (aah)')))
    assert.deepEqual(shape(doc), [
      ['bg', '(one two three)'],
      ['bg', '(ooh) (aah)'],
    ])
  })

  it('splits brackets at the start, at both ends, and in lines without word times', () => {
    const doc = separateBackgroundVocals(docOf(plain('(hey) one two (yeah),')))
    assert.deepEqual(shape(doc), [
      ['bg', '(hey)'],
      ['main', 'one two'],
      ['bg', '(yeah),'],
    ])
    assert.equal(doc.lines[0].start_ms, 0)
    assert.equal(doc.lines[2].end_ms, 3000)
    assert.equal(doc.lines[1].end_ms, doc.lines[2].start_ms)
  })

  it('keeps a pause before the background part', () => {
    const line = timed('one two (three)', 0)
    line.words![1].end_ms = 700
    const doc = separateBackgroundVocals(docOf(line))
    assert.equal(doc.lines[0].end_ms, 700)
    assert.equal(doc.lines[0].words![1].end_ms, undefined)
    assert.equal(doc.lines[1].start_ms, 1000)
  })

  it('leaves everything else alone', () => {
    const doc = docOf(
      timed('one two three', 0),
      timed('one (two) three', 2000),
      timed('one two (x2)', 4000),
      plain('one color(s)'),
      plain('one (two'),
      plain(''),
      timed('already marked', 6000, { role: 'bg' }),
    )
    assert.equal(separateBackgroundVocals(doc), doc)
  })

  it('trusts an added file that already marks its background vocals', () => {
    const doc = docOf(timed('(sung by the lead)', 0), timed('(echo)', 2000, { role: 'bg' }))
    assert.equal(separateAddedLyrics(doc), doc)
  })
})

describe('toBracketedLyrics (LRCLIB)', () => {
  it('puts split lines back as they were, and drops the background marks', () => {
    const original = docOf(
      timed('one two three (four five)', 1000),
      timed('(six seven eight)', 4000),
      timed('(hey) nine ten', 6000),
    )
    const out = toBracketedLyrics(separateBackgroundVocals(original))
    assert.deepEqual(shape(out), original.lines.map((l) => ['main', l.text]))
    out.lines.forEach((line, i) => {
      assert.deepEqual([line.start_ms, line.end_ms], [original.lines[i].start_ms, original.lines[i].end_ms])
      assert.deepEqual(
        line.words!.map((w) => w.start_ms),
        original.lines[i].words!.map((w) => w.start_ms),
      )
      assert.equal('_shares_line' in line, false)
    })
    assertWordsMatchText(out)
  })

  it('never writes times that run backwards when the parts overlap', () => {
    const slight = separateBackgroundVocals(docOf(timed('one two (three)', 0)))
    slight.lines[0].end_ms = 1400 // main word still held while the background starts at 1000
    const joined = toBracketedLyrics(slight)
    assert.equal(joined.lines.length, 1)
    assert.equal(joined.lines[0].words![1].end_ms, 1000)

    const heavy = separateBackgroundVocals(docOf(timed('one two (three)', 0)))
    heavy.lines[1].start_ms = 200
    heavy.lines[1].words![0].start_ms = 200
    assert.deepEqual(shape(toBracketedLyrics(heavy)), [
      ['main', 'one two'],
      ['main', '(three)'],
    ])
  })

  it('adds brackets to a background line that has none, and sorts by start', () => {
    const out = toBracketedLyrics(
      docOf(timed('later line', 5000), timed('ooh yeah', 1000, { role: 'bg' })),
    )
    assert.deepEqual(shape(out), [
      ['main', '(ooh yeah)'],
      ['main', 'later line'],
    ])
    assertWordsMatchText(out)
  })
})
