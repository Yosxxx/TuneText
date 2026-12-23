import { toast } from 'sonner'
import { countTimedLines } from '@/lib/steps'
import { useEditorStore } from '@/store/editorStore'
import { usePlaybackStore } from '@/store/playbackStore'
import { useProjectStore } from '@/store/projectStore'
import { useUiStore } from '@/store/uiStore'

/** Seconds of song to hear before the next line that still needs its times. */
const LEAD_IN_MS = 3000

/** Go to the first line without word times and show the instructions. */
export function beginTimingByHand(): void {
  const project = useProjectStore.getState().activeProject
  const editor = useEditorStore.getState()
  if (!project || !editor.doc || editor.locked) return
  if (!project.media || project.media.missing) {
    toast.info('Wait until the song is added, then you can time the lyrics.')
    return
  }
  const { lines } = editor.doc
  const line = Math.max(0, lines.findIndex((l) => l.text.trim() && !l.words?.length))
  editor.selectLine(line, 0)
  usePlaybackStore.getState().seekTo(line > 0 ? Math.max(0, lines[line - 1].end_ms - LEAD_IN_MS) : 0)

  const ui = useUiStore.getState()
  ui.setSyncWhenReadyId(null)
  ui.setHandTimingId(project.id)
  // Leave the button, so Space and T reach the song and the lyrics.
  if (typeof document !== 'undefined' && document.activeElement instanceof HTMLElement) {
    document.activeElement.blur()
  }
}

/** Close the instructions. The step is ticked only when every line has its times. */
export function finishTimingByHand(): void {
  useUiStore.getState().setHandTimingId(null)
  usePlaybackStore.getState().setIsPlaying(false)
  const { timed, total } = countTimedLines(useEditorStore.getState().doc)
  if (total > 0 && timed === total) useProjectStore.getState().markTimed()
}
