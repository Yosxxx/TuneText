import { useState } from 'react'
import { AudioLines, Download, FileMusic, FileUp, Loader2, Sparkles, X } from 'lucide-react'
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
import { QualityPicker } from '@/components/workspace/QualityPicker'
import { VideoQualitySelect } from '@/components/workspace/VideoQualitySelect'
import { findRunningSetup, getAiStatus } from '@/lib/aiStatus'
import { LANGUAGES } from '@/lib/format'
import { usePendingLinks } from '@/lib/pendingLinks'
import { downloadSong, findRunningDownload, findRunningSync, startSync } from '@/lib/syncController'
import { isTauriRuntime } from '@/lib/tauri'
import { useEditorStore } from '@/store/editorStore'
import { useJobsStore } from '@/store/jobsStore'
import { useProjectStore } from '@/store/projectStore'
import { useUiStore } from '@/store/uiStore'
import type { JobInfo } from '@/types/jobs'

const SONG_FIELDS = [
  { key: 'title', label: 'Title', placeholder: 'Song title' },
  { key: 'artist', label: 'Artist', placeholder: 'Artist name' },
  { key: 'album', label: 'Album', placeholder: 'Optional' },
] as const

function JobProgress({ job }: { job: JobInfo }) {
  const pct = Math.max(0, Math.min(100, Math.round(job.progress * 100)))
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center justify-between gap-2 text-[11px]">
        <span className="truncate text-muted-foreground">{job.step}</span>
        <span className="font-timecode shrink-0 text-foreground">{pct}%</span>
      </div>
      <div
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={pct}
        className="h-1.5 w-full overflow-hidden rounded-full bg-background"
      >
        <div
          className="h-full rounded-full bg-playhead transition-[width]"
          style={{ width: `${pct}%` }}
        />
      </div>
    </div>
  )
}

