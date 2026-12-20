import { useCallback, useEffect, useRef, useState } from 'react'
import { Clock, Hand, Play, RotateCcw, Square, Volume2 } from 'lucide-react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { soundEngine } from '@/engine/audio/soundEngine'
import { isTauriRuntime, tauriApi } from '@/lib/tauri'
import { cn } from '@/lib/utils'
import { usePlaybackStore } from '@/store/playbackStore'
import type { AppSettings } from '@/types/project'

export interface AudioDelayDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
}

const BEAT_INTERVAL_MS = 750
const EARLY_ANTICIPATION_WINDOW_MS = 120
const MAX_TAPS_KEPT = 24
const QUICK_PRESETS = [0, 40, 120, 220] as const

function clampDelayMs(ms: number): number {
  if (!Number.isFinite(ms)) return 0
  return Math.max(0, Math.min(1000, Math.round(ms)))
}

function computeMedian(values: number[]): number {
  if (values.length === 0) return 0
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  if (sorted.length % 2 === 1) {
    return sorted[mid]
  }
  return (sorted[mid - 1] + sorted[mid]) / 2
}

export function AudioDelayDialog({ open, onOpenChange }: AudioDelayDialogProps) {
  const [delayMs, setDelayMs] = useState<number>(() =>
    clampDelayMs(usePlaybackStore.getState().audioDelayMs),
  )
  const [loadedSettings, setLoadedSettings] = useState<AppSettings | null>(null)
  const [loadingSettings, setLoadingSettings] = useState(false)
  const [saving, setSaving] = useState(false)

  const [calibrating, setCalibrating] = useState(false)
  const [beatStep, setBeatStep] = useState(0)
  const [beatPulse, setBeatPulse] = useState(false)
  const [tapFlash, setTapFlash] = useState(false)
  const [tapOffsets, setTapOffsets] = useState<number[]>([])
  const [lastTapMs, setLastTapMs] = useState<number | null>(null)

  const beatTimesRef = useRef<number[]>([])
  const beatCountRef = useRef(0)
  const beatTimerRef = useRef<number | null>(null)
  const pulseTimerRef = useRef<number | null>(null)
  const tapFlashTimerRef = useRef<number | null>(null)

  const stopCalibration = useCallback(() => {
    if (beatTimerRef.current !== null) {
      window.clearInterval(beatTimerRef.current)
      beatTimerRef.current = null
    }
    if (pulseTimerRef.current !== null) {
      window.clearTimeout(pulseTimerRef.current)
      pulseTimerRef.current = null
    }
    setCalibrating(false)
    setBeatPulse(false)
  }, [])

  const resetTaps = useCallback(() => {
    setTapOffsets([])
    setLastTapMs(null)
  }, [])

  // Load persisted AppSettings on dialog open; tear down metronome on close
  useEffect(() => {
    if (!open) {
      stopCalibration()
      return
    }

    let cancelled = false
    const storeDelay = clampDelayMs(usePlaybackStore.getState().audioDelayMs)
    setDelayMs(storeDelay)
    setLoadedSettings(null)
    resetTaps()
    beatTimesRef.current = []
    beatCountRef.current = 0
    setBeatStep(0)

    if (isTauriRuntime()) {
      setLoadingSettings(true)
      void tauriApi
        .getSettings()
        .then((settings) => {
          if (cancelled) return
          setLoadedSettings(settings)
          setDelayMs(clampDelayMs(settings.latency_ms))
        })
        .catch(() => {
          // Fall back to current playbackStore value
        })
        .finally(() => {
          if (!cancelled) setLoadingSettings(false)
        })
    }

    return () => {
      cancelled = true
      stopCalibration()
    }
  }, [open, resetTaps, stopCalibration])

  useEffect(() => {
    return () => {
      if (tapFlashTimerRef.current !== null) {
        window.clearTimeout(tapFlashTimerRef.current)
      }
    }
  }, [])

  const emitBeat = useCallback(() => {
    const idx = beatCountRef.current
    beatCountRef.current = idx + 1
    const isAccent = idx % 4 === 0

    beatTimesRef.current.push(performance.now())
    if (beatTimesRef.current.length > 32) {
      beatTimesRef.current.shift()
    }

    soundEngine.playMetronomeClick(isAccent ? 1046 : 880)
    setBeatStep(idx % 4)
    setBeatPulse(true)

    if (pulseTimerRef.current !== null) {
      window.clearTimeout(pulseTimerRef.current)
    }
    pulseTimerRef.current = window.setTimeout(() => {
      setBeatPulse(false)
    }, 150)
  }, [])

  const startCalibration = useCallback(() => {
    stopCalibration()
    beatTimesRef.current = []
    beatCountRef.current = 0
    resetTaps()
    setCalibrating(true)
    emitBeat()
    beatTimerRef.current = window.setInterval(emitBeat, BEAT_INTERVAL_MS)
  }, [emitBeat, resetTaps, stopCalibration])

  const recordTap = useCallback(() => {
    if (!calibrating) return
    const beats = beatTimesRef.current
    if (beats.length === 0) return

    const tTap = performance.now()

    let prevBeat: number | null = null
    for (let i = beats.length - 1; i >= 0; i--) {
      if (beats[i] <= tTap) {
        prevBeat = beats[i]
        break
      }
    }

    if (prevBeat === null) return

    const nextExpectedBeat = prevBeat + BEAT_INTERVAL_MS
    const untilNext = nextExpectedBeat - tTap
    const rawOffset =
      untilNext >= 0 && untilNext <= EARLY_ANTICIPATION_WINDOW_MS
        ? -untilNext
        : tTap - prevBeat

    if (rawOffset < -EARLY_ANTICIPATION_WINDOW_MS || rawOffset > 1000) {
      return
    }

    setTapFlash(true)
    if (tapFlashTimerRef.current !== null) {
      window.clearTimeout(tapFlashTimerRef.current)
    }
    tapFlashTimerRef.current = window.setTimeout(() => {
      setTapFlash(false)
    }, 120)

    const roundedTap = clampDelayMs(rawOffset)
    setLastTapMs(roundedTap)

    setTapOffsets((prev) => {
      const next = [...prev, rawOffset].slice(-MAX_TAPS_KEPT)
      const median = clampDelayMs(computeMedian(next))
      setDelayMs(median)
      return next
    })
  }, [calibrating])

  // Capture Spacebar taps during calibration
  useEffect(() => {
    if (!open || !calibrating) return

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code === 'Space') {
        if (e.repeat) {
          e.preventDefault()
          return
        }
        e.preventDefault()
        e.stopPropagation()
        recordTap()
      }
    }

    window.addEventListener('keydown', onKeyDown, true)
    return () => {
      window.removeEventListener('keydown', onKeyDown, true)
    }
  }, [open, calibrating, recordTap])

  const handleSave = async () => {
    const finalMs = clampDelayMs(delayMs)
    stopCalibration()
    usePlaybackStore.getState().setAudioDelayMs(finalMs)

    if (!isTauriRuntime()) {
      toast.success(`Audio stamping offset set to ${finalMs} ms (preview mode)`)
      onOpenChange(false)
      return
    }

    setSaving(true)
    try {
      const baseSettings = loadedSettings ?? (await tauriApi.getSettings())
      await tauriApi.saveSettings({
        ...baseSettings,
        latency_ms: finalMs,
      })
      toast.success(`Saved audio stamping offset (${finalMs} ms)`)
      onOpenChange(false)
    } catch (err) {
      toast.error(`Failed to save audio latency setting: ${String(err)}`)
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Clock className="size-4 text-playhead" />
            Audio Stamping Delay Calibration
          </DialogTitle>
          <DialogDescription>
            Compensate for speaker, Bluetooth, or perceptual reaction delay when stamping words with{' '}
            <kbd className="rounded border border-border bg-surface-recessed px-1 py-0.5 font-timecode text-[10px] text-foreground">
              T
            </kbd>
            .
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-col gap-4">
          {/* Calibration Metronome & Tap Pad */}
          <div className="flex flex-col gap-3 rounded-md border border-border bg-surface-recessed p-3.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Volume2 className="size-3.5 text-wave-audio" />
                <span className="text-xs font-medium text-foreground">Tap-to-Beat Wizard</span>
                <Badge variant="outline" className="font-timecode text-[10px]">
                  80 BPM
                </Badge>
              </div>

              <div className="flex items-center gap-1.5">
                {tapOffsets.length > 0 && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="xs"
                    onClick={resetTaps}
                    title="Clear recorded taps"
                  >
                    <RotateCcw className="size-3" />
                    Reset
                  </Button>
                )}
                <Button
                  type="button"
                  variant={calibrating ? 'destructive' : 'secondary'}
                  size="sm"
                  onClick={calibrating ? stopCalibration : startCalibration}
                >
                  {calibrating ? (
                    <>
                      <Square className="size-3" />
                      Stop Click
                    </>
                  ) : (
                    <>
                      <Play className="size-3" />
                      Start Click
                    </>
                  )}
                </Button>
              </div>
            </div>

            {/* 4-Beat Visual Indicator */}
            <div className="grid grid-cols-4 gap-1.5">
              {[0, 1, 2, 3].map((step) => {
                const isActive = calibrating && beatPulse && beatStep === step
                return (
                  <div
                    key={step}
                    className={cn(
                      'flex h-2 rounded-full border transition-colors duration-75',
                      isActive
                        ? step === 0
                          ? 'border-playhead bg-playhead'
                          : 'border-wave-vocals bg-wave-vocals'
                        : 'border-border bg-card',
                    )}
                  />
                )
              })}
            </div>

            {/* Interactive Tap Pad */}
            <button
              type="button"
              disabled={!calibrating}
              onPointerDown={(e) => {
                if (!calibrating) return
                e.preventDefault()
                recordTap()
              }}
              className={cn(
                'flex h-20 w-full flex-col items-center justify-center gap-1 rounded-md border text-center transition-colors select-none outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/40',
                !calibrating &&
                  'cursor-not-allowed border-border/70 bg-card/40 text-muted-foreground opacity-70',
                calibrating &&
                  !tapFlash &&
                  'cursor-pointer border-border bg-card text-foreground hover:border-playhead/60 hover:bg-surface-elevated',
                calibrating &&
                  tapFlash &&
                  'cursor-pointer border-playhead bg-playhead/15 text-foreground',
              )}
            >
              <Hand className={cn('size-4', calibrating ? 'text-playhead' : 'text-muted-foreground')} />
              <span className="text-xs font-medium">
                {calibrating
                  ? 'Tap here or press Space on each audible click'
                  : 'Press Start Click to begin tap calibration'}
              </span>
              <span className="font-timecode text-[10px] text-muted-foreground">
                {tapOffsets.length > 0
                  ? `${tapOffsets.length} ${tapOffsets.length === 1 ? 'tap' : 'taps'} · last ${lastTapMs ?? 0} ms · median ${delayMs} ms`
                  : 'Median of your taps sets the latency offset automatically'}
              </span>
            </button>
          </div>

          {/* Manual Fine-Tune Controls */}
          <div className="flex flex-col gap-2.5 rounded-md border border-border bg-surface-recessed p-3.5">
            <div className="flex items-center justify-between gap-3">
              <label htmlFor="audio-delay-ms-input" className="text-xs font-medium text-foreground">
                Latency Compensation
              </label>
              <div className="flex items-center gap-1.5">
                <Input
                  id="audio-delay-ms-input"
                  type="number"
                  min={0}
                  max={1000}
                  step={5}
                  value={delayMs}
                  disabled={loadingSettings}
                  onChange={(e) => {
                    const v = Number(e.target.value)
                    if (!Number.isFinite(v)) return
                    setDelayMs(clampDelayMs(v))
                  }}
                  className="font-timecode h-7 w-20 text-right"
                />
                <span className="font-timecode text-[11px] text-muted-foreground">ms</span>
              </div>
            </div>

            <input
              type="range"
              aria-label="Latency compensation slider"
              min={0}
              max={1000}
              step={1}
              value={delayMs}
              disabled={loadingSettings}
              onChange={(e) => {
                const v = Number(e.target.value)
                if (!Number.isFinite(v)) return
                setDelayMs(clampDelayMs(v))
              }}
              className="h-1.5 w-full cursor-pointer appearance-none rounded-full bg-secondary accent-primary"
            />

            <div className="flex items-center justify-between gap-2 pt-0.5">
              <span className="text-[10px] text-muted-foreground">Quick presets:</span>
              <div className="flex items-center gap-1">
                {QUICK_PRESETS.map((preset) => (
                  <Button
                    key={preset}
                    type="button"
                    variant={delayMs === preset ? 'secondary' : 'outline'}
                    size="xs"
                    className="font-timecode"
                    onClick={() => setDelayMs(preset)}
                  >
                    {preset} ms
                  </Button>
                ))}
              </div>
            </div>
          </div>
        </div>

        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            onClick={() => onOpenChange(false)}
            disabled={saving}
          >
            Cancel
          </Button>
          <Button
            type="button"
            variant="default"
            onClick={() => void handleSave()}
            disabled={saving || loadingSettings}
          >
            {saving ? 'Saving…' : `Save (${delayMs} ms)`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
