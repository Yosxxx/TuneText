import { useEffect, useRef, useState } from 'react'
import { save as saveDialog } from '@tauri-apps/plugin-dialog'
import { openPath, revealItemInDir } from '@tauri-apps/plugin-opener'
import {
  CheckCircle2,
  Cpu,
  Disc3,
  Film,
  FolderOpen,
  Loader2,
  Play,
  Video,
  X,
  Zap,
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
import { fmtFileSize } from '@/lib/format'
import { isTauriRuntime, tauriApi } from '@/lib/tauri'
import { useEditorStore } from '@/store/editorStore'
import { useJobsStore } from '@/store/jobsStore'
import { useProjectStore } from '@/store/projectStore'
import { useUiStore } from '@/store/uiStore'
import type { VideoExportResult } from '@/types/jobs'

export function ExportVideoDialog() {
  const open = useUiStore((s) => s.exportVideoOpen)
  const setOpen = useUiStore((s) => s.setExportVideoOpen)

  const activeProject = useProjectStore((s) => s.activeProject)
  const saveActiveProject = useProjectStore((s) => s.saveActiveProject)
  const dirty = useEditorStore((s) => s.dirty)
  const lineCount = useEditorStore((s) => s.doc?.lines.length ?? 0)

  const engineStatus = useJobsStore((s) => s.engineStatus)
  const jobs = useJobsStore((s) => s.jobs)
  const cancelJob = useJobsStore((s) => s.cancelJob)

  const [resolution, setResolution] = useState<'sequence' | '1080' | '720' | '480'>('1080')
  const [useNvenc, setUseNvenc] = useState<boolean>(engineStatus.nvenc_available)
  const [outputPath, setOutputPath] = useState<string>('')
  const [activeJobId, setActiveJobId] = useState<string | null>(null)
  const [starting, setStarting] = useState(false)
  const logRef = useRef<HTMLPreElement | null>(null)

  const currentJob = activeJobId ? jobs[activeJobId] ?? null : null
  const isRunning = Boolean(starting || (currentJob && currentJob.status === 'running'))
  const exportResult =
    currentJob?.status === 'done' && currentJob.result
      ? (currentJob.result as unknown as VideoExportResult)
      : null

  useEffect(() => {
    if (open) {
      setUseNvenc(engineStatus.nvenc_available)
    }
  }, [open, engineStatus.nvenc_available])

  useEffect(() => {
    if (logRef.current) {
      logRef.current.scrollTop = logRef.current.scrollHeight
    }
  }, [currentJob?.log.length])

  const project = activeProject
  const isAudioOnly = project?.media?.kind !== 'video'

  const handleBrowseOutput = async () => {
    if (!isTauriRuntime() || !project) return
    const safeName = (project.meta.title || project.name || 'karaoke')
      .replace(/[<>:"/\\|?*]+/g, '_')
      .trim()
    const picked = await saveDialog({
      defaultPath: `${safeName}_karaoke.mp4`,
      filters: [{ name: 'MP4 Video', extensions: ['mp4'] }],
    })
    if (picked) {
      setOutputPath(picked)
    }
  }

  const handleRender = async () => {
    if (!project) return
    if (!isTauriRuntime()) {
      toast.info('MP4 karaoke rendering requires the native TuneText desktop runtime.')
      return
    }
    if (!project.media || project.media.missing) {
      toast.error('Attach or relink source media before exporting video.')
      return
    }
    if (lineCount === 0) {
      toast.error('Import or create lyrics before rendering karaoke video.')
      return
    }

    setStarting(true)
    try {
      if (dirty) {
        await saveActiveProject('before-action')
      }
      const height = resolution === 'sequence' ? null : Number(resolution)
      const job = await tauriApi.exportKaraokeVideo({
        projectId: project.id,
        height,
        useNvenc,
        outputPath: outputPath.trim() || null,
      })
      useJobsStore.setState((s) => ({ jobs: { ...s.jobs, [job.id]: job } }))
      setActiveJobId(job.id)
    } catch (err) {
      toast.error(`Export failed to start: ${String(err)}`)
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
      <DialogContent className="sm:max-w-[540px]">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Video className="size-4 text-playhead" />
            <span>Export Karaoke Video (.mp4)</span>
          </DialogTitle>
          <DialogDescription>
            Burns your styled ASS karaoke subtitles directly into an H.264 MP4 using{' '}
            {engineStatus.nvenc_available
              ? 'NVIDIA NVENC hardware acceleration (with automatic CPU fallback).'
              : 'libx264 software encoding.'}
          </DialogDescription>
        </DialogHeader>

        {project && (
          <div className="flex flex-col gap-3">
            {/* Stage & Style Summary */}
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-surface-recessed px-3 py-2 text-[11px]">
              <div className="flex items-center gap-2">
                {isAudioOnly ? (
                  <Disc3 className="size-4 text-track-word" />
                ) : (
                  <Film className="size-4 text-playhead" />
                )}
                <div className="flex flex-col">
                  <span className="font-medium text-foreground">
                    {isAudioOnly
                      ? `Audio Stage (${project.sequence.audio_bg_style})`
                      : `Video Track (${project.sequence.fit})`}
                  </span>
                  <span className="text-[10px] text-muted-foreground">
                    Sequence: {project.sequence.preset.toUpperCase()} · Style:{' '}
                    {project.karaoke_style.sweep === 'kf' ? '\\kf smooth sweep' : '\\k instant'} ·{' '}
                    {project.karaoke_style.font_family} ({project.karaoke_style.position})
                  </span>
                </div>
              </div>
              <Badge variant={engineStatus.nvenc_available && useNvenc ? 'success' : 'secondary'}>
                {engineStatus.nvenc_available && useNvenc ? (
                  <>
                    <Zap className="size-2.5" />
                    h264_nvenc
                  </>
                ) : (
                  <>
                    <Cpu className="size-2.5" />
                    libx264 CPU
                  </>
                )}
              </Badge>
            </div>

            {/* Resolution + Encoder */}
            <div className="grid grid-cols-2 gap-2.5">
              <div className="flex flex-col gap-1">
                <label className="text-[10px] font-semibold tracking-wider text-muted-foreground uppercase">
                  Output Resolution
                </label>
                <Select
                  value={resolution}
                  disabled={isRunning}
                  onValueChange={(v) => {
                    if (v === 'sequence' || v === '1080' || v === '720' || v === '480') {
                      setResolution(v)
                    }
                  }}
                >
                  <SelectTrigger size="sm">
                    <SelectValue>
                      {resolution === 'sequence'
                        ? `Sequence Size (${project.sequence.height ?? project.media?.height ?? 1080}p)`
                        : resolution === '1080'
                          ? '1080p Full HD'
                          : resolution === '720'
                            ? '720p HD (Fast)'
                            : '480p Draft'}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="sequence">
                      Sequence Size ({project.sequence.height ?? project.media?.height ?? 1080}p)
                    </SelectItem>
                    <SelectItem value="1080">1080p Full HD</SelectItem>
                    <SelectItem value="720">720p HD (Fast)</SelectItem>
                    <SelectItem value="480">480p Draft</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div className="flex flex-col gap-1">
                <label className="text-[10px] font-semibold tracking-wider text-muted-foreground uppercase">
                  Hardware Encoding
                </label>
                <label className="flex h-7 cursor-pointer items-center justify-between rounded-md border border-border bg-surface-recessed px-2.5 text-[11px]">
                  <span className="text-foreground/90">
                    {engineStatus.nvenc_available ? 'Use GPU NVENC' : 'NVENC unavailable'}
                  </span>
                  <input
                    type="checkbox"
                    disabled={!engineStatus.nvenc_available || isRunning}
                    checked={engineStatus.nvenc_available && useNvenc}
                    onChange={(e) => setUseNvenc(e.target.checked)}
                    className="size-3.5 cursor-pointer accent-playhead"
                  />
                </label>
              </div>
            </div>

            {/* Optional custom output file path */}
            <div className="flex flex-col gap-1">
              <label className="text-[10px] font-semibold tracking-wider text-muted-foreground uppercase">
                Output File (optional — defaults to project exports/ folder)
              </label>
              <div className="flex items-center gap-1.5">
                <Input
                  value={outputPath}
                  disabled={isRunning}
                  onChange={(e) => setOutputPath(e.target.value)}
                  placeholder="Default: <Project>/exports/<title>_karaoke.mp4"
                  className="font-timecode text-[11px]"
                />
                <Button
                  variant="outline"
                  size="sm"
                  disabled={isRunning}
                  onClick={() => void handleBrowseOutput()}
                >
                  <FolderOpen />
                  Browse
                </Button>
              </div>
            </div>

            {/* Progress / Completed Card */}
            {currentJob && (
              <div className="flex flex-col gap-2 rounded-md border border-border bg-surface-recessed p-3">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="flex items-center gap-1.5 font-medium text-foreground">
                    {currentJob.status === 'running' ? (
                      <Loader2 className="size-3.5 animate-spin text-playhead" />
                    ) : currentJob.status === 'done' ? (
                      <CheckCircle2 className="size-3.5 text-track-word" />
                    ) : null}
                    {currentJob.status === 'done'
                      ? 'Render complete'
                      : currentJob.status === 'error'
                        ? 'Render failed'
                        : currentJob.step}
                  </span>
                  <span className="font-timecode text-[10px] text-playhead">
                    {Math.round(currentJob.progress * 100)}% · {currentJob.elapsed_sec.toFixed(1)}s
                  </span>
                </div>
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                  <div
                    className="h-full bg-playhead transition-all"
                    style={{ width: `${Math.max(3, Math.round(currentJob.progress * 100))}%` }}
                  />
                </div>

                {currentJob.error && (
                  <div className="rounded border border-status-err/40 bg-status-err/10 px-2 py-1.5 text-[11px] text-status-err">
                    {currentJob.error}
                  </div>
                )}

                {exportResult && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded border border-track-word/30 bg-track-word/10 px-2.5 py-2 text-[11px]">
                    <div className="min-w-0">
                      <div className="truncate font-medium text-foreground">
                        {exportResult.file_name}
                      </div>
                      <div className="font-timecode text-[10px] text-muted-foreground">
                        {exportResult.width}×{exportResult.height} · {exportResult.encoder} ·{' '}
                        {fmtFileSize(exportResult.size_bytes)}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <Button
                        size="xs"
                        variant="outline"
                        onClick={() => void revealItemInDir(exportResult.file_path)}
                      >
                        <FolderOpen />
                        Show in Folder
                      </Button>
                      <Button
                        size="xs"
                        variant="default"
                        onClick={() => void openPath(exportResult.file_path)}
                      >
                        <Play />
                        Play Video
                      </Button>
                    </div>
                  </div>
                )}

                {currentJob.log.length > 0 && (
                  <pre
                    ref={logRef}
                    className="font-timecode max-h-20 overflow-y-auto rounded border border-border/60 bg-background/60 p-2 text-[10px] leading-relaxed whitespace-pre-wrap text-muted-foreground"
                  >
                    {currentJob.log.slice(-15).join('\n')}
                  </pre>
                )}
              </div>
            )}
          </div>
        )}

        <DialogFooter>
          {isRunning && currentJob ? (
            <Button variant="destructive" onClick={() => void cancelJob(currentJob.id)}>
              <X />
              Cancel Render
            </Button>
          ) : (
            <>
              <Button variant="outline" onClick={() => setOpen(false)}>
                Close
              </Button>
              <Button
                variant="default"
                disabled={!project || starting}
                onClick={() => void handleRender()}
              >
                <Video />
                {exportResult ? 'Render Again' : 'Render MP4'}
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
