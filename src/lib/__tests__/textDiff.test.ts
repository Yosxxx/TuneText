import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import type { Line, Word } from '../../types/lyrics.ts'
import {
  normalizeTokenForLcs,
  tokenizeWordsPreservingSpaces,
  retimeLineFromText,
} from '../textDiff.ts'

function makeLine(start_ms: number, end_ms: number, words?: Word[], text?: string): Line {
  return {
    text: text ?? (words ? words.map((w) => w.text).join('') : ''),
    start_ms,
    end_ms,
    words,
  }
}

describe('tokenizeWordsPreservingSpaces', () => {
  it('returns empty array for blank or whitespace-only text', () => {
    assert.deepEqual(tokenizeWordsPreservingSpaces(''), [])
    assert.deepEqual(tokenizeWordsPreservingSpaces('   \t\n  '), [])
  })

  it('splits words while preserving a trailing space on non-final tokens', () => {
    const tokens = tokenizeWordsPreservingSpaces('Hello   world again')
    assert.deepEqual(tokens, ['Hello ', 'world ', 'again'])
  })

  it('handles single word without trailing space', () => {
    assert.deepEqual(tokenizeWordsPreservingSpaces('Solo'), ['Solo'])
  })
})

describe('normalizeTokenForLcs', () => {
  it('lowercases and strips leading/trailing punctuation', () => {
    assert.equal(normalizeTokenForLcs('Hello, '), 'hello')
    assert.equal(normalizeTokenForLcs('"World!"'), 'world')
    assert.equal(normalizeTokenForLcs("(Don't)"), "don't")
  })

  it('falls back to trimmed lowercase for pure-punctuation tokens so unrelated punctuation does not falsely match', () => {
    const dash = normalizeTokenForLcs('—')
    const dots = normalizeTokenForLcs('...')
    const bang = normalizeTokenForLcs('!!!')

    assert.equal(dash, '—')
    assert.equal(dots, '...')
    assert.equal(bang, '!!!')
    assert.notEqual(dash, dots)
    assert.notEqual(dots, bang)
  })
})

