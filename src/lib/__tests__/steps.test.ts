import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import type { Line, LyricsDoc } from '../../types/lyrics.ts'
import {
  countLines,
  countTimedWords,
  findUntimedWord,
  getSteps,
  isTimed,
  songTitleForSearch,
  wordNumber,
} from '../steps.ts'

const docOf = (...lines: Line[]): LyricsDoc => ({
  version: '1.0',
  metadata: { title: '', artist: '', album: '', duration_ms: 0, instrumental: false, language: 'en' },
  lines,
})
const plain: Line = { text: 'one two', start_ms: 0, end_ms: 1000 }
const timed: Line = { ...plain, words: [{ text: 'one ', start_ms: 0 }, { text: 'two', start_ms: 500 }] }
const base = { hasSong: true, songOnItsWay: false, doc: null, synced: false }

describe('getSteps', () => {
  it('goes song, lyrics, timing, finished', () => {
    assert.equal(getSteps({ ...base, hasSong: false }).current, 'song')
    assert.equal(getSteps(base).current, 'lyrics')
    assert.equal(getSteps({ ...base, doc: docOf(plain) }).current, 'timing')
    const end = getSteps({ ...base, doc: docOf(timed), synced: true })
    assert.deepEqual(end, { done: { song: true, lyrics: true, timing: true }, current: null })
  })

  it('lets the user add lyrics while the song downloads', () => {
    const s = getSteps({ ...base, hasSong: false, songOnItsWay: true })
    assert.equal(s.current, 'lyrics')
    assert.equal(s.done.song, false)
  })

  it('works out from the lyrics whether they are timed', () => {
    assert.equal(getSteps({ ...base, doc: docOf(timed, plain), synced: true }).current, 'timing')
    assert.equal(getSteps({ ...base, doc: docOf(timed), synced: false }).current, null)
    assert.equal(isTimed(null, true), false)

    // A half-timed line does not count, unless the song was done and the user unplaced a word.
    const half: Line = { ...timed, words: [timed.words![0], { ...timed.words![1], _parked: true }] }
    assert.equal(isTimed(docOf(half), false), false)
    assert.equal(isTimed(docOf(half), true), true)
  })

  it('counts words that really have a time and finds the first one without', () => {
    const half: Line = { ...timed, words: [timed.words![0], { ...timed.words![1], _parked: true }] }
    const doc = docOf(timed, { ...plain, text: ' ' }, half, { ...plain, text: 'three more words' })
    assert.deepEqual(countTimedWords(doc), { timed: 3, total: 7 })
    assert.equal(countLines(doc), 3)
    assert.deepEqual(findUntimedWord(doc), { lineIdx: 2, wordIdx: 1 })
    assert.equal(wordNumber(doc, 2, 1), 4)
    assert.equal(wordNumber(doc, 3, 0), 5)
    assert.equal(findUntimedWord(docOf(timed)), null)
  })
})

describe('songTitleForSearch', () => {
  it('removes what video titles add', () => {
    assert.equal(
      songTitleForSearch('Naykilla - MMG (My Mine Gueh) (Official Music Video)', 'Naykilla'),
      'MMG (My Mine Gueh)',
    )
    assert.equal(songTitleForSearch('Song [Official Lyric Video] (HD)', 'X'), 'Song')
    assert.equal(songTitleForSearch('Other Name - Song', 'X'), 'Other Name - Song')
  })

  it('keeps normal titles as they are', () => {
    for (const t of ['Call Me Maybe', 'Song (Live)', 'Video Killed the Radio Star', '(Official Video)']) {
      assert.equal(songTitleForSearch(t, 'X'), t)
    }
  })
})
