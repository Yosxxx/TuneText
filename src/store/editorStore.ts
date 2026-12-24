import { create } from 'zustand'
import { toast } from 'sonner'
import type { LyricsDoc } from '@/types/lyrics'
import { computeSubLanes } from '@/lib/editOps'
import { scanIssues, type TimingIssue } from '@/lib/issues'
import { logAction } from '@/lib/logger'
import { usePlaybackStore } from '@/store/playbackStore'
import { useUiStore } from '@/store/uiStore'

export const MAX_UNDO = 300
const COALESCE_WINDOW_MS = 600

export interface SelectionSnapshot {
  selectedLineIdx: number | null
  selectedWordIdx: number | null
  rangeAnchorIdx: number | null
  rangeEndIdx: number | null
}

export interface UndoEntry {
  label: string
  doc: LyricsDoc
  selection: SelectionSnapshot
  timestamp: number
  coalesceKey?: string
}

export interface EditorStoreState extends SelectionSnapshot {
  doc: LyricsDoc | null
  subLanes: Array<0 | 1>
  hasAnySubLane: boolean
  issues: TimingIssue[]
  undoStack: UndoEntry[]
  redoStack: UndoEntry[]
  activeTransaction: { label: string; baselineDoc: LyricsDoc; baselineSel: SelectionSnapshot } | null
  dirty: boolean
  /** True while a sync is rewriting the timing. Every edit is refused until it ends. */
  locked: boolean
  lastJumpedIssueId: string | null

  loadDoc: (doc: LyricsDoc | null, resetHistory?: boolean) => void
  /** Swap in lyrics from a sync or import. The old lyrics stay one Undo away. */
  replaceDoc: (doc: LyricsDoc, label: string) => void
  setLocked: (locked: boolean) => void
  mutateDoc: (
    updater: (doc: LyricsDoc) => LyricsDoc,
    opts?: {
      label?: string
      coalesceKey?: string
      skipHistory?: boolean
      selection?: Partial<SelectionSnapshot>
    },
  ) => void
  beginTransaction: (label: string) => void
  previewTransaction: (updater: (doc: LyricsDoc) => LyricsDoc) => void
  commitTransaction: () => void
  cancelTransaction: () => void
  undo: () => boolean
  redo: () => boolean
  canUndo: () => boolean
  canRedo: () => boolean
  selectLine: (lineIdx: number | null, wordIdx?: number | null) => void
  selectWord: (lineIdx: number, wordIdx: number) => void
  selectLineRange: (targetIdx: number) => void
  clearLineRange: () => void
  jumpToIssue: (dir: 1 | -1) => TimingIssue | null
  markClean: () => void
}

function deriveDocMeta(doc: LyricsDoc | null): {
  subLanes: Array<0 | 1>
  hasAnySubLane: boolean
  issues: TimingIssue[]
} {
  if (!doc) {
    return {
      subLanes: [],
      hasAnySubLane: false,
      issues: [],
    }
  }
  const subLanes = computeSubLanes(doc.lines)
  const hasAnySubLane = subLanes.some((lane) => lane === 1)
  const issues = scanIssues(doc)
  return { subLanes, hasAnySubLane, issues }
}

function snapshotSelection(state: SelectionSnapshot): SelectionSnapshot {
  return {
    selectedLineIdx: state.selectedLineIdx,
    selectedWordIdx: state.selectedWordIdx,
    rangeAnchorIdx: state.rangeAnchorIdx,
    rangeEndIdx: state.rangeEndIdx,
  }
}

function clampSelection(doc: LyricsDoc | null, sel: SelectionSnapshot): SelectionSnapshot {
  if (!doc || doc.lines.length === 0) {
    return {
      selectedLineIdx: null,
      selectedWordIdx: null,
      rangeAnchorIdx: null,
      rangeEndIdx: null,
    }
  }

  const maxLine = doc.lines.length - 1
  const selectedLineIdx =
    sel.selectedLineIdx != null
      ? Math.max(0, Math.min(maxLine, sel.selectedLineIdx))
      : null

  let selectedWordIdx: number | null = null
  if (selectedLineIdx != null && sel.selectedWordIdx != null) {
    const words = doc.lines[selectedLineIdx]?.words ?? []
    if (words.length > 0) {
      selectedWordIdx = Math.max(0, Math.min(words.length - 1, sel.selectedWordIdx))
    }
  }

  const rangeAnchorIdx =
    sel.rangeAnchorIdx != null
      ? Math.max(0, Math.min(maxLine, sel.rangeAnchorIdx))
      : null
  const rangeEndIdx =
    sel.rangeEndIdx != null
      ? Math.max(0, Math.min(maxLine, sel.rangeEndIdx))
      : null

  return {
    selectedLineIdx,
    selectedWordIdx,
    rangeAnchorIdx,
    rangeEndIdx,
  }
}

