import { useEffect, useMemo, useState } from 'react'
import { CheckCircle2, ChevronDown, Download, X, XCircle } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { findRunningSetup } from '@/lib/aiStatus'
import { logAction } from '@/lib/logger'
import { usePendingLinks } from '@/lib/pendingLinks'
import { downloadSong } from '@/lib/syncController'
import { cn } from '@/lib/utils'
import { useJobsStore } from '@/store/jobsStore'
import { useProjectStore } from '@/store/projectStore'
import { useUiStore } from '@/store/uiStore'
import type { JobInfo } from '@/types/jobs'

/** A finished download needs no action, so its card closes by itself. */
const CLOSE_WHEN_DONE_MS = 8000

function clampProgressPercent(job: JobInfo): number {
  if (job.status === 'done') return 100
  const raw = Number.isFinite(job.progress) ? job.progress : 0
  const pct = raw > 1 ? raw : raw * 100
  return Math.max(0, Math.min(100, Math.round(pct)))
}

export function selectDownloadJob(
  jobs: Record<string, JobInfo>,
  dismissedIds: ReadonlySet<string>,
): JobInfo | null {
  const downloadJobs = Object.values(jobs).filter((j) => j.kind === 'download')

  // Prefer the most recent active 'running' download job
  for (let i = downloadJobs.length - 1; i >= 0; i--) {
    if (downloadJobs[i].status === 'running') {
      return downloadJobs[i]
    }
  }

  // Only the newest one counts: an old failure must not come back after a later download worked.
  const newest = downloadJobs.at(-1)
  if (
    newest &&
    (newest.status === 'done' || newest.status === 'error') &&
    !dismissedIds.has(newest.id)
  ) {
    return newest
  }

  return findRunningSetup(jobs)
}

const RING_RADIUS = 20
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS

