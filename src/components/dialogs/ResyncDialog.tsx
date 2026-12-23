import { useState } from 'react'
import { Loader2, RefreshCw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { QualityPicker } from '@/components/workspace/QualityPicker'
import { startSync } from '@/lib/syncController'
import { useEditorStore } from '@/store/editorStore'
import { useUiStore } from '@/store/uiStore'

export function ResyncDialog() {
  const open = useUiStore((s) => s.resyncOpen)
  const setOpen = useUiStore((s) => s.setResyncOpen)
  const range = useUiStore((s) => s.resyncRange)
  const lines = useEditorStore((s) => s.doc?.lines ?? null)
  const [starting, setStarting] = useState(false)

  const first = range ? Math.min(range[0], range[1]) : 0
  const last = range ? Math.max(range[0], range[1]) : 0
  const chosen = range && lines ? lines.slice(first, last + 1) : []

  const handleStart = async () => {
    if (!range) return
    setStarting(true)
    try {
      // Progress and Cancel move to the bar above the workspace, so playback stays usable.
      if (await startSync(range)) setOpen(false)
    } finally {
      setStarting(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <RefreshCw className="size-4 text-playhead" />
            {first === last ? 'Time this line again' : 'Time these lines again'}
          </DialogTitle>
          <DialogDescription>
            Times only the lines below. The rest of the song stays as it is.
          </DialogDescription>
        </DialogHeader>

        <div className="max-h-40 overflow-y-auto rounded-md border border-border bg-surface-recessed px-2.5 py-2 text-[11px]">
          {chosen.map((line, i) => (
            <div key={first + i} className="flex min-w-0 items-baseline gap-2 py-0.5">
              <span className="font-timecode w-5 shrink-0 text-right text-[10px] text-muted-foreground">
                {first + i + 1}
              </span>
              <span className="truncate text-foreground/90">{line.text}</span>
            </div>
          ))}
        </div>

        <QualityPicker disabled={starting} />

        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)}>
            Cancel
          </Button>
          <Button disabled={starting || chosen.length === 0} onClick={() => void handleStart()}>
            {starting ? <Loader2 className="animate-spin" /> : <RefreshCw />}
            Let AI do it
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
