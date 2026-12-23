import { useMemo, useState } from 'react'
import {
  AlertTriangle,
  ExternalLink,
  Loader2,
  Search,
  Sparkles,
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
import { AI_MODELS, fmtDurationShort, KARAOKE_FONTS, LANGUAGES, lyricFontCss } from '@/lib/format'
import { logAction, logError } from '@/lib/logger'
import {
  sweepToSyncMode,
  syncModeToSweep,
  type LyricSyncerSource,
  type LyricSyncMode,
} from '@/lib/lyricSync'
import { isTauriRuntime, tauriApi } from '@/lib/tauri'
import { cn } from '@/lib/utils'
import { useEditorStore } from '@/store/editorStore'
import { useJobsStore } from '@/store/jobsStore'
import { useProjectStore } from '@/store/projectStore'
import { useUiStore } from '@/store/uiStore'
import type { LrclibTrack } from '@/types/jobs'
import type { KaraokePosition } from '@/types/lyrics'
import type { AudioBgStyle, SequenceFit, SequencePreset } from '@/types/project'

const SYNCER_SOURCE_OPTIONS: ReadonlyArray<{
  value: LyricSyncerSource
  label: string
}> = [
  { value: 'both', label: 'Both' },
  { value: 'custom', label: 'Custom' },
  { value: 'lrclib', label: 'LRCLIB' },
]

const ASPECT_LABELS: Record<SequencePreset, string> = {
  match: 'Match Source',
  '16:9': '16:9 Landscape',
  '9:16': '9:16 Vertical',
  '1:1': '1:1 Square',
  '4:5': '4:5 Portrait',
  custom: 'Custom',
}

const FIT_LABELS: Record<SequenceFit, string> = {
  contain: 'Contain (Letterbox)',
  cover: 'Cover (Crop)',
}

const BACKDROP_LABELS: Record<AudioBgStyle, string> = {
  'blurred-art': 'Blurred Album Art',
  'dark-card': 'Dark Studio Card',
  solid: 'Solid Charcoal',
}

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
  const cancelJob = useJobsStore((s) => s.cancelJob)

  const lyricSyncerSource = useUiStore((s) => s.lyricSyncerSource)
  const setLyricSyncerSource = useUiStore((s) => s.setLyricSyncerSource)
  const setRelinkMediaOpen = useUiStore((s) => s.setRelinkMediaOpen)
  const setEngineSetupOpen = useUiStore((s) => s.setEngineSetupOpen)
  const setLrclibSearchOpen = useUiStore((s) => s.setLrclibSearchOpen)

  const [model, setModel] = useState<string>(engineStatus.model || 'large-v3-turbo')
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
  const syncMode = sweepToSyncMode(kStyle.sweep)
  const baseTextColor = kStyle.base_color || '#FFFFFF'
  const showCustom = lyricSyncerSource === 'custom' || lyricSyncerSource === 'both'
  const showLrclib = lyricSyncerSource === 'lrclib' || lyricSyncerSource === 'both'

  const modelLabel = AI_MODELS.find((m) => m.value === model)?.label ?? model
  const langCode = project.meta.language || 'en'
  const langLabel = LANGUAGES.find(([c]) => c === langCode)?.[1] ?? langCode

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
    logAction('lrclib', 'searchInline', { query: q })
    setSearchingLrclib(true)
    try {
      const results = await tauriApi.searchLrclib({ query: q })
      setLrclibResults(results.slice(0, 5))
      if (results.length === 0) toast.info('No matching tracks found on LRCLIB.net.')
    } catch (err) {
      logError('lrclib', 'searchInlineFailed', err, { query: q })
      toast.error(`LRCLIB search failed: ${String(err)}`)
    } finally {
      setSearchingLrclib(false)
    }
  }

  const handleImportLrclibTrack = async (track: LrclibTrack, kind: 'lrc' | 'txt') => {
    const text = kind === 'lrc' ? track.syncedLyrics : track.plainLyrics
    if (!text) return
    logAction('lrclib', 'importTrack', { trackId: track.id, kind })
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
    logAction('sync', 'startAutoSync', { projectId: project.id, model })
    setLaunching(true)
    try {
      if (dirty) {
        await saveActiveProject('before-action')
      }
      const job = await tauriApi.runAutoSync({
        projectId: project.id,
        model,
        language: langCode,
        device: 'auto',
      })
      useJobsStore.setState((s) => ({ jobs: { ...s.jobs, [job.id]: job } }))
      toast.success(`Auto-Sync started (${model})`)
    } catch (err) {
      const msg = String(err)
      logError('sync', 'startAutoSyncFailed', err, { projectId: project.id })
      toast.error(msg)
      if (msg.toLowerCase().includes('python') || msg.toLowerCase().includes('engine')) {
        setEngineSetupOpen(true)
      }
    } finally {
      setLaunching(false)
    }
  }

  return (
    <Tabs
      defaultValue="sync"
      onValueChange={(val) => {
        if (val) logAction('projectSync', 'switchTab', { tab: val })
      }}
      className="flex h-full w-full flex-col gap-0 overflow-hidden bg-card"
    >
      <div className="shrink-0 border-b border-border bg-surface-recessed px-2 py-1.5">
        <TabsList className="w-full">
          <TabsTrigger value="sync">AI Sync</TabsTrigger>
          <TabsTrigger value="lyrics">Lyric Settings</TabsTrigger>
          <TabsTrigger value="stage">Project / Stage</TabsTrigger>
        </TabsList>
      </div>

      {/* TAB 1: AI SYNC (Clean & Minimal) */}
      <TabsContent value="sync" className="min-h-0 flex-1 overflow-hidden">
        <ScrollArea className="h-full">
          <div className="flex flex-col gap-3 p-3">
            {/* Compact Syncer Source Switch */}
            <div className="flex flex-col gap-1">
              <div
                role="group"
                aria-label="Lyric Syncer Source"
                className="grid grid-cols-3 gap-1 rounded-md border border-border bg-surface-recessed p-0.5"
              >
                {SYNCER_SOURCE_OPTIONS.map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    aria-pressed={lyricSyncerSource === opt.value}
                    onClick={() => setLyricSyncerSource(opt.value)}
                    className={cn(
                      'rounded px-1.5 py-1 text-[10px] font-medium transition-colors',
                      lyricSyncerSource === opt.value
                        ? 'bg-secondary text-foreground shadow-xs'
                        : 'text-muted-foreground hover:text-foreground',
                    )}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
              <p className="text-[10px] text-muted-foreground">
                {lyricSyncerSource === 'lrclib'
                  ? 'LRCLIB.net fetch (standard lines only, no background vocals).'
                  : lyricSyncerSource === 'custom'
                    ? 'TuneText Custom syncer (word-level timing + background vocals).'
                    : 'Custom word syncer (supports background vocals) + LRCLIB search.'}
              </p>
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

            {/* TuneText Custom AI Sync */}
            {showCustom && (
              <div className="flex flex-col gap-2.5">
                <div className="grid grid-cols-2 gap-2">
                  <div className="flex min-w-0 flex-col gap-1">
                    <label className="text-[10px] font-semibold tracking-wider text-muted-foreground uppercase">
                      Language
                    </label>
                    <Select
                      value={langCode}
                      onValueChange={(val) => {
                        if (val) {
                          updateMeta({ language: val })
                          logAction('projectSync', 'selectLanguage', { language: val })
                        }
                      }}
                    >
                      <SelectTrigger size="sm" className="min-w-0">
                        <SelectValue>{langLabel}</SelectValue>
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

                  <div className="flex min-w-0 flex-col gap-1">
                    <label className="text-[10px] font-semibold tracking-wider text-muted-foreground uppercase">
                      Model
                    </label>
                    <Select
                      value={model}
                      onValueChange={(v) => {
                        if (v) {
                          setModel(v)
                          logAction('projectSync', 'selectModel', { model: v })
                        }
                      }}
                    >
                      <SelectTrigger size="sm" className="min-w-0">
                        <SelectValue>
                          <span className="truncate">{modelLabel}</span>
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
                </div>

                <Button
                  variant="default"
                  disabled={launching || activeJobs.length > 0}
                  onClick={() => void handleRunAutoSync()}
                >
                  {launching ? <Loader2 className="animate-spin" /> : <Sparkles />}
                  Auto-Sync Lyrics
                </Button>
              </div>
            )}

            {showCustom && showLrclib && <Separator />}

            {/* LRCLIB.net Search */}
            {showLrclib && (
              <div className="flex flex-col gap-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10px] font-semibold tracking-wider text-muted-foreground uppercase">
                    LRCLIB.net Search
                  </span>
                  <Button
                    size="xs"
                    variant="ghost"
                    onClick={() => {
                      logAction('projectSync', 'openLrclibDialog')
                      setLrclibSearchOpen(true)
                    }}
                    title="Open full LRCLIB.net search dialog"
                  >
                    <ExternalLink />
                    Full Search
                  </Button>
                </div>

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
                    aria-label="Search LRCLIB.net"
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
            )}
          </div>
        </ScrollArea>
      </TabsContent>

      {/* TAB 2: LYRIC SETTINGS */}
      <TabsContent value="lyrics" className="min-h-0 flex-1 overflow-hidden">
        <ScrollArea className="h-full">
          <div className="flex flex-col gap-3 p-3">
            {/* Sync Mode: Highlight by Word vs Karaoke Mode */}
            <div className="flex flex-col gap-1.5">
              <label className="text-[10px] font-semibold tracking-wider text-muted-foreground uppercase">
                Sync Mode
              </label>
              <div
                role="group"
                aria-label="Lyric Sync Mode"
                className="grid grid-cols-2 gap-1 rounded-md border border-border bg-surface-recessed p-0.5"
              >
                {(
                  [
                    { mode: 'word', label: 'Highlight by Word' },
                    { mode: 'karaoke', label: 'Karaoke Mode' },
                  ] as const satisfies ReadonlyArray<{ mode: LyricSyncMode; label: string }>
                ).map((item) => (
                  <button
                    key={item.mode}
                    type="button"
                    aria-pressed={syncMode === item.mode}
                    onClick={() => {
                      const nextSweep = syncModeToSweep(item.mode)
                      updateKaraokeStyle({ sweep: nextSweep })
                      logAction('lyricSettings', 'setSyncMode', {
                        mode: item.mode,
                        sweep: nextSweep,
                      })
                    }}
                    className={cn(
                      'rounded px-2 py-1.5 text-[11px] font-medium transition-colors',
                      syncMode === item.mode
                        ? 'bg-secondary text-foreground shadow-xs'
                        : 'text-muted-foreground hover:text-foreground',
                    )}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
              <p className="text-[10px] text-muted-foreground">
                {syncMode === 'word'
                  ? 'Highlights the full active word for its duration.'
                  : 'Progressively fills each word across its duration.'}
              </p>
            </div>

            {/* Colors (Text + Highlight only; Default White #FFFFFF) */}
            <div className="flex flex-col gap-1.5">
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-semibold tracking-wider text-muted-foreground uppercase">
                  Colors
                </span>
                {baseTextColor.toUpperCase() !== '#FFFFFF' && (
                  <button
                    type="button"
                    onClick={() => {
                      updateKaraokeStyle({ base_color: '#FFFFFF' })
                      logAction('lyricSettings', 'resetBaseColorWhite')
                    }}
                    className="text-[10px] text-playhead hover:underline"
                  >
                    Reset White
                  </button>
                )}
              </div>
              <div className="grid grid-cols-2 gap-2">
                <label className="flex cursor-pointer items-center justify-between rounded border border-border bg-surface-recessed px-2.5 py-1.5 text-[11px] text-muted-foreground">
                  <span>Text</span>
                  <input
                    type="color"
                    aria-label="Base lyric text color"
                    value={baseTextColor}
                    onChange={(e) => {
                      updateKaraokeStyle({ base_color: e.target.value })
                      logAction('lyricSettings', 'setBaseColor', { color: e.target.value })
                    }}
                    className="size-4 cursor-pointer rounded border-0 bg-transparent p-0"
                  />
                </label>
                <label className="flex cursor-pointer items-center justify-between rounded border border-border bg-surface-recessed px-2.5 py-1.5 text-[11px] text-muted-foreground">
                  <span>Highlight</span>
                  <input
                    type="color"
                    aria-label="Highlight active color"
                    value={kStyle.active_color}
                    onChange={(e) => {
                      updateKaraokeStyle({ active_color: e.target.value })
                      logAction('lyricSettings', 'setActiveColor', { color: e.target.value })
                    }}
                    className="size-4 cursor-pointer rounded border-0 bg-transparent p-0"
                  />
                </label>
              </div>
            </div>

            {/* Font + Scale */}
            <div className="grid grid-cols-2 gap-2">
              <div className="flex min-w-0 flex-col gap-1">
                <label className="text-[10px] text-muted-foreground">Font Family</label>
                <Select
                  value={kStyle.font_family}
                  onValueChange={(val) => {
                    if (val) {
                      updateKaraokeStyle({ font_family: val })
                      logAction('lyricSettings', 'setFontFamily', { fontFamily: val })
                    }
                  }}
                >
                  <SelectTrigger size="sm" className="min-w-0">
                    <SelectValue>
                      <span style={{ fontFamily: lyricFontCss(kStyle.font_family) }}>
                        {kStyle.font_family}
                      </span>
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    {KARAOKE_FONTS.map((f) => (
                      <SelectItem key={f} value={f}>
                        <span style={{ fontFamily: lyricFontCss(f) }}>{f}</span>
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="flex flex-col gap-1">
                <div className="flex items-center justify-between text-[10px] text-muted-foreground">
                  <span>Font Scale</span>
                  <span className="font-timecode">{Math.round(kStyle.font_scale * 100)}%</span>
                </div>
                <input
                  type="range"
                  aria-label="Font Scale"
                  min={0.6}
                  max={1.8}
                  step={0.05}
                  value={kStyle.font_scale}
                  onChange={(e) => {
                    const next = Number(e.target.value)
                    updateKaraokeStyle({ font_scale: next })
                    logAction('lyricSettings', 'setFontScale', { fontScale: next })
                  }}
                  className="mt-1.5 h-1.5 w-full cursor-pointer accent-playhead"
                />
              </div>
            </div>

            {/* Position */}
            <div className="flex flex-col gap-1">
              <label className="text-[10px] text-muted-foreground">Position</label>
              <div className="grid grid-cols-3 gap-1 rounded-md border border-border bg-surface-recessed p-0.5">
                {(['top', 'center', 'bottom'] as KaraokePosition[]).map((pos) => (
                  <button
                    key={pos}
                    type="button"
                    aria-pressed={kStyle.position === pos}
                    onClick={() => {
                      updateKaraokeStyle({ position: pos })
                      logAction('lyricSettings', 'setPosition', { position: pos })
                    }}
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
            </div>

            {/* Show Upcoming Line */}
            <label className="flex cursor-pointer items-center justify-between rounded-md border border-border bg-surface-recessed px-2.5 py-1.5 text-[11px] text-foreground/90">
              <span>Show Upcoming Line</span>
              <input
                type="checkbox"
                checked={kStyle.show_next_line}
                onChange={(e) => {
                  updateKaraokeStyle({ show_next_line: e.target.checked })
                  logAction('lyricSettings', 'setShowUpcomingLine', {
                    showNextLine: e.target.checked,
                  })
                }}
                className="size-3.5 cursor-pointer accent-playhead"
              />
            </label>
          </div>
        </ScrollArea>
      </TabsContent>

      {/* TAB 3: PROJECT / STAGE (Clean Metadata + Sequence Framing) */}
      <TabsContent value="stage" className="min-h-0 flex-1 overflow-hidden">
        <ScrollArea className="h-full">
          <div className="flex flex-col gap-3 p-3">
            {/* Missing Media Alert (only shown if media file moved/deleted) */}
            {project.media?.missing && (
              <div className="flex items-center justify-between gap-2 rounded-md border border-status-warn/40 bg-status-warn/10 px-2.5 py-2 text-[11px]">
                <Badge variant="warning">
                  <AlertTriangle />
                  Source media missing
                </Badge>
                <Button
                  size="xs"
                  variant="outline"
                  onClick={() => {
                    logAction('projectStage', 'openRelinkMedia')
                    setRelinkMediaOpen(true)
                  }}
                >
                  Relink
                </Button>
              </div>
            )}

            {/* Editable Song Metadata */}
            <div className="flex flex-col gap-2">
              <span className="text-[10px] font-semibold tracking-wider text-muted-foreground uppercase">
                Song Metadata
              </span>
              <div className="flex flex-col gap-1">
                <label className="text-[10px] text-muted-foreground">Title</label>
                <Input
                  value={project.meta.title}
                  onChange={(e) => updateMeta({ title: e.target.value })}
                  placeholder="Song title"
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div className="flex flex-col gap-1">
                  <label className="text-[10px] text-muted-foreground">Artist</label>
                  <Input
                    value={project.meta.artist}
                    onChange={(e) => updateMeta({ artist: e.target.value })}
                    placeholder="Artist name"
                  />
                </div>
                <div className="flex flex-col gap-1">
                  <label className="text-[10px] text-muted-foreground">Album</label>
                  <Input
                    value={project.meta.album}
                    onChange={(e) => updateMeta({ album: e.target.value })}
                    placeholder="Optional album"
                  />
                </div>
              </div>
            </div>

            <Separator />

            {/* Sequence & Stage Framing */}
            <div className="flex flex-col gap-2">
              <span className="text-[10px] font-semibold tracking-wider text-muted-foreground uppercase">
                Stage Framing
              </span>
              <div className="grid grid-cols-2 gap-2">
                <div className="flex min-w-0 flex-col gap-1">
                  <label className="text-[10px] text-muted-foreground">Aspect Ratio</label>
                  <Select
                    value={project.sequence.preset}
                    onValueChange={(val) => {
                      if (val) {
                        updateSequence({ preset: val as SequencePreset })
                        logAction('projectStage', 'setSequencePreset', { preset: val })
                      }
                    }}
                  >
                    <SelectTrigger size="sm" className="min-w-0">
                      <SelectValue>
                        {ASPECT_LABELS[project.sequence.preset] ?? project.sequence.preset}
                      </SelectValue>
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

                <div className="flex min-w-0 flex-col gap-1">
                  <label className="text-[10px] text-muted-foreground">Fit Mode</label>
                  <Select
                    value={project.sequence.fit}
                    onValueChange={(val) => {
                      if (val) {
                        updateSequence({ fit: val as SequenceFit })
                        logAction('projectStage', 'setSequenceFit', { fit: val })
                      }
                    }}
                  >
                    <SelectTrigger size="sm" className="min-w-0">
                      <SelectValue>
                        {FIT_LABELS[project.sequence.fit] ?? project.sequence.fit}
                      </SelectValue>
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
                      if (val) {
                        updateSequence({ audio_bg_style: val as AudioBgStyle })
                        logAction('projectStage', 'setAudioBgStyle', { style: val })
                      }
                    }}
                  >
                    <SelectTrigger size="sm">
                      <SelectValue>
                        {BACKDROP_LABELS[project.sequence.audio_bg_style] ??
                          project.sequence.audio_bg_style}
                      </SelectValue>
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
          </div>
        </ScrollArea>
      </TabsContent>
    </Tabs>
  )
}
