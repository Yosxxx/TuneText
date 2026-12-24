import { useEffect, useRef, useState } from 'react'
import {
  Check,
  ClipboardType,
  Download,
  FileMusic,
  FileText,
  Hand,
  Loader2,
  Search,
  Sparkles,
  X,
  type LucideIcon,
} from 'lucide-react'
import { Button, buttonVariants } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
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
import { EXPORT_ITEMS, requestExport } from '@/lib/exportLyrics'
import { LANGUAGES, SYNC_QUALITIES } from '@/lib/format'
import { beginTimingByHand, finishTimingByHand } from '@/lib/handTiming'
import { usePendingLinks } from '@/lib/pendingLinks'
import {
  countLines,
  countTimedWords,
  getSteps,
  wordNumber,
  type StepId,
} from '@/lib/steps'
import {
  downloadSong,
  findLastFailedSync,
  findRunningDownload,
  findRunningSync,
  syncWhenReady,
} from '@/lib/syncController'
import { isTauriRuntime } from '@/lib/tauri'
import { cn } from '@/lib/utils'
import { useEditorStore } from '@/store/editorStore'
import { useJobsStore } from '@/store/jobsStore'
import { useProjectStore } from '@/store/projectStore'
import { useUiStore } from '@/store/uiStore'
import type { JobInfo } from '@/types/jobs'
import type { Project } from '@/types/project'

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
  // After a failed download the link is still here, ready to try again.
  const lastTried = usePendingLinks((s) => s.lastTried[projectId] ?? '')
  const [typed, setTyped] = useState<string | null>(null)
  const link = typed ?? lastTried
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
        <span className="text-xs font-medium text-foreground">Links need the AI setup</span>
        <p className="text-[11px] leading-relaxed text-muted-foreground">
          You do this once. Your song downloads by itself when it is done.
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
            .then((ok) => ok && setTyped(null))
            .finally(() => setStarting(false))
        }}
      >
        <Input
          value={link}
          onChange={(e) => setTyped(e.target.value)}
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

const NOTE = 'text-[11px] leading-relaxed text-muted-foreground'

const DOUBLE_CLICK_MS = 400

function Choice({
  icon: Icon,
  title,
  hint,
  main = false,
  onClick,
}: {
  icon: LucideIcon
  title: string
  hint: string
  main?: boolean
  onClick: () => void
}) {
  const shownAt = useRef(0)
  useEffect(() => {
    shownAt.current = performance.now()
  }, [])
  return (
    <button
      type="button"
      onClick={() => {
        // The second half of a double-click on what was here before must not choose anything.
        if (performance.now() - shownAt.current > DOUBLE_CLICK_MS) onClick()
      }}
      className={cn(
        'flex w-full items-center gap-2.5 rounded-md border px-2.5 py-2 text-left transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring',
        main
          ? 'border-primary bg-primary/20 hover:bg-primary/30'
          : 'border-border bg-surface-recessed hover:bg-accent/60',
      )}
    >
      <Icon className="size-4 shrink-0 text-playhead" />
      <span className="flex min-w-0 flex-col">
        <span className="text-xs font-medium text-foreground">{title}</span>
        <span className={NOTE}>{hint}</span>
      </span>
    </button>
  )
}

function Step({
  number,
  title,
  done,
  open,
  onToggle,
  children,
}: {
  number: number
  title: string
  done: boolean
  open: boolean
  onToggle: () => void
  children: React.ReactNode
}) {
  return (
    <section>
      <button
        type="button"
        aria-expanded={open}
        onClick={onToggle}
        className="flex w-full items-center gap-2 rounded-md px-1 py-1.5 text-left outline-none hover:bg-accent/40 focus-visible:ring-2 focus-visible:ring-ring"
      >
        <span
          className={cn(
            'flex size-5 shrink-0 items-center justify-center rounded-full border text-[11px] font-semibold',
            done
              ? 'border-track-word/40 bg-track-word/15 text-track-word'
              : open
                ? 'border-primary bg-primary text-primary-foreground'
                : 'border-border text-muted-foreground',
          )}
        >
          {done ? <Check className="size-3" aria-label="Done" /> : number}
        </span>
        <span
          className={cn(
            'min-w-0 truncate text-xs',
            open ? 'font-semibold text-foreground' : 'text-muted-foreground',
          )}
        >
          {title}
        </span>
      </button>
      {open && <div className="flex flex-col gap-2 pt-1 pb-3 pl-8">{children}</div>}
    </section>
  )
}

