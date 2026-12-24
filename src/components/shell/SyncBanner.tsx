import { Loader2, Lock } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { findRunningSync } from '@/lib/syncController'
import { useJobsStore } from '@/store/jobsStore'
import { useProjectStore } from '@/store/projectStore'

/** Shown across the workspace while a sync runs, so it is clear why editing is off. */
export function SyncBanner() {
  const projectId = useProjectStore((s) => s.activeProject?.id)
  const job = useJobsStore((s) => findRunningSync(s.jobs, projectId))
  const cancelJob = useJobsStore((s) => s.cancelJob)
  if (!job) return null

  const pct = Math.max(0, Math.min(100, Math.round(job.progress * 100)))
  return (
    <div
      role="status"
      className="relative flex h-8 shrink-0 items-center gap-2 border-b border-border bg-playhead/10 px-3 text-[11px]"
    >
      <Loader2 className="size-3.5 shrink-0 animate-spin text-playhead" />
      <span className="truncate font-medium text-foreground">{job.step}</span>
      <span className="font-timecode text-playhead">{pct}%</span>
      <span className="hidden items-center gap-1 text-muted-foreground sm:inline-flex">
        <Lock className="size-3" />
        Lyrics are locked until this ends. You can still play the song.
      </span>
      <span className="flex-1" />
      <Button size="xs" variant="outline" onClick={() => void cancelJob(job.id)}>
        Cancel
      </Button>
      <div
        className="absolute bottom-0 left-0 h-0.5 bg-playhead transition-[width]"
        style={{ width: `${pct}%` }}
      />
    </div>
  )
}
