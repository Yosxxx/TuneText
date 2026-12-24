import type { Word } from '../types/lyrics.ts'

/** True while `word` is being sung: from its start up to (not including) its end. */
export function isWordActive(word: Word, wordEndMs: number, clockMs: number): boolean {
  return !word._parked && clockMs >= word.start_ms && clockMs < wordEndMs
}
