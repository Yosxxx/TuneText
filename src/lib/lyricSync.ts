import type { KaraokeSweep, Word } from '../types/lyrics.ts'

export type LyricSyncMode = 'word' | 'karaoke'
export type LyricSyncerSource = 'custom' | 'lrclib' | 'both'

export function sweepToSyncMode(sweep: KaraokeSweep): LyricSyncMode {
  return sweep === 'k' ? 'word' : 'karaoke'
}

export function syncModeToSweep(mode: LyricSyncMode): KaraokeSweep {
  return mode === 'word' ? 'k' : 'kf'
}

export interface WordRenderState {
  active: boolean
  fillPct: number
  color: string
}

export function computeWordRenderState(
  word: Word,
  wordEndMs: number,
  clockMs: number,
  mode: LyricSyncMode,
  baseColor: string,
  activeColor: string,
): WordRenderState {
  if (word._parked) {
    return { active: false, fillPct: 0, color: baseColor }
  }

  const safeClock = Number.isFinite(clockMs) ? clockMs : 0
  const safeStart = Number.isFinite(word.start_ms) ? word.start_ms : 0
  const safeEnd = Number.isFinite(wordEndMs) ? wordEndMs : safeStart
  const active = safeClock >= safeStart && safeClock < safeEnd

  if (mode === 'word') {
    return {
      active,
      fillPct: active ? 100 : 0,
      color: active ? activeColor : baseColor,
    }
  }

  const dur = Math.max(1, safeEnd - safeStart)
  const raw = (safeClock - safeStart) / dur
  const fillPct = Math.max(0, Math.min(100, raw * 100))

  return {
    active,
    fillPct,
    color: active || fillPct >= 100 ? activeColor : baseColor,
  }
}