function SongDetails({ project }: { project: Project }) {
  const updateMeta = useProjectStore((s) => s.updateMeta)
  const locked = useEditorStore((s) => s.locked)
  const setRelinkMediaOpen = useUiStore((s) => s.setRelinkMediaOpen)
  return (
    <>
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
      <Button variant="outline" disabled={locked} onClick={() => setRelinkMediaOpen(true)}>
        <FileMusic />
        Choose another song file
      </Button>
    </>
  )
}

function LyricsChoices({ replacing }: { replacing: boolean }) {
  const openAddLyrics = useUiStore((s) => s.openAddLyrics)
  return (
    <>
      <Choice
        main={!replacing}
        icon={Search}
        title="Find them online"
        hint="Searches LRCLIB for this song"
        onClick={() => openAddLyrics('search')}
      />
      <Choice
        icon={ClipboardType}
        title="Paste or type them"
        hint="One line per row"
        onClick={() => openAddLyrics('paste')}
      />
      <Choice
        icon={FileText}
        title="Open a file"
        hint=".txt, .lrc or .yaml"
        onClick={() => openAddLyrics('file')}
      />
      {replacing && <p className={NOTE}>This replaces the lyrics you have. Undo brings them back.</p>}
    </>
  )
}

/** Language and quality only matter to AI, so they stay one short line until they are needed. */
function AiOptions({ language }: { language: string }) {
  const updateMeta = useProjectStore((s) => s.updateMeta)
  const quality = useUiStore((s) => s.syncQuality)
  const [open, setOpen] = useState(false)
  const languageName = LANGUAGES.find(([code]) => code === language)?.[1] ?? language
  const qualityName = SYNC_QUALITIES.find((q) => q.id === quality)?.label ?? ''

  if (!open) {
    return (
      <p className={NOTE}>
        Sung in {languageName}. Quality: {qualityName}.{' '}
        <button
          type="button"
          className="text-playhead underline-offset-2 hover:underline"
          onClick={() => setOpen(true)}
        >
          Change
        </button>
      </p>
    )
  }
  return (
    <div className="flex flex-col gap-2 rounded-md border border-border p-2.5">
      <div className="flex flex-col gap-1">
        <span className="text-[11px] font-medium text-muted-foreground">Sung in</span>
        <Select
          value={language}
          onValueChange={(val) => {
            if (val) updateMeta({ language: val })
          }}
        >
          <SelectTrigger aria-label="Language of the song">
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
      <QualityPicker />
    </div>
  )
}

