import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import type { EngineStatus, JobInfo } from '../../types/jobs.ts'
import type { LyricsDoc, Word } from '../../types/lyrics.ts'
import { getAiStatus } from '../aiStatus.ts'
import { findUnplacedWords } from '../editOps.ts'
import {
  maxHeightFor,
  modelForQuality,
  parseVideoQuality,
  SYNC_QUALITIES,
  VIDEO_QUALITIES,
} from '../format.ts'
import { detectLyricsKind } from '../lyricsKind.ts'
import { isWordActive } from '../lyricSync.ts'

describe('isWordActive', () => {
  const word: Word = { text: 'hello ', start_ms: 1000, end_ms: 1500 }

  it('is active from the start up to, but not including, the end', () => {
    for (const [clockMs, active] of [
      [999, false],
      [1000, true],
      [1499, true],
      [1500, false],
      [Number.NaN, false],
    ] as const) {
      assert.equal(isWordActive(word, 1500, clockMs), active, `at ${clockMs}`)
    }
  })

  it('never highlights a word that has no time yet', () => {
    assert.equal(isWordActive({ ...word, _parked: true }, 1500, 1200), false)
  })
})

describe('detectLyricsKind', () => {
  it('trusts a YAML file name', () => {
    assert.equal(detectLyricsKind('anything', 'Song.YAML'), 'yaml')
    assert.equal(detectLyricsKind('anything', 'song.yml'), 'yaml')
  })

  it('recognises pasted timed lyrics by their content', () => {
    assert.equal(detectLyricsKind('[ar:Someone]\n[00:12.40]Hello world'), 'lrc')
    assert.equal(
      detectLyricsKind('version: "1.0"\nlines:\n  - text: Hello\n    start_ms: 100\n    end_ms: 900\n'),
      'yaml',
    )
  })

  it('treats everything else as plain words, even with brackets or the word "lines"', () => {
    assert.equal(detectLyricsKind('[Chorus]\nHello world'), 'txt')
    assert.equal(detectLyricsKind('lines:\nthat I wrote for you'), 'txt')
    assert.equal(detectLyricsKind('Hello world', 'song.txt'), 'txt')
  })
})

describe('sync quality', () => {
  it('offers Fast, Balanced and Best without naming a model to the user', () => {
    assert.deepEqual(SYNC_QUALITIES.map((q) => q.label), ['Fast', 'Balanced', 'Best'])
    for (const q of SYNC_QUALITIES) {
      assert.doesNotMatch(`${q.label} ${q.hint}`, /whisper|large|small|medium|turbo|v3/i)
    }
    assert.deepEqual(
      SYNC_QUALITIES.map((q) => modelForQuality(q.id)),
      ['small', 'large-v3-turbo', 'large-v3'],
    )
  })
})

describe('getAiStatus', () => {
  const engine = (state: string) => ({ state }) as unknown as EngineStatus
  const running = (kind: string) => ({ s: { id: 's', kind, status: 'running' } as unknown as JobInfo })

  it('is working only while an AI job runs, not after a song download', () => {
    assert.equal(getAiStatus(engine('unconfigured'), {}), 'setup')
    assert.equal(getAiStatus(engine('idle'), {}), 'ready')
    assert.equal(getAiStatus(engine('loading'), {}), 'ready')
    assert.equal(getAiStatus(engine('loading'), running('download')), 'ready')
    assert.equal(getAiStatus(engine('busy'), running('sync')), 'working')
    assert.equal(getAiStatus(engine('unconfigured'), running('setup')), 'working')
  })
})

describe('video quality', () => {
  it('offers 144p up to Max, starts at 1080p and ignores unknown saved values', () => {
    assert.equal(VIDEO_QUALITIES[0].label, '144p')
    assert.equal(VIDEO_QUALITIES.at(-1)?.label, 'Max')
    assert.equal(maxHeightFor('144'), 144)
    assert.equal(maxHeightFor('max'), null)
    assert.equal(parseVideoQuality(null), '1080')
    assert.equal(parseVideoQuality('9000'), '1080')
    assert.equal(parseVideoQuality('2160'), '2160')
  })
})

describe('findUnplacedWords', () => {
  it('lists every word without a time, in song order', () => {
    const doc = {
      lines: [
        { text: 'a b', start_ms: 0, end_ms: 1000, words: [{ text: 'a ', start_ms: 0 }, { text: 'b', start_ms: 0, _parked: true }] },
        { text: 'c', start_ms: 1000, end_ms: 2000 },
        { text: 'd', start_ms: 2000, end_ms: 3000, words: [{ text: 'd', start_ms: 0, _parked: true }] },
      ],
    } as unknown as LyricsDoc
    assert.deepEqual(findUnplacedWords(doc), [
      { lineIdx: 0, wordIdx: 1 },
      { lineIdx: 2, wordIdx: 0 },
    ])
    assert.deepEqual(findUnplacedWords(null), [])
  })
})
