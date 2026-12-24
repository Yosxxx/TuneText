import { getCurrentWindow } from '@tauri-apps/api/window'
import { commitTyping } from '@/lib/commitTyping'
import { logAction } from '@/lib/logger'
import { useEditorStore } from '@/store/editorStore'
import { useProjectStore } from '@/store/projectStore'
import { useUiStore, type LeaveTarget } from '@/store/uiStore'

let windowMayClose = false

function hasUnsavedChanges(): boolean {
  return useEditorStore.getState().dirty && useProjectStore.getState().activeProject !== null
}

/** Save, then leave. When saving fails the project stays open and the user decides. */
export async function leaveProject(target: LeaveTarget): Promise<void> {
  commitTyping()
  // Something may be typed while a save runs, so look again after each one.
  for (let i = 0; i < 3 && hasUnsavedChanges(); i++) {
    const saved = await useProjectStore
      .getState()
      .saveActiveProject(target === 'exit' ? 'exit' : 'switch')
    if (!saved) break
  }
  if (hasUnsavedChanges()) {
    logAction('project', 'leave:blocked', { target })
    useUiStore.getState().setLeaveBlocked(target)
    return
  }
  await leaveWithoutSaving(target)
}

export async function leaveWithoutSaving(target: LeaveTarget): Promise<void> {
  const ui = useUiStore.getState()
  ui.setLeaveBlocked(null)
  if (target === 'exit') {
    windowMayClose = true
    await getCurrentWindow().close()
    return
  }
  if (ui.view !== 'home') useProjectStore.getState().closeProject()
  if (target === 'new-project') useUiStore.getState().setNewProjectOpen(true)
}

/** Save before the window closes. */
export function installCloseGuard(): () => void {
  let unlisten: (() => void) | undefined
  let disposed = false
  void getCurrentWindow()
    .onCloseRequested((event) => {
      if (windowMayClose) return
      commitTyping()
      if (!hasUnsavedChanges()) return
      event.preventDefault()
      void leaveProject('exit')
    })
    .then((fn) => {
      if (disposed) fn()
      else unlisten = fn
    })
    .catch(() => {})
  return () => {
    disposed = true
    unlisten?.()
  }
}
