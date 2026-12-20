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
import { useProjectStore } from '@/store/projectStore'
import { useUiStore } from '@/store/uiStore'

export function RelinkMediaDialog() {
  const open = useUiStore((s) => s.relinkMediaOpen)
  const setOpen = useUiStore((s) => s.setRelinkMediaOpen)
  const activeProject = useProjectStore((s) => s.activeProject)
  const relinkMedia = useProjectStore((s) => s.relinkMedia)

  const originalPath = activeProject?.media?.path ?? ''
  const [newPath, setNewPath] = useState('')
  const [submitting, setSubmitting] = useState(false)

  useEffect(() => {
    if (open) {
      setNewPath(originalPath)
    }
  }, [open, originalPath])

  const handleBrowse = async () => {
    if (!isTauriRuntime()) {
      toast.info('Native file picker requires the Tauri desktop runtime.')
      return
    }
    try {
      const selected = await openDialog({
        multiple: false,
        title: 'Locate Missing Audio or Video File',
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
      toast.error(`File picker failed: ${String(err)}`)
    }
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    const trimmed = newPath.trim()
    if (!trimmed) {
      toast.error('Enter or browse to a valid media file path.')
      return
    }
    if (!isTauriRuntime()) {
      toast.info('Relinking media requires the native Tauri desktop runtime.')
      setOpen(false)
      return
    }
    setSubmitting(true)
    try {
      await relinkMedia(trimmed)
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <AlertTriangle className="size-4 text-status-warn" />
            Relink Source Media
          </DialogTitle>
          <DialogDescription>
            The linked audio or video file for this project could not be found at its expected location.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="flex flex-col gap-3.5">
          <div className="flex flex-col gap-1 rounded-md border border-border bg-surface-recessed p-3">
            <span className="text-[10px] font-semibold tracking-wider text-muted-foreground uppercase">
              Missing Original Path
            </span>
            <div className="font-timecode break-all text-[11px] text-status-warn">
              {originalPath || 'No media path recorded'}
            </div>
          </div>

          <div className="flex flex-col gap-1.5">
            <label htmlFor="relink-media-path" className="text-[11px] font-medium text-muted-foreground">
              New Media File Path
            </label>
            <div className="flex items-center gap-2">
              <Input
                id="relink-media-path"
                value={newPath}
                onChange={(e) => setNewPath(e.target.value)}
                placeholder="Select replacement audio or video file…"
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
              Relink Media
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
