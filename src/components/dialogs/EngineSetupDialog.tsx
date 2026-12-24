import { useState } from 'react'
import { CheckCircle2, Loader2, Sparkles } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { findRunningSetup, getAiStatus } from '@/lib/aiStatus'
import { explainError } from '@/lib/errors'
import { logError } from '@/lib/logger'
import { trackJob } from '@/lib/syncController'
import { isTauriRuntime, tauriApi } from '@/lib/tauri'
import { useJobsStore } from '@/store/jobsStore'
import { useUiStore } from '@/store/uiStore'

export interface EngineSetupDialogProps {
  open?: boolean
  onOpenChange?: (open: boolean) => void
}

export function EngineSetupDialog({ open: openProp, onOpenChange }: EngineSetupDialogProps = {}) {
  const storeOpen = useUiStore((s) => s.engineSetupOpen)
  const setStoreOpen = useUiStore((s) => s.setEngineSetupOpen)
  const open = openProp ?? storeOpen
  const setOpen = onOpenChange ?? setStoreOpen

  const engineStatus = useJobsStore((s) => s.engineStatus)
  const jobs = useJobsStore((s) => s.jobs)
  const cancelJob = useJobsStore((s) => s.cancelJob)
  const [starting, setStarting] = useState(false)

  const job = findRunningSetup(jobs)
  const status = getAiStatus(engineStatus, jobs)
  const pct = job ? Math.max(0, Math.min(100, Math.round(job.progress * 100))) : 0

  const handleSetup = async () => {
    if (!isTauriRuntime()) {
      toast.info('AI setup works in the TuneText desktop app.')
      return
    }
    setStarting(true)
    try {
      trackJob(await tauriApi.setupManagedEngine())
    } catch (err) {
      logError('engine', 'setup:error', err)
      toast.error(explainError(err, 'setup'))
    } finally {
      setStarting(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Sparkles className="size-4 text-playhead" />
            {job ? 'Setting up AI' : status === 'setup' ? 'Set up AI' : 'AI is ready'}
          </DialogTitle>
          <DialogDescription>
            {job
              ? 'You can close this window and keep working. We tell you when it is done.'
              : status === 'setup'
                ? 'AI times your lyrics and downloads songs from links. It runs on this computer, so your songs stay with you. You set it up once.'
                : 'AI can time your lyrics now.'}
          </DialogDescription>
        </DialogHeader>

        {job ? (
          <div className="flex min-w-0 flex-col gap-1.5 rounded-md border border-border bg-surface-recessed p-3">
            <div className="flex min-w-0 items-center justify-between gap-2 text-[11px]">
              <span className="truncate font-medium text-foreground">{job.step}</span>
              <span className="font-timecode shrink-0 text-muted-foreground">{pct}%</span>
            </div>
            <div
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={pct}
              className="h-1.5 w-full overflow-hidden rounded-full bg-background/80"
            >
              <div
                className="h-full rounded-full bg-playhead transition-[width]"
                style={{ width: `${pct}%` }}
              />
            </div>
          </div>
        ) : status === 'setup' ? (
          <p className="rounded-md border border-border bg-surface-recessed p-3 text-[11px] leading-relaxed text-muted-foreground">
            This downloads about 3 GB and needs 5 GB of disk space. It often takes 10 to 30 minutes.
            The first use of each quality downloads up to 3 GB more.
          </p>
        ) : (
          <p className="flex items-center gap-2 rounded-md border border-border bg-surface-recessed p-3 text-[11px] text-muted-foreground">
            <CheckCircle2 className="size-3.5 shrink-0 text-track-word" />
            If AI stops working, run the setup again.
          </p>
        )}

        <DialogFooter>
          {job ? (
            <>
              <Button variant="outline" onClick={() => void cancelJob(job.id)}>
                Cancel setup
              </Button>
              <Button onClick={() => setOpen(false)}>Keep working</Button>
            </>
          ) : (
            <>
              <Button variant="outline" onClick={() => setOpen(false)}>
                Close
              </Button>
              <Button
                variant={status === 'setup' ? 'default' : 'secondary'}
                disabled={starting || status === 'working'}
                onClick={() => void handleSetup()}
              >
                {starting && <Loader2 className="animate-spin" />}
                {status === 'setup' ? 'Set up AI' : 'Set up again'}
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
