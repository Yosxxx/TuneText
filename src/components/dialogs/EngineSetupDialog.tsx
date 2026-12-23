import { useCallback, useEffect, useMemo, useState } from 'react'
import { open as openDialog } from '@tauri-apps/plugin-dialog'
import {
  CheckCircle2,
  Cpu,
  Download,
  FolderOpen,
  Loader2,
  RefreshCw,
  Trash2,
  X,
} from 'lucide-react'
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { logAction, logError } from '@/lib/logger'
import { isTauriRuntime, tauriApi } from '@/lib/tauri'
import { cn } from '@/lib/utils'
import { useJobsStore } from '@/store/jobsStore'
import { useUiStore } from '@/store/uiStore'
import type { PythonEnvReport } from '@/types/jobs'
import type { AppSettings } from '@/types/project'

export interface EngineSetupDialogProps {
  open?: boolean
  onOpenChange?: (open: boolean) => void
}

const IDLE_UNLOAD_OPTIONS: ReadonlyArray<{ value: string; label: string }> = [
  { value: '120', label: 'Auto-free: 2 min' },
  { value: '300', label: 'Auto-free: 5 min' },
  { value: '600', label: 'Auto-free: 10 min' },
  { value: '0', label: 'Auto-free: Off' },
]

function formatProgressPct(progress: number, status: string): number {
  if (status === 'done') return 100
  const raw = Number.isFinite(progress) ? progress : 0
  const pct = raw > 1 ? raw : raw * 100
  return Math.max(0, Math.min(100, Math.round(pct)))
}

function shortPythonLabel(path: string): string {
  const norm = path.replace(/\\/g, '/')
  const parts = norm.split('/').filter(Boolean)
  if (parts.length <= 3) return path
  return `…/${parts.slice(-3).join('/')}`
}

