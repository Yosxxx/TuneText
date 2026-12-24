import { isTimed } from '@/lib/steps'
import { useEditorStore } from '@/store/editorStore'
import { useProjectStore } from '@/store/projectStore'
import { useUiStore } from '@/store/uiStore'

/**
 * Bring the Edit panel to the front after the user clicked something to fix. A clicked line does
 * this only when the timing is done: until then the Steps panel is still needed.
 */
export function showEditPanel(clicked: 'word' | 'line'): void {
  const ui = useUiStore.getState()
  const { doc, locked } = useEditorStore.getState()
  const project = useProjectStore.getState().activeProject
  if (!project || locked || ui.handTimingId === project.id) return
  if (clicked === 'word' || isTimed(doc, project.synced)) ui.revealPanel('inspector')
}
