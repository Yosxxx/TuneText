import type { StemMode } from '@/store/playbackStore'

export type AudioStemKind = 'mix' | 'vocals'

interface ActiveSourceEntry {
  source: AudioBufferSourceNode
  envGain?: GainNode
}

const PRE_ROLL_SEC = 0.015
const SCRUB_COOLDOWN_MS = 45
const AUDITION_FADE_SEC = 0.008

function getAudioContextConstructor(): typeof AudioContext | null {
  if (typeof window === 'undefined') return null
  const w = window as unknown as {
    AudioContext?: typeof AudioContext
    webkitAudioContext?: typeof AudioContext
  }
  return w.AudioContext ?? w.webkitAudioContext ?? null
}

function getStemGains(mode: StemMode): { mix: number; vocals: number } {
  switch (mode) {
    case 'vocals':
      return { mix: 0.0, vocals: 1.0 }
    case 'blend':
      return { mix: 0.5, vocals: 0.5 }
    case 'mix':
    default:
      return { mix: 1.0, vocals: 0.0 }
  }
}

export class SoundEngine {
  private ctx: AudioContext | null = null
  private mixGain: GainNode | null = null
  private vocalsGain: GainNode | null = null
  private masterGain: GainNode | null = null

  private mixBuffer: AudioBuffer | null = null
  private vocalsBuffer: AudioBuffer | null = null
  private stemMode: StemMode = 'mix'

  private loadToken = 0
  private fetchController: AbortController | null = null
  private readyListeners = new Set<() => void>()

  private activeSources: ActiveSourceEntry[] = []
  private auditionSources: ActiveSourceEntry[] = []
  private isPlaying = false
  private playAnchorMs = 0
  private startCtxSec = 0
  private playbackRate = 1
  private lastScrubPerfMs = -Infinity

