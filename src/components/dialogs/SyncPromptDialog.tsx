import { AudioLines } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { getAiStatus } from '@/lib/aiStatus'
import { syncWhenReady } from '@/lib/syncController'
import { useJobsStore } from '@/store/jobsStore'
import { useUiStore } from '@/store/uiStore'

/** Asked once after a project is created. Closing it is the same as "Not now". */
export function SyncPromptDialog() {
  const open = useUiStore((s) => s.syncPromptOpen)
  const setOpen = useUiStore((s) => s.setSyncPromptOpen)
  const needsSetup = useJobsStore((s) => getAiStatus(s.engineStatus, s.jobs) === 'setup')

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <AudioLines className="size-4 text-playhead" />
            Sync the lyrics right away?
          </DialogTitle>
          <DialogDescription>
            Add the words, and TuneText listens to the song and times every word for you. You can
            also do this later in the Sync panel.
          </DialogDescription>
        </DialogHeader>
        {needsSetup && (
          <p className="text-[11px] leading-relaxed text-muted-foreground">
            The first time, this downloads several gigabytes. TuneText asks before it starts.
          </p>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)}>
            Not now
          </Button>
          <Button
            onClick={() => {
              setOpen(false)
              void syncWhenReady()
            }}
          >
            Sync now
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
