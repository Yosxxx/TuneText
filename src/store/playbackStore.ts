import { create } from 'zustand'
import { toast } from 'sonner'
import { soundEngine } from '@/engine/audio/soundEngine'
import { logAction } from '@/lib/logger'

export type StemMode = 'mix' | 'vocals' | 'blend'

export interface PlaybackStoreState {
  isPlaying: boolean
  durationMs: number
  stemMode: StemMode
  audioDelayMs: number
  playbackRate: number
  loopRange: { startMs: number; endMs: number } | null
  seekNonce: number
  seekTargetMs: number

  getClockMs: () => number
  setClockMsPassive: (ms: number) => void
  subscribeClock: (listener: (ms: number) => void) => () => void
  seekTo: (ms: number) => void
  setIsPlaying: (playing: boolean) => void
  togglePlay: () => void
  heardMs: () => number
  /** Playing stops here by itself. Set while one line or word plays. */
  stopAtMs: number | null
  /** Play only this part of the song, with the marker and the words following along. */
  playSpan: (startMs: number, endMs: number) => void
  setStemMode: (mode: StemMode) => void
  setAudioDelayMs: (ms: number) => void
  setPlaybackRate: (rate: number) => void
  setDurationMs: (ms: number) => void
  setLoopRange: (range: { startMs: number; endMs: number } | null) => void
}

/** Shorter than this nobody hears anything. */
const SHORTEST_SPAN_MS = 80

// Module-scope imperative playback clock so 60-120fps ticks cause ZERO React re-renders.
let _clockMs = 0
let _playAnchorMediaMs = 0
const _clockListeners = new Set<(ms: number) => void>()

function clampClockMs(ms: number, durationMs: number): number {
  if (!Number.isFinite(ms)) return 0
  const nonNeg = Math.max(0, ms)
  return durationMs > 0 ? Math.min(durationMs, nonNeg) : nonNeg
}

function notifyClockListeners(ms: number): void {
  for (const listener of _clockListeners) {
    try {
      listener(ms)
    } catch {
      // Keep clock dispatch resilient if a subscriber throws
    }
  }
}

export const usePlaybackStore = create<PlaybackStoreState>((set, get) => ({
  isPlaying: false,
  durationMs: 0,
  stemMode: 'mix',
  audioDelayMs: 0,
  playbackRate: 1,
  loopRange: null,
  seekNonce: 0,
  seekTargetMs: 0,

  getClockMs: () => _clockMs,

  setClockMsPassive: (ms) => {
    const clamped = clampClockMs(ms, get().durationMs)
    _clockMs = clamped
    notifyClockListeners(clamped)
  },

  subscribeClock: (listener) => {
    _clockListeners.add(listener)
    return () => {
      _clockListeners.delete(listener)
    }
  },

  stopAtMs: null,

  playSpan: (startMs, endMs) => {
    get().seekTo(startMs)
    set({ stopAtMs: Math.max(startMs + SHORTEST_SPAN_MS, endMs) })
    get().setIsPlaying(true)
  },

  seekTo: (ms) => {
    const clamped = Math.round(clampClockMs(ms, get().durationMs))
    _clockMs = clamped
    _playAnchorMediaMs = clamped
    notifyClockListeners(clamped)
    logAction('playback', 'seekTo', { ms: clamped })
    set((s) => ({
      seekNonce: s.seekNonce + 1,
      seekTargetMs: clamped,
      stopAtMs: null,
    }))
  },

  setIsPlaying: (playing) => {
    const wasPlaying = get().isPlaying
    if (playing && !wasPlaying) {
      _playAnchorMediaMs = _clockMs
    }
    if (playing !== wasPlaying) {
      logAction('playback', playing ? 'play' : 'pause', { ms: Math.round(_clockMs) })
      set(playing ? { isPlaying: true } : { isPlaying: false, stopAtMs: null })
    }
  },

  togglePlay: () => {
    const next = !get().isPlaying
    get().setIsPlaying(next)
  },

  heardMs: () => {
    const { isPlaying, audioDelayMs } = get()
    if (!isPlaying) {
      return Math.round(_clockMs)
    }
    return Math.round(Math.max(_playAnchorMediaMs, _clockMs - audioDelayMs))
  },

  setStemMode: (mode) => {
    soundEngine.setStemMode(mode)
    if (soundEngine.isUnpackingLongSong()) {
      toast.info('Loading the vocals of this long song. You hear the whole song until then.')
    }
    if (get().stemMode !== mode) {
      logAction('playback', 'setStemMode', { mode })
    }
    set({ stemMode: mode })
  },

  setAudioDelayMs: (ms) => {
    const safe = Number.isFinite(ms) ? Math.max(0, Math.min(1000, Math.round(ms))) : 0
    if (get().audioDelayMs !== safe) {
      logAction('playback', 'setAudioDelayMs', { ms: safe })
    }
    set({ audioDelayMs: safe })
  },

  setPlaybackRate: (rate) => {
    const clamped = Number.isFinite(rate) ? Math.max(0.5, Math.min(2, rate)) : 1
    logAction('playback', 'setPlaybackRate', { rate: clamped })
    set({ playbackRate: clamped })
  },

  setDurationMs: (ms) => {
    const safe = Number.isFinite(ms) ? Math.max(0, Math.round(ms)) : 0
    if (safe > 0 && _clockMs > safe) {
      _clockMs = safe
      _playAnchorMediaMs = Math.min(_playAnchorMediaMs, safe)
      notifyClockListeners(safe)
    }
    set({ durationMs: safe })
  },

  setLoopRange: (range) => {
    if (!range) {
      if (get().loopRange !== null) {
        logAction('playback', 'setLoopRange', { loopRange: null })
      }
      set({ loopRange: null })
      return
    }
    const startMs = Math.max(0, Math.round(range.startMs))
    const endMs = Math.max(0, Math.round(range.endMs))
    const next = endMs > startMs ? { startMs, endMs } : null
    logAction('playback', 'setLoopRange', { loopRange: next })
    set({
      loopRange: next,
    })
  },
}))
