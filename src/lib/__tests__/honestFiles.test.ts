import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import type { Line, LyricsDoc } from '../../types/lyrics.ts'
import { describeAddedLyrics, removeHeadings } from '../addedLyrics.ts'
import { separateBackgroundVocals, toBracketedLyrics } from '../backgroundVocals.ts'
import { findMissingTimes } from '../exportCheck.ts'
import { detectLyricsKind } from '../lyricsKind.ts'
import { decodeTextFile } from '../textFile.ts'

const docOf = (...lines: Line[]): LyricsDoc => ({
  version: '1.0',
  metadata: { title: '', artist: '', album: '', duration_ms: 0, instrumental: false, language: 'en' },
  lines,
})
const lineTimes: Line = { text: 'one two', start_ms: 1000, end_ms: 2000 }
const guess: Line = { ...lineTimes, _untimed: true }
const timed: Line = { ...lineTimes, words: [{ text: 'one ', start_ms: 1000 }, { text: 'two', start_ms: 1500 }] }
const half: Line = { ...timed, words: [timed.words![0], { ...timed.words![1], _parked: true }] }

describe('findMissingTimes', () => {
  it('asks before a file with made-up or missing times', () => {
    for (const format of ['yaml', 'lrclib', 'md'] as const) {
      assert.equal(findMissingTimes(docOf(timed), format), null)
      assert.deepEqual(findMissingTimes(docOf(guess, guess), format), { kind: 'none', count: 2 })
      assert.deepEqual(findMissingTimes(docOf(timed, guess, half), format), { kind: 'lines', count: 1 })
      assert.deepEqual(findMissingTimes(docOf(timed, half), format), { kind: 'words', count: 1 })
    }
  })

  it('knows what each kind of file contains', () => {
    // Lines from an .lrc file have real times, which is all a readable file needs.
    assert.equal(findMissingTimes(docOf(lineTimes), 'md'), null)
    assert.deepEqual(findMissingTimes(docOf(timed, lineTimes), 'yaml'), { kind: 'lineOnly', count: 1 })
    assert.equal(findMissingTimes(docOf(guess), 'txt'), null)
  })
})

describe('added lyrics', () => {
  it('leaves out headings and says so', () => {
    const { text, headings } = removeHeadings('[Verse 1: Ana]\nCity [lights]\r\n [Chorus] x2 \n(ooh)\n')
    assert.equal(text, 'City [lights]\n(ooh)\n')
    assert.deepEqual(headings, ['[Verse 1: Ana]', '[Chorus] x2'])
    assert.equal(describeAddedLyrics(docOf(guess), headings), 'Lyrics added. Left out 2 headings such as [Verse 1: Ana].')
    assert.equal(describeAddedLyrics(docOf(guess), ['[Outro]']), 'Lyrics added. Left out the heading [Outro].')
  })

  it('says when some lines of a timed file have no time', () => {
    assert.equal(describeAddedLyrics(docOf(lineTimes, guess), []), 'Lyrics added. 1 line has no time in the file.')
    assert.equal(describeAddedLyrics(docOf(guess, guess), []), 'Lyrics added.')
    assert.equal(detectLyricsKind('[00:05:20]One'), 'lrc')
  })
})

describe('decodeTextFile', () => {
  const bytes = (...codes: number[]) => new Uint8Array(codes)

  it('never replaces letters it cannot read', () => {
    assert.deepEqual(decodeTextFile(new TextEncoder().encode('Café 日本'), 'en'), { text: 'Café 日本', guessed: false })
    assert.deepEqual(decodeTextFile(bytes(0x43, 0x61, 0x66, 0xe9), 'fr'), { text: 'Café', guessed: true })
    assert.deepEqual(decodeTextFile(bytes(0xff, 0xfe, 0xe9, 0x00), 'en'), { text: 'é', guessed: false })
    assert.equal(decodeTextFile(bytes(0xcf, 0xf0, 0xe8), 'ru').text, 'При')
    assert.equal(decodeTextFile(bytes(0x93, 0xfa, 0x96, 0x7b), 'ja').text, '日本')
    // Not even valid in the encoding of that language.
    assert.equal(decodeTextFile(bytes(0xe9, 0x20), 'ja').text.includes('\ufffd'), false)
  })
})

describe('LRCLIB export of a half-timed line', () => {
  it('keeps the word times of the main line', () => {
    const [main, background] = separateBackgroundVocals(
      docOf({ text: 'Hold me (morning)', start_ms: 1000, end_ms: 9000 }),
    ).lines
    const words = [{ text: 'Hold ', start_ms: 1200 }, { text: 'me', start_ms: 1600 }]
    const out = toBracketedLyrics(docOf({ ...main, words, start_ms: 1200, end_ms: 2000 }, background)).lines
    assert.deepEqual(out.map((l) => [l.text, l.words?.length ?? 0]), [['Hold me', 2], ['(morning)', 0]])
  })
})
