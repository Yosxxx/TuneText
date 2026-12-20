import { useCallback, useEffect, useRef, useState } from 'react'
import { open as openDialog } from '@tauri-apps/plugin-dialog'
import {
  CheckCircle2,
  Cpu,
  Download,
  FolderOpen,
  HardDrive,
  Link2,
  Loader2,
  RefreshCw,
  Trash2,
  X,
  XCircle,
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
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { isTauriRuntime, tauriApi } from '@/lib/tauri'
import { useJobsStore } from '@/store/jobsStore'
import { useUiStore } from '@/store/uiStore'
import type { PythonEnvReport } from '@/types/jobs'
import type { AppSettings } from '@/types/project'

export function EngineSetupDialog() {
  const open = useUiStore((s) => s.engineSetupOpen)
  const setOpen = useUiStore((s) => s.setEngineSetupOpen)

  const engineStatus = useJobsStore((s) => s.engineStatus)
  const setEngineStatus = useJobsStore((s) => s.setEngineStatus)
  const jobs = useJobsStore((s) => s.jobs)
  const cancelJob = useJobsStore((s) => s.cancelJob)

  const [settings, setSettings] = useState<AppSettings | null>(null)
  const [mode, setMode] = useState<'linked' | 'managed'>('linked')
  const [linkedPath, setLinkedPath] = useState('')
  const [idleSec, setIdleSec] = useState('300')
  const [detectedEnvs, setDetectedEnvs] = useState<string[]>([])
  const [report, setReport] = useState<PythonEnvReport | null>(null)
  const [inspecting, setInspecting] = useState(false)
  const [activeJobId, setActiveJobId] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const logRef = useRef<HTMLPreElement | null>(null)

  const currentJob = activeJobId ? jobs[activeJobId] ?? null : null
  const isInstalling = Boolean(currentJob && currentJob.status === 'running')

  const inspectPath = useCallback(async (target?: string) => {
    if (!isTauriRuntime()) return
    setInspecting(true)
    try {
      const rep = await tauriApi.inspectEngineEnv(target ?? null)
      setReport(rep)
    } catch (err) {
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
        setMode(s.python_env_mode)
        setLinkedPath(s.linked_python_path || envs[0] || '')
        setIdleSec(String(s.vram_idle_unload_sec ?? 300))
        setDetectedEnvs(envs)
        await inspectPath(s.python_env_mode === 'linked' ? s.linked_python_path || envs[0] : undefined)
      } catch (err) {
        toast.error(`Could not load engine settings: ${String(err)}`)
      }
    })()
  }, [open, inspectPath])

  useEffect(() => {
    if (logRef.current) {
      logRef.current.scrollTop = logRef.current.scrollHeight
    }
  }, [currentJob?.log.length])

  // Refresh inspection when install job finishes
  useEffect(() => {
    if (!currentJob || currentJob.status === 'running') return
    if (currentJob.status === 'done') {
      toast.success('AI Python environment ready')
      void inspectPath(mode === 'linked' ? linkedPath : undefined)
      void tauriApi.getEngineStatus().then(setEngineStatus).catch(() => {})
    } else if (currentJob.status === 'error') {
      toast.error(`Setup failed: ${currentJob.error ?? 'Unknown error'}`)
    }
  }, [currentJob, inspectPath, mode, linkedPath, setEngineStatus])

  const handleBrowsePython = async () => {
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
    if (!settings || !isTauriRuntime()) return
    setSaving(true)
    try {
      const updated = await tauriApi.saveSettings({
        ...settings,
        python_env_mode: mode,
        linked_python_path: linkedPath.trim(),
        vram_idle_unload_sec: Math.max(0, Number(idleSec) || 300),
      })
      setSettings(updated)
      const status = await tauriApi.getEngineStatus()
      setEngineStatus(status)
      toast.success('AI engine settings saved')
      setOpen(false)
    } catch (err) {
      toast.error(`Failed to save settings: ${String(err)}`)
    } finally {
      setSaving(false)
    }
  }

  const handleInstallFasterWhisper = async () => {
    if (!isTauriRuntime() || !linkedPath.trim()) return
    try {
      const job = await tauriApi.installWorkerPackages(linkedPath.trim(), ['faster-whisper'])
      useJobsStore.setState((s) => ({ jobs: { ...s.jobs, [job.id]: job } }))
      setActiveJobId(job.id)
    } catch (err) {
      toast.error(`Failed to install faster-whisper: ${String(err)}`)
    }
  }

  const handleManagedInstall = async (useCuda: boolean) => {
    if (!isTauriRuntime()) return
    try {
      const job = await tauriApi.setupManagedEngine(useCuda)
      useJobsStore.setState((s) => ({ jobs: { ...s.jobs, [job.id]: job } }))
      setActiveJobId(job.id)
    } catch (err) {
      toast.error(`Failed to start managed install: ${String(err)}`)
    }
  }

  const handleFreeVram = async () => {
    if (!isTauriRuntime()) return
    try {
      const st = await tauriApi.freeVram()
      setEngineStatus(st)
      toast.success('GPU VRAM released')
    } catch (err) {
      toast.error(`Failed to release VRAM: ${String(err)}`)
    }
  }

  const PkgBadge = ({ ok, label }: { ok: boolean; label: string }) => (
    <span className="inline-flex items-center gap-1 rounded border border-border bg-background/60 px-2 py-0.5 text-[10px]">
      {ok ? (
        <CheckCircle2 className="size-3 text-track-word" />
      ) : (
        <XCircle className="size-3 text-status-warn" />
      )}
      <span className={ok ? 'text-foreground' : 'text-muted-foreground'}>{label}</span>
    </span>
  )

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next && isInstalling) return
        setOpen(next)
      }}
    >
      <DialogContent className="sm:max-w-[580px]">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Cpu className="size-4 text-playhead" />
            <span>AI Alignment Engine &amp; VRAM Manager</span>
          </DialogTitle>
          <DialogDescription>
            Link an existing Python <code>.venv</code> (instant reuse of PyTorch CUDA) or install a
            standalone managed engine under <code>%LOCALAPPDATA%\TuneText\engine</code>.
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-col gap-3">
          {/* Live VRAM Bar */}
          <div className="flex items-center justify-between rounded-md border border-border bg-surface-recessed px-3 py-2 text-[11px]">
            <div className="flex items-center gap-2">
              <Badge
                variant={
                  engineStatus.state === 'warm'
                    ? 'success'
                    : engineStatus.state === 'error'
                      ? 'destructive'
                      : 'outline'
                }
              >
                {engineStatus.state === 'warm'
                  ? `GPU Warm${engineStatus.vram_mb ? ` (${(engineStatus.vram_mb / 1024).toFixed(1)} GB)` : ''}`
                  : engineStatus.state === 'busy'
                    ? 'Busy'
                    : engineStatus.state === 'unconfigured'
                      ? 'Unconfigured'
                      : 'AI Idle'}
              </Badge>
              <span className="text-muted-foreground">
                {report?.gpu_name
                  ? `${report.gpu_name}${report.vram_total_mb ? ` · ${(report.vram_total_mb / 1024).toFixed(0)} GB` : ''}`
                  : engineStatus.device}
              </span>
            </div>

            <div className="flex items-center gap-1.5">
              <Select value={idleSec} onValueChange={(v) => v && setIdleSec(v)}>
                <SelectTrigger size="sm" className="w-32">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="120">Unload: 2 min</SelectItem>
                  <SelectItem value="300">Unload: 5 min</SelectItem>
                  <SelectItem value="600">Unload: 10 min</SelectItem>
                  <SelectItem value="0">Never unload</SelectItem>
                </SelectContent>
              </Select>
              <Button
                size="xs"
                variant="outline"
                disabled={engineStatus.state !== 'warm'}
                onClick={() => void handleFreeVram()}
              >
                <Trash2 />
                Free VRAM
              </Button>
            </div>
          </div>

          <Tabs
            value={mode}
            onValueChange={(v) => {
              if (v === 'linked' || v === 'managed') setMode(v)
            }}
          >
            <TabsList className="w-full">
              <TabsTrigger value="linked" className="gap-1.5">
                <Link2 className="size-3" />
                Link Existing .venv
              </TabsTrigger>
              <TabsTrigger value="managed" className="gap-1.5">
                <HardDrive className="size-3" />
                Managed Engine (1-Click)
              </TabsTrigger>
            </TabsList>

            <TabsContent value="linked" className="mt-2.5 flex flex-col gap-2.5">
              <div className="flex items-center gap-1.5">
                <Input
                  value={linkedPath}
                  onChange={(e) => setLinkedPath(e.target.value)}
                  placeholder="C:\Users\...\LyricSyncer\.venv\Scripts\python.exe"
                  className="font-timecode text-[11px]"
                />
                <Button variant="outline" size="sm" onClick={() => void handleBrowsePython()}>
                  <FolderOpen />
                  Browse
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={inspecting}
                  onClick={() => void inspectPath(linkedPath)}
                >
                  {inspecting ? <Loader2 className="animate-spin" /> : <RefreshCw />}
                  Check
                </Button>
              </div>

              {detectedEnvs.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                  <span className="text-muted-foreground">Detected:</span>
                  {detectedEnvs.map((envPath) => (
                    <button
                      key={envPath}
                      type="button"
                      onClick={() => {
                        setLinkedPath(envPath)
                        void inspectPath(envPath)
                      }}
                      className="font-timecode max-w-[260px] truncate rounded border border-border bg-surface-recessed px-2 py-0.5 text-foreground/85 hover:border-playhead/60"
                      title={envPath}
                    >
                      {envPath}
                    </button>
                  ))}
                </div>
              )}
            </TabsContent>

            <TabsContent value="managed" className="mt-2.5 flex flex-col gap-2.5">
              <div className="rounded-md border border-border bg-surface-recessed p-3 text-[11px] text-muted-foreground">
                Installs an isolated Python 3.12 engine in{' '}
                <code className="text-foreground">%LOCALAPPDATA%\TuneText\engine</code> with
                Demucs, stable-ts, faster-whisper, and yt-dlp.
                <div className="mt-2.5 flex flex-wrap gap-2">
                  <Button
                    size="sm"
                    variant="default"
                    disabled={isInstalling}
                    onClick={() => void handleManagedInstall(true)}
                  >
                    <Download />
                    Install CUDA 12.4 Engine (NVIDIA GPU)
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={isInstalling}
                    onClick={() => void handleManagedInstall(false)}
                  >
                    <Download />
                    Install CPU Engine
                  </Button>
                </div>
              </div>
            </TabsContent>
          </Tabs>

          {/* Inspection Report */}
          {report && (
            <div className="flex flex-col gap-2 rounded-md border border-border bg-surface-recessed p-2.5 text-[11px]">
              <div className="flex items-center justify-between">
                <span className="font-medium text-foreground">
                  {report.exists
                    ? `Python ${report.python_version ?? '?'} · PyTorch ${report.torch_version ?? 'not installed'}`
                    : 'Environment not found'}
                </span>
                {report.exists && !report.has_faster_whisper && mode === 'linked' && (
                  <Button
                    size="xs"
                    variant="default"
                    disabled={isInstalling}
                    onClick={() => void handleInstallFasterWhisper()}
                  >
                    <Download />
                    Install faster-whisper
                  </Button>
                )}
              </div>

              {report.error ? (
                <div className="text-[10px] text-status-err">{report.error}</div>
              ) : (
                <div className="flex flex-wrap gap-1.5">
                  <PkgBadge ok={report.cuda_available} label="CUDA GPU" />
                  <PkgBadge ok={report.has_demucs} label="htdemucs" />
                  <PkgBadge ok={report.has_stable_ts} label="stable-ts" />
                  <PkgBadge ok={report.has_faster_whisper} label="faster-whisper (int8)" />
                  <PkgBadge ok={report.has_yt_dlp} label="yt-dlp" />
                </div>
              )}

              {report.exists && report.has_stable_ts && !report.has_faster_whisper && (
                <p className="text-[10px] text-muted-foreground">
                  Tip: TuneText works immediately via stock Whisper fallback, or click{' '}
                  <strong>Install faster-whisper</strong> for ~2× faster int8 CUDA re-syncs under 2 GB VRAM.
                </p>
              )}
            </div>
          )}

          {/* Active Setup Job Log */}
          {currentJob && (
            <div className="flex flex-col gap-1.5 rounded-md border border-border bg-surface-recessed p-2.5">
              <div className="flex items-center justify-between text-[11px]">
                <span className="flex items-center gap-1.5 font-medium text-foreground">
                  {isInstalling && <Loader2 className="size-3 animate-spin text-playhead" />}
                  {currentJob.step}
                </span>
                {isInstalling && (
                  <Button
                    size="xs"
                    variant="ghost"
                    onClick={() => void cancelJob(currentJob.id)}
                  >
                    <X />
                    Cancel
                  </Button>
                )}
              </div>
              {currentJob.log.length > 0 && (
                <pre
                  ref={logRef}
                  className="font-timecode max-h-28 overflow-y-auto rounded border border-border/60 bg-background/60 p-2 text-[10px] leading-relaxed whitespace-pre-wrap text-muted-foreground"
                >
                  {currentJob.log.slice(-25).join('\n')}
                </pre>
              )}
            </div>
          )}
        </div>

        <DialogFooter>
          <Button variant="outline" disabled={isInstalling} onClick={() => setOpen(false)}>
            Cancel
          </Button>
          <Button
            variant="default"
            disabled={saving || isInstalling}
            onClick={() => void handleSaveSettings()}
          >
            Save Engine Settings
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