function TimingStep({
  project,
  hasLyrics,
  songReady,
  again,
}: {
  project: Project
  hasLyrics: boolean
  songReady: boolean
  again: boolean
}) {
  const jobs = useJobsStore((s) => s.jobs)
  const engineStatus = useJobsStore((s) => s.engineStatus)
  const cancelJob = useJobsStore((s) => s.cancelJob)
  const doc = useEditorStore((s) => s.doc)
  const waiting = useUiStore((s) => s.syncWhenReadyId === project.id)
  const setSyncWhenReadyId = useUiStore((s) => s.setSyncWhenReadyId)
  const byHand = useUiStore((s) => s.handTimingId === project.id)
  const selectedLineIdx = useEditorStore((s) => s.selectedLineIdx)
  const selectedWordIdx = useEditorStore((s) => s.selectedWordIdx)
  const songWaits = usePendingLinks((s) => Boolean(s.links[project.id]))
  const setEngineSetupOpen = useUiStore((s) => s.setEngineSetupOpen)

  const job = findRunningSync(jobs, project.id)
  if (job) {
    return (
      <>
        <JobProgress job={job} />
        <p className={NOTE}>You can listen meanwhile. Editing comes back when it ends.</p>
        <Button variant="outline" onClick={() => void cancelJob(job.id)}>
          <X />
          Cancel
        </Button>
      </>
    )
  }

  const { timed, total } = countTimedWords(doc)

  if (byHand) {
    const word =
      doc && selectedLineIdx !== null ? wordNumber(doc, selectedLineIdx, selectedWordIdx ?? 0) : 1
    return (
      <>
        <ol className="flex list-decimal flex-col gap-1 pl-4 text-xs leading-relaxed text-foreground">
          <li>Press Space to play the song.</li>
          <li>Press T each time a word starts.</li>
        </ol>
        <p className="text-xs font-medium text-playhead">
          Next: word {Math.min(word, total)} of {total}
        </p>
        <p className={NOTE}>
          Hold T for as long as a long word is sung. Wrong tap? Ctrl+Z takes it back and rewinds the
          song a little.
        </p>
        <Button onClick={finishTimingByHand}>
          <Check />
          I&apos;m done
        </Button>
      </>
    )
  }

  if (!hasLyrics) return <p className={NOTE}>Add the lyrics first. Then AI or you can time them.</p>
  if (!songReady) return <p className={NOTE}>Add the song first. Then AI or you can time the lyrics.</p>

  const needsSetup = isTauriRuntime() && getAiStatus(engineStatus, jobs) === 'setup'

  if (waiting) {
    const setup = findRunningSetup(jobs)
    const songMissing = songWaits || Boolean(findRunningDownload(jobs, project.id))
    return (
      <>
        <p className="text-xs leading-relaxed text-foreground">
          {setup
            ? 'AI is being set up. It starts on your lyrics by itself after that.'
            : needsSetup
              ? 'AI has to be set up first. Then it starts on your lyrics by itself.'
              : songMissing
                ? 'AI starts by itself when your song has arrived.'
                : 'AI starts by itself as soon as everything is ready.'}
        </p>
        {setup && <JobProgress job={setup} />}
        {needsSetup && !setup && (
          <Button onClick={() => setEngineSetupOpen(true)}>
            <Sparkles />
            Set up AI
          </Button>
        )}
        <Button variant="outline" onClick={() => setSyncWhenReadyId(null)}>
          Choose again
        </Button>
      </>
    )
  }

  const failed = findLastFailedSync(jobs, project.id)
  const started = timed > 0 && !again
  const letAi = (
    <>
      <Choice
        main={!started}
        icon={Sparkles}
        title="Let AI do it"
        hint={
          needsSetup
            ? 'Needs a one-time download first. You are asked before it starts.'
            : started
              ? 'Times the whole song again'
              : 'Listens to the song and times every word'
        }
        onClick={() => void syncWhenReady()}
      />
      <AiOptions language={project.meta.language || 'en'} />
    </>
  )
  const byMyself = (
    <Choice
      main={started}
      icon={Hand}
      title={started ? 'Go on myself' : 'Do it myself'}
      hint={started ? 'From the first word without a time' : 'Press T as each word starts'}
      onClick={beginTimingByHand}
    />
  )
  return (
    <>
      {failed && (
        <p role="alert" className="text-[11px] leading-relaxed text-status-err">
          AI stopped last time: {failed.error ?? 'unknown reason'}
        </p>
      )}
      {started && (
        <p className="text-xs font-medium text-foreground">
          {timed} of {total} words have times.
        </p>
      )}
      {started ? byMyself : letAi}
      {started ? letAi : byMyself}
      {(again || started) && (
        <p className={NOTE}>
          {again ? 'This replaces' : 'AI replaces'} the times you have. Undo brings them back.
        </p>
      )}
    </>
  )
}

