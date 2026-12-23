import { useState } from 'react'
import { AudioLines, FileMusic, FileUp, Loader2, Sparkles, X } from 'lucide-react'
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
import { getAiStatus } from '@/lib/aiStatus'
import { LANGUAGES } from '@/lib/format'
import { findRunningSync, startSync } from '@/lib/syncController'
import { isTauriRuntime } from '@/lib/tauri'
import { useEditorStore } from '@/store/editorStore'
import { useJobsStore } from '@/store/jobsStore'
import { useProjectStore } from '@/store/projectStore'
import { useUiStore } from '@/store/uiStore'

const SONG_FIELDS = [
  { key: 'title', label: 'Title', placeholder: 'Song title' },
  { key: 'artist', label: 'Artist', placeholder: 'Artist name' },
  { key: 'album', label: 'Album', placeholder: 'Optional' },
] as const

export function SyncPanel() {
  const project = useProjectStore((s) => s.activeProject)
  const updateMeta = useProjectStore((s) => s.updateMeta)
  const lineCount = useEditorStore((s) => s.doc?.lines.length ?? 0)
  const locked = useEditorStore((s) => s.locked)
  const engineStatus = useJobsStore((s) => s.engineStatus)
  const jobs = useJobsStore((s) => s.jobs)
  const cancelJob = useJobsStore((s) => s.cancelJob)
  const setAddLyricsOpen = useUiStore((s) => s.setAddLyricsOpen)
  const setRelinkMediaOpen = useUiStore((s) => s.setRelinkMediaOpen)
  const setEngineSetupOpen = useUiStore((s) => s.setEngineSetupOpen)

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
    <Button className="w-full" onClick={() => setRelinkMediaOpen(true)}>
      <FileMusic />
      Choose song file
    </Button>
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
      Sync lyrics
    </Button>
  )

  const hint = job
    ? 'You can listen while this runs. Editing comes back when it ends.'
    : !hasSong
      ? 'TuneText needs the song to time the lyrics.'
      : lineCount === 0
        ? 'Add the words first, then sync them to the song.'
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
          <p className="text-[10px] leading-relaxed text-muted-foreground">{hint}</p>
        </div>
      </div>
    </ScrollArea>
  )
}
