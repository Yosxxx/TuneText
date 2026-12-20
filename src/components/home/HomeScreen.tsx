import { useEffect, useMemo, useState } from 'react'
import { open as openDialog } from '@tauri-apps/plugin-dialog'
import {
  AlertTriangle,
  CheckCircle2,
  Copy,
  Disc3,
  Film,
  FolderArchive,
  FolderOpen,
  FolderPlus,
  HardDrive,
  Link2,
  Loader2,
  Music,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  Upload,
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
import { ScrollArea } from '@/components/ui/scroll-area'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { fmtDurationShort, fmtRelativeDate, LANGUAGES } from '@/lib/format'
import { isTauriRuntime, mediaUrl, tauriApi } from '@/lib/tauri'
import { cn } from '@/lib/utils'
import { useJobsStore } from '@/store/jobsStore'
import { useProjectStore } from '@/store/projectStore'
import { useUiStore } from '@/store/uiStore'
import type { ExtractedTags, LegacyProjectInfo, MediaMode, ProjectSummary } from '@/types/project'

const DEFAULT_LEGACY_DIRS = [
  'C:\\Users\\Yos\\Desktop\\LyricSyncer\\projects',
  'C:\\Users\\Yos\\Desktop\\LRCLIB SYNC\\projects',
]

function basenameNoExt(filePath: string): string {
  const parts = filePath.replace(/\\/g, '/').split('/')
  const file = parts[parts.length - 1] ?? filePath
  const dot = file.lastIndexOf('.')
  return dot > 0 ? file.slice(0, dot) : file
}

export function HomeScreen() {
  const projects = useProjectStore((s) => s.projects)
  const projectsLoading = useProjectStore((s) => s.projectsLoading)
  const mediaServerPort = useProjectStore((s) => s.mediaServerPort)
  const refreshProjects = useProjectStore((s) => s.refreshProjects)
  const openProject = useProjectStore((s) => s.openProject)
  const createProject = useProjectStore((s) => s.createProject)
  const deleteProject = useProjectStore((s) => s.deleteProject)
  const importLegacyProject = useProjectStore((s) => s.importLegacyProject)

  const newProjectOpen = useUiStore((s) => s.newProjectOpen)
  const legacyImportOpen = useUiStore((s) => s.legacyImportOpen)
  const setNewProjectOpen = useUiStore((s) => s.setNewProjectOpen)
  const setLegacyImportOpen = useUiStore((s) => s.setLegacyImportOpen)

  const [query, setQuery] = useState('')
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null)

  const filteredProjects = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return projects
    return projects.filter(
      (p) =>
        p.title.toLowerCase().includes(q) ||
        p.artist.toLowerCase().includes(q) ||
        p.album.toLowerCase().includes(q) ||
        p.name.toLowerCase().includes(q),
    )
  }, [projects, query])

  return (
    <div className="flex h-full w-full flex-col overflow-hidden bg-background">
      {/* Studio Header Bar */}
      <div className="border-b border-border bg-surface-recessed/70 px-6 py-5">
        <div className="mx-auto flex max-w-6xl flex-col gap-4 md:flex-row md:items-center md:justify-between">
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-base font-semibold tracking-tight text-foreground">
                Studio Projects
              </h1>
              <Badge variant="outline" className="font-timecode">
                {projects.length}
              </Badge>
            </div>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Word-level lyric synchronization, dual-stem vocal alignment, and NVENC karaoke mastering.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="outline"
              size="default"
              onClick={() => setLegacyImportOpen(true)}
            >
              <FolderArchive />
              Import from Legacy LyricSyncer
            </Button>
            <Button
              variant="default"
              size="default"
              onClick={() => setNewProjectOpen(true)}
            >
              <FolderPlus />
              New Project
            </Button>
          </div>
        </div>
      </div>

      {/* Main Content */}
      <ScrollArea className="flex-1">
        <div className="mx-auto flex max-w-6xl flex-col gap-6 px-6 py-6">
          {/* Quick-Create Drop Zone */}
          <button
            type="button"
            onClick={() => setNewProjectOpen(true)}
            className="group relative flex w-full flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-border bg-card/60 px-6 py-7 text-center transition-colors hover:border-playhead/60 hover:bg-card"
          >
            <div className="flex size-10 items-center justify-center rounded-lg border border-border bg-surface-recessed text-playhead transition-transform group-hover:scale-105">
              <Upload className="size-4" />
            </div>
            <div className="space-y-0.5">
              <div className="text-xs font-medium text-foreground">
                Create a new studio project from local audio or video
              </div>
              <div className="text-[11px] text-muted-foreground">
                Supports <span className="text-foreground/80">.mp3 · .flac · .wav · .m4a · .ogg</span> and{' '}
                <span className="text-foreground/80">.mp4 · .mkv · .webm · .mov</span> · Auto-extracts ID3/FLAC/MP4 tags &amp; cover art
              </div>
            </div>
            <div className="mt-1 flex items-center gap-2 text-[10px] text-muted-foreground">
              <span className="inline-flex items-center gap-1 rounded border border-border bg-surface-recessed px-2 py-0.5">
                <Link2 className="size-2.5 text-track-word" />
                Zero-copy Link in-place default
              </span>
              <span className="inline-flex items-center gap-1 rounded border border-border bg-surface-recessed px-2 py-0.5">
                <Sparkles className="size-2.5 text-playhead" />
                LRCLIB.net &amp; AI Auto-Sync ready
              </span>
            </div>
          </button>

          {/* Recent Projects Toolbar */}
          <div className="flex flex-col gap-3">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <h2 className="text-xs font-semibold tracking-wider text-muted-foreground uppercase">
                  Recent Projects
                </h2>
                {projectsLoading && (
                  <Loader2 className="size-3 animate-spin text-muted-foreground" />
                )}
              </div>

              <div className="flex items-center gap-2">
                <div className="relative w-56">
                  <Search className="pointer-events-none absolute top-1/2 left-2 size-3 -translate-y-1/2 text-muted-foreground" />
                  <Input
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="Filter title, artist, album…"
                    className="h-6 pl-7 text-[11px]"
                  />
                </div>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  onClick={() => void refreshProjects()}
                  title="Refresh project list"
                >
                  <RefreshCw className={cn('size-3', projectsLoading && 'animate-spin')} />
                </Button>
              </div>
            </div>

            {/* Grid / Empty State */}
            {filteredProjects.length === 0 ? (
              <div className="flex flex-col items-center justify-center rounded-lg border border-border bg-card/40 py-14 text-center">
                <Disc3 className="mb-2.5 size-7 text-muted-foreground/50" />
                <div className="text-xs font-medium text-foreground">
                  {projects.length === 0
                    ? 'No TuneText projects yet'
                    : 'No projects match your filter'}
                </div>
                <p className="mt-1 max-w-sm text-[11px] text-muted-foreground">
                  {projects.length === 0
                    ? 'Start a new audio/video project above or migrate an existing project from LyricSyncer.'
                    : 'Try a different search term or clear the filter.'}
                </p>
                {projects.length === 0 && (
                  <div className="mt-4 flex items-center gap-2">
                    <Button size="sm" onClick={() => setNewProjectOpen(true)}>
                      <FolderPlus />
                      New Project
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => setLegacyImportOpen(true)}
                    >
                      <FolderArchive />
                      Import Legacy
                    </Button>
                  </div>
                )}
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {filteredProjects.map((project) => (
                  <ProjectCard
                    key={project.id}
                    project={project}
                    mediaServerPort={mediaServerPort}
                    confirmingDelete={confirmDeleteId === project.id}
                    onOpen={() => void openProject(project.id)}
                    onRequestDelete={() =>
                      setConfirmDeleteId(confirmDeleteId === project.id ? null : project.id)
                    }
                    onConfirmDelete={() => {
                      setConfirmDeleteId(null)
                      void deleteProject(project.id)
                    }}
                  />
                ))}
              </div>
            )}
          </div>
        </div>
      </ScrollArea>

      {/* Dialogs */}
      <NewProjectModal
        open={newProjectOpen}
        onOpenChange={setNewProjectOpen}
        onCreate={async (payload) => {
          const { mediaUrlInput, ...createParams } = payload
          const res = await createProject(createParams)
          if (res) {
            setNewProjectOpen(false)
            if (mediaUrlInput && isTauriRuntime()) {
              try {
                const job = await tauriApi.downloadMediaUrl(res.project.id, mediaUrlInput)
                useJobsStore.setState((s) => ({ jobs: { ...s.jobs, [job.id]: job } }))
                toast.success('Downloading media URL in background…')
              } catch (err) {
                toast.error(`URL download failed to start: ${String(err)}`)
              }
            }
          }
        }}
      />

      <LegacyImportModal
        open={legacyImportOpen}
        onOpenChange={setLegacyImportOpen}
        onImport={async (dir, mode) => {
          await importLegacyProject(dir, mode)
        }}
      />
    </div>
  )
}

