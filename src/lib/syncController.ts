import { toast } from 'sonner'
import { modelForQuality } from '@/lib/format'
import { logAction, logError } from '@/lib/logger'
import { isTauriRuntime, tauriApi } from '@/lib/tauri'
import { useEditorStore } from '@/store/editorStore'
import { useJobsStore } from '@/store/jobsStore'
import { useProjectStore } from '@/store/projectStore'
import { useUiStore } from '@/store/uiStore'
import type { JobInfo } from '@/types/jobs'

/** Whole seconds of singing on each side of the chosen lines that a line sync may listen to. */
const RANGE_PAD_MS = 2000

export function isSyncJob(job: JobInfo): boolean {
  return job.kind === 'sync' || job.kind === 'resync'
}

export function findRunningSync(
  jobs: Record<string, JobInfo>,
  projectId: string | null | undefined,
): JobInfo | null {
  if (!projectId) return null
  return (
    Object.values(jobs).find(
      (j) => isSyncJob(j) && j.status === 'running' && j.project_id === projectId,
    ) ?? null
  )
}

function isSetupError(message: string): boolean {
  return message.includes("AI isn't set up yet")
}

/** Show the error, and open the AI setup window when that is what is missing. */
export function reportAiError(prefix: string, err: unknown): void {
  const message = err instanceof Error ? err.message : String(err)
  if (isSetupError(message)) {
    toast.info('Set up AI first. You only do this once.')
    useUiStore.getState().setEngineSetupOpen(true)
    return
  }
  toast.error(`${prefix}: ${message}`)
}

/** Track a job the backend just returned, unless a newer update already arrived. */
export function trackJob(job: JobInfo): void {
  const jobs = useJobsStore.getState()
  if (!jobs.jobs[job.id]) jobs.upsertJob(job)
}

/**
 * Sync the whole song, or only `range` (first and last line index).
 * Lyrics are locked from here until the job ends. Resolves to true once the job is running.
 */
export async function startSync(range?: readonly [number, number]): Promise<boolean> {
  if (!isTauriRuntime()) {
    toast.info('Syncing works in the TuneText desktop app.')
    return false
  }
  const project = useProjectStore.getState().activeProject
  const editor = useEditorStore.getState()
  if (!project || editor.locked) return false
  if (!project.media || project.media.missing) {
    toast.error('Choose the song file first (File > Choose song file).')
    return false
  }
  if (!editor.doc || editor.doc.lines.length === 0) {
    toast.info('Add lyrics first.')
    useUiStore.getState().setAddLyricsOpen(true)
    return false
  }

  const quality = useUiStore.getState().syncQuality
  logAction('sync', 'start', { projectId: project.id, quality, range: range ?? null })
  editor.setLocked(true)
  try {
    if (useEditorStore.getState().dirty) {
      await useProjectStore.getState().saveActiveProject('before-action')
      // The save already told the user what went wrong. Never sync an older copy.
      if (useEditorStore.getState().dirty) {
        refreshLock()
        return false
      }
    }
    const shared = {
      projectId: project.id,
      model: modelForQuality(quality),
      language: project.meta.language || 'en',
      device: 'auto',
    }
    const job = range
      ? await tauriApi.runResyncRange({
          ...shared,
          firstLine: Math.min(range[0], range[1]),
          lastLine: Math.max(range[0], range[1]),
          padMs: RANGE_PAD_MS,
        })
      : await tauriApi.runAutoSync(shared)
    trackJob(job)
    refreshLock()
    return true
  } catch (err) {
    logError('sync', 'start:error', err, { projectId: project.id })
    refreshLock()
    reportAiError('Could not start syncing', err)
    return false
  }
}

function refreshLock(): void {
  const projectId = useProjectStore.getState().activeProject?.id
  useEditorStore
    .getState()
    .setLocked(Boolean(findRunningSync(useJobsStore.getState().jobs, projectId)))
}

async function handleJobEnd(job: JobInfo): Promise<void> {
  if (job.kind === 'setup') {
    if (job.status === 'done') toast.success('AI is ready')
    else if (job.status === 'error') toast.error(`AI setup failed: ${job.error ?? 'Unknown error'}`)
    try {
      useJobsStore.getState().setEngineStatus(await tauriApi.getEngineStatus())
    } catch (err) {
      logError('jobs', 'refreshEngineStatus:error', err)
    }
    return
  }

  const projectStore = useProjectStore.getState()
  if (projectStore.activeProject?.id !== job.project_id) {
    void projectStore.refreshProjects()
    return
  }

  if (isSyncJob(job)) {
    // Stay locked until the new timing is on screen, so no edit can slip in between.
    const applied = job.status === 'done' && (await projectStore.applyJobResult(job.kind as 'sync' | 'resync'))
    refreshLock()
    if (applied) toast.success('Lyrics synced. Undo brings back the old timing.')
    else if (job.status === 'error') toast.error(`Sync failed: ${job.error ?? 'Unknown error'}`)
    else if (job.status === 'cancelled') toast.info('Sync cancelled. Your lyrics were not changed.')
    return
  }

  if (job.kind === 'download' || job.kind === 'separate') {
    if (job.status === 'done') {
      if (await projectStore.applyJobResult(job.kind)) {
        toast.success(job.kind === 'download' ? 'Song downloaded' : 'Vocals ready')
      }
    } else if (job.status === 'error') {
      toast.error(
        `${job.kind === 'download' ? 'Download' : 'Vocals'} failed: ${job.error ?? 'Unknown error'}`,
      )
    }
  }
}

/** React to jobs that finish while the app is open, and keep the lyrics lock up to date. */
export function installJobWatcher(): () => void {
  refreshLock()
  const stopJobs = useJobsStore.subscribe((state, prev) => {
    if (state.jobs === prev.jobs) return
    for (const job of Object.values(state.jobs)) {
      const before = prev.jobs[job.id]
      if (job.status !== 'running' && before?.status === 'running') {
        void handleJobEnd(job)
      } else if (job.status === 'running' && !before) {
        refreshLock()
      }
    }
  })
  const stopProject = useProjectStore.subscribe((state, prev) => {
    if (state.activeProject?.id !== prev.activeProject?.id) refreshLock()
  })
  return () => {
    stopJobs()
    stopProject()
  }
}
