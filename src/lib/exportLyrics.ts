import { save as saveDialog } from '@tauri-apps/plugin-dialog'
import { toast } from 'sonner'
import { toBracketedLyrics } from '@/lib/backgroundVocals'
import { findUnplacedWords, interpolateRemainingParkedWords } from '@/lib/editOps'
import { logAction, logError } from '@/lib/logger'
import { isTauriRuntime, tauriApi } from '@/lib/tauri'
import { useEditorStore } from '@/store/editorStore'
import { useProjectStore } from '@/store/projectStore'
import { useUiStore } from '@/store/uiStore'
import type { ExportFormat, LyricsDoc } from '@/types/lyrics'

export const EXPORT_ITEMS: ReadonlyArray<{ format: ExportFormat; label: string; hint: string }> = [
  { format: 'yaml', label: 'TuneText (.yaml)', hint: 'All times, background vocals marked' },
  { format: 'lrclib', label: 'LRCLIB (.yaml)', hint: 'All times, background vocals in brackets' },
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

/** LRCLIB and plain text cannot mark background vocals, so they get brackets instead. */
function docForFormat(doc: LyricsDoc, format: ExportFormat): LyricsDoc {
  const timed = interpolateRemainingParkedWords(doc)
  return format === 'lrclib' || format === 'txt' ? toBracketedLyrics(timed) : timed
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
    const fileType = format === 'lrclib' ? 'yaml' : format
    const suffix = format === 'lrclib' ? 'lyricsfile.yaml' : format
    const savePath = await saveDialog({
      defaultPath: `${name}.${suffix}`,
      filters: [{ name: fileType.toUpperCase(), extensions: [fileType] }],
    })
    if (!savePath) return
    await tauriApi.exportLyricsText(
      project.id,
      fileType,
      docForFormat(doc, format),
      savePath,
    )
    logAction('export', 'done', { projectId: project.id, format })
    toast.success('Lyrics exported')
  } catch (err) {
    logError('export', 'failed', err, { projectId: project.id, format })
    toast.error(`Export failed: ${String(err)}`)
  }
}
