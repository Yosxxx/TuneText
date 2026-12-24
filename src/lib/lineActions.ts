import { toast } from 'sonner'
import {
  deleteLine,
  moveLine,
  setLineRole,
  splitLineAt,
  splitLineBeforeWord,
  tapStampWord,
} from '@/lib/editOps'
import { useEditorStore } from '@/store/editorStore'
import { usePlaybackStore } from '@/store/playbackStore'
import type { LineRole, LyricsDoc } from '@/types/lyrics'

/** First and last line that an action on this line works on: the selected lines, or just this one. */
export function getActionLines(lineIdx: number): [first: number, last: number] {
  const { rangeAnchorIdx, rangeEndIdx } = useEditorStore.getState()
  if (rangeAnchorIdx === null || rangeEndIdx === null) return [lineIdx, lineIdx]
  const first = Math.min(rangeAnchorIdx, rangeEndIdx)
  const last = Math.max(rangeAnchorIdx, rangeEndIdx)
  return lineIdx >= first && lineIdx <= last ? [first, last] : [lineIdx, lineIdx]
}

/** Run an edit and say why when it changed nothing. */
function edit(label: string, updater: (doc: LyricsDoc) => LyricsDoc, nothingChanged: string): void {
  let changed = true
  useEditorStore.getState().mutateDoc(
    (doc) => {
      const next = updater(doc)
      changed = next !== doc
      return next
    },
    { label },
  )
  if (!changed) toast.info(nothingChanged)
}

/** Start a word, or a line with all its words, at the current position in the song. */
export function setStartHere(
  lineIdx: number,
  wordIdx: number | null,
  ms = usePlaybackStore.getState().heardMs(),
): void {
  edit(
    wordIdx === null ? 'Set line start' : 'Set word start',
    (doc) => {
      const line = doc.lines[lineIdx]
      if (!line) return doc
      if (wordIdx === null) return moveLine(doc, lineIdx, ms - line.start_ms)
      const before = line.words?.[wordIdx]
      const next = tapStampWord(doc, lineIdx, wordIdx, ms).doc
      const after = next.lines[lineIdx].words?.[wordIdx]
      return !before?._parked && before?.start_ms === after?.start_ms ? doc : next
    },
    'It already starts here. Move to another spot in the song first.',
  )
}

const CANNOT_SPLIT = 'Only a line with two words or more can be split.'

export function splitLine(lineIdx: number, ms: number): void {
  edit('Split line', (doc) => splitLineAt(doc, lineIdx, ms), CANNOT_SPLIT)
}

export function splitBeforeWord(lineIdx: number, wordIdx: number): void {
  edit('Split line', (doc) => splitLineBeforeWord(doc, lineIdx, wordIdx), CANNOT_SPLIT)
}

export function deleteLines([first, last]: readonly [number, number]): void {
  const count = last - first + 1
  const label = count === 1 ? 'Delete line' : `Delete ${count} lines`
  const { mutateDoc, doc } = useEditorStore.getState()
  mutateDoc((d) => deleteLine(d, first, last), {
    label,
    // The selected lines are gone, so nothing may stay marked in their place.
    selection: {
      selectedLineIdx: first,
      selectedWordIdx: null,
      rangeAnchorIdx: first,
      rangeEndIdx: null,
    },
  })
  if (useEditorStore.getState().doc !== doc) {
    toast.info(count === 1 ? 'Line deleted. Undo brings it back.' : `${count} lines deleted. Undo brings them back.`)
  }
}

export function setRole([first, last]: readonly [number, number], role: LineRole | null): void {
  useEditorStore.getState().mutateDoc((d) => setLineRole(d, first, role, last), {
    label: role === 'bg' ? 'Mark as background vocal' : 'Mark as main vocal',
  })
}
