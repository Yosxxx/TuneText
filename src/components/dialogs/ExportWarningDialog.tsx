import { useRef } from 'react'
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
import { findMissingTimes, type MissingTimes } from '@/lib/exportCheck'
import { writeExport } from '@/lib/exportLyrics'
import { useEditorStore } from '@/store/editorStore'
import { usePlaybackStore } from '@/store/playbackStore'
import { useUiStore } from '@/store/uiStore'

function describe({ kind, count }: MissingTimes): {
  title: string
  text: string
  first: string
  anyway: string
} {
  switch (kind) {
    case 'none':
      return {
        title: 'These lyrics are not timed yet',
        text: 'The file would only get guessed times, spread over the song. AI or you can time the lyrics first. If you only need the words, export Words only (.txt).',
        first: 'Time the lyrics first',
        anyway: 'Export with guessed times',
      }
    case 'lines':
      return {
        title: count === 1 ? '1 line is not timed yet' : `${count} lines are not timed yet`,
        text: 'They would get guessed times in the exported file. Your project stays as it is.',
        first: 'Time them first',
        anyway: 'Export with guessed times',
      }
    case 'lineOnly':
      return {
        title: 'The words have no times yet',
        text:
          count === 1
            ? 'One line has a start and an end, but its words do not. The file will not say when each of them is sung.'
            : `${count} lines have a start and an end, but their words do not. The file will not say when each word is sung.`,
        first: 'Time the words first',
        anyway: 'Export anyway',
      }
    case 'words':
      return {
        title: count === 1 ? '1 word has no time yet' : `${count} words have no time yet`,
        text: 'You can set the times yourself, or let TuneText estimate them from the words around them. Estimates go in the exported file only. Your project stays as it is.',
        first: 'Show me',
        anyway: 'Export with estimated times',
      }
  }
}

/** Asks before a file is exported in which some times are missing or made up. */
export function ExportWarningDialog() {
  const format = useUiStore((s) => s.pendingExport)
  const setPendingExport = useUiStore((s) => s.setPendingExport)
  const doc = useEditorStore((s) => s.doc)
  const missing = format && doc ? findMissingTimes(doc, format) : null
  const open = missing !== null
  // Keeps the words on screen while the window fades out.
  const last = useRef<ReturnType<typeof describe> | null>(null)
  if (missing) last.current = describe(missing)
  const text = last.current

  const fixFirst = () => {
    setPendingExport(null)
    if (missing?.kind !== 'words') {
      useUiStore.getState().focusPanel('sync')
      return
    }
    const first = findUnplacedWords(doc)[0]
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
    <Dialog open={open} onOpenChange={(next) => !next && setPendingExport(null)}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <AlertTriangle className="size-4 text-status-warn" />
            {text?.title}
          </DialogTitle>
          <DialogDescription>{text?.text}</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" onClick={exportAnyway}>
            {text?.anyway}
          </Button>
          <Button onClick={fixFirst}>{text?.first}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
