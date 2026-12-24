import { useEffect, useMemo, useState } from 'react'
import { open as openDialog } from '@tauri-apps/plugin-dialog'
import {
  AlertTriangle,
  CheckCircle2,
  Disc3,
  Film,
  FolderOpen,
  FolderPlus,
  Loader2,
  Music,
  Pencil,
  RefreshCw,
  Search,
  Trash2,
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
import { getAiStatus } from '@/lib/aiStatus'
import { explainError } from '@/lib/errors'
import { fmtDurationShort, fmtRelativeDate, LANGUAGES } from '@/lib/format'
import { logAction } from '@/lib/logger'
import { RenameInput } from '@/components/workspace/RenameInput'
import { VideoQualitySelect } from '@/components/workspace/VideoQualitySelect'
import { downloadSong, isSongLink } from '@/lib/syncController'
import { isTauriRuntime, mediaUrl, tauriApi } from '@/lib/tauri'
import { cn } from '@/lib/utils'
import { useJobsStore } from '@/store/jobsStore'
import { useProjectStore } from '@/store/projectStore'
import { useUiStore } from '@/store/uiStore'
import type { ExtractedTags, MediaMode, ProjectSummary } from '@/types/project'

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

  const newProjectOpen = useUiStore((s) => s.newProjectOpen)
  const setNewProjectOpen = useUiStore((s) => s.setNewProjectOpen)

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
      <div className="border-b border-border bg-surface-recessed/70 py-5">
        <div className="mx-auto flex max-w-6xl px-6 flex-col gap-4 md:flex-row md:items-center md:justify-between">
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-base font-semibold tracking-tight text-foreground">
                Your projects
              </h1>
              <Badge variant="outline" className="font-timecode">
                {projects.length}
              </Badge>
            </div>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Time song lyrics word by word, then export them.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant={projects.length === 0 ? 'outline' : 'default'}
              size="default"
              onClick={() => {
                logAction('home', 'openNewProject')
                setNewProjectOpen(true)
              }}
            >
              <FolderPlus />
              New project
            </Button>
          </div>
        </div>
      </div>

      {/* Main Content */}
      <ScrollArea className="flex-1">
        <div className="mx-auto flex max-w-6xl flex-col gap-6 px-6 py-6">
          {/* A plain button: files cannot be dropped here */}
          <button
            type="button"
            onClick={() => {
              logAction('home', 'openNewProjectButton')
              setNewProjectOpen(true)
            }}
            className="flex w-full items-center gap-4 rounded-lg border border-border bg-card px-5 py-4 text-left transition-colors hover:border-playhead/60 hover:bg-surface-elevated"
          >
            <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-primary text-primary-foreground">
              <Music className="size-5" />
            </span>
            <span className="flex flex-col gap-0.5">
              <span className="text-sm font-medium text-foreground">Choose a song</span>
              <span className="text-[11px] text-muted-foreground">
                A song or video from your computer (.mp3, .flac, .wav, .m4a, .ogg, .mp4, .mkv, .webm,
                .mov), or a YouTube link
              </span>
            </span>
          </button>

          {/* Recent Projects Toolbar */}
          <div className="flex flex-col gap-3">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <h2 className="text-xs font-semibold tracking-wider text-muted-foreground uppercase">
                  Recent projects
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
                    placeholder="Search projects…"
                    className="h-6 pl-7 text-[11px]"
                  />
                </div>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  onClick={() => {
                    logAction('home', 'refreshProjects')
                    void refreshProjects()
                  }}
                  title="Refresh"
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
                    ? 'No projects yet'
                    : 'Nothing found'}
                </div>
                <p className="mt-1 max-w-sm text-[11px] text-muted-foreground">
                  {projects.length === 0
                    ? 'Choose a song above to make your first one.'
                    : 'Try another word.'}
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {filteredProjects.map((project) => (
                  <ProjectCard
                    key={project.id}
                    project={project}
                    mediaServerPort={mediaServerPort}
                    confirmingDelete={confirmDeleteId === project.id}
                    onOpen={() => {
                      logAction('home', 'openProject', { projectId: project.id })
                      void openProject(project.id)
                    }}
                    onRequestDelete={() => {
                      logAction('home', 'requestDeleteProject', { projectId: project.id })
                      setConfirmDeleteId(confirmDeleteId === project.id ? null : project.id)
                    }}
                    onConfirmDelete={() => {
                      logAction('home', 'confirmDeleteProject', { projectId: project.id })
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
          if (mediaUrlInput && !isSongLink(mediaUrlInput)) {
            toast.error('Paste a full link that starts with https://')
            return false
          }
          const res = await createProject(createParams)
          if (res) {
            setNewProjectOpen(false)
            if (mediaUrlInput) {
              await downloadSong(res.project.id, mediaUrlInput, { offerSetup: false })
            }
            useUiStore.getState().focusPanel('sync')
          }
          return Boolean(res)
        }}
      />
    </div>
  )
}

export function ProjectCard({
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
  const [renaming, setRenaming] = useState(false)
  const opening = useProjectStore((s) => s.openingId === project.id)
  const renameProject = useProjectStore((s) => s.renameProject)
  /** AI or a download still works on this project. Deleting it stops that. */
  const busy = useJobsStore((s) =>
    Object.values(s.jobs).find((j) => j.project_id === project.id && j.status === 'running'),
  )
  const coverSrc =
    project.cover_art_url ||
    (isTauriRuntime() && mediaServerPort > 0 && project.has_media
      ? mediaUrl(mediaServerPort, project.id, 'cover')
      : null)

  useEffect(() => {
    setImgFailed(false)
  }, [coverSrc])

  const isVideo = project.media_kind === 'video'

  return (
    <div
      onClick={onOpen}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget) return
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
          <img
            src={coverSrc}
            alt={project.title || project.name}
            onError={() => setImgFailed(true)}
            className="size-full object-cover"
          />
        ) : (
          <div className="flex flex-col items-center gap-1.5 text-muted-foreground/60">
            <div className="flex size-11 items-center justify-center rounded-lg border border-border bg-card/80">
              {isVideo ? (
                <Film className="size-5 text-wave-audio" />
              ) : (
                <Music className="size-5 text-wave-vocals" />
              )}
            </div>
            <span className="text-[11px] font-medium tracking-wider uppercase">
              {isVideo ? 'Video' : 'Song'}
            </span>
          </div>
        )}

        {/* Top-left media badge */}
        <div className="absolute top-2 left-2 z-20 flex items-center gap-1">
          <Badge variant="secondary" className="bg-background/85 backdrop-blur-xs">
            {isVideo ? <Film className="text-wave-audio" /> : <Music className="text-wave-vocals" />}
            {isVideo ? 'Video' : 'Song'}
          </Badge>
          {opening && (
            <Badge variant="default" className="bg-background/85 backdrop-blur-xs">
              <Loader2 className="animate-spin" />
              Opening…
            </Badge>
          )}
          {busy && !opening && (
            <Badge variant="default" className="bg-background/85 backdrop-blur-xs">
              <Loader2 className="animate-spin" />
              {busy.kind === 'download' ? 'Downloading' : 'AI working'}
            </Badge>
          )}
          {project.synced && !busy && !opening && (
            <Badge variant="success" className="bg-background/85 backdrop-blur-xs">
              <CheckCircle2 />
              Timed
            </Badge>
          )}
        </div>

        {/* Top-right duration / missing media badge */}
        <div className="absolute top-2 right-2 z-20 flex items-center gap-1">
          {project.media_missing && (
            <Badge variant="warning" className="bg-background/90">
              <AlertTriangle />
              Song file missing
            </Badge>
          )}
          {project.duration_ms > 0 && (
            <span className="font-timecode rounded border border-border bg-background/85 px-1.5 py-0.5 text-[11px] text-foreground/90 backdrop-blur-xs">
              {fmtDurationShort(project.duration_ms)}
            </span>
          )}
        </div>
      </div>

      {/* Metadata Body */}
      <div className="flex flex-1 flex-col justify-between gap-2 p-3">
        <div className="min-w-0">
          {renaming ? (
            <RenameInput
              value={project.title || project.name}
              label="Project name"
              onDone={(name) => {
                setRenaming(false)
                if (name) void renameProject(project.id, name)
              }}
              className="h-6"
            />
          ) : (
            <div className="truncate text-xs font-semibold text-foreground group-hover:text-white">
              {project.title || project.name}
            </div>
          )}
          <div className="mt-0.5 truncate text-[11px] text-muted-foreground">
            {project.artist || 'Unknown Artist'}
            {project.album ? ` · ${project.album}` : ''}
          </div>
        </div>

        <div
          className="flex min-h-9 items-center justify-between gap-2 border-t border-border-subtle pt-2 text-[11px] text-muted-foreground"
          onClick={(e) => confirmingDelete && e.stopPropagation()}
        >
          <span>
            {!confirmingDelete
              ? `Edited ${fmtRelativeDate(project.modified)}`
              : project.media_copied
                ? 'Deletes the lyrics and the downloaded song.'
                : project.has_media
                  ? 'Deletes the lyrics. Your song file stays.'
                  : 'Deletes the lyrics.'}
          </span>

          <div className="flex shrink-0 items-center gap-1" onClick={(e) => e.stopPropagation()}>
            {confirmingDelete ? (
              <>
                <Button size="xs" variant="ghost" onClick={onRequestDelete}>
                  Cancel
                </Button>
                <Button size="xs" variant="destructive" onClick={onConfirmDelete}>
                  {busy ? 'Stop and delete' : 'Delete project'}
                </Button>
              </>
            ) : (
              <>
                <Button
                  size="icon-xs"
                  variant="ghost"
                  onClick={() => setRenaming(true)}
                  title="Rename project"
                  aria-label="Rename project"
                  className={CARD_ACTION}
                >
                  <Pencil className="size-3" />
                </Button>
                <Button
                  size="icon-xs"
                  variant="ghost"
                  onClick={onRequestDelete}
                  title="Delete project"
                  aria-label="Delete project"
                  className={cn(CARD_ACTION, 'hover:text-status-err')}
                >
                  <Trash2 className="size-3" />
                </Button>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}

/** Quiet until the mouse or the keyboard is on the card. */
const CARD_ACTION =
  'opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100 focus-visible:opacity-100'

export function NewProjectModal({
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
  }) => Promise<boolean>
}) {
  const [sourceKind, setSourceKind] = useState<'file' | 'url'>('file')
  const [mediaPath, setMediaPath] = useState<string>('')
  const [mediaUrlInput, setMediaUrlInput] = useState<string>('')
  const [extracting, setExtracting] = useState(false)
  const [tags, setTags] = useState<ExtractedTags | null>(null)
  const [name, setName] = useState('')
  const [title, setTitle] = useState('')
  const [artist, setArtist] = useState('')
  const [album, setAlbum] = useState('')
  const [language, setLanguage] = useState('en')
  const [submitting, setSubmitting] = useState(false)
  const needsSetup = useJobsStore((s) => getAiStatus(s.engineStatus, s.jobs) === 'setup')

  const reset = () => {
    setSourceKind('file')
    setMediaPath('')
    setMediaUrlInput('')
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
        title: 'Choose a song or video',
        filters: [
          {
            name: 'Audio & Video Media',
            extensions: ['mp3', 'flac', 'wav', 'm4a', 'ogg', 'mp4', 'mkv', 'webm', 'mov'],
          },
        ],
      })
      if (!selected || Array.isArray(selected)) return

      setExtracting(true)
      try {
        const extracted = await tauriApi.extractMediaTags(selected)
        setMediaPath(selected)
        setTags(extracted)
        const base = basenameNoExt(selected)
        const nextTitle = extracted.title?.trim() || base
        const nextArtist = extracted.artist?.trim() || ''
        setTitle(nextTitle)
        setArtist(nextArtist)
        setAlbum(extracted.album?.trim() || '')
        setName(nextArtist ? `${nextArtist} - ${nextTitle}` : nextTitle)
      } catch (err) {
        // The file that was chosen before stays.
        toast.error(explainError(err, 'file'))
      } finally {
        setExtracting(false)
      }
    } catch (err) {
      toast.error(`Could not open the file picker: ${String(err)}`)
    }
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    const finalName = name.trim() || title.trim() || 'Untitled Project'
    logAction('home', 'createProjectSubmit', {
      sourceKind,
      name: finalName,
      hasMediaPath: Boolean(mediaPath.trim()),
      hasMediaUrl: Boolean(mediaUrlInput.trim()),
    })
    setSubmitting(true)
    try {
      const created = await onCreate({
        name: finalName,
        meta: {
          title: title.trim() || finalName,
          artist: artist.trim(),
          album: album.trim(),
          language,
        },
        mediaPath: sourceKind === 'file' ? mediaPath.trim() || null : null,
        mediaMode: sourceKind === 'url' ? 'copied' : 'linked',
        mediaUrlInput: sourceKind === 'url' ? mediaUrlInput.trim() || null : null,
      })
      if (created) reset()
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
      // The second half of a double-click, or a slip, must not throw the form away.
      disablePointerDismissal
    >
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>New project</DialogTitle>
          <DialogDescription>
            Pick a song. TuneText fills in the title and artist when it can.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="flex flex-col gap-3.5">
          {/* Media Source Switcher (Local File vs Media URL) */}
          <div className="flex flex-col gap-1.5">
            <div className="flex items-center justify-between">
              <label className="text-[11px] font-medium text-muted-foreground">
                Song
              </label>
              <div className="flex items-center rounded border border-border bg-surface-recessed p-0.5 text-[11px]">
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
                  File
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
                  Link
                </button>
              </div>
            </div>

            {sourceKind === 'file' ? (
              <div className="flex items-center gap-2">
                <Input
                  aria-label="Song file"
                  value={mediaPath}
                  onChange={(e) => setMediaPath(e.target.value)}
                  placeholder="No file chosen"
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
                  aria-label="YouTube link"
                  value={mediaUrlInput}
                  onChange={(e) => setMediaUrlInput(e.target.value)}
                  placeholder="https://www.youtube.com/watch?v=…"
                  className="font-timecode text-[11px]"
                />
                <span className="text-[11px] text-muted-foreground">
                  {needsSetup
                    ? 'Links need the one-time AI setup. You can start it after this step.'
                    : 'Paste a YouTube link. The download runs while you work.'}
                </span>
                <VideoQualitySelect />
              </div>
            )}

            {tags && (
              <div className="flex flex-wrap items-center gap-1.5 pt-0.5 text-[11px]">
                <Badge variant="default">
                  {tags.kind === 'video' ? 'Video' : 'Audio'}
                </Badge>
                {tags.duration_ms > 0 && (
                  <Badge variant="outline" className="font-timecode">
                    {fmtDurationShort(tags.duration_ms)}
                  </Badge>
                )}
                {tags.has_cover_art && <Badge variant="success">Has cover art</Badge>}
                {tags.width && tags.height && (
                  <Badge variant="outline" className="font-timecode">
                    {tags.width}×{tags.height}
                  </Badge>
                )}
              </div>
            )}
          </div>

          {/* Metadata Fields */}
          <div className="grid grid-cols-2 gap-2.5">
            <div className="col-span-2 flex flex-col gap-1">
              <label htmlFor="new-name" className="text-[11px] font-medium text-muted-foreground">
                Project name
              </label>
              <Input
                id="new-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Artist - Song title"
              />
            </div>

            <div className="flex flex-col gap-1">
              <label htmlFor="new-title" className="text-[11px] font-medium text-muted-foreground">
                Title
              </label>
              <Input
                id="new-title"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Song title"
              />
            </div>

            <div className="flex flex-col gap-1">
              <label htmlFor="new-artist" className="text-[11px] font-medium text-muted-foreground">
                Artist
              </label>
              <Input
                id="new-artist"
                value={artist}
                onChange={(e) => setArtist(e.target.value)}
                placeholder="Artist name"
              />
            </div>

            <div className="flex flex-col gap-1">
              <label htmlFor="new-album" className="text-[11px] font-medium text-muted-foreground">
                Album
              </label>
              <Input
                id="new-album"
                value={album}
                onChange={(e) => setAlbum(e.target.value)}
                placeholder="Optional"
              />
            </div>

            <div className="flex flex-col gap-1">
              <span className="text-[11px] font-medium text-muted-foreground">Language</span>
              <Select
                value={language}
                onValueChange={(val) => {
                  if (val) setLanguage(val)
                }}
              >
                <SelectTrigger aria-label="Language">
                  <SelectValue>
                    {(() => {
                      const match = LANGUAGES.find(([code]) => code === language)
                      return match ? `${match[1]} (${match[0]})` : language
                    })()}
                  </SelectValue>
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
              Create project
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
