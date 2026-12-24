import { useEditorStore } from '@/store/editorStore'
import { useProjectStore } from '@/store/projectStore'

/** Save this long after the last change. */
const QUIET_MS = 1500
/** Save at least this often while the user keeps changing things. */
const LONGEST_WAIT_MS = 10_000
/** Try again this long after a save that failed. */
const RETRY_MS = 30_000

/** Save changes by themselves, shortly after they are made. */
export function installAutosave(): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined
  let waitingSince: number | null = null

  const stop = () => {
    clearTimeout(timer)
    timer = undefined
    waitingSince = null
  }

  const schedule = (delayMs: number) => {
    clearTimeout(timer)
    timer = setTimeout(() => void save(), delayMs)
  }

  const scheduleAfterChange = () => {
    const now = Date.now()
    waitingSince ??= now
    schedule(Math.max(0, Math.min(QUIET_MS, waitingSince + LONGEST_WAIT_MS - now)))
  }

  const save = async () => {
    const { dirty, locked, activeTransaction } = useEditorStore.getState()
    if (!dirty || !useProjectStore.getState().activeProject) return stop()
    // Unlocking the lyrics schedules the next save.
    if (locked) return stop()
    // Never save in the middle of a drag.
    if (activeTransaction) return schedule(QUIET_MS)
    stop()
    if (!(await useProjectStore.getState().saveActiveProject('autosave'))) {
      if (timer === undefined) schedule(RETRY_MS)
    }
  }

  const stopEditor = useEditorStore.subscribe((state, prev) => {
    if (!state.dirty) {
      if (prev.dirty) stop()
    } else if (!prev.dirty || state.doc !== prev.doc || state.locked !== prev.locked) {
      scheduleAfterChange()
    }
  })
  // Song details of a project without lyrics change only here.
  const stopProject = useProjectStore.subscribe((state, prev) => {
    if (
      state.activeProject?.meta !== prev.activeProject?.meta &&
      state.activeProject?.id === prev.activeProject?.id &&
      useEditorStore.getState().dirty
    ) {
      scheduleAfterChange()
    }
  })

  return () => {
    stop()
    stopEditor()
    stopProject()
  }
}