  private ensureContext(): AudioContext | null {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') {
        void this.ctx.resume().catch(() => {})
      }
      return this.ctx
    }

    const Ctor = getAudioContextConstructor()
    if (!Ctor) return null

    const ctx = new Ctor()
    const masterGain = ctx.createGain()
    masterGain.gain.value = 1.0
    masterGain.connect(ctx.destination)

    const { mix, vocals } = getStemGains(this.stemMode)

    const mixGain = ctx.createGain()
    mixGain.gain.value = mix
    mixGain.connect(masterGain)

    const vocalsGain = ctx.createGain()
    vocalsGain.gain.value = vocals
    vocalsGain.connect(masterGain)

    this.ctx = ctx
    this.masterGain = masterGain
    this.mixGain = mixGain
    this.vocalsGain = vocalsGain

    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {})
    }
    return ctx
  }

  private notifyReady(): void {
    for (const listener of this.readyListeners) {
      try {
        listener()
      } catch {
        // Ignore subscriber errors so audio notifications stay resilient
      }
    }
  }

  isReady(stem: AudioStemKind): boolean {
    return stem === 'mix' ? this.mixBuffer !== null : this.vocalsBuffer !== null
  }

  isActiveForStem(mode: StemMode): boolean {
    if (mode === 'mix') return this.isReady('mix')
    if (mode === 'vocals') return this.isReady('vocals')
    return this.isReady('mix') || this.isReady('vocals')
  }

  subscribeReady(cb: () => void): () => void {
    this.readyListeners.add(cb)
    return () => {
      this.readyListeners.delete(cb)
    }
  }

  async loadStems(mixUrl: string | null, vocalsUrl: string | null): Promise<void> {
    const token = ++this.loadToken
    if (this.fetchController) {
      this.fetchController.abort()
      this.fetchController = null
    }

    this.stop()
    this.stopAuditionNodes()
    this.mixBuffer = null
    this.vocalsBuffer = null
    this.notifyReady()

    if (!mixUrl && !vocalsUrl) return

    const controller = new AbortController()
    this.fetchController = controller

    const loadOne = async (stem: AudioStemKind, url: string | null): Promise<void> => {
      if (!url) return
      const res = await fetch(url, { signal: controller.signal })
      if (!res.ok) {
        throw new Error(`HTTP ${res.status} loading ${stem}`)
      }
      const arrayBuf = await res.arrayBuffer()
      if (token !== this.loadToken || controller.signal.aborted) return

      const ctx = this.ensureContext()
      if (!ctx) return

      const decoded = await ctx.decodeAudioData(arrayBuf)
      if (token !== this.loadToken || controller.signal.aborted) return

      if (stem === 'mix') {
        this.mixBuffer = decoded
      } else {
        this.vocalsBuffer = decoded
      }
      this.notifyReady()
    }

    await Promise.allSettled([
      loadOne('mix', mixUrl),
      loadOne('vocals', vocalsUrl),
    ])

    if (this.fetchController === controller) {
      this.fetchController = null
    }
  }

  setStemMode(mode: StemMode): void {
    this.stemMode = mode
    if (!this.ctx || !this.mixGain || !this.vocalsGain) return

    const { mix, vocals } = getStemGains(mode)
    const now = this.ctx.currentTime
    this.mixGain.gain.setTargetAtTime(mix, now, 0.008)
    this.vocalsGain.gain.setTargetAtTime(vocals, now, 0.008)
  }

  playFrom(ms: number, rate = 1): void {
    const ctx = this.ensureContext()
    if (!ctx || !this.mixGain || !this.vocalsGain) return

    this.stopPlaybackNodes()

    const safeMs = Math.max(0, Number.isFinite(ms) ? ms : 0)
    const safeRate = Math.max(0.25, Math.min(4, Number.isFinite(rate) ? rate : 1))
    const offsetSec = safeMs / 1000
    const startAt = ctx.currentTime + PRE_ROLL_SEC

    const started: ActiveSourceEntry[] = []

    const scheduleStem = (buffer: AudioBuffer | null, gainNode: GainNode) => {
      if (!buffer || offsetSec >= buffer.duration) return
      const source = ctx.createBufferSource()
      source.buffer = buffer
      source.playbackRate.setValueAtTime(safeRate, startAt)
      source.connect(gainNode)
      source.onended = () => {
        try {
          source.disconnect()
        } catch {
          // ignore
        }
        this.activeSources = this.activeSources.filter((entry) => entry.source !== source)
        if (this.activeSources.length === 0) {
          this.isPlaying = false
        }
      }
      source.start(startAt, offsetSec)
      started.push({ source })
    }

    scheduleStem(this.mixBuffer, this.mixGain)
    scheduleStem(this.vocalsBuffer, this.vocalsGain)

    this.activeSources = started
    this.playAnchorMs = safeMs
    this.startCtxSec = startAt
    this.playbackRate = safeRate
    this.isPlaying = started.length > 0
  }

  stop(): number | null {
    const lastMs = this.getPlaybackMs()
    this.stopPlaybackNodes()
    this.isPlaying = false
    return lastMs
  }

  getPlaybackMs(): number | null {
    if (!this.ctx || !this.isPlaying) return null
    const elapsedSec = this.ctx.currentTime - this.startCtxSec
    if (elapsedSec <= 0) {
      return this.playAnchorMs
    }
    return this.playAnchorMs + elapsedSec * 1000 * this.playbackRate
  }

  scrubGrain(centerMs: number, durationMs = 70): void {
    const nowPerf = performance.now()
    if (nowPerf - this.lastScrubPerfMs < SCRUB_COOLDOWN_MS) return
    this.lastScrubPerfMs = nowPerf

    const ctx = this.ensureContext()
    if (!ctx || !this.mixGain || !this.vocalsGain) return

    const durSec = Math.max(0.02, Math.min(0.25, durationMs / 1000))
    const fadeSec = Math.min(0.012, durSec * 0.25)
    const offsetSec = Math.max(0, centerMs / 1000 - durSec / 2)
    const startAt = ctx.currentTime + 0.002

    const scheduleGrain = (buffer: AudioBuffer | null, targetGain: GainNode) => {
      if (!buffer || offsetSec >= buffer.duration) return
      const playableDur = Math.min(durSec, buffer.duration - offsetSec)
      if (playableDur <= 0.008) return

      const source = ctx.createBufferSource()
      const envGain = ctx.createGain()
      source.buffer = buffer

      const actualFade = Math.min(fadeSec, playableDur * 0.35)
      envGain.gain.setValueAtTime(0, startAt)
      envGain.gain.linearRampToValueAtTime(1, startAt + actualFade)
      envGain.gain.setValueAtTime(1, startAt + Math.max(actualFade, playableDur - actualFade))
      envGain.gain.linearRampToValueAtTime(0, startAt + playableDur)

      source.connect(envGain)
      envGain.connect(targetGain)
      source.onended = () => {
        try {
          source.disconnect()
          envGain.disconnect()
        } catch {
          // ignore
        }
      }
      source.start(startAt, offsetSec, playableDur)
    }

    scheduleGrain(this.mixBuffer, this.mixGain)
    scheduleGrain(this.vocalsBuffer, this.vocalsGain)
  }

  auditionSpan(startMs: number, endMs: number): void {
    const ctx = this.ensureContext()
    if (!ctx || !this.mixGain || !this.vocalsGain) return

    this.stopAuditionNodes()

    const safeStartMs = Math.max(0, Number.isFinite(startMs) ? startMs : 0)
    const safeEndMs = Math.max(safeStartMs + 30, Number.isFinite(endMs) ? endMs : safeStartMs + 200)
    const offsetSec = safeStartMs / 1000
    const durSec = Math.max(0.03, (safeEndMs - safeStartMs) / 1000)
    const startAt = ctx.currentTime + 0.005

    const entries: ActiveSourceEntry[] = []

    const scheduleSlice = (buffer: AudioBuffer | null, targetGain: GainNode) => {
      if (!buffer || offsetSec >= buffer.duration) return
      const playableDur = Math.min(durSec, buffer.duration - offsetSec)
      if (playableDur <= 0.01) return

      const source = ctx.createBufferSource()
      const envGain = ctx.createGain()
      source.buffer = buffer

      const fade = Math.min(AUDITION_FADE_SEC, playableDur * 0.25)
      envGain.gain.setValueAtTime(0, startAt)
      envGain.gain.linearRampToValueAtTime(1, startAt + fade)
      envGain.gain.setValueAtTime(1, startAt + Math.max(fade, playableDur - fade))
      envGain.gain.linearRampToValueAtTime(0, startAt + playableDur)

      source.connect(envGain)
      envGain.connect(targetGain)
      source.onended = () => {
        try {
          source.disconnect()
          envGain.disconnect()
        } catch {
          // ignore
        }
        this.auditionSources = this.auditionSources.filter((entry) => entry.source !== source)
      }
      source.start(startAt, offsetSec, playableDur)
      entries.push({ source, envGain })
    }

    scheduleSlice(this.mixBuffer, this.mixGain)
    scheduleSlice(this.vocalsBuffer, this.vocalsGain)
    this.auditionSources = entries
  }

  playMetronomeClick(freqHz = 880): void {
    const ctx = this.ensureContext()
    if (!ctx || !this.masterGain) return

    const now = ctx.currentTime
    const osc = ctx.createOscillator()
    const env = ctx.createGain()

    osc.type = 'triangle'
    osc.frequency.setValueAtTime(Math.max(100, Math.min(4000, freqHz)), now)

    env.gain.setValueAtTime(0.0001, now)
    env.gain.linearRampToValueAtTime(0.35, now + 0.002)
    env.gain.exponentialRampToValueAtTime(0.0001, now + 0.05)

    osc.connect(env)
    env.connect(this.masterGain)

    osc.onended = () => {
      try {
        osc.disconnect()
        env.disconnect()
      } catch {
        // ignore
      }
    }

    osc.start(now)
    osc.stop(now + 0.055)
  }

  dispose(): void {
    this.loadToken++
    if (this.fetchController) {
      this.fetchController.abort()
      this.fetchController = null
    }

    this.stop()
    this.stopAuditionNodes()

    this.mixBuffer = null
    this.vocalsBuffer = null
    this.notifyReady()

    if (this.ctx) {
      const ctx = this.ctx
      this.ctx = null
      this.mixGain = null
      this.vocalsGain = null
      this.masterGain = null
      void ctx.close().catch(() => {})
    }
  }

  private stopPlaybackNodes(): void {
    const entries = this.activeSources
    this.activeSources = []
    for (const entry of entries) {
      entry.source.onended = null
      try {
        entry.source.stop()
      } catch {
        // ignore already-stopped nodes
      }
      try {
        entry.source.disconnect()
      } catch {
        // ignore
      }
    }
  }

  private stopAuditionNodes(): void {
    const entries = this.auditionSources
    this.auditionSources = []
    for (const entry of entries) {
      entry.source.onended = null
      try {
        entry.source.stop()
      } catch {
        // ignore
      }
      try {
        entry.source.disconnect()
        entry.envGain?.disconnect()
      } catch {
        // ignore
      }
    }
  }
}

export const soundEngine = new SoundEngine()

export function soundEngineActiveForStem(mode: StemMode): boolean {
  return soundEngine.isActiveForStem(mode)
}