export function EngineSetupDialog({
  open: openProp,
  onOpenChange: onOpenChangeProp,
}: EngineSetupDialogProps = {}) {
  const storeOpen = useUiStore((s) => s.engineSetupOpen)
  const setStoreOpen = useUiStore((s) => s.setEngineSetupOpen)
  const open = openProp ?? storeOpen
  const setOpen = onOpenChangeProp ?? setStoreOpen

  const engineStatus = useJobsStore((s) => s.engineStatus)
  const setEngineStatus = useJobsStore((s) => s.setEngineStatus)
  const jobs = useJobsStore((s) => s.jobs)
  const cancelJob = useJobsStore((s) => s.cancelJob)

  const [settings, setSettings] = useState<AppSettings | null>(null)
  const [linkedPath, setLinkedPath] = useState('')
  const [idleSec, setIdleSec] = useState('300')
  const [detectedEnvs, setDetectedEnvs] = useState<string[]>([])
  const [report, setReport] = useState<PythonEnvReport | null>(null)
  const [inspecting, setInspecting] = useState(false)
  const [activeJobId, setActiveJobId] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  const currentJob = activeJobId ? jobs[activeJobId] ?? null : null
  const isInstalling = Boolean(currentJob && currentJob.status === 'running')

  const inspectPath = useCallback(async (target?: string) => {
    if (!isTauriRuntime()) return
    setInspecting(true)
    try {
      const rep = await tauriApi.inspectEngineEnv(target ?? null)
      setReport(rep)
    } catch (err) {
      logError('engine', 'inspectFailed', err, { target })
      toast.error(`Inspection failed: ${String(err)}`)
    } finally {
      setInspecting(false)
    }
  }, [])

  useEffect(() => {
    if (!open || !isTauriRuntime()) return
    void (async () => {
      try {
        const [s, envs] = await Promise.all([
          tauriApi.getSettings(),
          tauriApi.detectPythonEnvs(),
        ])
        setSettings(s)
        const initialPath = s.linked_python_path || envs[0] || ''
        setLinkedPath(initialPath)
        setIdleSec(String(s.vram_idle_unload_sec ?? 300))
        setDetectedEnvs(envs)
        await inspectPath(initialPath || undefined)
      } catch (err) {
        logError('engine', 'loadSettingsFailed', err)
        toast.error(`Could not load engine settings: ${String(err)}`)
      }
    })()
  }, [open, inspectPath])

  useEffect(() => {
    if (!currentJob || currentJob.status === 'running') return
    if (currentJob.status === 'done') {
      toast.success('AI engine is ready')
      void inspectPath(linkedPath || undefined)
      void tauriApi.getEngineStatus().then(setEngineStatus).catch(() => {})
    } else if (currentJob.status === 'error') {
      toast.error(`Setup failed: ${currentJob.error ?? 'Unknown error'}`)
    }
  }, [currentJob, inspectPath, linkedPath, setEngineStatus])

  const envChoices = useMemo(() => {
    const trimmed = linkedPath.trim()
    if (!trimmed || detectedEnvs.includes(trimmed)) return detectedEnvs
    return [trimmed, ...detectedEnvs]
  }, [detectedEnvs, linkedPath])

  const handleBrowsePython = async () => {
    logAction('engine', 'browsePython')
    if (!isTauriRuntime()) return
    const picked = await openDialog({
      multiple: false,
      title: 'Select Python executable (.venv\\Scripts\\python.exe)',
      filters: [{ name: 'Python Executable', extensions: ['exe'] }],
    })
    if (typeof picked === 'string' && picked) {
      setLinkedPath(picked)
      void inspectPath(picked)
    }
  }

  const handleSaveSettings = async () => {
    logAction('engine', 'saveSettings', { idleSec })
    if (!settings || !isTauriRuntime()) {
      setOpen(false)
      return
    }
    setSaving(true)
    try {
      const hasLinked = linkedPath.trim().length > 0
      const updated = await tauriApi.saveSettings({
        ...settings,
        python_env_mode: hasLinked ? 'linked' : 'managed',
        linked_python_path: linkedPath.trim(),
        vram_idle_unload_sec: Math.max(0, Number(idleSec) || 0),
      })
      setSettings(updated)
      const status = await tauriApi.getEngineStatus()
      setEngineStatus(status)
      toast.success('AI engine settings saved')
      setOpen(false)
    } catch (err) {
      logError('engine', 'saveSettingsFailed', err)
      toast.error(`Failed to save settings: ${String(err)}`)
    } finally {
      setSaving(false)
    }
  }

  const handleInstallOrRepair = async () => {
    if (!isTauriRuntime()) return
    const py = linkedPath.trim()
    if (py && report?.exists) {
      const missing: string[] = []
      if (!report.has_demucs) missing.push('demucs')
      if (!report.has_stable_ts) missing.push('stable-ts')
      if (!report.has_faster_whisper) missing.push('faster-whisper')
      const pkgs = missing.length > 0 ? missing : ['faster-whisper']
      logAction('engine', 'installWorkerPackages', { pythonPath: py, packages: pkgs })
      try {
        const job = await tauriApi.installWorkerPackages(py, pkgs)
        useJobsStore.setState((s) => ({ jobs: { ...s.jobs, [job.id]: job } }))
        setActiveJobId(job.id)
      } catch (err) {
        logError('engine', 'installWorkerPackagesFailed', err)
        toast.error(`Install failed: ${String(err)}`)
      }
      return
    }

    logAction('engine', 'installManagedEngine', { useCuda: engineStatus.nvenc_available })
    try {
      const job = await tauriApi.setupManagedEngine(engineStatus.nvenc_available)
      useJobsStore.setState((s) => ({ jobs: { ...s.jobs, [job.id]: job } }))
      setActiveJobId(job.id)
    } catch (err) {
      logError('engine', 'installManagedEngineFailed', err)
      toast.error(`Setup failed: ${String(err)}`)
    }
  }

  const handleFreeVram = async () => {
    logAction('engine', 'freeVram')
    if (!isTauriRuntime()) return
    try {
      const st = await tauriApi.freeVram()
      setEngineStatus(st)
      toast.success('GPU VRAM released')
    } catch (err) {
      logError('engine', 'freeVramFailed', err)
      toast.error(`Failed to release VRAM: ${String(err)}`)
    }
  }

  const isBusy =
    isInstalling || engineStatus.state === 'busy' || engineStatus.state === 'loading'
  const isWarm = engineStatus.state === 'warm'
  const isReady =
    !isBusy &&
    (isWarm ||
      (report
        ? report.exists && report.has_demucs && report.has_stable_ts
        : engineStatus.state === 'idle'))

  const readinessLabel = isBusy ? 'Busy' : isReady ? 'Ready' : 'Needs Setup'
  const readinessVariant = isBusy ? 'default' : isReady ? 'success' : 'warning'

  const gpuSummary = report?.gpu_name
    ? `${report.gpu_name}${report.vram_total_mb ? ` · ${Math.round(report.vram_total_mb / 1024)} GB` : ''}`
    : engineStatus.nvenc_available
      ? 'NVIDIA GPU'
      : 'Auto (GPU / CPU)'

  const idleLabel =
    IDLE_UNLOAD_OPTIONS.find((opt) => opt.value === idleSec)?.label ?? 'Auto-free: 5 min'

  const jobPct = currentJob ? formatProgressPct(currentJob.progress, currentJob.status) : 0

  const needsFastWhisper = Boolean(report?.exists && report.has_demucs && report.has_stable_ts && !report.has_faster_whisper)
  const installBtnLabel = !report?.exists
    ? '1-Click Install AI'
    : needsFastWhisper
      ? 'Install faster-whisper'
      : 'Install / Repair AI'

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next && isInstalling) return
        setOpen(next)
      }}
    >
      <DialogContent className="w-full overflow-hidden sm:max-w-[520px]">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Cpu className="size-4 shrink-0 text-playhead" />
            <span>AI Alignment Engine</span>
          </DialogTitle>
          <DialogDescription>
            Auto-detects your local Python AI environment for vocal separation and word alignment.
          </DialogDescription>
        </DialogHeader>

        <div className="flex min-w-0 flex-col gap-3">
          {/* 1. Readiness & Auto-Free VRAM Row */}
          <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-surface-recessed px-3 py-2 text-[11px]">
            <div className="flex min-w-0 flex-1 items-center gap-2">
              <Badge variant={readinessVariant} className="shrink-0">
                {readinessLabel}
              </Badge>
              <span className="truncate font-medium text-foreground" title={gpuSummary}>
                {gpuSummary}
              </span>
            </div>

            <div className="flex shrink-0 items-center gap-1.5">
              <Select value={idleSec} onValueChange={(v) => v && setIdleSec(v)}>
                <SelectTrigger size="sm" className="w-[8.5rem]" aria-label="Auto-free GPU memory">
                  <SelectValue>{idleLabel}</SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {IDLE_UNLOAD_OPTIONS.map((opt) => (
                    <SelectItem key={opt.value} value={opt.value}>
                      {opt.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {isWarm && (
                <Button
                  type="button"
                  size="xs"
                  variant="outline"
                  onClick={() => void handleFreeVram()}
                >
                  <Trash2 />
                  Free GPU
                </Button>
              )}
            </div>
          </div>

          {/* 2. Single Clean Python Environment Picker */}
          <div className="flex min-w-0 flex-col gap-2.5 rounded-md border border-border bg-surface-recessed p-3">
            <div className="flex items-center justify-between text-[10px] font-semibold tracking-wider text-muted-foreground uppercase">
              <span>Python Environment</span>
              {inspecting && <Loader2 className="size-3 animate-spin text-playhead" />}
            </div>

            <div className="flex min-w-0 items-center gap-1.5">
              <Select
                value={linkedPath || '__none__'}
                onValueChange={(val) => {
                  if (!val || val === '__none__') return
                  setLinkedPath(val)
                  void inspectPath(val)
                }}
              >
                <SelectTrigger
                  className="font-timecode min-w-0 flex-1 overflow-hidden text-[11px]"
                  aria-label="Python environment path"
                  title={linkedPath || 'No environment selected'}
                >
                  <SelectValue>
                    <span className="block truncate">
                      {linkedPath ? shortPythonLabel(linkedPath) : 'Select or install Python…'}
                    </span>
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {envChoices.length === 0 ? (
                    <SelectItem value="__none__" disabled>
                      No local .venv found — click 1-Click Install AI
                    </SelectItem>
                  ) : (
                    envChoices.map((envPath) => (
                      <SelectItem
                        key={envPath}
                        value={envPath}
                        className="font-timecode text-[11px]"
                      >
                        {envPath}
                      </SelectItem>
                    ))
                  )}
                </SelectContent>
              </Select>

              <Button
                type="button"
                variant="outline"
                size="sm"
                className="shrink-0"
                onClick={() => void handleBrowsePython()}
              >
                <FolderOpen />
                Browse…
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                className="shrink-0"
                disabled={inspecting || !linkedPath.trim()}
                onClick={() => void inspectPath(linkedPath)}
                title="Re-check environment"
                aria-label="Re-check environment"
              >
                <RefreshCw className={cn('size-3.5', inspecting && 'animate-spin')} />
              </Button>
            </div>

            <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 text-[11px]">
              <span className="flex min-w-0 flex-1 items-center gap-1.5 text-muted-foreground">
                {report?.exists && report.has_demucs && report.has_stable_ts ? (
                  <>
                    <CheckCircle2 className="size-3.5 shrink-0 text-track-word" />
                    <span className="truncate text-foreground">
                      Python {report.python_version ?? '?'} ·{' '}
                      {report.cuda_available ? 'CUDA GPU ready' : 'CPU mode'}
                      {report.has_faster_whisper ? ' · faster-whisper' : ''}
                    </span>
                  </>
                ) : (
                  <span className="truncate text-status-warn">
                    {report?.error || 'Click Install / Repair AI to set up alignment packages.'}
                  </span>
                )}
              </span>

              <Button
                type="button"
                size="xs"
                variant={isReady && !needsFastWhisper ? 'outline' : 'secondary'}
                className="shrink-0"
                disabled={isInstalling}
                onClick={() => void handleInstallOrRepair()}
              >
                <Download />
                {installBtnLabel}
              </Button>
            </div>
          </div>

          {/* 3. Progress Bar (only while installing or after an install error) */}
          {currentJob && (
            <div className="flex min-w-0 flex-col gap-1.5 rounded-md border border-border bg-surface-recessed p-3">
              <div className="flex min-w-0 items-center justify-between gap-2 text-[11px]">
                <span className="flex min-w-0 items-center gap-1.5 font-medium text-foreground">
                  {isInstalling && <Loader2 className="size-3 shrink-0 animate-spin text-playhead" />}
                  <span className="truncate">{currentJob.step || 'Setting up AI engine…'}</span>
                </span>
                <div className="flex shrink-0 items-center gap-2">
                  <span className="font-timecode text-[10px] text-muted-foreground">
                    {jobPct}%
                  </span>
                  {isInstalling && (
                    <Button
                      type="button"
                      size="xs"
                      variant="ghost"
                      onClick={() => void cancelJob(currentJob.id)}
                    >
                      <X />
                      Cancel
                    </Button>
                  )}
                </div>
              </div>
              <div
                role="progressbar"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={jobPct}
                className="h-1.5 w-full overflow-hidden rounded-full bg-background/80"
              >
                <div
                  className={cn(
                    'h-full rounded-full transition-[width] duration-200',
                    currentJob.status === 'error'
                      ? 'bg-status-err'
                      : currentJob.status === 'done'
                        ? 'bg-track-word'
                        : 'bg-playhead',
                  )}
                  style={{ width: `${jobPct}%` }}
                />
              </div>
              {currentJob.status === 'error' && currentJob.error && (
                <p className="break-words text-[10px] text-status-err">{currentJob.error}</p>
              )}
            </div>
          )}
        </div>

        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            disabled={isInstalling}
            onClick={() => setOpen(false)}
          >
            Cancel
          </Button>
          <Button
            type="button"
            variant="default"
            disabled={saving || isInstalling}
            onClick={() => void handleSaveSettings()}
          >
            Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