function ProjectCard({
  project,
  mediaServerPort,
  confirmingDelete,
  onOpen,
  onRequestDelete,
  onConfirmDelete,
}: {
  project: ProjectSummary
  mediaServerPort: number
  confirmingDelete: boolean
  onOpen: () => void
  onRequestDelete: () => void
  onConfirmDelete: () => void
}) {
  const [imgFailed, setImgFailed] = useState(false)
  const coverSrc =
    project.cover_art_url ||
    (isTauriRuntime() && mediaServerPort > 0 && project.has_media
      ? mediaUrl(mediaServerPort, project.id, 'cover')
      : null)

  const isVideo = project.media_kind === 'video'

  return (
    <div
      onClick={onOpen}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault()
          onOpen()
        }
      }}
      className="group relative flex cursor-pointer flex-col overflow-hidden rounded-lg border border-border bg-card transition-all hover:border-playhead/50 hover:bg-surface-elevated/60 focus-visible:ring-1 focus-visible:ring-ring outline-none"
    >
      {/* Top Thumbnail / Cover Strip */}
      <div className="relative flex h-28 w-full items-center justify-center overflow-hidden border-b border-border bg-surface-recessed">
        {coverSrc && !imgFailed ? (
          <>
            <img
              src={coverSrc}
              alt=""
              onError={() => setImgFailed(true)}
              className="absolute inset-0 size-full scale-110 object-cover opacity-30 blur-xl"
            />
            <img
              src={coverSrc}
              alt={project.title || project.name}
              onError={() => setImgFailed(true)}
              className="relative z-10 h-20 w-20 rounded-md border border-white/10 object-cover shadow-lg"
            />
          </>
        ) : (
          <div className="flex flex-col items-center gap-1.5 text-muted-foreground/60">
            <div className="flex size-11 items-center justify-center rounded-lg border border-border bg-card/80">
              {isVideo ? (
                <Film className="size-5 text-wave-audio" />
              ) : (
                <Music className="size-5 text-wave-vocals" />
              )}
            </div>
            <span className="text-[10px] font-medium tracking-wider uppercase">
              {isVideo ? 'Video Sequence' : 'Audio Stage'}
            </span>
          </div>
        )}

        {/* Top-left media badge */}
        <div className="absolute top-2 left-2 z-20 flex items-center gap-1">
          <Badge variant="secondary" className="bg-background/85 backdrop-blur-xs">
            {isVideo ? <Film className="text-wave-audio" /> : <Music className="text-wave-vocals" />}
            {isVideo ? 'Video' : 'Audio'}
          </Badge>
          {project.synced && (
            <Badge variant="success" className="bg-background/85 backdrop-blur-xs">
              <CheckCircle2 />
              Synced
            </Badge>
          )}
        </div>

        {/* Top-right duration / missing media badge */}
        <div className="absolute top-2 right-2 z-20 flex items-center gap-1">
          {project.media_missing && (
            <Badge variant="warning" className="bg-background/90">
              <AlertTriangle />
              Missing Media
            </Badge>
          )}
          {project.duration_ms > 0 && (
            <span className="font-timecode rounded border border-border bg-background/85 px-1.5 py-0.5 text-[10px] text-foreground/90 backdrop-blur-xs">
              {fmtDurationShort(project.duration_ms)}
            </span>
          )}
        </div>
      </div>

      {/* Metadata Body */}
      <div className="flex flex-1 flex-col justify-between gap-2 p-3">
        <div className="min-w-0">
          <div className="truncate text-xs font-semibold text-foreground group-hover:text-white">
            {project.title || project.name}
          </div>
          <div className="mt-0.5 truncate text-[11px] text-muted-foreground">
            {project.artist || 'Unknown Artist'}
            {project.album ? ` · ${project.album}` : ''}
          </div>
        </div>

        <div className="flex items-center justify-between border-t border-border-subtle pt-2 text-[10px] text-muted-foreground">
          <span>Edited {fmtRelativeDate(project.modified)}</span>

          <div
            className="flex items-center gap-1"
            onClick={(e) => e.stopPropagation()}
          >
            {confirmingDelete ? (
              <>
                <Button
                  size="xs"
                  variant="destructive"
                  onClick={onConfirmDelete}
                >
                  Confirm
                </Button>
                <Button
                  size="xs"
                  variant="ghost"
                  onClick={onRequestDelete}
                >
                  Cancel
                </Button>
              </>
            ) : (
              <Button
                size="icon-xs"
                variant="ghost"
                onClick={onRequestDelete}
                title="Delete project"
                className="opacity-0 transition-opacity group-hover:opacity-100 hover:text-status-err"
              >
                <Trash2 className="size-3" />
              </Button>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}

function NewProjectModal({
  open,
  onOpenChange,
  onCreate,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  onCreate: (params: {
    name: string
    meta: { title: string; artist: string; album: string; language: string }
    mediaPath?: string | null
    mediaMode: MediaMode
    mediaUrlInput?: string | null
  }) => Promise<void>
}) {
  const [sourceKind, setSourceKind] = useState<'file' | 'url'>('file')
  const [mediaPath, setMediaPath] = useState<string>('')
  const [mediaUrlInput, setMediaUrlInput] = useState<string>('')
  const [mediaMode, setMediaMode] = useState<MediaMode>('linked')
  const [extracting, setExtracting] = useState(false)
  const [tags, setTags] = useState<ExtractedTags | null>(null)
  const [name, setName] = useState('')
  const [title, setTitle] = useState('')
  const [artist, setArtist] = useState('')
  const [album, setAlbum] = useState('')
  const [language, setLanguage] = useState('en')
  const [submitting, setSubmitting] = useState(false)

  const reset = () => {
    setSourceKind('file')
    setMediaPath('')
    setMediaUrlInput('')
    setMediaMode('linked')
    setTags(null)
    setName('')
    setTitle('')
    setArtist('')
    setAlbum('')
    setLanguage('en')
  }

  const handlePickMedia = async () => {
    if (!isTauriRuntime()) {
      const sample = 'C:\\Music\\Midnight Signal.flac'
      setMediaPath(sample)
      setName('Midnight Signal')
      setTitle('Midnight Signal')
      setArtist('Neon Telemetry')
      setAlbum('Studio Sessions')
      setTags({
        title: 'Midnight Signal',
        artist: 'Neon Telemetry',
        album: 'Studio Sessions',
        duration_ms: 214_500,
        has_cover_art: true,
        kind: 'audio',
      })
      return
    }

    try {
      const selected = await openDialog({
        multiple: false,
        title: 'Select Audio or Video File',
        filters: [
          {
            name: 'Audio & Video Media',
            extensions: ['mp3', 'flac', 'wav', 'm4a', 'ogg', 'mp4', 'mkv', 'webm', 'mov'],
          },
        ],
      })
      if (!selected || Array.isArray(selected)) return

      setMediaPath(selected)
      setExtracting(true)
      try {
        const extracted = await tauriApi.extractMediaTags(selected)
        setTags(extracted)
        const base = basenameNoExt(selected)
        const nextTitle = extracted.title?.trim() || base
        const nextArtist = extracted.artist?.trim() || ''
        setTitle(nextTitle)
        setArtist(nextArtist)
        setAlbum(extracted.album?.trim() || '')
        setName(nextArtist ? `${nextArtist} - ${nextTitle}` : nextTitle)
      } catch (err) {
        const base = basenameNoExt(selected)
        setTitle(base)
        setName(base)
        toast.warning(`Could not read embedded tags: ${String(err)}`)
      } finally {
        setExtracting(false)
      }
    } catch (err) {
      toast.error(`File picker failed: ${String(err)}`)
    }
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    const finalName = name.trim() || title.trim() || 'Untitled Project'
    setSubmitting(true)
    try {
      await onCreate({
        name: finalName,
        meta: {
          title: title.trim() || finalName,
          artist: artist.trim(),
          album: album.trim(),
          language,
        },
        mediaPath: sourceKind === 'file' ? mediaPath.trim() || null : null,
        mediaMode: sourceKind === 'url' ? 'copied' : mediaMode,
        mediaUrlInput: sourceKind === 'url' ? mediaUrlInput.trim() || null : null,
      })
      reset()
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) reset()
        onOpenChange(next)
      }}
    >
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>New Studio Project</DialogTitle>
          <DialogDescription>
            Choose a local audio or video track to extract metadata automatically, or create an empty project.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="flex flex-col gap-3.5">
          {/* Media Source Switcher (Local File vs Media URL) */}
          <div className="flex flex-col gap-1.5">
            <div className="flex items-center justify-between">
              <label className="text-[11px] font-medium text-muted-foreground">
                Source Media (Audio, Video, or URL)
              </label>
              <div className="flex items-center rounded border border-border bg-surface-recessed p-0.5 text-[10px]">
                <button
                  type="button"
                  onClick={() => setSourceKind('file')}
                  className={cn(
                    'rounded px-2 py-0.5 font-medium transition-colors',
                    sourceKind === 'file'
                      ? 'bg-secondary text-foreground'
                      : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  Local File
                </button>
                <button
                  type="button"
                  onClick={() => setSourceKind('url')}
                  className={cn(
                    'rounded px-2 py-0.5 font-medium transition-colors',
                    sourceKind === 'url'
                      ? 'bg-secondary text-foreground'
                      : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  Media URL (yt-dlp)
                </button>
              </div>
            </div>

            {sourceKind === 'file' ? (
              <div className="flex items-center gap-2">
                <Input
                  value={mediaPath}
                  onChange={(e) => setMediaPath(e.target.value)}
                  placeholder="No file selected — click Browse…"
                  className="font-timecode flex-1 text-[11px]"
                />
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => void handlePickMedia()}
                  disabled={extracting}
                >
                  {extracting ? <Loader2 className="animate-spin" /> : <FolderOpen />}
                  Browse…
                </Button>
              </div>
            ) : (
              <div className="flex flex-col gap-1">
                <Input
                  value={mediaUrlInput}
                  onChange={(e) => setMediaUrlInput(e.target.value)}
                  placeholder="https://www.youtube.com/watch?v=…"
                  className="font-timecode text-[11px]"
                />
                <span className="text-[10px] text-muted-foreground">
                  Downloads inside the project folder via yt-dlp (up to 1080p MP4 with automatic 403 fallback).
                </span>
              </div>
            )}

            {tags && (
              <div className="flex flex-wrap items-center gap-1.5 pt-0.5 text-[10px]">
                <Badge variant="default">
                  {tags.kind === 'video' ? 'Video' : 'Audio'}
                </Badge>
                {tags.duration_ms > 0 && (
                  <Badge variant="outline" className="font-timecode">
                    {fmtDurationShort(tags.duration_ms)}
                  </Badge>
                )}
                {tags.has_cover_art && <Badge variant="success">Embedded Cover Art</Badge>}
                {tags.width && tags.height && (
                  <Badge variant="outline" className="font-timecode">
                    {tags.width}×{tags.height}
                  </Badge>
                )}
              </div>
            )}
          </div>

          {/* Link vs Copy Storage Toggle */}
          <div className="flex flex-col gap-1.5">
            <label className="text-[11px] font-medium text-muted-foreground">
              Media Storage Mode
            </label>
            <div className="grid grid-cols-2 gap-1.5 rounded-md border border-border bg-surface-recessed p-1">
              <button
                type="button"
                onClick={() => setMediaMode('linked')}
                className={cn(
                  'flex items-center justify-center gap-1.5 rounded px-2.5 py-1.5 text-[11px] font-medium transition-colors',
                  mediaMode === 'linked'
                    ? 'bg-secondary text-foreground shadow-xs'
                    : 'text-muted-foreground hover:text-foreground',
                )}
              >
                <Link2 className="size-3 text-track-word" />
                Link in-place (Zero Copy)
              </button>
              <button
                type="button"
                onClick={() => setMediaMode('copied')}
                className={cn(
                  'flex items-center justify-center gap-1.5 rounded px-2.5 py-1.5 text-[11px] font-medium transition-colors',
                  mediaMode === 'copied'
                    ? 'bg-secondary text-foreground shadow-xs'
                    : 'text-muted-foreground hover:text-foreground',
                )}
              >
                <Copy className="size-3 text-playhead" />
                Copy into project
              </button>
            </div>
          </div>

          {/* Metadata Fields */}
          <div className="grid grid-cols-2 gap-2.5">
            <div className="col-span-2 flex flex-col gap-1">
              <label className="text-[11px] font-medium text-muted-foreground">
                Project Name
              </label>
              <Input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Artist - Track Title"
              />
            </div>

            <div className="flex flex-col gap-1">
              <label className="text-[11px] font-medium text-muted-foreground">Title</label>
              <Input
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Song title"
              />
            </div>

            <div className="flex flex-col gap-1">
              <label className="text-[11px] font-medium text-muted-foreground">Artist</label>
              <Input
                value={artist}
                onChange={(e) => setArtist(e.target.value)}
                placeholder="Artist name"
              />
            </div>

            <div className="flex flex-col gap-1">
              <label className="text-[11px] font-medium text-muted-foreground">Album</label>
              <Input
                value={album}
                onChange={(e) => setAlbum(e.target.value)}
                placeholder="Optional album"
              />
            </div>

            <div className="flex flex-col gap-1">
              <label className="text-[11px] font-medium text-muted-foreground">Language</label>
              <Select
                value={language}
                onValueChange={(val) => {
                  if (val) setLanguage(val)
                }}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {LANGUAGES.map(([code, label]) => (
                    <SelectItem key={code} value={code}>
                      {label} ({code})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          <DialogFooter className="mt-1">
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={submitting}>
              {submitting ? <Loader2 className="animate-spin" /> : <FolderPlus />}
              Create &amp; Open Studio
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function LegacyImportModal({
  open,
  onOpenChange,
  onImport,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  onImport: (sourceDir: string, mediaMode: MediaMode) => Promise<void>
}) {
  const [scanDir, setScanDir] = useState(DEFAULT_LEGACY_DIRS[0])
  const [scanning, setScanning] = useState(false)
  const [items, setItems] = useState<LegacyProjectInfo[]>([])
  const [mediaMode, setMediaMode] = useState<MediaMode>('linked')
  const [importingPath, setImportingPath] = useState<string | null>(null)

  const runScan = async (dir?: string | null) => {
    if (!isTauriRuntime()) {
      setItems([])
      return
    }
    setScanning(true)
    try {
      const target = dir !== undefined ? dir : scanDir
      const results = await tauriApi.scanLegacyProjects(target || null)
      if (results.length === 0 && !dir) {
        // Also try secondary default directory automatically
        const secondary = await tauriApi
          .scanLegacyProjects(DEFAULT_LEGACY_DIRS[1])
          .catch(() => [] as LegacyProjectInfo[])
        setItems(secondary)
      } else {
        setItems(results)
      }
    } catch (err) {
      toast.error(`Legacy scan failed: ${String(err)}`)
      setItems([])
    } finally {
      setScanning(false)
    }
  }

  useEffect(() => {
    if (open) {
      void runScan(scanDir)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  const handleBrowseFolder = async () => {
    if (!isTauriRuntime()) return
    try {
      const picked = await openDialog({
        directory: true,
        multiple: false,
        title: 'Choose Legacy LyricSyncer / LRCLIB SYNC Projects Folder',
      })
      if (!picked || Array.isArray(picked)) return
      setScanDir(picked)
      void runScan(picked)
    } catch (err) {
      toast.error(`Folder picker failed: ${String(err)}`)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Import from Legacy LyricSyncer</DialogTitle>
          <DialogDescription>
            Losslessly import existing LyricSyncer / LRCLIB SYNC projects including lyrics YAML, separated vocal stems, and save history.
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-col gap-3">
          {/* Folder Selector */}
          <div className="flex items-center gap-2">
            <Input
              value={scanDir}
              onChange={(e) => setScanDir(e.target.value)}
              placeholder="C:\Users\Yos\Desktop\LyricSyncer\projects"
              className="font-timecode flex-1 text-[11px]"
            />
            <Button variant="secondary" onClick={() => void handleBrowseFolder()}>
              <FolderOpen />
              Browse…
            </Button>
            <Button variant="outline" onClick={() => void runScan(scanDir)} disabled={scanning}>
              {scanning ? <Loader2 className="animate-spin" /> : <RefreshCw />}
              Scan
            </Button>
          </div>

          {/* Quick preset roots + media mode */}
          <div className="flex flex-wrap items-center justify-between gap-2 text-[10px]">
            <div className="flex items-center gap-1.5">
              {DEFAULT_LEGACY_DIRS.map((dir, i) => (
                <button
                  key={dir}
                  type="button"
                  onClick={() => {
                    setScanDir(dir)
                    void runScan(dir)
                  }}
                  className={cn(
                    'rounded border px-2 py-0.5 transition-colors',
                    scanDir === dir
                      ? 'border-playhead/50 bg-playhead/10 text-playhead'
                      : 'border-border bg-surface-recessed text-muted-foreground hover:text-foreground',
                  )}
                >
                  {i === 0 ? 'LyricSyncer\\projects' : 'LRCLIB SYNC\\projects'}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-1 rounded border border-border bg-surface-recessed p-0.5">
              <button
                type="button"
                onClick={() => setMediaMode('linked')}
                className={cn(
                  'rounded px-2 py-0.5 font-medium transition-colors',
                  mediaMode === 'linked'
                    ? 'bg-secondary text-foreground'
                    : 'text-muted-foreground hover:text-foreground',
                )}
              >
                Link Media
              </button>
              <button
                type="button"
                onClick={() => setMediaMode('copied')}
                className={cn(
                  'rounded px-2 py-0.5 font-medium transition-colors',
                  mediaMode === 'copied'
                    ? 'bg-secondary text-foreground'
                    : 'text-muted-foreground hover:text-foreground',
                )}
              >
                Copy Media
              </button>
            </div>
          </div>

          {/* Discovered Legacy Projects List */}
          <div className="max-h-72 overflow-y-auto rounded-md border border-border bg-surface-recessed">
            {!isTauriRuntime() ? (
              <div className="flex flex-col items-center justify-center gap-1.5 py-10 text-center text-xs text-muted-foreground">
                <HardDrive className="size-5 opacity-60" />
                <span>Legacy disk scanning is available in the native TuneText desktop runtime.</span>
              </div>
            ) : scanning ? (
              <div className="flex items-center justify-center gap-2 py-10 text-xs text-muted-foreground">
                <Loader2 className="size-4 animate-spin" />
                Scanning legacy projects…
              </div>
            ) : items.length === 0 ? (
              <div className="flex flex-col items-center justify-center gap-1 py-10 text-center text-xs text-muted-foreground">
                <span>No legacy projects found in this folder.</span>
                <span className="text-[11px] opacity-75">
                  Select a folder containing LyricSyncer project directories with project.json.
                </span>
              </div>
            ) : (
              <div className="divide-y divide-border-subtle">
                {items.map((item) => {
                  const busy = importingPath === item.path
                  return (
                    <div
                      key={item.path}
                      className="flex items-center justify-between gap-3 px-3 py-2.5 hover:bg-card/60"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <span className="truncate text-xs font-medium text-foreground">
                            {item.title || item.name}
                          </span>
                          {item.duration_ms > 0 && (
                            <span className="font-timecode text-[10px] text-muted-foreground">
                              {fmtDurationShort(item.duration_ms)}
                            </span>
                          )}
                        </div>
                        <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[10px] text-muted-foreground">
                          <span>{item.artist || item.id}</span>
                          {item.has_video && <Badge variant="secondary">Video</Badge>}
                          {item.has_lyrics && <Badge variant="outline">Lyrics</Badge>}
                          {item.has_vocals && <Badge variant="success">Vocals Stem</Badge>}
                          {item.synced && <Badge variant="default">Synced</Badge>}
                        </div>
                      </div>

                      <Button
                        size="sm"
                        disabled={Boolean(importingPath)}
                        onClick={async () => {
                          setImportingPath(item.path)
                          try {
                            await onImport(item.path, mediaMode)
                          } finally {
                            setImportingPath(null)
                          }
                        }}
                      >
                        {busy ? <Loader2 className="animate-spin" /> : 'Import'}
                      </Button>
                    </div>
                  )
                })}
              </div>
            )}
          </div>
        </div>

        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Close
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
