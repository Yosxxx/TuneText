import { useState } from 'react'
import { toast } from 'sonner'
import { AudioLines, Download, FileMusic, FileUp, Hand, Loader2, Sparkles, X } from 'lucide-react'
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

  const missing = !hasSong || lineCount === 0

  const handleByHand = () => {
    const editor = useEditorStore.getState()
    const line = editor.selectedLineIdx ?? 0
    editor.selectLine(line, editor.selectedWordIdx ?? 0)
    // Leave the panel's buttons, so Space and T reach the song and the lyrics.
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
    toast.info('Press Space to play, then T each time a word starts.', { duration: 8000 })
  }

  // What is still needed first: the song, then the words.
  const firstStep = !hasSong ? (
    <SongSource key={project.id} projectId={project.id} />
  ) : lineCount === 0 ? (
    <Button className="w-full" onClick={() => setAddLyricsOpen(true)}>
      <FileUp />
      Add lyrics
    </Button>
  ) : null

  const hint = job
    ? 'You can listen while this runs. Editing comes back when it ends.'
    : missing
      ? 'Once the song and the words are in, let AI time them or do it by hand.'
      : needsSetup
        ? 'AI runs on this computer and you set it up once. By hand, you press T as each word starts.'
        : 'AI times every word for you. By hand, you press T as each word starts.'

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
          {job ? (
            <Button variant="outline" className="w-full" onClick={() => void cancelJob(job.id)}>
              <X />
              Cancel sync
            </Button>
          ) : (
            <>
              {firstStep}
              {/* Both ways to time lyrics are always in view, even before they can be used. */}
              <div className="grid grid-cols-2 gap-1.5">
                {needsSetup ? (
                  <Button
                    variant={missing ? 'secondary' : 'default'}
                    onClick={() => setEngineSetupOpen(true)}
                  >
                    <Sparkles />
                    Set up AI
                  </Button>
                ) : (
                  <Button
                    variant={missing ? 'secondary' : 'default'}
                    disabled={missing || starting || locked}
                    onClick={() => void handleSync()}
                  >
                    {starting ? <Loader2 className="animate-spin" /> : <AudioLines />}
                    Sync with AI
                  </Button>
                )}
                <Button variant="secondary" disabled={missing || locked} onClick={handleByHand}>
                  <Hand />
                  Time by hand
                </Button>
              </div>
            </>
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
          <p className="text-[10px] leading-relaxed text-muted-foreground">{hint}</p>
        </div>
      </div>
    </ScrollArea>
  )
}