/** Shown while a project has no song: choose a file, or paste a link and watch it download. */
function SongSource({ projectId }: { projectId: string }) {
  const jobs = useJobsStore((s) => s.jobs)
  const cancelJob = useJobsStore((s) => s.cancelJob)
  const waiting = usePendingLinks((s) => Boolean(s.links[projectId]))
  const setRelinkMediaOpen = useUiStore((s) => s.setRelinkMediaOpen)
  const setEngineSetupOpen = useUiStore((s) => s.setEngineSetupOpen)
  const [link, setLink] = useState('')
  const [starting, setStarting] = useState(false)

  const download = findRunningDownload(jobs, projectId)
  const setup = findRunningSetup(jobs)
  const card = 'flex flex-col gap-2 rounded-md border border-border bg-surface-recessed p-3'

  if (download) {
    return (
      <div className={card}>
        <span className="text-xs font-medium text-foreground">Downloading your song</span>
        <JobProgress job={download} />
        <Button size="sm" variant="outline" onClick={() => void cancelJob(download.id)}>
          <X />
          Cancel download
        </Button>
      </div>
    )
  }

  const chooseFile = (
    <Button
      variant={waiting ? 'outline' : 'default'}
      className="w-full"
      onClick={() => setRelinkMediaOpen(true)}
    >
      <FileMusic />
      {waiting ? 'Choose a file instead' : 'Choose song file'}
    </Button>
  )

  if (waiting) {
    return (
      <div className={card}>
        <span className="text-xs font-medium text-foreground">Your song is waiting for AI setup</span>
        <p className="text-[10px] leading-relaxed text-muted-foreground">
          It downloads by itself when the setup is done.
        </p>
        {setup ? (
          <JobProgress job={setup} />
        ) : (
          <Button className="w-full" onClick={() => setEngineSetupOpen(true)}>
            <Sparkles />
            Set up AI
          </Button>
        )}
        {chooseFile}
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-2">
      {chooseFile}
      <form
        className="flex gap-1.5"
        onSubmit={(e) => {
          e.preventDefault()
          setStarting(true)
          void downloadSong(projectId, link)
            .then((ok) => ok && setLink(''))
            .finally(() => setStarting(false))
        }}
      >
        <Input
          value={link}
          onChange={(e) => setLink(e.target.value)}
          placeholder="Or paste a YouTube link"
          aria-label="YouTube link"
        />
        <Button type="submit" variant="secondary" disabled={starting || !link.trim()}>
          {starting ? <Loader2 className="animate-spin" /> : <Download />}
          Download
        </Button>
      </form>
      <VideoQualitySelect />
      <p className="text-[10px] leading-relaxed text-muted-foreground">
        TuneText needs the song to time the lyrics.
      </p>
    </div>
  )
}

export function SyncPanel() {
  const project = useProjectStore((s) => s.activeProject)
  const updateMeta = useProjectStore((s) => s.updateMeta)
  const lineCount = useEditorStore((s) => s.doc?.lines.length ?? 0)
  const locked = useEditorStore((s) => s.locked)
  const engineStatus = useJobsStore((s) => s.engineStatus)
  const jobs = useJobsStore((s) => s.jobs)
  const cancelJob = useJobsStore((s) => s.cancelJob)
  const setAddLyricsOpen = useUiStore((s) => s.setAddLyricsOpen)
  const setEngineSetupOpen = useUiStore((s) => s.setEngineSetupOpen)

  const syncWhenReadyId = useUiStore((s) => s.syncWhenReadyId)
  const setSyncWhenReadyId = useUiStore((s) => s.setSyncWhenReadyId)

  const [starting, setStarting] = useState(false)

  if (!project) {
    return (
      <div className="flex h-full items-center justify-center bg-card text-xs text-muted-foreground">
        Open a project first.
      </div>
    )
  }

  const language = project.meta.language || 'en'
  const languageName = LANGUAGES.find(([code]) => code === language)?.[1] ?? language
  const job = findRunningSync(jobs, project.id)
  const hasSong = Boolean(project.media && !project.media.missing)
  const needsSetup = isTauriRuntime() && getAiStatus(engineStatus, jobs) === 'setup'

  const handleSync = async () => {
    setStarting(true)
    try {
      await startSync()
    } finally {
      setStarting(false)
    }
  }

  // One main button. It always offers the next thing to do.
  const action = job ? (
    <Button variant="outline" className="w-full" onClick={() => void cancelJob(job.id)}>
      <X />
      Cancel sync
    </Button>
  ) : !hasSong ? (
    <SongSource key={project.id} projectId={project.id} />
  ) : lineCount === 0 ? (
    <Button className="w-full" onClick={() => setAddLyricsOpen(true)}>
      <FileUp />
      Add lyrics
    </Button>
  ) : needsSetup ? (
    <Button className="w-full" onClick={() => setEngineSetupOpen(true)}>
      <Sparkles />
      Set up AI
    </Button>
  ) : (
    <Button className="w-full" disabled={starting || locked} onClick={() => void handleSync()}>
      {starting ? <Loader2 className="animate-spin" /> : <AudioLines />}
      Sync with AI
    </Button>
  )

  const hint = job
    ? 'You can listen while this runs. Editing comes back when it ends.'
    : !hasSong
      ? null
      : lineCount === 0
        ? 'Add the words first. Then AI can time them to the song.'
        : needsSetup
          ? 'Syncing uses AI on this computer. You set it up once.'
          : 'Listens to the song and times every word. Undo brings back your old timing.'

  return (
    <ScrollArea className="h-full bg-card">
      <div className="flex flex-col gap-3 p-3">
        {SONG_FIELDS.map((field) => (
          <label key={field.key} className="flex flex-col gap-1">
            <span className="text-[11px] font-medium text-muted-foreground">{field.label}</span>
            <Input
              value={project.meta[field.key]}
              disabled={locked}
              placeholder={field.placeholder}
              onChange={(e) => updateMeta({ [field.key]: e.target.value })}
            />
          </label>
        ))}

        <div className="flex flex-col gap-1">
          <span className="text-[11px] font-medium text-muted-foreground">Language</span>
          <Select
            value={language}
            disabled={locked}
            onValueChange={(val) => {
              if (val) updateMeta({ language: val })
            }}
          >
            <SelectTrigger aria-label="Language">
              <SelectValue>{languageName}</SelectValue>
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

        <QualityPicker disabled={locked} />

        <div className="flex flex-col gap-1.5 pt-1">
          {action}
          {/* Always in view, so it is clear where AI starts. */}
          {!job && (!hasSong || lineCount === 0) && (
            <Button variant="secondary" className="w-full" disabled>
              <AudioLines />
              Sync with AI
            </Button>
          )}
          {syncWhenReadyId === project.id && !job && (
            <p className="text-[10px] leading-relaxed text-foreground">
              Syncing starts by itself when everything is ready.{' '}
              <button
                type="button"
                className="text-playhead underline-offset-2 hover:underline"
                onClick={() => setSyncWhenReadyId(null)}
              >
                Don't start it
              </button>
            </p>
          )}
          {hint && <p className="text-[10px] leading-relaxed text-muted-foreground">{hint}</p>}
        </div>
      </div>
    </ScrollArea>
  )
}
