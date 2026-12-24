import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { wordsAreOneBlock } from '../../engine/timeline/renderer.ts'
import { rowOffsets, visibleRows } from '../visibleRows.ts'

describe('visibleRows', () => {
  // Every third line is twice as high, because its text needs two rows.
  const heightOf = (i: number) => (i % 3 === 0 ? 80 : 40)
  const offsets = rowOffsets(2000, heightOf)

  it('builds everything that can be seen and little more', () => {
    for (const scrollTop of [0, 1, 39, 5000, 5333, 60_000, offsets[2000] - 500]) {
      const { first, last } = visibleRows(offsets, scrollTop, 500, 8)
      assert.ok(offsets[first] <= scrollTop, `top at ${scrollTop}`)
      assert.ok(offsets[last + 1] >= Math.min(offsets[2000], scrollTop + 500), `bottom at ${scrollTop}`)
      assert.ok(last - first < 40)
    }
  })

  it('handles the edges', () => {
    assert.deepEqual(visibleRows(rowOffsets(0, heightOf), 0, 500, 8), { first: 0, last: -1 })
    assert.deepEqual(visibleRows(rowOffsets(3, heightOf), 0, 500, 8), { first: 0, last: 2 })
    // Lines were deleted while the list was scrolled far down.
    assert.equal(visibleRows(rowOffsets(5, heightOf), 90_000, 500, 8).last, 4)
  })
})

describe('words on a zoomed out timeline', () => {
  const line = {
    text: 'a b c d',
    start_ms: 0,
    end_ms: 2000,
    words: ['a ', 'b ', 'c ', 'd'].map((text, i) => ({ text, start_ms: i * 500 })),
  }
  it('are one block only when nobody could tell them apart', () => {
    assert.equal(wordsAreOneBlock(line, 80), false)
    assert.equal(wordsAreOneBlock(line, 0.4), true)
    assert.equal(wordsAreOneBlock({ ...line, words: line.words.slice(0, 1) }, 0.4), false)
  })
})
