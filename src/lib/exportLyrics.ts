import { save as saveDialog } from '@tauri-apps/plugin-dialog'
import { revealItemInDir } from '@tauri-apps/plugin-opener'
import { toast } from 'sonner'
import { toBracketedLyrics } from '@/lib/backgroundVocals'
import { interpolateRemainingParkedWords } from '@/lib/editOps'
import { findMissingTimes } from '@/lib/exportCheck'
import { explainError } from '@/lib/errors'
import { logAction, logError } from '@/lib/logger'
import { isTauriRuntime, tauriApi } from '@/lib/tauri'
import { useEditorStore } from '@/store/editorStore'
import { useProjectStore } from '@/store/projectStore'
import { useUiStore } from '@/store/uiStore'
import type { ExportFormat, LyricsDoc } from '@/types/lyrics'
import type { Project } from '@/types/project'

export const EXPORT_ITEMS: ReadonlyArray<{ format: ExportFormat; label: string; hint: string }> = [
  { format: 'yaml', label: 'TuneText (.yaml)', hint: 'The usual choice: every line and word with its times' },
  { format: 'lrclib', label: 'LRCLIB (.yaml)', hint: 'To share on LRCLIB: background vocals in brackets' },
  { format: 'md', label: 'Readable lyrics (.md)', hint: 'To read or print: each line with its start and end' },
  { format: 'txt', label: 'Words only (.txt)', hint: 'Just the text, without times' },
]

/** Export the lyrics on screen. Asks first when some times would be missing or made up. */
export async function requestExport(format: ExportFormat): Promise<void> {
  const { doc, locked } = useEditorStore.getState()
  if (!useProjectStore.getState().activeProject || !doc || doc.lines.length === 0) {
    toast.info('Add lyrics before you export.')
    return
  }
  if (locked) {
    toast.info('Wait until AI is done before you export.')
    return
  }
  if (findMissingTimes(doc, format)) {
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

/** The song details in the file are the ones the user sees, also when they changed later. */
function withSongDetails(doc: LyricsDoc, project: Project): LyricsDoc {
  const { title, artist, album, language } = project.meta
  const old = doc.metadata
  return {
    ...doc,
    metadata: {
      ...old,
      title: title.trim() || old.title,
      artist: artist.trim() || old.artist,
      album: album.trim() || old.album,
      language: language || old.language,
      duration_ms: project.media?.duration_ms || old.duration_ms,
    },
  }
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
      docForFormat(withSongDetails(doc, project), format),
      savePath,
    )
    logAction('export', 'done', { projectId: project.id, format })
    toast.success(`Saved as ${savePath.split(/[\\\\/]/).pop()}`, {
      duration: 10_000,
      action: {
        label: 'Show in folder',
        onClick: () => {
          revealItemInDir(savePath).catch((err: unknown) => {
            logError('export', 'reveal', err)
            toast.error('The folder could not be opened.')
          })
        },
      },
    })
  } catch (err) {
    logError('export', 'failed', err, { projectId: project.id, format })
    toast.error(`Could not export: ${explainError(err, 'file')}`)
  }
}
