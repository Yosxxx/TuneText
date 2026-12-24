import {
  getWordEffectiveEnd,
  holdEndStampWord,
  nudgeSelection,
  parkWord,
  stampLineEnd,
  startHandTiming,
  tapStampWord,
} from '@/lib/editOps'
import { commitTyping } from '@/lib/commitTyping'
import { deleteLines, getActionLines } from '@/lib/lineActions'
import { finishTimingByHand } from '@/lib/handTiming'
import { soundEngine } from '@/engine/audio/soundEngine'
import { useEditorStore } from '@/store/editorStore'
import { usePlaybackStore } from '@/store/playbackStore'
import { useProjectStore } from '@/store/projectStore'
import { useUiStore } from '@/store/uiStore'

interface ActiveHoldT {
  lineIdx: number
  wordIdx: number
  startMs: number
  pressedPerfMs: number
}

const HOLD_T_THRESHOLD_MS = 140

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  if (target.isContentEditable) return true
  const tag = target.tagName
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true
  return Boolean(target.closest('input, textarea, select, [contenteditable="true"]'))
}

export function isModalDialogOpen(): boolean {
  const ui = useUiStore.getState()
  return (
    ui.newProjectOpen ||
    ui.audioDelayOpen ||
    ui.saveHistoryOpen ||
    ui.shortcutsOpen ||
    ui.relinkMediaOpen ||
    ui.addLyricsOpen ||
    ui.resyncOpen ||
    ui.engineSetupOpen ||
    ui.pendingExport !== null ||
    ui.leaveBlocked !== null ||
    (typeof document !== 'undefined' && Boolean(document.querySelector('[role="dialog"]')))
  )
}

