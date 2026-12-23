import { AlertTriangle } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { findUnplacedWords } from '@/lib/editOps'
import { writeExport } from '@/lib/exportLyrics'
import { useEditorStore } from '@/store/editorStore'
import { usePlaybackStore } from '@/store/playbackStore'
import { useUiStore } from '@/store/uiStore'

/** Asks what to do when lyrics are exported while some words still have no time. */
export function ExportWarningDialog() {
  const format = useUiStore((s) => s.pendingExport)
  const setPendingExport = useUiStore((s) => s.setPendingExport)
  const doc = useEditorStore((s) => s.doc)
  const unplaced = format ? findUnplacedWords(doc) : []
  const count = unplaced.length

  const showFirst = () => {
    setPendingExport(null)
    const first = unplaced[0]
    if (!first || !doc) return
    useEditorStore.getState().selectWord(first.lineIdx, first.wordIdx)
    usePlaybackStore.getState().seekTo(doc.lines[first.lineIdx].start_ms)
    useUiStore.getState().focusPanel('inspector')
  }

  const exportAnyway = () => {
    if (!format) return
    setPendingExport(null)
    void writeExport(format)
  }

  return (
    <Dialog open={format !== null} onOpenChange={(open) => !open && setPendingExport(null)}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <AlertTriangle className="size-4 text-status-warn" />
            {count === 1 ? '1 word has no time yet' : `${count} words have no time yet`}
          </DialogTitle>
          <DialogDescription>
            You can set the times yourself, or let TuneText estimate them from the words around
            them. Estimates go in the exported file only. Your project stays as it is.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" onClick={showFirst}>
            Show me
          </Button>
          <Button onClick={exportAnyway}>Export with estimated times</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