/** Progress of a song download or the AI setup. Opens as a card and can shrink to a ring. */
export function DownloadProgressWidget() {
  const jobs = useJobsStore((s) => s.jobs)
  const cancelJob = useJobsStore((s) => s.cancelJob)

  const [dismissedIds, setDismissedIds] = useState<Set<string>>(() => new Set())
  const [shrunkId, setShrunkId] = useState<string | null>(null)

  const job = useMemo(
    () => selectDownloadJob(jobs, dismissedIds),
    [jobs, dismissedIds],
  )

  const projectId = useProjectStore((s) => s.activeProject?.id)
  const stepsVisible = useUiStore((s) => s.view === 'workspace' && s.panels.visible.includes('sync'))
  const shownInSteps =
    job?.kind === 'download' && job.project_id === projectId && stepsVisible ? job.id : null

  const lastLink = usePendingLinks((s) => (job ? s.lastTried[job.project_id] : undefined))
  const doneId = job?.status === 'done' ? job.id : null
  useEffect(() => {
    if (!doneId) return
    const timer = setTimeout(
      () => setDismissedIds((prev) => new Set(prev).add(doneId)),
      CLOSE_WHEN_DONE_MS,
    )
    return () => clearTimeout(timer)
  }, [doneId])

  // The Steps panel already shows this download, with its own Cancel button.
  if (!job || (job.status === 'running' && job.id === shownInSteps)) return null

  const isSetup = job.kind === 'setup'
  const pct = clampProgressPercent(job)
  const isRunning = job.status === 'running'
  const isDone = job.status === 'done'
  const isError = job.status === 'error'
  const strokeDashoffset = RING_CIRCUMFERENCE * (1 - pct / 100)

  const handleExpand = () => {
    logAction('ui.download', 'expandWidget', { jobId: job.id, status: job.status, pct })
    setShrunkId(null)
  }

  const handleCollapse = () => {
    logAction('ui.download', 'collapseWidget', { jobId: job.id })
    setShrunkId(job.id)
  }

  const handleDismiss = () => {
    logAction('ui.download', 'dismissWidget', { jobId: job.id, status: job.status })
    setDismissedIds((prev) => {
      const next = new Set(prev)
      next.add(job.id)
      return next
    })
  }

  const handleCancel = () => {
    logAction('ui.download', 'cancelDownload', { jobId: job.id })
    void cancelJob(job.id)
  }

  if (shrunkId === job.id) {
    return (
      <button
        type="button"
        onClick={handleExpand}
        aria-label={`${isSetup ? 'AI setup' : 'Download'} ${pct}%. Click to show more`}
        title={job.step || `Downloading (${pct}%)`}
        className={cn(
          'fixed right-4 bottom-8 z-40 flex size-12 items-center justify-center rounded-full border border-border bg-card/95 text-foreground shadow-xl backdrop-blur-xs transition-transform hover:scale-105 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
          isError && 'border-status-err/60',
          isDone && 'border-track-word/60',
        )}
      >
        <svg
          viewBox="0 0 48 48"
          className="pointer-events-none absolute inset-0 size-12 -rotate-90"
          aria-hidden="true"
        >
          <circle
            cx="24"
            cy="24"
            r={RING_RADIUS}
            fill="none"
            stroke="currentColor"
            strokeWidth="3"
            className="text-border"
          />
          <circle
            cx="24"
            cy="24"
            r={RING_RADIUS}
            fill="none"
            stroke="currentColor"
            strokeWidth="3"
            strokeLinecap="round"
            strokeDasharray={RING_CIRCUMFERENCE}
            strokeDashoffset={strokeDashoffset}
            className={cn(
              'transition-[stroke-dashoffset] duration-200',
              isError
                ? 'text-status-err'
                : isDone
                  ? 'text-track-word'
                  : 'text-playhead',
            )}
          />
        </svg>
        <span className="font-timecode relative z-10 text-[11px] font-semibold tabular-nums">
          {pct}%
        </span>
      </button>
    )
  }

  return (
    <div
      role="region"
      aria-label={isSetup ? 'AI setup' : 'Song download'}
      className="fixed right-4 bottom-8 z-40 flex w-72 flex-col gap-2.5 rounded-lg border border-border bg-card/95 p-3 text-xs text-card-foreground shadow-2xl backdrop-blur-xs"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          {isDone ? (
            <CheckCircle2 className="size-4 shrink-0 text-track-word" />
          ) : isError ? (
            <XCircle className="size-4 shrink-0 text-status-err" />
          ) : (
            <Download className="size-4 shrink-0 animate-pulse text-playhead" />
          )}
          <div className="min-w-0">
            <div className="truncate text-[11px] font-semibold text-foreground">
              {isDone
                ? 'Song downloaded'
                : isError
                  ? 'Download failed'
                  : isSetup
                    ? 'Setting up AI'
                    : 'Downloading song'}
            </div>
            <div className="truncate text-[11px] text-muted-foreground" title={isError ? undefined : job.step}>
              {isError
                ? 'Your project is unchanged'
                : job.step || (isDone ? 'Added to your project' : 'Preparing download…')}
            </div>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-0.5">
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            onClick={handleCollapse}
            title="Shrink"
            aria-label="Shrink progress"
          >
            <ChevronDown className="size-3.5" />
          </Button>
          {!isRunning && (
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              onClick={handleDismiss}
              title="Close"
              aria-label="Close progress"
            >
              <X className="size-3.5" />
            </Button>
          )}
        </div>
      </div>

      {/* A bar stuck at some percent says nothing once the download has failed. */}
      {!isError && (
        <div className="flex flex-col gap-1">
          <div className="flex items-center justify-between text-[11px]">
            <span className="text-muted-foreground">
              {isRunning ? 'Progress' : isDone ? 'Completed' : 'Error'}
            </span>
            <span className="font-timecode font-semibold text-foreground">{pct}%</span>
          </div>
          <div
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={pct}
            className="h-1.5 w-full overflow-hidden rounded-full bg-surface-recessed"
          >
            <div
              className={cn(
                'h-full rounded-full transition-[width] duration-200',
                isError
                  ? 'bg-status-err'
                  : isDone
                    ? 'bg-track-word'
                    : 'bg-playhead',
              )}
              style={{ width: `${pct}%` }}
            />
          </div>
        </div>
      )}

      {isError && job.error && (
        <p className="text-[11px] leading-snug text-status-err">{job.error}</p>
      )}

      <div className="flex items-center justify-end gap-1.5">
        {isError && lastLink && (
          <Button
            type="button"
            size="xs"
            onClick={() => {
              handleDismiss()
              void downloadSong(job.project_id, lastLink)
            }}
          >
            Try again
          </Button>
        )}
        {isRunning ? (
          <Button type="button" size="xs" variant="outline" onClick={handleCancel}>
            Cancel
          </Button>
        ) : (
          <Button type="button" size="xs" variant="ghost" onClick={handleDismiss}>
            Close
          </Button>
        )}
      </div>
    </div>
  )
}
