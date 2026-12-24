import { toast } from 'sonner'
import { findUntimedWord } from '@/lib/steps'
import { useEditorStore } from '@/store/editorStore'
import { usePlaybackStore } from '@/store/playbackStore'
import { useProjectStore } from '@/store/projectStore'
import { useUiStore } from '@/store/uiStore'

/** How much of the song to hear again before the word that comes next. */
const LEAD_IN_MS = 3000
const REWIND_AFTER_UNDO_MS = 2000

export function isTimingByHand(): boolean {
  const projectId = useProjectStore.getState().activeProject?.id
  return projectId !== undefined && useUiStore.getState().handTimingId === projectId
}

/** Go to the first word without a time, or to the start when all have one, and show how it works. */
export function beginTimingByHand(): void {
  const project = useProjectStore.getState().activeProject
  const editor = useEditorStore.getState()
  if (!project || !editor.doc || editor.locked) return
  if (!project.media || project.media.missing) {
    toast.info('Wait until the song is added, then you can time the lyrics.')
    return
  }
  const { lines } = editor.doc
  const next = findUntimedWord(editor.doc)
  const { lineIdx, wordIdx } = next ?? {
    lineIdx: Math.max(0, lines.findIndex((l) => l.text.trim())),
    wordIdx: 0,
  }
  const sungBefore = next
    ? lines
        .slice(0, lineIdx + 1)
        .flatMap((l, li) => (li === lineIdx ? l.words?.slice(0, wordIdx) : l.words) ?? [])
        .filter((w) => !w._parked)
        .at(-1)
    : undefined
  editor.selectLine(lineIdx, wordIdx)
  usePlaybackStore.getState().seekTo(Math.max(0, (sungBefore?.start_ms ?? 0) - LEAD_IN_MS))

  const ui = useUiStore.getState()
  ui.setSyncWhenReadyId(null)
  ui.setHandTimingId(project.id)
  // Leave the button, so Space and T reach the song and the lyrics.
  if (typeof document !== 'undefined' && document.activeElement instanceof HTMLElement) {
    document.activeElement.blur()
  }
}

/** Take back the last T and wind the song back, so the user can try that word again. */
export function undoTap(): void {
  const editor = useEditorStore.getState()
  const last = editor.undoStack.at(-1)
  const before = editor.doc
  if (!editor.undo() || !last || !before) return
  const { selectedLineIdx, selectedWordIdx } = last.selection
  const word = selectedLineIdx !== null && before.lines[selectedLineIdx]?.words?.[selectedWordIdx ?? 0]
  if (word && !word._parked) {
    usePlaybackStore.getState().seekTo(Math.max(0, word.start_ms - REWIND_AFTER_UNDO_MS))
  }
}

/** Close the instructions. The step gets its tick when every word has a time. */
export function finishTimingByHand(): void {
  useUiStore.getState().setHandTimingId(null)
  usePlaybackStore.getState().setIsPlaying(false)
}