describe('retimeLineFromText', () => {
  it('preserves unchanged word timestamps, end_ms, and _parked flags verbatim', () => {
    const line = makeLine(1000, 4000, [
      { text: 'Hold ', start_ms: 1000, end_ms: 1450 },
      { text: 'on ', start_ms: 1600, _parked: true },
      { text: 'tight', start_ms: 2500 },
    ])
    const snapshot = structuredClone(line)

    const updated = retimeLineFromText(line, 'Hold on tight')
    assert.deepEqual(line, snapshot, 'input line must not be mutated')
    assert.equal(updated.text, 'Hold on tight')
    assert.equal(updated.words?.length, 3)
    assert.deepEqual(updated.words?.[0], { text: 'Hold ', start_ms: 1000, end_ms: 1450 })
    assert.equal(updated.words?.[1]?.start_ms, 1600)
    assert.equal(updated.words?.[1]?._parked, true)
    assert.equal(updated.words?.[2]?.start_ms, 2500)
    assert.equal(updated.words?.[2]?.end_ms, undefined)
  })

  it('preserves start_ms and end_ms verbatim on 1-to-1 typo replacement', () => {
    const line = makeLine(1000, 3500, [
      { text: 'Helo ', start_ms: 1000, end_ms: 1400 },
      { text: 'wrold ', start_ms: 1500 },
      { text: 'today', start_ms: 2400 },
    ])

    const updated = retimeLineFromText(line, 'Hello world today')
    assert.equal(updated.words?.length, 3)
    assert.equal(updated.words?.[0]?.text, 'Hello ')
    assert.equal(updated.words?.[0]?.start_ms, 1000)
    assert.equal(updated.words?.[0]?.end_ms, 1400)

    assert.equal(updated.words?.[1]?.text, 'world ')
    assert.equal(updated.words?.[1]?.start_ms, 1500)
    assert.equal(updated.words?.[1]?.end_ms, undefined)

    assert.equal(updated.words?.[2]?.text, 'today')
    assert.equal(updated.words?.[2]?.start_ms, 2400)
  })

  it('interpolates inserted words between chained anchors using (k+1)/(gapNew+1) so prevKept does not collapse to 0ms', () => {
    const line = makeLine(1000, 3000, [
      { text: 'one ', start_ms: 1000 },
      { text: 'two', start_ms: 2000 },
    ])

    const singleInsert = retimeLineFromText(line, 'one middle two')
    assert.equal(singleInsert.words?.length, 3)
    assert.equal(singleInsert.words?.[0]?.start_ms, 1000)
    assert.equal(singleInsert.words?.[1]?.start_ms, 1500)
    assert.equal(singleInsert.words?.[2]?.start_ms, 2000)
    assert.ok(
      (singleInsert.words?.[1]?.start_ms ?? 0) > (singleInsert.words?.[0]?.start_ms ?? 0),
      'prevKept duration must stay > 0ms',
    )

    const doubleInsert = retimeLineFromText(
      makeLine(1000, 4000, [
        { text: 'one ', start_ms: 1000 },
        { text: 'two', start_ms: 2200 },
      ]),
      'one a b two',
    )
    assert.equal(doubleInsert.words?.length, 4)
    assert.equal(doubleInsert.words?.[0]?.start_ms, 1000)
    assert.equal(doubleInsert.words?.[1]?.start_ms, 1400)
    assert.equal(doubleInsert.words?.[2]?.start_ms, 1800)
    assert.equal(doubleInsert.words?.[3]?.start_ms, 2200)
  })

  it('interpolates inserted words after explicit breath gap starting from prevKept.end_ms', () => {
    const line = makeLine(1000, 3000, [
      { text: 'one ', start_ms: 1000, end_ms: 1300 },
      { text: 'two', start_ms: 2300 },
    ])

    const updated = retimeLineFromText(line, 'one breath two')
    assert.equal(updated.words?.length, 3)
    assert.equal(updated.words?.[0]?.start_ms, 1000)
    assert.equal(updated.words?.[0]?.end_ms, 1300)
    assert.equal(updated.words?.[1]?.start_ms, 1300)
    assert.equal(updated.words?.[2]?.start_ms, 2300)
  })

  it('places leading insertions before the first kept word starting at line.start_ms', () => {
    const line = makeLine(1000, 3000, [
      { text: 'world', start_ms: 2000 },
    ])

    const updated = retimeLineFromText(line, 'hello big world')
    assert.equal(updated.words?.length, 3)
    assert.equal(updated.words?.[0]?.start_ms, 1000)
    assert.equal(updated.words?.[1]?.start_ms, 1500)
    assert.equal(updated.words?.[2]?.start_ms, 2000)
  })

  it('spreads trailing insertions after the last kept word before line.end_ms', () => {
    const line = makeLine(1000, 3000, [
      { text: 'hello', start_ms: 1000 },
    ])

    const updated = retimeLineFromText(line, 'hello big world')
    assert.equal(updated.words?.length, 3)
    assert.equal(updated.words?.[0]?.start_ms, 1000)
    assert.ok((updated.words?.[1]?.start_ms ?? 0) > 1000)
    assert.ok((updated.words?.[1]?.start_ms ?? 0) < (updated.words?.[2]?.start_ms ?? 0))
    assert.ok((updated.words?.[2]?.start_ms ?? 0) < 3000)
  })

  it('extends preceding chained word when deleting a word without corrupting later anchors', () => {
    const line = makeLine(1000, 4000, [
      { text: 'keep ', start_ms: 1000 },
      { text: 'drop ', start_ms: 1800 },
      { text: 'anchor', start_ms: 2700 },
    ])

    const updated = retimeLineFromText(line, 'keep anchor')
    assert.equal(updated.words?.length, 2)
    assert.equal(updated.words?.[0]?.text, 'keep ')
    assert.equal(updated.words?.[0]?.start_ms, 1000)
    assert.equal(updated.words?.[0]?.end_ms, undefined)
    assert.equal(updated.words?.[1]?.text, 'anchor')
    assert.equal(updated.words?.[1]?.start_ms, 2700)
  })

  it('distributes tokens evenly across [line.start_ms, line.end_ms] when oldWords is empty or missing', () => {
    const line = makeLine(1000, 4000, [])
    const updated = retimeLineFromText(line, 'one two three')

    assert.equal(updated.words?.length, 3)
    assert.equal(updated.words?.[0]?.start_ms, 1000)
    assert.equal(updated.words?.[1]?.start_ms, 2000)
    assert.equal(updated.words?.[2]?.start_ms, 3000)

    const noWordsLine = makeLine(500, 1500, undefined, '')
    const updatedNoWords = retimeLineFromText(noWordsLine, 'a b')
    assert.equal(updatedNoWords.words?.length, 2)
    assert.equal(updatedNoWords.words?.[0]?.start_ms, 500)
    assert.equal(updatedNoWords.words?.[1]?.start_ms, 1000)
  })

  it('handles punctuation/case normalization and pure-punctuation tokens without false matching', () => {
    const line = makeLine(1000, 4000, [
      { text: 'Hello ', start_ms: 1000 },
      { text: '— ', start_ms: 1800 },
      { text: 'world', start_ms: 2800 },
    ])

    // "Hello" -> "hello!" matches via normalization; "..." does NOT falsely match "—"
    const updated = retimeLineFromText(line, 'hello! ... world')
    assert.equal(updated.words?.length, 3)
    assert.equal(updated.words?.[0]?.start_ms, 1000)
    assert.equal(updated.words?.[0]?.text, 'hello! ')
    assert.equal(updated.words?.[1]?.text, '... ')
    assert.equal(updated.words?.[1]?.start_ms, 1800) // 1-to-1 replacement preserves timestamp
    assert.equal(updated.words?.[2]?.start_ms, 2800)

    // When punctuation tokens differ and an extra word shifts positions, "—" must not match "..."
    const shifted = retimeLineFromText(
      makeLine(1000, 5000, [
        { text: 'Alpha ', start_ms: 1000 },
        { text: '— ', start_ms: 2000 },
        { text: 'Omega', start_ms: 3500 },
      ]),
      'Alpha ... — Omega',
    )
    assert.equal(shifted.words?.length, 4)
    assert.equal(shifted.words?.[0]?.start_ms, 1000)
    // "—" anchor stays at 2000; "..." is inserted between Alpha (1000) and — (2000)
    assert.equal(shifted.words?.[1]?.text, '... ')
    assert.equal(shifted.words?.[1]?.start_ms, 1500)
    assert.equal(shifted.words?.[2]?.text, '— ')
    assert.equal(shifted.words?.[2]?.start_ms, 2000)
    assert.equal(shifted.words?.[3]?.start_ms, 3500)
  })

  it('clears words when newText is blank', () => {
    const line = makeLine(1000, 2000, [{ text: 'word', start_ms: 1000 }])
    const updated = retimeLineFromText(line, '   ')
    assert.equal(updated.text, '')
    assert.deepEqual(updated.words, [])
  })
})
