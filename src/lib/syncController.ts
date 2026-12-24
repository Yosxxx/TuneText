import { toast } from 'sonner'
import { findRunningSetup, getAiStatus } from '@/lib/aiStatus'
import { maxHeightFor, modelForQuality } from '@/lib/format'
import { explainError } from '@/lib/errors'
import { logAction, logError } from '@/lib/logger'
import { usePendingLinks } from '@/lib/pendingLinks'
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

/** The newest AI run of a project, when it stopped with an error. */
export function findLastFailedSync(
  jobs: Record<string, JobInfo>,
  projectId: string,
): JobInfo | null {
  const last = Object.values(jobs)
    .filter((j) => isSyncJob(j) && j.project_id === projectId)
    .at(-1)
  return last?.status === 'error' ? last : null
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
  toast.error(`${prefix}: ${explainError(message, 'ai')}`)
}

/** Track a job the backend just returned, unless a newer update already arrived. */
export function trackJob(job: JobInfo): void {
  const jobs = useJobsStore.getState()
  if (!jobs.jobs[job.id]) jobs.upsertJob(job)
}

export function findRunningDownload(
  jobs: Record<string, JobInfo>,
  projectId: string | null | undefined,
): JobInfo | null {
  if (!projectId) return null
  return (
    Object.values(jobs).find(
      (j) => j.kind === 'download' && j.status === 'running' && j.project_id === projectId,
    ) ?? null
  )
}

export function isSongLink(link: string): boolean {
  return /^https?:\/\/\S+$/i.test(link.trim())
}

function waitForSetup(projectId: string, url: string, offerSetup: boolean): void {
  usePendingLinks.getState().setLink(projectId, url)
  if (!offerSetup || findRunningSetup(useJobsStore.getState().jobs)) {
    toast.info('Your song downloads as soon as the AI setup is done.')
  } else {
    toast.info('Set up AI first. Your song downloads right after.')
    useUiStore.getState().setEngineSetupOpen(true)
  }
}

/**
 * Download a project's song from a link. The AI setup also installs the downloader, so before
 * that is done the link is kept and starts by itself later. Resolves to false for a bad link.
 * `offerSetup: false` keeps the setup window closed.
 */
export async function downloadSong(
  projectId: string,
  link: string,
  { offerSetup = true } = {},
): Promise<boolean> {
  const url = link.trim()
  if (!isSongLink(url)) {
    toast.error('Paste a full link that starts with https://')
    return false
  }
  if (!isTauriRuntime()) {
    toast.info('Downloading works in the TuneText desktop app.')
    return false
  }
  usePendingLinks.getState().setLastTried(projectId, url)
  const { engineStatus, jobs } = useJobsStore.getState()
  if (getAiStatus(engineStatus, jobs) === 'setup' || findRunningSetup(jobs)) {
    waitForSetup(projectId, url, offerSetup)
    return true
  }
  try {
    const quality = useUiStore.getState().videoQuality
    trackJob(await tauriApi.downloadMediaUrl(projectId, url, maxHeightFor(quality)))
    // Kept until the download ends, so closing the app in the middle does not lose the link.
    const running = findRunningDownload(useJobsStore.getState().jobs, projectId)
    usePendingLinks.getState().setLink(projectId, running ? url : null)
    logAction('download', 'start', { projectId, quality })
    return true
  } catch (err) {
    logError('download', 'start:error', err, { projectId })
    if (isSetupError(err instanceof Error ? err.message : String(err))) {
      waitForSetup(projectId, url, offerSetup)
      return true
    }
    usePendingLinks.getState().setLink(projectId, null)
    reportAiError('Could not start the download', err)
    return false
  }
}

/** Projects whose link still has to be downloaded and is not being downloaded now. */
function projectsWithWaitingLink(): string[] {
  const { jobs } = useJobsStore.getState()
  return Object.keys(usePendingLinks.getState().links).filter((id) => !findRunningDownload(jobs, id))
}

/** Start the links that waited for the AI setup, or were cut off when the app closed. */
async function startWaitingDownloads(): Promise<void> {
  const { engineStatus, jobs } = useJobsStore.getState()
  if (getAiStatus(engineStatus, jobs) === 'setup' || findRunningSetup(jobs)) return
  if (projectsWithWaitingLink().length === 0) return
  // After a reload a download may still be running that this window does not know about yet.
  await useJobsStore.getState().refreshJobs()
  for (const projectId of projectsWithWaitingLink()) {
    const url = usePendingLinks.getState().links[projectId]
    if (!url) continue
    // Removed first, so the same link can never start twice.
    usePendingLinks.getState().setLink(projectId, null)
    const project = useProjectStore.getState().projects.find((p) => p.id === projectId)
    if (project?.has_media) usePendingLinks.getState().forget(projectId)
    else await downloadSong(projectId, url)
  }
}

/**
 * Sync the whole song, or only `range` (first and last line index).
 * Lyrics are locked from here until the job ends. Resolves to true once the job is running.
 */
export async function startSync(range?: readonly [number, number]): Promise<boolean> {
  if (!isTauriRuntime()) {
    toast.info('AI timing works in the TuneText desktop app.')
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
    reportAiError('Could not start AI', err)
    return false
  }
}

