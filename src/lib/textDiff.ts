import type { Line, Word } from '../types/lyrics.ts'

export function normalizeTokenForLcs(text: string): string {
  const trimmed = text.trim().toLowerCase()
  if (!trimmed) return ''
  const stripped = trimmed.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '')
  return stripped.length > 0 ? stripped : trimmed
}

export function tokenizeWordsPreservingSpaces(text: string): string[] {
  const trimmed = text.trim()
  if (!trimmed) return []
  const parts = trimmed.split(/\s+/)
  return parts.map((part, idx) => (idx < parts.length - 1 ? `${part} ` : part))
}

function cloneWordWithText(src: Word, text: string): Word {
  const out: Word = {
    text,
    start_ms: Math.max(0, Math.round(src.start_ms)),
  }
  if (src.end_ms != null) {
    out.end_ms = Math.max(out.start_ms, Math.round(src.end_ms))
  }
  if (src._parked === true) {
    out._parked = true
  }
  return out
}

export function retimeLineFromText(line: Line, newText: string): Line {
  const lineStart = Math.max(0, Math.round(line.start_ms))
  const lineEnd = Math.max(lineStart, Math.round(line.end_ms))
  const newTokens = tokenizeWordsPreservingSpaces(newText)

  const baseLine: Line = {
    text: newTokens.join(''),
    start_ms: lineStart,
    end_ms: lineEnd,
  }
  if (line.role != null) {
    baseLine.role = line.role
  }
  if (line._shares_line != null) {
    baseLine._shares_line = line._shares_line
  }

  if (newTokens.length === 0) {
    baseLine.words = []
    return baseLine
  }

  const oldWords = line.words ?? []
  if (oldWords.length === 0) {
    const n = newTokens.length
    const span = Math.max(0, lineEnd - lineStart)
    baseLine.words = newTokens.map((tok, idx) => ({
      text: tok,
      start_ms: Math.round(lineStart + (idx / n) * span),
    }))
    return baseLine
  }

  const m = oldWords.length
  const n = newTokens.length
  const oldNorm = oldWords.map((w) => normalizeTokenForLcs(w.text))
  const newNorm = newTokens.map((t) => normalizeTokenForLcs(t))

  const dp: Int32Array[] = Array.from({ length: m + 1 }, () => new Int32Array(n + 1))
  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      if (oldNorm[i] === newNorm[j] && oldNorm[i] !== '') {
        dp[i][j] = 1 + dp[i + 1][j + 1]
      } else {
        dp[i][j] = Math.max(dp[i + 1][j], dp[i][j + 1])
      }
    }
  }

  const anchors: Array<{ oldIdx: number; newIdx: number }> = []
  let oi = 0
  let nj = 0
  while (oi < m && nj < n) {
    if (oldNorm[oi] === newNorm[nj] && oldNorm[oi] !== '') {
      anchors.push({ oldIdx: oi, newIdx: nj })
      oi++
      nj++
    } else if (dp[oi + 1][nj] >= dp[oi][nj + 1]) {
      oi++
    } else {
      nj++
    }
  }

  const resultWords: Word[] = []

  for (let s = 0; s <= anchors.length; s++) {
    const prevOld = s === 0 ? -1 : anchors[s - 1].oldIdx
    const prevNew = s === 0 ? -1 : anchors[s - 1].newIdx
    const nextOld = s < anchors.length ? anchors[s].oldIdx : m
    const nextNew = s < anchors.length ? anchors[s].newIdx : n

    const gapOld = nextOld - prevOld - 1
    const gapNew = nextNew - prevNew - 1

    if (gapNew > 0) {
      const prevKept = prevOld >= 0 ? oldWords[prevOld] : null
      const nextKept = nextOld < m ? oldWords[nextOld] : null
      const rightMs =
        nextKept && !nextKept._parked ? Math.max(0, Math.round(nextKept.start_ms)) : lineEnd

      if (gapOld === gapNew) {
        for (let k = 0; k < gapNew; k++) {
          resultWords.push(
            cloneWordWithText(oldWords[prevOld + 1 + k], newTokens[prevNew + 1 + k]),
          )
        }
      } else if (gapOld > 0 && !oldWords[prevOld + 1]._parked) {
        const leftMs = Math.max(0, Math.round(oldWords[prevOld + 1].start_ms))
        const span = Math.max(0, rightMs - leftMs)
        for (let k = 0; k < gapNew; k++) {
          resultWords.push({
            text: newTokens[prevNew + 1 + k],
            start_ms: Math.round(leftMs + (k / gapNew) * span),
          })
        }
      } else if (prevKept && !prevKept._parked) {
        if (prevKept.end_ms == null) {
          const leftMs = Math.max(0, Math.round(prevKept.start_ms))
          const span = Math.max(0, rightMs - leftMs)
          for (let k = 0; k < gapNew; k++) {
            resultWords.push({
              text: newTokens[prevNew + 1 + k],
              start_ms: Math.round(leftMs + ((k + 1) / (gapNew + 1)) * span),
            })
          }
        } else {
          const leftMs = Math.max(0, Math.round(prevKept.end_ms))
          const span = Math.max(0, rightMs - leftMs)
          for (let k = 0; k < gapNew; k++) {
            resultWords.push({
              text: newTokens[prevNew + 1 + k],
              start_ms: Math.round(leftMs + (k / gapNew) * span),
            })
          }
        }
      } else {
        const span = Math.max(0, rightMs - lineStart)
        for (let k = 0; k < gapNew; k++) {
          resultWords.push({
            text: newTokens[prevNew + 1 + k],
            start_ms: Math.round(lineStart + (k / gapNew) * span),
          })
        }
      }
    }

    if (s < anchors.length) {
      resultWords.push(cloneWordWithText(oldWords[nextOld], newTokens[nextNew]))
    }
  }

  let lastStart = 0
  for (const w of resultWords) {
    if (w._parked) continue
    if (w.start_ms < lastStart) {
      w.start_ms = lastStart
    }
    if (w.end_ms != null && w.end_ms < w.start_ms) {
      w.end_ms = w.start_ms
    }
    lastStart = w.start_ms
  }

  baseLine.words = resultWords
  return baseLine
}