export function installStudioShortcuts(): () => void {
  let activeHold: ActiveHoldT | null = null

  const clearHold = () => {
    if (activeHold) {
      activeHold = null
      useUiStore.getState().setHoldTPreview(null)
    }
  }

  const onKeyDown = (e: KeyboardEvent) => {
    const ui = useUiStore.getState()
    if (ui.view !== 'workspace') return

    const mod = e.ctrlKey || e.metaKey
    const keyLower = e.key.toLowerCase()

    // Escape closes context menus / cancels active drag transactions or hold-T
    if (e.key === 'Escape') {
      if (ui.contextMenu) {
        e.preventDefault()
        e.stopPropagation()
        ui.closeContextMenu()
        return
      }
      if (activeHold) {
        e.preventDefault()
        e.stopPropagation()
        clearHold()
        return
      }
      const editor = useEditorStore.getState()
      if (editor.activeTransaction) {
        e.preventDefault()
        // Not stopped here: the timeline also has to let go of what it is dragging.
        editor.cancelTransaction()
        return
      }
    }

    const editable = isEditableElement(e.target)
    const modalOpen = isModalDialogOpen()

    // Ctrl+S saves active project
    if (mod && !e.altKey && !e.shiftKey && keyLower === 's') {
      if (!modalOpen) {
        e.preventDefault()
        e.stopPropagation()
        commitTyping()
        void useProjectStore.getState().saveActiveProject('manual')
      }
      return
    }

    // Capture-phase Undo/Redo (leave native undo intact inside text inputs)
    if (mod && !e.altKey && (keyLower === 'z' || keyLower === 'y')) {
      if (!editable && !modalOpen) {
        e.preventDefault()
        e.stopPropagation()
        const editor = useEditorStore.getState()
        if (keyLower === 'y' || e.shiftKey) {
          editor.redo()
        } else {
          editor.undo()
        }
      }
      return
    }

    if (editable || modalOpen) return

    // Shortcuts modal (? or F1)
    if ((e.key === '?' && !mod && !e.altKey) || (e.key === 'F1' && !mod && !e.altKey)) {
      e.preventDefault()
      e.stopPropagation()
      ui.setShortcutsOpen(true)
      return
    }

    // Transport play/pause
    if (e.code === 'Space' && !mod && !e.altKey && !e.shiftKey) {
      e.preventDefault()
      e.stopPropagation()
      usePlaybackStore.getState().togglePlay()
      return
    }

    // Tool switching (V / A / C)
    if (!mod && !e.altKey && !e.shiftKey) {
      if (keyLower === 'v') {
        e.preventDefault()
        ui.setTool('select')
        return
      }
      if (keyLower === 'a') {
        e.preventDefault()
        ui.setTool('shift')
        return
      }
      if (keyLower === 'c') {
        e.preventDefault()
        ui.setTool('split')
        return
      }
      if (keyLower === 's') {
        e.preventDefault()
        ui.toggleSnap()
        return
      }
      if (keyLower === 'f') {
        e.preventDefault()
        ui.toggleFollow()
        return
      }
      if (keyLower === 'k') {
        e.preventDefault()
        ui.toggleKaraokePreview()
        return
      }
      if (e.key === '=' || e.key === '+') {
        e.preventDefault()
        ui.setPps(ui.pps * 1.25)
        return
      }
      if (e.key === '-' || e.key === '_') {
        e.preventDefault()
        ui.setPps(ui.pps * 0.8)
        return
      }
      if (e.key === '\\') {
        e.preventDefault()
        ui.requestFitTimeline()
        return
      }
    }

    // Ctrl/Cmd + / - / 0 horizontal timeline zoom shortcuts
    if (mod && !e.altKey) {
      if (e.key === '=' || e.key === '+') {
        e.preventDefault()
        ui.setPps(ui.pps * 1.25)
        return
      }
      if (e.key === '-' || e.key === '_') {
        e.preventDefault()
        ui.setPps(ui.pps * 0.8)
        return
      }
      if (e.key === '0') {
        e.preventDefault()
        ui.requestFitTimeline()
        return
      }
    }

    // Issue cycling (N / Shift+N)
    if (!mod && !e.altKey && keyLower === 'n') {
      e.preventDefault()
      useEditorStore.getState().jumpToIssue(e.shiftKey ? -1 : 1)
      return
    }

    // Play the selected word or line (P)
    if (!mod && !e.altKey && !e.shiftKey && keyLower === 'p') {
      const { doc, selectedLineIdx, selectedWordIdx } = useEditorStore.getState()
      if (doc && selectedLineIdx != null) {
        const line = doc.lines[selectedLineIdx]
        if (line) {
          e.preventDefault()
          const word = selectedWordIdx != null ? line.words?.[selectedWordIdx] : undefined
          if (word && !word._parked && selectedWordIdx != null) {
            const endMs = getWordEffectiveEnd(line, selectedWordIdx)
            soundEngine.auditionSpan(word.start_ms, endMs)
          } else {
            soundEngine.auditionSpan(line.start_ms, line.end_ms)
          }
        }
      }
      return
    }

    // Nudge selection or seek (J / L / ArrowLeft / ArrowRight)
    if (!mod && (keyLower === 'j' || keyLower === 'l' || e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
      const dir = keyLower === 'j' || e.key === 'ArrowLeft' ? -1 : 1
      const editor = useEditorStore.getState()
      const playback = usePlaybackStore.getState()

      if (e.altKey || editor.selectedLineIdx == null || !editor.doc) {
        e.preventDefault()
        const seekStep = e.shiftKey ? 5000 : 2000
        playback.seekTo(Math.max(0, playback.getClockMs() + dir * seekStep))
      } else {
        e.preventDefault()
        const nudgeStep = e.shiftKey ? 50 : 10
        const lineIdx = editor.selectedLineIdx
        const wordIdx = editor.selectedWordIdx
        editor.mutateDoc(
          (d) => nudgeSelection(d, lineIdx, wordIdx, dir * nudgeStep),
          {
            label: 'Move slightly',
            coalesceKey: `nudge:${lineIdx}:${wordIdx ?? 'line'}`,
          },
        )
      }
      return
    }

    // Tap/Hold T stamping and Shift+T line-end stamping
    if (!mod && !e.altKey && keyLower === 't') {
      const editor = useEditorStore.getState()
      if (!editor.doc || editor.selectedLineIdx == null) return
      const lineIdx = editor.selectedLineIdx
      const line = editor.doc.lines[lineIdx]
      if (!line) return

      if (e.shiftKey) {
        e.preventDefault()
        const endMs = usePlaybackStore.getState().heardMs()
        editor.mutateDoc((d) => stampLineEnd(d, lineIdx, endMs), {
          label: 'Set line end',
        })
        return
      }

      if (e.repeat) {
        e.preventDefault()
        return
      }

      const startMs = usePlaybackStore.getState().heardMs()
      if (!line.words || line.words.length === 0) {
        // Pasted lyrics have no separate words until they are timed.
        editor.mutateDoc((d) => startHandTiming(d, lineIdx, startMs), {
          label: 'Start timing line',
        })
      }
      const words = useEditorStore.getState().doc?.lines[lineIdx]?.words ?? []
      const wordIdx =
        editor.selectedWordIdx != null && words[editor.selectedWordIdx]
          ? editor.selectedWordIdx
          : words.length > 0
            ? 0
            : null

      if (wordIdx == null) return

      e.preventDefault()
      activeHold = {
        lineIdx,
        wordIdx,
        startMs,
        pressedPerfMs: performance.now(),
      }
      ui.setHoldTPreview({ lineIdx, wordIdx, startMs })
      return
    }

    // Delete / Backspace makes the selected word unplaced (never deletes word text).
    // Delete removes the selected line or lines.
    if (!mod && !e.altKey && !e.shiftKey && (e.key === 'Delete' || e.key === 'Backspace')) {
      const editor = useEditorStore.getState()
      if (
        editor.doc &&
        editor.selectedLineIdx != null &&
        editor.selectedWordIdx != null &&
        editor.doc.lines[editor.selectedLineIdx]?.words?.[editor.selectedWordIdx]
      ) {
        e.preventDefault()
        const li = editor.selectedLineIdx
        const wi = editor.selectedWordIdx
        editor.mutateDoc((d) => parkWord(d, li, wi), {
          label: 'Unplace word',
        })
      } else if (
        e.key === 'Delete' &&
        editor.selectedLineIdx != null &&
        editor.selectedWordIdx == null &&
        editor.doc?.lines[editor.selectedLineIdx]
      ) {
        e.preventDefault()
        deleteLines(getActionLines(editor.selectedLineIdx))
      }
    }
  }

  const onKeyUp = (e: KeyboardEvent) => {
    if (e.key.toLowerCase() !== 't' || !activeHold) return

    const hold = activeHold
    clearHold()

    if (useUiStore.getState().view !== 'workspace') return

    const heldDurationMs = performance.now() - hold.pressedPerfMs
    const endMs = usePlaybackStore.getState().heardMs()
    const editor = useEditorStore.getState()
    if (!editor.doc) return

    let nextLineIdx: number | null = null
    let nextWordIdx: number | null = null

    if (heldDurationMs >= HOLD_T_THRESHOLD_MS && endMs > hold.startMs) {
      editor.mutateDoc(
        (d) => {
          const res = holdEndStampWord(d, hold.lineIdx, hold.wordIdx, hold.startMs, endMs)
          nextLineIdx = res.nextLineIdx
          nextWordIdx = res.nextWordIdx
          return res.doc
        },
        {
          label: 'Set word start and end',
        },
      )
    } else {
      editor.mutateDoc(
        (d) => {
          const res = tapStampWord(d, hold.lineIdx, hold.wordIdx, hold.startMs)
          nextLineIdx = res.nextLineIdx
          nextWordIdx = res.nextWordIdx
          return res.doc
        },
        {
          label: 'Set word start',
        },
      )
    }

    if (nextLineIdx !== null) {
      useEditorStore.getState().selectLine(nextLineIdx, nextWordIdx)
    } else if (useUiStore.getState().handTimingId) {
      finishTimingByHand()
    }
  }

  window.addEventListener('keydown', onKeyDown, { capture: true })
  window.addEventListener('keyup', onKeyUp, { capture: true })
  window.addEventListener('blur', clearHold)

  return () => {
    clearHold()
    window.removeEventListener('keydown', onKeyDown, { capture: true })
    window.removeEventListener('keyup', onKeyUp, { capture: true })
    window.removeEventListener('blur', clearHold)
  }
}
