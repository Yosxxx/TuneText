import { useState } from 'react'
import { AlertTriangle, Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { leaveProject, leaveWithoutSaving } from '@/lib/leaveProject'
import { useProjectStore } from '@/store/projectStore'
import { useUiStore } from '@/store/uiStore'

/** Shown when the user leaves a project and the last changes could not be saved. */
export function UnsavedChangesDialog() {
  const target = useUiStore((s) => s.leaveBlocked)
  const setLeaveBlocked = useUiStore((s) => s.setLeaveBlocked)
  const saveError = useProjectStore((s) => s.saveError)
  const [trying, setTrying] = useState(false)

  const tryAgain = async () => {
    if (!target) return
    setTrying(true)
    await leaveProject(target).finally(() => setTrying(false))
  }

  return (
    <Dialog
      open={target !== null}
      onOpenChange={(open) => !open && setLeaveBlocked(null)}
      disablePointerDismissal
    >
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <AlertTriangle className="size-4 text-status-warn" />
            Your last changes are not saved
          </DialogTitle>
          <DialogDescription>
            TuneText could not save this project, so it is still open. Check that your disk is not
            full, then try again.
          </DialogDescription>
        </DialogHeader>
        {saveError && (
          <p className="rounded-md border border-border bg-surface-recessed px-3 py-2 text-[11px] break-words text-muted-foreground">
            {saveError}
          </p>
        )}
        <DialogFooter>
          <Button variant="ghost" disabled={trying} onClick={() => setLeaveBlocked(null)}>
            Keep editing
          </Button>
          <Button
            variant="outline"
            disabled={trying}
            onClick={() => target && void leaveWithoutSaving(target)}
          >
            {target === 'exit' ? 'Close without saving' : 'Leave without saving'}
          </Button>
          <Button disabled={trying} onClick={() => void tryAgain()}>
            {trying && <Loader2 className="animate-spin" />}
            Try again
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
