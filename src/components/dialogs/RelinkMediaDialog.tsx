import { useEffect, useState } from 'react'
import { open as openDialog } from '@tauri-apps/plugin-dialog'
import { AlertTriangle, FolderOpen, Link2, Loader2 } from 'lucide-react'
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
import { Input } from '@/components/ui/input'
import { isTauriRuntime } from '@/lib/tauri'
import { cn } from '@/lib/utils'
import { continueWaitingSync } from '@/lib/syncController'
import { useProjectStore } from '@/store/projectStore'
import { useUiStore } from '@/store/uiStore'

export function RelinkMediaDialog() {
  const open = useUiStore((s) => s.relinkMediaOpen)
  const setOpen = useUiStore((s) => s.setRelinkMediaOpen)
  const activeProject = useProjectStore((s) => s.activeProject)
  const relinkMedia = useProjectStore((s) => s.relinkMedia)

  const originalPath = activeProject?.media?.path ?? ''
  const missing = Boolean(activeProject?.media?.missing)
  const [newPath, setNewPath] = useState('')
  const [submitting, setSubmitting] = useState(false)

  useEffect(() => {
    if (open) {
      setNewPath(originalPath)
    }
  }, [open, originalPath])

  const handleBrowse = async () => {
    if (!isTauriRuntime()) {
      toast.info('Choosing files works in the TuneText desktop app.')
      return
    }
    try {
      const selected = await openDialog({
        multiple: false,
        title: 'Choose the song or video',
        filters: [
          {
            name: 'Audio & Video Media',
            extensions: ['mp3', 'flac', 'wav', 'm4a', 'ogg', 'mp4', 'mkv', 'webm', 'mov'],
          },
        ],
      })
      if (!selected || Array.isArray(selected)) return
      setNewPath(selected)
    } catch (err) {
      toast.error(`Could not open the file picker: ${String(err)}`)
    }
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    const trimmed = newPath.trim()
    if (!trimmed) {
      toast.error('Choose a file first.')
      return
    }
    if (!isTauriRuntime()) {
      toast.info('Choosing files works in the TuneText desktop app.')
      setOpen(false)
      return
    }
    setSubmitting(true)
    try {
      await relinkMedia(trimmed)
      void continueWaitingSync({ ask: true })
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            {missing ? (
              <AlertTriangle className="size-4 text-status-warn" />
            ) : (
              <Link2 className="size-4 text-playhead" />
            )}
            {missing ? 'Song file not found' : 'Choose song file'}
          </DialogTitle>
          <DialogDescription>
            {missing
              ? 'It may have been moved or renamed. Show TuneText where it is now.'
              : 'Pick the song or video for this project.'}
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="flex flex-col gap-3.5">
          <div className="flex flex-col gap-1 rounded-md border border-border bg-surface-recessed p-3">
            <span className="text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">
              {missing ? 'It used to be here' : 'Current file'}
            </span>
            <div className={cn('font-timecode break-all text-[11px]', missing && 'text-status-warn')}>
              {originalPath || 'None'}
            </div>
          </div>

          <div className="flex flex-col gap-1.5">
            <label htmlFor="relink-media-path" className="text-[11px] font-medium text-muted-foreground">
              New file
            </label>
            <div className="flex items-center gap-2">
              <Input
                id="relink-media-path"
                value={newPath}
                onChange={(e) => setNewPath(e.target.value)}
                placeholder="No file chosen"
                className="font-timecode flex-1 text-[11px]"
              />
              <Button type="button" variant="secondary" onClick={() => void handleBrowse()}>
                <FolderOpen />
                Browse…
              </Button>
            </div>
          </div>

          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={submitting || !newPath.trim()}>
              {submitting ? <Loader2 className="animate-spin" /> : <Link2 />}
              Use this file
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
