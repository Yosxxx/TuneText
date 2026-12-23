import { useEffect, useRef, useState } from 'react'
import { Loader2, RefreshCw, Sparkles, X } from 'lucide-react'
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { AI_MODELS } from '@/lib/format'
import { isTauriRuntime, tauriApi } from '@/lib/tauri'
import { useEditorStore } from '@/store/editorStore'
import { useJobsStore } from '@/store/jobsStore'
import { usePlaybackStore } from '@/store/playbackStore'
import { useProjectStore } from '@/store/projectStore'
import { useUiStore } from '@/store/uiStore'

export function ResyncDialog() {
  const open = useUiStore((s) => s.resyncOpen)
  const setOpen = useUiStore((s) => s.setResyncOpen)
  const resyncRange = useUiStore((s) => s.resyncRange)

  const activeProject = useProjectStore((s) => s.activeProject)
  const saveActiveProject = useProjectStore((s) => s.saveActiveProject)
  const openProject = useProjectStore((s) => s.openProject)

  const doc = useEditorStore((s) => s.doc)
  const dirty = useEditorStore((s) => s.dirty)
  const selectLine = useEditorStore((s) => s.selectLine)
  const selectLineRange = useEditorStore((s) => s.selectLineRange)

  const engineStatus = useJobsStore((s) => s.engineStatus)
  const jobs = useJobsStore((s) => s.jobs)
  const cancelJob = useJobsStore((s) => s.cancelJob)

  const [model, setModel] = useState<string>(engineStatus.model || 'large-v3-turbo')
  const [device, setDevice] = useState<'cuda' | 'cpu'>('cuda')
  const [padSec, setPadSec] = useState('2')
  const [activeJobId, setActiveJobId] = useState<string | null>(null)
  const [starting, setStarting] = useState(false)
  const handledJobRef = useRef<string | null>(null)
  const logRef = useRef<HTMLPreElement | null>(null)

  const currentJob = activeJobId ? jobs[activeJobId] ?? null : null
  const isRunning = Boolean(starting || (currentJob && currentJob.status === 'running'))

  const lines = doc?.lines ?? []
  const first = resyncRange ? Math.min(resyncRange[0], resyncRange[1]) : 0
  const last = resyncRange ? Math.max(resyncRange[0], resyncRange[1]) : 0
  const count = resyncRange ? last - first + 1 : 0

  useEffect(() => {
    if (logRef.current) {
      logRef.current.scrollTop = logRef.current.scrollHeight
    }
  }, [currentJob?.log.length])

  // Handle job completion: reload project and restore range selection
  useEffect(() => {
    if (!currentJob || currentJob.status === 'running') return
    if (handledJobRef.current === currentJob.id) return
    handledJobRef.current = currentJob.id

    if (currentJob.status === 'done' && activeProject) {
      const elapsed =
        typeof currentJob.result?.elapsed_sec === 'number'
          ? ` in ${currentJob.result.elapsed_sec.toFixed(1)}s`
          : ''
      void (async () => {
        await openProject(activeProject.id)
        selectLine(first, null)
        if (last > first) {
          selectLineRange(last)
        }
        const reloaded = useEditorStore.getState().doc
        const startMs = reloaded?.lines[first]?.start_ms
        if (typeof startMs === 'number') {
          usePlaybackStore.getState().seekTo(startMs)
        }
        toast.success(
          `Re-synced ${count === 1 ? `line ${first + 1}` : `lines ${first + 1}–${last + 1}`}${elapsed}`,
        )
        setActiveJobId(null)
        setOpen(false)
      })()
    } else if (currentJob.status === 'error') {
      toast.error(`Re-sync failed: ${currentJob.error ?? 'Unknown error'}`)
    } else if (currentJob.status === 'cancelled') {
      toast.info('Re-sync cancelled')
      setActiveJobId(null)
    }
  }, [currentJob, activeProject, openProject, selectLine, selectLineRange, first, last, count, setOpen])

  const handleStart = async () => {
    if (!activeProject || !resyncRange) return
    if (!isTauriRuntime()) {
      toast.info('Warm AI Re-sync runs inside the native TuneText desktop app.')
      return
    }
    setStarting(true)
    handledJobRef.current = null
    try {
      if (dirty) {
        await saveActiveProject('before-action')
      }
      const padMs = Math.max(0, Math.min(30_000, Math.round((Number(padSec) || 0) * 1000)))
      const job = await tauriApi.runResyncRange({
        projectId: activeProject.id,
        firstLine: first,
        lastLine: last,
        padMs,
        model,
        language: activeProject.meta.language || 'en',
        device,
      })
      useJobsStore.setState((s) => ({ jobs: { ...s.jobs, [job.id]: job } }))
      setActiveJobId(job.id)
    } catch (err) {
      toast.error(`Could not start re-sync: ${String(err)}`)
    } finally {
      setStarting(false)
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next && isRunning) return
        if (!next) setActiveJobId(null)
        setOpen(next)
      }}
    >
      <DialogContent className="sm:max-w-[500px]">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <RefreshCw className="size-4 text-playhead" />
            <span>
              Re-sync {count <= 1 ? `Line ${first + 1}` : `Lines ${first + 1}–${last + 1} (${count} lines)`}
            </span>
          </DialogTitle>
          <DialogDescription>
            Re-aligns only the selected lines inside the neighbor-clamped vocals window using the
            warm AI model. All other lines stay untouched and a <code>.prerange.bak</code> backup is saved.
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-col gap-3">
          {/* Preview of selected lines */}
          {resyncRange && lines.length > 0 && (
            <div className="max-h-24 overflow-y-auto rounded-md border border-border bg-surface-recessed px-2.5 py-2 text-[11px]">
              {lines.slice(first, last + 1).map((ln, idx) => (
                <div key={first + idx} className="flex items-baseline gap-2 truncate py-0.5">
                  <span className="font-timecode w-5 shrink-0 text-right text-[10px] text-muted-foreground">
                    {first + idx + 1}
                  </span>
                  <span className="truncate text-foreground/90">{ln.text}</span>
                </div>
              ))}
            </div>
          )}

          {/* Settings */}
          <div className="grid grid-cols-3 gap-2">
            <div className="col-span-2 flex flex-col gap-1">
              <label className="text-[10px] font-semibold tracking-wider text-muted-foreground uppercase">
                Whisper Model
              </label>
              <Select
                value={model}
                disabled={isRunning}
                onValueChange={(v) => {
                  if (v) setModel(v)
                }}
              >
                <SelectTrigger size="sm">
                  <SelectValue>
                    <span className="truncate">
                      {AI_MODELS.find((m) => m.value === model)?.label ?? model}
                    </span>
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {AI_MODELS.map((m) => (
                    <SelectItem key={m.value} value={m.value}>
                      {m.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="flex flex-col gap-1">
              <label className="text-[10px] font-semibold tracking-wider text-muted-foreground uppercase">
                Window Pad (s)
              </label>
              <Input
                type="number"
                min={0}
                max={30}
                step={0.5}
                disabled={isRunning}
                value={padSec}
                onChange={(e) => setPadSec(e.target.value)}
              />
            </div>
          </div>

          <div className="flex items-center justify-between rounded-md border border-border bg-surface-recessed px-2.5 py-1.5 text-[11px]">
            <div className="flex items-center gap-2">
              <Sparkles className="size-3.5 text-track-word" />
              <span className="text-muted-foreground">Compute Device</span>
            </div>
            <div className="flex items-center gap-1.5">
              <Badge variant={engineStatus.state === 'warm' ? 'success' : 'outline'}>
                {engineStatus.state === 'warm' ? 'GPU Warm (~1–2s)' : 'Cold Start'}
              </Badge>
              <Select
                value={device}
                disabled={isRunning}
                onValueChange={(v) => {
                  if (v === 'cuda' || v === 'cpu') setDevice(v)
                }}
              >
                <SelectTrigger size="sm" className="w-28">
                  <SelectValue>{device === 'cuda' ? 'CUDA (int8)' : 'CPU'}</SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="cuda">CUDA (int8)</SelectItem>
                  <SelectItem value="cpu">CPU</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>

          {/* Live Job Progress */}
          {currentJob && (
            <div className="flex flex-col gap-2 rounded-md border border-border bg-surface-recessed p-2.5">
              <div className="flex items-center justify-between text-[11px]">
                <span className="flex items-center gap-1.5 truncate font-medium text-foreground">
                  {currentJob.status === 'running' && (
                    <Loader2 className="size-3 animate-spin text-playhead" />
                  )}
                  {currentJob.step}
                </span>
                <span className="font-timecode shrink-0 text-[10px] text-playhead">
                  {Math.round(currentJob.progress * 100)}%
                </span>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                <div
                  className="h-full bg-playhead transition-all"
                  style={{ width: `${Math.max(4, Math.round(currentJob.progress * 100))}%` }}
                />
              </div>
              {currentJob.log.length > 0 && (
                <pre
                  ref={logRef}
                  className="font-timecode max-h-24 overflow-y-auto rounded border border-border/60 bg-background/60 p-2 text-[10px] leading-relaxed whitespace-pre-wrap text-muted-foreground"
                >
                  {currentJob.log.slice(-20).join('\n')}
                </pre>
              )}
            </div>
          )}
        </div>

        <DialogFooter>
          {isRunning && currentJob ? (
            <Button variant="destructive" onClick={() => void cancelJob(currentJob.id)}>
              <X />
              Cancel Re-Sync
            </Button>
          ) : (
            <>
              <Button variant="outline" onClick={() => setOpen(false)}>
                Close
              </Button>
              <Button
                variant="default"
                disabled={!resyncRange || !activeProject || starting}
                onClick={() => void handleStart()}
              >
                <RefreshCw />
                Re-sync {count <= 1 ? 'Line' : `${count} Lines`}
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