function Finished({ onTimeAgain }: { onTimeAgain: () => void }) {
  return (
    <div className="flex flex-col gap-2 border-t border-border px-1 pt-3">
      <span className="text-xs font-semibold text-foreground">Play it and check</span>
      <p className={NOTE}>
        Click a word that is off, and the Edit panel opens with the tools to fix it. You can also
        drag words on the timeline. Then export.
      </p>
      <DropdownMenu>
        <DropdownMenuTrigger className={cn(buttonVariants(), 'w-full')}>
          <Download />
          Export
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="min-w-64 w-max">
          {EXPORT_ITEMS.map((item) => (
            <DropdownMenuItem key={item.format} onClick={() => void requestExport(item.format)}>
              <span className="flex flex-col">
                <span>{item.label}</span>
                <span className="text-[11px] text-muted-foreground">{item.hint}</span>
              </span>
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
      <Button variant="ghost" onClick={onTimeAgain}>
        Time the whole song again
      </Button>
    </div>
  )
}

/** Three steps from song to timed lyrics. It only guides: every other panel works as before. */
export function StepsPanel() {
  const project = useProjectStore((s) => s.activeProject)
  if (!project) {
    return (
      <div className="flex h-full items-center justify-center bg-card text-xs text-muted-foreground">
        Open a project first.
      </div>
    )
  }
  return <Steps key={project.id} project={project} />
}

function Steps({ project }: { project: Project }) {
  const engineStatus = useJobsStore((s) => s.engineStatus)
  const doc = useEditorStore((s) => s.doc)
  const jobs = useJobsStore((s) => s.jobs)
  const waitingLink = usePendingLinks((s) => Boolean(s.links[project.id]))
  const byHand = useUiStore((s) => s.handTimingId === project.id)
  /** A step the user opened. 'none' means they closed the current one. */
  const [chosen, setChosen] = useState<StepId | 'none' | null>(null)

  const hasSong = Boolean(project.media && !project.media.missing)
  const songOnItsWay = Boolean(findRunningDownload(jobs, project.id)) || waitingLink
  const job = findRunningSync(jobs, project.id)
  const { done, current } = getSteps({ hasSong, songOnItsWay, doc, synced: project.synced })
  const lineCount = countLines(doc)
  const linkNeedsSetup = isTauriRuntime() && waitingLink && getAiStatus(engineStatus, jobs) === 'setup'

  // Something was finished or undone: go on with the step that needs attention now.
  useEffect(() => setChosen(null), [current])

  const open = job || byHand ? 'timing' : (chosen ?? current)
  const toggle = (id: StepId) => setChosen(open === id ? 'none' : id)

  return (
    <ScrollArea className="h-full bg-card">
      <div className="flex flex-col gap-1 p-3">
        <Step
          number={1}
          title={
            hasSong
              ? 'Song added'
              : linkNeedsSetup
                ? 'Set up AI to get your song'
                : songOnItsWay
                  ? 'Your song is on its way'
                  : 'Add the song'
          }
          done={done.song}
          open={open === 'song' || (!hasSong && songOnItsWay)}
          onToggle={() => toggle('song')}
        >
          {hasSong ? <SongDetails project={project} /> : <SongSource projectId={project.id} />}
        </Step>
        <Step
          number={2}
          title={
            done.lyrics
              ? `Lyrics added, ${lineCount} ${lineCount === 1 ? 'line' : 'lines'}`
              : 'Add the lyrics'
          }
          done={done.lyrics}
          open={open === 'lyrics'}
          onToggle={() => toggle('lyrics')}
        >
          <LyricsChoices replacing={done.lyrics} />
        </Step>
        <Step
          number={3}
          title={
            job
              ? 'AI is timing the lyrics'
              : byHand
                ? 'Time the lyrics yourself'
                : done.timing
                  ? 'Lyrics timed'
                  : open === 'timing'
                    ? 'Who times the lyrics?'
                    : 'Time the lyrics'
          }
          done={done.timing && !job && !byHand}
          open={open === 'timing'}
          onToggle={() => toggle('timing')}
        >
          <TimingStep
            project={project}
            hasLyrics={done.lyrics}
            songReady={hasSong || songOnItsWay}
            again={done.timing}
          />
        </Step>
        {current === null && !job && !byHand && (
          <Finished onTimeAgain={() => setChosen('timing')} />
        )}
      </div>
    </ScrollArea>
  )
}