function initialSelectionForDoc(doc: LyricsDoc | null): SelectionSnapshot {
  if (!doc || doc.lines.length === 0) {
    return {
      selectedLineIdx: null,
      selectedWordIdx: null,
      rangeAnchorIdx: null,
      rangeEndIdx: null,
    }
  }
  const hasFirstWord = Boolean(doc.lines[0]?.words?.length)
  return {
    selectedLineIdx: 0,
    selectedWordIdx: hasFirstWord ? 0 : null,
    rangeAnchorIdx: 0,
    rangeEndIdx: null,
  }
}

function pushUndoEntry(stack: UndoEntry[], entry: UndoEntry): UndoEntry[] {
  const next = [...stack, entry]
  return next.length > MAX_UNDO ? next.slice(next.length - MAX_UNDO) : next
}

function blockedByLock(state: EditorStoreState): boolean {
  if (!state.locked) return false
  toast.info('Lyrics are locked while AI times them. Cancel it to edit now.', { id: 'lyrics-locked' })
  return true
}

export const useEditorStore = create<EditorStoreState>((set, get) => ({
  doc: null,
  subLanes: [],
  hasAnySubLane: false,
  issues: [],
  undoStack: [],
  redoStack: [],
  activeTransaction: null,
  dirty: false,
  locked: false,
  lastJumpedIssueId: null,

  selectedLineIdx: null,
  selectedWordIdx: null,
  rangeAnchorIdx: null,
  rangeEndIdx: null,

  setLocked: (locked) => {
    if (get().locked === locked) return
    if (locked) get().cancelTransaction()
    set({ locked })
  },

  replaceDoc: (doc, label) => {
    const state = get()
    logAction('editor', 'replaceDoc', { label, lines: doc.lines.length })
    set({
      doc,
      ...deriveDocMeta(doc),
      ...clampSelection(doc, snapshotSelection(state)),
      undoStack: state.doc
        ? pushUndoEntry(state.undoStack, {
            label,
            doc: state.doc,
            selection: snapshotSelection(state),
            timestamp: Date.now(),
          })
        : state.undoStack,
      redoStack: [],
      activeTransaction: null,
      lastJumpedIssueId: null,
      dirty: false,
    })
  },

  loadDoc: (doc, resetHistory = false) => {
    const meta = deriveDocMeta(doc)
    const sel = initialSelectionForDoc(doc)
    logAction('editor', 'loadDoc', { lines: doc?.lines.length ?? 0, resetHistory })
    set((s) => ({
      doc,
      ...meta,
      ...sel,
      lastJumpedIssueId: null,
      ...(resetHistory
        ? {
            undoStack: [],
            redoStack: [],
            activeTransaction: null,
            dirty: false,
          }
        : {
            activeTransaction: null,
            dirty: s.dirty,
          }),
    }))
  },

  mutateDoc: (updater, opts) => {
    if (blockedByLock(get())) return
    const state = get()
    if (!state.doc) return

    const nextDoc = updater(state.doc)
    const currentSel = snapshotSelection(state)
    const mergedSel = opts?.selection ? { ...currentSel, ...opts.selection } : currentSel
    const clampedSel = clampSelection(nextDoc, mergedSel)

    if (nextDoc === state.doc) {
      if (
        clampedSel.selectedLineIdx !== currentSel.selectedLineIdx ||
        clampedSel.selectedWordIdx !== currentSel.selectedWordIdx ||
        clampedSel.rangeAnchorIdx !== currentSel.rangeAnchorIdx ||
        clampedSel.rangeEndIdx !== currentSel.rangeEndIdx
      ) {
        set(clampedSel)
      }
      return
    }

    const meta = deriveDocMeta(nextDoc)
    const now = Date.now()
    let nextUndoStack = state.undoStack
    let nextRedoStack = state.redoStack

    if (!opts?.skipHistory) {
      const label = opts?.label ?? 'Edit'
      const coalesceKey = opts?.coalesceKey
      const top = state.undoStack[state.undoStack.length - 1]
      if (
        coalesceKey &&
        top &&
        top.coalesceKey === coalesceKey &&
        now - top.timestamp <= COALESCE_WINDOW_MS
      ) {
        nextUndoStack = [
          ...state.undoStack.slice(0, -1),
          {
            ...top,
            label,
            timestamp: now,
          },
        ]
      } else {
        nextUndoStack = pushUndoEntry(state.undoStack, {
          label,
          doc: state.doc,
          selection: currentSel,
          timestamp: now,
          coalesceKey,
        })
      }
      nextRedoStack = []
    }

    logAction('editor', 'mutateDoc', {
      label: opts?.label ?? 'Edit',
      ...(opts?.coalesceKey ? { coalesceKey: opts.coalesceKey } : {}),
      ...(opts?.skipHistory ? { skipHistory: true } : {}),
      lines: nextDoc.lines.length,
    })

    set({
      doc: nextDoc,
      ...meta,
      ...clampedSel,
      undoStack: nextUndoStack,
      redoStack: nextRedoStack,
      dirty: true,
    })
  },

  beginTransaction: (label) => {
    if (blockedByLock(get())) return
    const state = get()
    if (!state.doc) return
    logAction('editor', 'beginTransaction', { label })
    set({
      activeTransaction: {
        label,
        baselineDoc: state.doc,
        baselineSel: snapshotSelection(state),
      },
    })
  },

  previewTransaction: (updater) => {
    const state = get()
    // Without an open edit there is nothing to undo this with, so a cancelled drag stops here.
    if (!state.doc || state.locked || !state.activeTransaction) return
    const nextDoc = updater(state.doc)
    if (nextDoc === state.doc) return
    const meta = deriveDocMeta(nextDoc)
    const clampedSel = clampSelection(nextDoc, state)
    set({
      doc: nextDoc,
      ...meta,
      ...clampedSel,
    })
  },

  commitTransaction: () => {
    const state = get()
    const tx = state.activeTransaction
    if (!tx) return

    if (!state.doc || state.doc === tx.baselineDoc) {
      set({ activeTransaction: null })
      return
    }

    const nextUndoStack = pushUndoEntry(state.undoStack, {
      label: tx.label,
      doc: tx.baselineDoc,
      selection: tx.baselineSel,
      timestamp: Date.now(),
    })

    logAction('editor', 'commitTransaction', {
      label: tx.label,
      lines: state.doc.lines.length,
    })

    set({
      activeTransaction: null,
      undoStack: nextUndoStack,
      redoStack: [],
      dirty: true,
    })
  },

  cancelTransaction: () => {
    const state = get()
    const tx = state.activeTransaction
    if (!tx) return

    logAction('editor', 'cancelTransaction', { label: tx.label })

    const meta = deriveDocMeta(tx.baselineDoc)
    const clampedSel = clampSelection(tx.baselineDoc, tx.baselineSel)
    set({
      doc: tx.baselineDoc,
      ...meta,
      ...clampedSel,
      activeTransaction: null,
    })
  },

  undo: () => {
    if (blockedByLock(get())) return false
    const state = get()
    // During a drag, undo takes back the drag and nothing else.
    if (state.activeTransaction) {
      get().cancelTransaction()
      return true
    }
    const fresh = get()
    if (fresh.undoStack.length === 0 || !fresh.doc) return false

    const entry = fresh.undoStack[fresh.undoStack.length - 1]
    const nextUndoStack = fresh.undoStack.slice(0, -1)
    const nextRedoStack = pushUndoEntry(fresh.redoStack, {
      label: entry.label,
      doc: fresh.doc,
      selection: snapshotSelection(fresh),
      timestamp: Date.now(),
    })

    const meta = deriveDocMeta(entry.doc)
    const clampedSel = clampSelection(entry.doc, entry.selection)
    logAction('editor', 'undo', {
      label: entry.label,
      remaining: nextUndoStack.length,
    })
    set({
      doc: entry.doc,
      ...meta,
      ...clampedSel,
      undoStack: nextUndoStack,
      redoStack: nextRedoStack,
      dirty: true,
    })
    return true
  },

  redo: () => {
    if (blockedByLock(get())) return false
    const state = get()
    if (state.activeTransaction) {
      get().cancelTransaction()
    }
    const fresh = get()
    if (fresh.redoStack.length === 0 || !fresh.doc) return false

    const entry = fresh.redoStack[fresh.redoStack.length - 1]
    const nextRedoStack = fresh.redoStack.slice(0, -1)
    const nextUndoStack = pushUndoEntry(fresh.undoStack, {
      label: entry.label,
      doc: fresh.doc,
      selection: snapshotSelection(fresh),
      timestamp: Date.now(),
    })

    const meta = deriveDocMeta(entry.doc)
    const clampedSel = clampSelection(entry.doc, entry.selection)
    logAction('editor', 'redo', {
      label: entry.label,
      remaining: nextRedoStack.length,
    })
    set({
      doc: entry.doc,
      ...meta,
      ...clampedSel,
      undoStack: nextUndoStack,
      redoStack: nextRedoStack,
      dirty: true,
    })
    return true
  },

  canUndo: () => get().undoStack.length > 0,
  canRedo: () => get().redoStack.length > 0,

  selectLine: (lineIdx, wordIdx = null) => {
    logAction('editor', 'selectLine', { lineIdx, wordIdx })
    set({
      selectedLineIdx: lineIdx,
      selectedWordIdx: wordIdx,
      rangeAnchorIdx: lineIdx,
      rangeEndIdx: null,
      lastJumpedIssueId: null,
    })
  },

  selectWord: (lineIdx, wordIdx) => {
    logAction('editor', 'selectWord', { lineIdx, wordIdx })
    set({
      selectedLineIdx: lineIdx,
      selectedWordIdx: wordIdx,
      rangeAnchorIdx: lineIdx,
      rangeEndIdx: null,
      lastJumpedIssueId: null,
    })
  },

  selectLineRange: (targetIdx) => {
    logAction('editor', 'selectLineRange', { targetIdx })
    set((s) => {
      const anchor = s.rangeAnchorIdx ?? s.selectedLineIdx ?? targetIdx
      return {
        selectedLineIdx: targetIdx,
        selectedWordIdx: null,
        rangeAnchorIdx: anchor,
        rangeEndIdx: targetIdx,
        lastJumpedIssueId: null,
      }
    })
  },

  clearLineRange: () => {
    const { rangeAnchorIdx, rangeEndIdx } = get()
    if (rangeAnchorIdx != null || rangeEndIdx != null) {
      logAction('editor', 'clearLineRange')
    }
    set({ rangeAnchorIdx: null, rangeEndIdx: null })
  },

  jumpToIssue: (dir) => {
    const { issues, selectedLineIdx, selectedWordIdx, lastJumpedIssueId } = get()
    if (issues.length === 0) return null

    const clockMs = usePlaybackStore.getState().getClockMs()

    let targetIdx = -1
    const idIdx =
      lastJumpedIssueId != null
        ? issues.findIndex(
            (issue) =>
              issue.id === lastJumpedIssueId &&
              issue.lineIdx === selectedLineIdx &&
              (issue.wordIdx ?? null) === selectedWordIdx,
          )
        : -1

    if (idIdx !== -1 && Math.abs(clockMs - Math.max(0, issues[idIdx].seekMs - 300)) < 1500) {
      targetIdx = (idIdx + dir + issues.length) % issues.length
    } else {
      const matchedIdx = issues.findIndex(
        (issue) =>
          issue.lineIdx === selectedLineIdx &&
          (issue.wordIdx ?? null) === selectedWordIdx,
      )

      if (matchedIdx !== -1 && Math.abs(clockMs - Math.max(0, issues[matchedIdx].seekMs - 300)) < 1500) {
        targetIdx = (matchedIdx + dir + issues.length) % issues.length
      } else if (dir === 1) {
        const nextIdx = issues.findIndex((issue) => issue.seekMs > clockMs + 50)
        targetIdx = nextIdx !== -1 ? nextIdx : 0
      } else {
        let prevIdx = -1
        for (let i = issues.length - 1; i >= 0; i--) {
          if (issues[i].seekMs < clockMs - 50) {
            prevIdx = i
            break
          }
        }
        targetIdx = prevIdx !== -1 ? prevIdx : issues.length - 1
      }
    }

    const issue = issues[targetIdx]
    logAction('editor', 'jumpToIssue', {
      dir,
      id: issue.id,
      lineIdx: issue.lineIdx,
      wordIdx: issue.wordIdx ?? null,
      severity: issue.severity,
    })
    set({
      selectedLineIdx: issue.lineIdx,
      selectedWordIdx: issue.wordIdx ?? null,
      rangeAnchorIdx: issue.lineIdx,
      rangeEndIdx: null,
      lastJumpedIssueId: issue.id,
    })

    usePlaybackStore.getState().seekTo(Math.max(0, issue.seekMs - 300))
    // The Edit panel says what is wrong and offers the fix.
    if (!useUiStore.getState().handTimingId) useUiStore.getState().revealPanel('inspector')
    return issue
  },

  markClean: () => set({ dirty: false }),
}))
