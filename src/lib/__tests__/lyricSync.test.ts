import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { DEFAULT_KARAOKE_STYLE, type Word } from '../../types/lyrics.ts'
import {
  computeWordRenderState,
  sweepToSyncMode,
  syncModeToSweep,
} from '../lyricSync.ts'

describe('lyricSync helpers', () => {
  it('defaults base text color to white (#FFFFFF)', () => {
    assert.equal(DEFAULT_KARAOKE_STYLE.base_color.toUpperCase(), '#FFFFFF')
  })

  it('converts bidirectionally between ASS sweep modes and LyricSyncMode', () => {
    assert.equal(sweepToSyncMode('k'), 'word')
    assert.equal(sweepToSyncMode('kf'), 'karaoke')
    assert.equal(syncModeToSweep('word'), 'k')
    assert.equal(syncModeToSweep('karaoke'), 'kf')
  })

  describe('computeWordRenderState in highlight-by-word ("word") mode', () => {
    const word: Word = { text: 'hello ', start_ms: 1000, end_ms: 1500 }

    const cases: Array<{ name: string; clockMs: number; active: boolean; fillPct: number; color: string }> = [
      { name: 'before word start', clockMs: 999, active: false, fillPct: 0, color: '#FFFFFF' },
      { name: 'at exact start_ms (inclusive)', clockMs: 1000, active: true, fillPct: 100, color: '#FACC15' },
      { name: 'mid-duration', clockMs: 1250, active: true, fillPct: 100, color: '#FACC15' },
      { name: '1ms before end_ms', clockMs: 1499, active: true, fillPct: 100, color: '#FACC15' },
      { name: 'at exact end_ms (exclusive)', clockMs: 1500, active: false, fillPct: 0, color: '#FFFFFF' },
      { name: 'after word end', clockMs: 2200, active: false, fillPct: 0, color: '#FFFFFF' },
    ]

    for (const tc of cases) {
      it(tc.name, () => {
        const state = computeWordRenderState(word, 1500, tc.clockMs, 'word', '#FFFFFF', '#FACC15')
        assert.deepEqual(state, {
          active: tc.active,
          fillPct: tc.fillPct,
          color: tc.color,
        })
      })
    }
  })

  describe('computeWordRenderState in progressive ("karaoke") mode', () => {
    const word: Word = { text: 'world', start_ms: 2000, end_ms: 2400 }

    it('fills progressively from 0% to 100% across [start_ms, end_ms]', () => {
      const before = computeWordRenderState(word, 2400, 1800, 'karaoke', '#FFFFFF', '#FACC15')
      assert.equal(before.active, false)
      assert.equal(before.fillPct, 0)
      assert.equal(before.color, '#FFFFFF')

      const start = computeWordRenderState(word, 2400, 2000, 'karaoke', '#FFFFFF', '#FACC15')
      assert.equal(start.active, true)
      assert.equal(start.fillPct, 0)

      const quarter = computeWordRenderState(word, 2400, 2100, 'karaoke', '#FFFFFF', '#FACC15')
      assert.equal(quarter.active, true)
      assert.equal(quarter.fillPct, 25)
      assert.equal(quarter.color, '#FACC15')

      const half = computeWordRenderState(word, 2400, 2200, 'karaoke', '#FFFFFF', '#FACC15')
      assert.equal(half.active, true)
      assert.equal(half.fillPct, 50)

      const after = computeWordRenderState(word, 2400, 2600, 'karaoke', '#FFFFFF', '#FACC15')
      assert.equal(after.active, false)
      assert.equal(after.fillPct, 100)
      assert.equal(after.color, '#FACC15')
    })

    it('handles zero-duration and non-finite inputs safely', () => {
      const zeroDur = computeWordRenderState(
        { text: 'hi', start_ms: 1000 },
        1000,
        1000,
        'karaoke',
        '#FFFFFF',
        '#FACC15',
      )
      assert.equal(Number.isFinite(zeroDur.fillPct), true)
      assert.equal(zeroDur.fillPct, 0)

      const nonFinite = computeWordRenderState(word, 2400, Number.NaN, 'word', '#FFFFFF', '#FACC15')
      assert.deepEqual(nonFinite, { active: false, fillPct: 0, color: '#FFFFFF' })
    })
  })

  it('keeps _parked words permanently inactive with 0% fill in both modes', () => {
    const parked: Word = { text: 'parked', start_ms: 1000, _parked: true }
    assert.deepEqual(
      computeWordRenderState(parked, 2000, 1500, 'word', '#FFFFFF', '#FACC15'),
      { active: false, fillPct: 0, color: '#FFFFFF' },
    )
    assert.deepEqual(
      computeWordRenderState(parked, 2000, 1500, 'karaoke', '#FFFFFF', '#FACC15'),
      { active: false, fillPct: 0, color: '#FFFFFF' },
    )
  })
})
