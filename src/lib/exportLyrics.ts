import { save as saveDialog } from '@tauri-apps/plugin-dialog'
import { toast } from 'sonner'
import { findUnplacedWords, interpolateRemainingParkedWords } from '@/lib/editOps'
import { logAction, logError } from '@/lib/logger'
import { isTauriRuntime, tauriApi } from '@/lib/tauri'
import { useEditorStore } from '@/store/editorStore'
import { useProjectStore } from '@/store/projectStore'
import { useUiStore } from '@/store/uiStore'
import type { ExportFormat } from '@/types/lyrics'

export const EXPORT_ITEMS: ReadonlyArray<{ format: ExportFormat; label: string; hint: string }> = [
  { format: 'yaml', label: 'Timed lyrics (.yaml)', hint: 'Start and end of every line and word' },
  { format: 'md', label: 'Readable lyrics (.md)', hint: 'Each line with its start and end' },
  { format: 'txt', label: 'Words only (.txt)', hint: 'No times' },
]

/** Export the lyrics on screen. Asks first when some words have no time yet. */
export async function requestExport(format: ExportFormat): Promise<void> {
  const { doc, locked } = useEditorStore.getState()
  if (!useProjectStore.getState().activeProject || !doc || doc.lines.length === 0) {
    toast.info('Add lyrics before you export.')
    return
  }
  if (locked) {
    toast.info('Wait for the sync to finish before you export.')
    return
  }
  // Plain text has no times, so missing ones do not matter.
  if (format !== 'txt' && findUnplacedWords(doc).length > 0) {
    useUiStore.getState().setPendingExport(format)
    return
  }
  await writeExport(format)
}

/** Write the file. Words without a time get an estimate in the file only, not in the project. */
export async function writeExport(format: ExportFormat): Promise<void> {
  const project = useProjectStore.getState().activeProject
  const doc = useEditorStore.getState().doc
  if (!project || !doc) return
  if (!isTauriRuntime()) {
    toast.info('Exporting works in the TuneText desktop app.')
    return
  }
  try {
    const name = (project.meta.title || project.name || 'lyrics')
      .replace(/[<>:"/\\|?*]+/g, '_')
      .trim()
    const savePath = await saveDialog({
      defaultPath: `${name}.${format}`,
      filters: [{ name: format.toUpperCase(), extensions: [format] }],
    })
    if (!savePath) return
    await tauriApi.exportLyricsText(
      project.id,
      format,
      interpolateRemainingParkedWords(doc),
      savePath,
    )
    logAction('export', 'done', { projectId: project.id, format })
    toast.success('Lyrics exported')
  } catch (err) {
    logError('export', 'failed', err, { projectId: project.id, format })
    toast.error(`Export failed: ${String(err)}`)
  }
}
