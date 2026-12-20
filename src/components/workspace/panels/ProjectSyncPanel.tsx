import { useMemo, useState } from 'react'
import {
  AlertTriangle,
  Cpu,
  HardDrive,
  Link2,
  Loader2,
  Search,
  Settings2,
  Sparkles,
  Trash2,
  Video,
  Wand2,
  X,
} from 'lucide-react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { ScrollArea } from '@/components/ui/scroll-area'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Separator } from '@/components/ui/separator'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { AI_MODELS, fmtDurationShort, fmtFileSize, KARAOKE_FONTS, LANGUAGES } from '@/lib/format'
import { isTauriRuntime, tauriApi } from '@/lib/tauri'
import { cn } from '@/lib/utils'
import { useEditorStore } from '@/store/editorStore'
import { useJobsStore } from '@/store/jobsStore'
import { useProjectStore } from '@/store/projectStore'
import { useUiStore } from '@/store/uiStore'
import type { LrclibTrack } from '@/types/jobs'
import type { KaraokePosition, KaraokeSweep } from '@/types/lyrics'
import type { AudioBgStyle, SequenceFit, SequencePreset } from '@/types/project'

export function ProjectSyncPanel() {
  const activeProject = useProjectStore((s) => s.activeProject)
  const activeBundle = useProjectStore((s) => s.activeBundle)
  const updateMeta = useProjectStore((s) => s.updateMeta)
  const updateSequence = useProjectStore((s) => s.updateSequence)
  const updateKaraokeStyle = useProjectStore((s) => s.updateKaraokeStyle)
  const importLyricsText = useProjectStore((s) => s.importLyricsText)
  const saveActiveProject = useProjectStore((s) => s.saveActiveProject)

  const dirty = useEditorStore((s) => s.dirty)
  const lineCount = useEditorStore((s) => s.doc?.lines.length ?? 0)

  const engineStatus = useJobsStore((s) => s.engineStatus)
  const jobs = useJobsStore((s) => s.jobs)
  const setEngineStatus = useJobsStore((s) => s.setEngineStatus)
  const cancelJob = useJobsStore((s) => s.cancelJob)

  const setRelinkMediaOpen = useUiStore((s) => s.setRelinkMediaOpen)
  const setEngineSetupOpen = useUiStore((s) => s.setEngineSetupOpen)
  const setExportVideoOpen = useUiStore((s) => s.setExportVideoOpen)

  const [model, setModel] = useState<string>(engineStatus.model || 'large-v3-turbo')
  const [device, setDevice] = useState<'cuda' | 'cpu'>('cuda')
  const [launching, setLaunching] = useState(false)
  const [lrclibQuery, setLrclibQuery] = useState('')
  const [searchingLrclib, setSearchingLrclib] = useState(false)
  const [lrclibResults, setLrclibResults] = useState<LrclibTrack[]>([])

  const project = activeProject ?? activeBundle?.project ?? null

  const activeJobs = useMemo(() => {
    if (!project) return []
    return Object.values(jobs).filter(
      (j) => j.project_id === project.id && j.status === 'running',
    )
  }, [jobs, project])

  if (!project) {
    return (
      <div className="flex h-full items-center justify-center bg-card text-xs text-muted-foreground">
        No project loaded
      </div>
    )
  }

  const kStyle = project.karaoke_style

  const handleSearchLrclib = async () => {
    const q = lrclibQuery.trim() || `${project.meta.artist} ${project.meta.title}`.trim()
    if (!q) {
      toast.info('Enter a track title or artist to search LRCLIB.net.')
      return
    }
    if (!isTauriRuntime()) {
      toast.info('LRCLIB.net search runs through the native Rust client in Tauri.')
      return
    }
    setSearchingLrclib(true)
    try {
      const results = await tauriApi.searchLrclib({ query: q })
      setLrclibResults(results.slice(0, 5))
      if (results.length === 0) toast.info('No matching tracks found on LRCLIB.net.')
    } catch (err) {
      toast.error(`LRCLIB search failed: ${String(err)}`)
    } finally {
      setSearchingLrclib(false)
    }
  }

  const handleImportLrclibTrack = async (track: LrclibTrack, kind: 'lrc' | 'txt') => {
    const text = kind === 'lrc' ? track.syncedLyrics : track.plainLyrics
    if (!text) return
    await importLyricsText(kind, text)
    setLrclibResults([])
  }

  const handleRunAutoSync = async () => {
    if (!isTauriRuntime()) {
      toast.info('AI Auto-Sync requires the native TuneText desktop app.')
      return
    }
    if (!project.media || project.media.missing) {
      toast.error('Attach or relink source media before running Auto-Sync.')
      return
    }
    if (lineCount === 0) {
      toast.error('Import or add lyrics first before running Auto-Sync.')
      return
    }
    setLaunching(true)
    try {
      if (dirty) {
        await saveActiveProject('before-action')
      }
      const job = await tauriApi.runAutoSync({
        projectId: project.id,
        model,
        language: project.meta.language || 'en',
        device,
      })
      useJobsStore.setState((s) => ({ jobs: { ...s.jobs, [job.id]: job } }))
      toast.success(`Auto-Sync started (${model})`)
    } catch (err) {
      const msg = String(err)
      toast.error(msg)
      if (msg.toLowerCase().includes('python') || msg.toLowerCase().includes('engine')) {
        setEngineSetupOpen(true)
      }
    } finally {
      setLaunching(false)
    }
  }

  const handleSeparateOnly = async () => {
    if (!isTauriRuntime()) {
      toast.info('Vocal separation requires the native TuneText desktop app.')
      return
    }
    if (!project.media || project.media.missing) {
      toast.error('Attach or relink source media before separating vocals.')
      return
    }
    setLaunching(true)
    try {
      const job = await tauriApi.separateVocalsOnly(project.id, device)
      useJobsStore.setState((s) => ({ jobs: { ...s.jobs, [job.id]: job } }))
      toast.success('Vocal stem separation started (htdemucs)')
    } catch (err) {
      toast.error(String(err))
    } finally {
      setLaunching(false)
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

  return (
    <Tabs defaultValue="sync" className="flex h-full w-full flex-col gap-0 overflow-hidden bg-card">
      <div className="shrink-0 border-b border-border bg-surface-recessed px-2 py-1.5">
        <TabsList className="w-full">
          <TabsTrigger value="sync">AI Sync</TabsTrigger>
          <TabsTrigger value="style">Project / Style</TabsTrigger>
        </TabsList>
      </div>

      {/* TAB 1: AI SYNC */}
      <TabsContent value="sync" className="min-h-0 flex-1 overflow-hidden">
        <ScrollArea className="h-full">
          <div className="flex flex-col gap-3 p-3">
            {/* Warm VRAM Status Card */}
            <div className="flex flex-col gap-2 rounded-md border border-border bg-surface-recessed p-2.5">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-1.5 text-[11px] font-medium text-foreground">
                  <Cpu className="size-3.5 text-playhead" />
                  <span>AI Alignment Engine</span>
                </div>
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
                    ? `GPU Warm${engineStatus.vram_mb ? ` · ${(engineStatus.vram_mb / 1024).toFixed(1)} GB` : ''}`
                    : engineStatus.state === 'busy'
                      ? 'Running…'
                      : 'AI Idle'}
                </Badge>
              </div>
              <div className="flex items-center justify-between text-[10px] text-muted-foreground">
                <span>htdemucs → faster-whisper (int8)</span>
                <div className="flex items-center gap-1">
                  <Button
                    size="xs"
                    variant="ghost"
                    onClick={() => setEngineSetupOpen(true)}
                    title="Configure Python .venv / Managed AI Engine"
                  >
                    <Settings2 />
                    Setup
                  </Button>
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
            </div>

            {/* Active Background Jobs */}
            {activeJobs.length > 0 && (
              <div className="flex flex-col gap-1.5 rounded-md border border-border bg-surface-recessed p-2.5">
                {activeJobs.map((job) => (
                  <div key={job.id} className="flex flex-col gap-1">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="truncate font-medium text-foreground">{job.step}</span>
                      <div className="flex items-center gap-1">
                        <span className="font-timecode text-[10px] text-playhead">
                          {Math.round(job.progress * 100)}%
                        </span>
                        <button
                          type="button"
                          onClick={() => void cancelJob(job.id)}
                          title="Cancel job"
                          className="rounded p-0.5 text-muted-foreground hover:bg-secondary hover:text-foreground"
                        >
                          <X className="size-3" />
                        </button>
                      </div>
                    </div>
                    <div className="h-1 w-full overflow-hidden rounded-full bg-muted">
                      <div
                        className="h-full bg-playhead transition-all"
                        style={{ width: `${Math.max(4, Math.min(100, job.progress * 100))}%` }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* Model / Language / Device */}
            <div className="flex flex-col gap-2">
              <div className="flex flex-col gap-1">
                <label className="text-[10px] font-semibold tracking-wider text-muted-foreground uppercase">
                  Whisper Model
                </label>
                <Select
                  value={model}
                  onValueChange={(v) => {
                    if (v) setModel(v)
                  }}
                >
                  <SelectTrigger>
                    <SelectValue />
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

              <div className="grid grid-cols-2 gap-2">
                <div className="flex flex-col gap-1">
                  <label className="text-[10px] font-semibold tracking-wider text-muted-foreground uppercase">
                    Language
                  </label>
                  <Select
                    value={project.meta.language || 'en'}
                    onValueChange={(val) => {
                      if (val) updateMeta({ language: val })
                    }}
                  >
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {LANGUAGES.map(([code, name]) => (
                        <SelectItem key={code} value={code}>
                          {name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <div className="flex flex-col gap-1">
                  <label className="text-[10px] font-semibold tracking-wider text-muted-foreground uppercase">
                    Compute Device
                  </label>
                  <Select
                    value={device}
                    onValueChange={(val) => {
                      if (val === 'cuda' || val === 'cpu') setDevice(val)
                    }}
                  >
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="cuda">CUDA (int8 GPU)</SelectItem>
                      <SelectItem value="cpu">CPU Fallback</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>
            </div>

            <div className="flex flex-col gap-1.5">
              <Button
                variant="default"
                disabled={launching || activeJobs.length > 0}
                onClick={() => void handleRunAutoSync()}
              >
                {launching ? <Loader2 className="animate-spin" /> : <Sparkles />}
                Run Full Auto-Sync
              </Button>
              <Button
                variant="secondary"
                size="sm"
                disabled={launching || activeJobs.length > 0}
                onClick={() => void handleSeparateOnly()}
              >
                <Wand2 />
                Isolate Vocals Stem Only
              </Button>
            </div>

            <Separator />

            {/* LRCLIB.net Quick Fetch */}
            <div className="flex flex-col gap-2">
              <span className="text-[10px] font-semibold tracking-wider text-muted-foreground uppercase">
                LRCLIB.net Lyrics Search
              </span>
              <div className="flex items-center gap-1.5">
                <Input
                  value={lrclibQuery}
                  onChange={(e) => setLrclibQuery(e.target.value)}
                  placeholder={`${project.meta.artist || 'Artist'} ${project.meta.title || 'Title'}`.trim()}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') void handleSearchLrclib()
                  }}
                />
                <Button
                  size="icon"
                  variant="secondary"
                  onClick={() => void handleSearchLrclib()}
                  disabled={searchingLrclib}
                >
                  {searchingLrclib ? <Loader2 className="animate-spin" /> : <Search />}
                </Button>
              </div>

              {lrclibResults.length > 0 && (
                <div className="divide-y divide-border-subtle rounded-md border border-border bg-surface-recessed">
                  {lrclibResults.map((track) => (
                    <div key={track.id} className="flex flex-col gap-1.5 p-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate text-[11px] font-medium text-foreground">
                          {track.trackName}
                        </span>
                        {track.duration != null && (
                          <span className="font-timecode text-[10px] text-muted-foreground">
                            {fmtDurationShort(track.duration * 1000)}
                          </span>
                        )}
                      </div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate text-[10px] text-muted-foreground">
                          {track.artistName}
                        </span>
                        <div className="flex items-center gap-1">
                          {track.syncedLyrics && (
                            <Button
                              size="xs"
                              variant="default"
                              onClick={() => void handleImportLrclibTrack(track, 'lrc')}
                            >
                              Synced
                            </Button>
                          )}
                          {track.plainLyrics && (
                            <Button
                              size="xs"
                              variant="outline"
                              onClick={() => void handleImportLrclibTrack(track, 'txt')}
                            >
                              Plain
                            </Button>
                          )}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </ScrollArea>
      </TabsContent>

      {/* TAB 2: PROJECT / KARAOKE STYLE */}
      <TabsContent value="style" className="min-h-0 flex-1 overflow-hidden">
        <ScrollArea className="h-full">
          <div className="flex flex-col gap-3 p-3">
            {/* Media Source Summary */}
            <div className="flex flex-col gap-1.5 rounded-md border border-border bg-surface-recessed p-2.5 text-[11px]">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1 font-medium text-foreground">
                  {project.media?.mode === 'linked' ? (
                    <Link2 className="size-3 text-track-word" />
                  ) : (
                    <HardDrive className="size-3 text-playhead" />
                  )}
                  {project.media ? `${project.media.kind.toUpperCase()} · ${project.media.mode}` : 'No Media Attached'}
                </span>
                {project.media?.missing && (
                  <div className="flex items-center gap-1">
                    <Badge variant="warning">
                      <AlertTriangle />
                      Missing
                    </Badge>
                    <Button
                      size="xs"
                      variant="outline"
                      onClick={() => setRelinkMediaOpen(true)}
                    >
                      Relink
                    </Button>
                  </div>
                )}
              </div>
              {project.media && (
                <>
                  <div className="font-timecode truncate text-[10px] text-muted-foreground" title={project.media.path}>
                    {project.media.path}
                  </div>
                  <div className="font-timecode text-[10px] text-muted-foreground">
                    {fmtFileSize(project.media.file_size)} · {fmtDurationShort(project.media.duration_ms)}
                  </div>
                </>
              )}
            </div>

            {/* Sequence Framing */}
            <div className="flex flex-col gap-2">
              <span className="text-[10px] font-semibold tracking-wider text-muted-foreground uppercase">
                Sequence &amp; Stage
              </span>
              <div className="grid grid-cols-2 gap-2">
                <div className="flex flex-col gap-1">
                  <label className="text-[10px] text-muted-foreground">Aspect Preset</label>
                  <Select
                    value={project.sequence.preset}
                    onValueChange={(val) => {
                      if (val) updateSequence({ preset: val as SequencePreset })
                    }}
                  >
                    <SelectTrigger size="sm">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="match">Match Source</SelectItem>
                      <SelectItem value="16:9">16:9 Landscape</SelectItem>
                      <SelectItem value="9:16">9:16 Vertical</SelectItem>
                      <SelectItem value="1:1">1:1 Square</SelectItem>
                      <SelectItem value="4:5">4:5 Portrait</SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                <div className="flex flex-col gap-1">
                  <label className="text-[10px] text-muted-foreground">Fit Mode</label>
                  <Select
                    value={project.sequence.fit}
                    onValueChange={(val) => {
                      if (val) updateSequence({ fit: val as SequenceFit })
                    }}
                  >
                    <SelectTrigger size="sm">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="contain">Contain (Letterbox)</SelectItem>
                      <SelectItem value="cover">Cover (Crop)</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>

              {project.media?.kind !== 'video' && (
                <div className="flex flex-col gap-1">
                  <label className="text-[10px] text-muted-foreground">Audio Stage Backdrop</label>
                  <Select
                    value={project.sequence.audio_bg_style}
                    onValueChange={(val) => {
                      if (val) updateSequence({ audio_bg_style: val as AudioBgStyle })
                    }}
                  >
                    <SelectTrigger size="sm">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="blurred-art">Blurred Album Art</SelectItem>
                      <SelectItem value="dark-card">Dark Studio Card</SelectItem>
                      <SelectItem value="solid">Solid Charcoal</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              )}
            </div>

            <Separator />

            {/* Karaoke Style Customizer */}
            <div className="flex flex-col gap-2.5">
              <span className="text-[10px] font-semibold tracking-wider text-muted-foreground uppercase">
                ASS Karaoke Styling
              </span>

              {/* Sweep Mode (\k vs \kf) */}
              <div className="grid grid-cols-2 gap-1 rounded-md border border-border bg-surface-recessed p-0.5">
                {(['kf', 'k'] as KaraokeSweep[]).map((sw) => (
                  <button
                    key={sw}
                    type="button"
                    onClick={() => updateKaraokeStyle({ sweep: sw })}
                    className={cn(
                      'rounded px-2 py-1 text-[11px] font-medium transition-colors',
                      kStyle.sweep === sw
                        ? 'bg-secondary text-foreground shadow-xs'
                        : 'text-muted-foreground hover:text-foreground',
                    )}
                  >
                    {sw === 'kf' ? 'Smooth Sweep (\\kf)' : 'Instant Word (\\k)'}
                  </button>
                ))}
              </div>

              {/* Font + Scale */}
              <div className="grid grid-cols-2 gap-2">
                <div className="flex flex-col gap-1">
                  <label className="text-[10px] text-muted-foreground">Font Family</label>
                  <Select
                    value={kStyle.font_family}
                    onValueChange={(val) => {
                      if (val) updateKaraokeStyle({ font_family: val })
                    }}
                  >
                    <SelectTrigger size="sm">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {KARAOKE_FONTS.map((f) => (
                        <SelectItem key={f} value={f}>
                          {f}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <div className="flex flex-col gap-1">
                  <div className="flex items-center justify-between text-[10px] text-muted-foreground">
                    <span>Scale</span>
                    <span className="font-timecode">{Math.round(kStyle.font_scale * 100)}%</span>
                  </div>
                  <input
                    type="range"
                    min={0.6}
                    max={1.8}
                    step={0.05}
                    value={kStyle.font_scale}
                    onChange={(e) => updateKaraokeStyle({ font_scale: Number(e.target.value) })}
                    className="mt-1.5 h-1.5 w-full cursor-pointer accent-playhead"
                  />
                </div>
              </div>

              {/* Colors */}
              <div className="grid grid-cols-3 gap-1.5">
                {(
                  [
                    ['active_color', 'Sung'],
                    ['base_color', 'Unsung'],
                    ['outline_color', 'Outline'],
                  ] as const
                ).map(([field, label]) => (
                  <label
                    key={field}
                    className="flex cursor-pointer items-center justify-between rounded border border-border bg-surface-recessed px-2 py-1 text-[10px] text-muted-foreground"
                  >
                    <span>{label}</span>
                    <input
                      type="color"
                      value={kStyle[field]}
                      onChange={(e) => updateKaraokeStyle({ [field]: e.target.value })}
                      className="size-4 cursor-pointer rounded border-0 bg-transparent p-0"
                    />
                  </label>
                ))}
              </div>

              {/* Position */}
              <div className="grid grid-cols-3 gap-1 rounded-md border border-border bg-surface-recessed p-0.5">
                {(['top', 'center', 'bottom'] as KaraokePosition[]).map((pos) => (
                  <button
                    key={pos}
                    type="button"
                    onClick={() => updateKaraokeStyle({ position: pos })}
                    className={cn(
                      'rounded py-1 text-[10px] font-medium capitalize transition-colors',
                      kStyle.position === pos
                        ? 'bg-secondary text-foreground shadow-xs'
                        : 'text-muted-foreground hover:text-foreground',
                    )}
                  >
                    {pos}
                  </button>
                ))}
              </div>

              {/* 2-Line Preview Toggle */}
              <label className="flex cursor-pointer items-center justify-between rounded-md border border-border bg-surface-recessed px-2.5 py-1.5 text-[11px] text-foreground/90">
                <span>Show 2-line upcoming preview</span>
                <input
                  type="checkbox"
                  checked={kStyle.show_next_line}
                  onChange={(e) => updateKaraokeStyle({ show_next_line: e.target.checked })}
                  className="size-3.5 cursor-pointer accent-playhead"
                />
              </label>

              <Button
                variant="default"
                size="sm"
                className="mt-1"
                onClick={() => setExportVideoOpen(true)}
              >
                <Video />
                Export Karaoke Video (.mp4)…
              </Button>
            </div>
          </div>
        </ScrollArea>
      </TabsContent>
    </Tabs>
  )
}
