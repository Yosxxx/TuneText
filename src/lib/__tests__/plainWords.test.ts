import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { explainError } from '../errors.ts'
import { parseGuide, splitInline } from '../guide.ts'

describe('explainError', () => {
  it('never shows the words of a program', () => {
    const raw: Array<[string, Parameters<typeof explainError>[1]]> = [
      ['Python AI worker terminated unexpectedly', 'ai'],
      ['demucs exited with code 1', 'ai'],
      ['Command failed (uv pip install): error: could not find a version', 'setup'],
      ['error sending request for url (https://lrclib.net/api/search)', 'search'],
      ['Failed to write lyrics.lyricsfile.yaml: Access is denied. (os error 5)', 'file'],
      ['CUDA out of memory. Tried to allocate 20 MiB', 'ai'],
    ]
    for (const [text, context] of raw) {
      const shown = explainError(text, context)
      assert.doesNotMatch(shown, /python|worker|demucs|uv|pip|url|https?|os error|cuda|MiB|\.yaml|Failed to/i, text)
      assert.match(shown, /\. /, `says what to do: ${shown}`)
    }
  })

  it('names a cause the user can do something about', () => {
    assert.match(explainError('Failed to write x: No space left on device (os error 112)', 'file'), /disk is full/)
    assert.match(explainError('CUDA out of memory', 'ai'), /memory.*Fast/)
    assert.match(explainError('error sending request for url (x)', 'search'), /^LRCLIB can't be reached/)
    assert.match(explainError(new Error('ConnectionError: https://x timed out'), 'download'), /internet connection/)
  })

  it('keeps sentences that were written for the user', () => {
    for (const text of [
      "TuneText can't play this file. Choose another song or video.",
      'There are no lyrics in it. Your lyrics were not changed.',
      'YouTube refused the download for now. Try again in a few minutes, or use a song file.',
      'Choose the song file first.',
    ]) {
      assert.equal(explainError(text, 'file'), text)
    }
    assert.match(explainError('', 'ai'), /stopped unexpectedly/)
  })
})

describe('the user guide inside the app', () => {
  const blocks = parseGuide(fs.readFileSync(new URL('../../../docs/USER_GUIDE.md', import.meta.url), 'utf8'))

  it('shows every chapter, list and table of the real guide', () => {
    const chapters = blocks.flatMap((b) => (b.kind === 'heading' && b.level === 2 ? [b.id] : []))
    assert.ok(chapters.length >= 6)
    assert.equal(new Set(chapters).size, chapters.length, 'every chapter can be reached')
    for (const kind of ['paragraph', 'list', 'table', 'code'] as const) {
      assert.ok(blocks.some((b) => b.kind === kind), kind)
    }
    const text = JSON.stringify(blocks)
    assert.doesNotMatch(text, /\| ---|```/)
    for (const b of blocks) if (b.kind === 'table') for (const row of b.rows) assert.equal(row.length, b.head.length)
  })

  it('reads bold, code and links', () => {
    assert.deepEqual(splitInline('Press **Space** or `T`, see [the page](X.md).'), [
      { kind: 'text', text: 'Press ' },
      { kind: 'bold', text: 'Space' },
      { kind: 'text', text: ' or ' },
      { kind: 'code', text: 'T' },
      { kind: 'text', text: ', see the page.' },
    ])
  })
})