/** The user wants this project synced now. Asks for whatever is missing, one step at a time. */
export async function syncWhenReady(): Promise<void> {
  const project = useProjectStore.getState().activeProject
  if (!project) return
  useUiStore.getState().setHandTimingId(null)
  useUiStore.getState().setSyncWhenReadyId(project.id)
  await continueWaitingSync({ ask: true })
}

/**
 * Start the sync the user asked for, if nothing is missing any more. `ask` opens the window for
 * the next missing step, so use it only right after something the user did.
 */
export async function continueWaitingSync({ ask = false } = {}): Promise<void> {
  const ui = useUiStore.getState()
  const project = useProjectStore.getState().activeProject
  const editor = useEditorStore.getState()
  if (!project || ui.syncWhenReadyId !== project.id || editor.locked) return
  if (!editor.doc || editor.doc.lines.length === 0) {
    if (ask) ui.setAddLyricsOpen(true)
    return
  }
  const { engineStatus, jobs } = useJobsStore.getState()
  if (findRunningSetup(jobs)) return
  if (getAiStatus(engineStatus, jobs) === 'setup') {
    if (ask) ui.setEngineSetupOpen(true)
    return
  }
  if (!project.media || project.media.missing) {
    const onItsWay =
      findRunningDownload(jobs, project.id) || usePendingLinks.getState().links[project.id]
    if (ask && !onItsWay) ui.setRelinkMediaOpen(true)
    return
  }
  ui.setSyncWhenReadyId(null)
  await startSync()
}

function refreshLock(): void {
  const projectId = useProjectStore.getState().activeProject?.id
  useEditorStore
    .getState()
    .setLocked(Boolean(findRunningSync(useJobsStore.getState().jobs, projectId)))
}

/** Say how a job ended while the user is somewhere else, with the name of the song. */
function reportJobElsewhere(job: JobInfo): void {
  const project = useProjectStore.getState().projects.find((p) => p.id === job.project_id)
  if (!project) return
  const song = `"${project.title || project.name}"`
  const reason = job.error ?? 'Unknown error'
  if (isSyncJob(job)) {
    if (job.status === 'done') toast.success(`AI timed ${song}.`)
    else if (job.status === 'error') toast.error(`AI could not time ${song}: ${reason}`)
  } else if (job.kind === 'download') {
    if (job.status === 'done') toast.success(`The song for ${song} has arrived.`)
    else if (job.status === 'error') toast.error(`The song for ${song} could not be downloaded: ${reason}`)
  }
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
    if (job.status === 'done') {
      await startWaitingDownloads()
      await continueWaitingSync()
    } else {
      useUiStore.getState().setSyncWhenReadyId(null)
    }
    return
  }

  if (job.kind === 'download') {
    // The link stays in the box after a failure, but only the user starts it again.
    if (job.status === 'done') usePendingLinks.getState().forget(job.project_id)
    else usePendingLinks.getState().setLink(job.project_id, null)
  }

  const projectStore = useProjectStore.getState()
  if (projectStore.activeProject?.id !== job.project_id) {
    reportJobElsewhere(job)
    void projectStore.refreshProjects()
    return
  }

  if (isSyncJob(job)) {
    // Stay locked until the new timing is on screen, so no edit can slip in between.
    const applied = job.status === 'done' && (await projectStore.applyJobResult(job.kind as 'sync' | 'resync'))
    refreshLock()
    if (applied) toast.success('AI timed your lyrics. Undo brings back the old times.')
    else if (job.status === 'error') toast.error(`AI could not time the lyrics: ${job.error ?? 'Unknown error'}`)
    else if (job.status === 'cancelled') toast.info('Cancelled. Your lyrics were not changed.')
    return
  }

  if (job.kind === 'download' || job.kind === 'separate') {
    if (job.status === 'done') {
      if (await projectStore.applyJobResult(job.kind)) {
        toast.success(job.kind === 'download' ? 'Song downloaded' : 'Vocals ready')
        await continueWaitingSync()
      }
    } else if (job.status === 'error') {
      toast.error(
        `${job.kind === 'download' ? 'Download' : 'Vocals'} failed: ${job.error ?? 'Unknown error'}`,
      )
    }
    if (job.kind === 'download' && job.status !== 'done') {
      useUiStore.getState().setSyncWhenReadyId(null)
    }
  }
}

/** React to jobs that finish while the app is open, and keep the lyrics lock up to date. */
export function installJobWatcher(): () => void {
  refreshLock()
  const stopJobs = useJobsStore.subscribe((state, prev) => {
    // The first status after the app opens: links may still wait from last time.
    if (state.engineStatus !== prev.engineStatus) void startWaitingDownloads()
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
    if (state.activeProject?.id !== prev.activeProject?.id) {
      refreshLock()
      // Never start a sync by surprise in a project the user left and came back to.
      useUiStore.getState().setSyncWhenReadyId(null)
      useUiStore.getState().setHandTimingId(null)
    }
    const project = state.activeProject
    // The project has its song, or the user chose a file instead: a link must not replace it.
    if (project?.media) usePendingLinks.getState().forget(project.id)
  })
  return () => {
    stopJobs()
    stopProject()
  }
}
