import { describeAddedLyrics, removeHeadings } from '@/lib/addedLyrics'
import { separateAddedLyrics } from '@/lib/backgroundVocals'
import { create } from 'zustand'
import { toast } from 'sonner'
import type { ImportLyricsKind, Line, LyricsDoc } from '@/types/lyrics'
import type {
  MediaMode,
  Project,
  ProjectBundle,
  ProjectSummary,
  SaveHistoryEntry,
  SaveReason,
  SongMeta,
} from '@/types/project'
import { explainError } from '@/lib/errors'
import { isTimed } from '@/lib/steps'
import { isTauriRuntime, mediaUrl, tauriApi } from '@/lib/tauri'
import { logAction, logError } from '@/lib/logger'
import { soundEngine } from '@/engine/audio/soundEngine'
import { useLyricsDrafts } from '@/lib/lyricsDrafts'
import { usePendingLinks } from '@/lib/pendingLinks'
import { useEditorStore } from '@/store/editorStore'
import { usePlaybackStore } from '@/store/playbackStore'
import { useJobsStore } from '@/store/jobsStore'
import { useUiStore } from '@/store/uiStore'

export type SaveLabel = 'Saved' | 'Unsaved' | 'Saving…' | 'Not saved'

export interface ProjectStoreState {
  projects: ProjectSummary[]
  projectsLoading: boolean
  /** The project that is being opened, while nothing of it is on screen yet. */
  openingId: string | null
  activeProject: Project | null
  activeBundle: ProjectBundle | null
  hasVocals: boolean
  mediaServerPort: number
  /** Goes up when the song file is replaced, so the preview opens the new file. */
  mediaVersion: number
  reloadMedia: () => void
  saveLabel: SaveLabel
  /** Why the last save failed, or null when it worked. */
  saveError: string | null
  lastSavedAt: number | null
  saveHistory: SaveHistoryEntry[]

  initApp: () => Promise<void>
  refreshProjects: () => Promise<void>
  openProject: (projectId: string) => Promise<void>
  closeProject: () => void
  createProject: (params: {
    name: string
    meta: Partial<SongMeta>
    mediaPath?: string | null
    mediaMode?: MediaMode | null
  }) => Promise<ProjectBundle | null>
  deleteProject: (projectId: string) => Promise<void>
  renameProject: (projectId: string, name: string) => Promise<void>
  /** Resolves to false when there are still changes that could not be saved. */
  saveActiveProject: (reason?: SaveReason) => Promise<boolean>
  loadSaveHistory: () => Promise<void>
  /** Resolves to true once the older version is in the editor. */
  restoreSaveSnapshot: (hash: string) => Promise<boolean>
  relinkMedia: (newPath: string) => Promise<void>
  /** Resolves to true once the lyrics are in the editor. */
  importLyricsText: (kind: ImportLyricsKind, text: string) => Promise<boolean>
  /** Pull in what a finished job wrote to disk, keeping playback position and Undo. */
  applyJobResult: (kind: 'sync' | 'resync' | 'separate' | 'download') => Promise<boolean>
  updateMeta: (patch: Partial<SongMeta>) => void
}

function createBrowserPreviewBundle(): ProjectBundle {
  const now = Date.now()
  const lines: Line[] = [
    {
      text: 'City lights flicker through the midnight rain',
      start_ms: 4200,
      end_ms: 8150,
      words: [
        { text: 'City ', start_ms: 4200 },
        { text: 'lights ', start_ms: 4680 },
        { text: 'flicker ', start_ms: 5240, end_ms: 5800 },
        { text: 'through ', start_ms: 6150 },
        { text: 'the ', start_ms: 6580 },
        { text: 'midnight ', start_ms: 6900 },
        { text: 'rain', start_ms: 7520 },
      ],
    },
    {
      text: '(through the midnight rain)',
      start_ms: 7650,
      end_ms: 9500,
      role: 'bg',
      words: [
        { text: '(through ', start_ms: 7650 },
        { text: 'the ', start_ms: 8050 },
        { text: 'midnight ', start_ms: 8360 },
        { text: 'rain)', start_ms: 8920 },
      ],
    },
    {
      text: 'Echoes on the wire calling out your name',
      start_ms: 9600,
      end_ms: 13800,
      words: [
        { text: 'Echoes ', start_ms: 9600 },
        { text: 'on ', start_ms: 10200 },
        { text: 'the ', start_ms: 10520 },
        { text: 'wire ', start_ms: 10840, end_ms: 11420 },
        { text: 'calling ', start_ms: 11850 },
        { text: 'out ', start_ms: 12440 },
        { text: 'your ', start_ms: 12800 },
        { text: 'name', start_ms: 13180 },
      ],
    },
    {
      text: 'Hold the tempo steady till the morning breaks',
      start_ms: 14600,
      end_ms: 18950,
      words: [
        { text: 'Hold ', start_ms: 14600 },
        { text: 'the ', start_ms: 15020 },
        { text: 'tempo ', start_ms: 15340 },
        { text: 'steady ', start_ms: 15980 },
        { text: 'till ', start_ms: 16600 },
        { text: 'the ', start_ms: 16940 },
        { text: 'morning ', start_ms: 17320 },
        { text: 'breaks', start_ms: 18120 },
      ],
    },
  ]

  return {
    project: {
      id: 'demo-midnight-signal',
      name: 'Midnight Signal (Demo)',
      created: now - 3600_000 * 5,
      modified: now - 300_000,
      synced: true,
      media: {
        kind: 'audio',
        mode: 'linked',
        path: 'C:\\Music\\Midnight Signal.flac',
        file_size: 42_810_400,
        duration_ms: 214_500,
        cover_art: null,
        missing: false,
      },
      meta: {
        title: 'Midnight Signal',
        artist: 'Neon Telemetry',
        album: 'Studio Sessions Vol. 1',
        language: 'en',
      },
    },
    doc: {
      version: '1.0',
      metadata: {
        title: 'Midnight Signal',
        artist: 'Neon Telemetry',
        album: 'Studio Sessions Vol. 1',
        duration_ms: 214_500,
        instrumental: false,
        language: 'en',
      },
      lines,
    },
    has_vocals: true,
    media_server_port: 0,
  }
}

const BROWSER_DEMO_PROJECTS: ProjectSummary[] = [
  {
    id: 'demo-midnight-signal',
    name: 'Midnight Signal (Demo)',
    title: 'Midnight Signal',
    artist: 'Neon Telemetry',
    album: 'Studio Sessions Vol. 1',
    created: Date.now() - 3600_000 * 5,
    modified: Date.now() - 300_000,
    has_media: true,
    media_kind: 'audio',
    media_missing: false,
    has_lyrics: true,
    synced: true,
    duration_ms: 214_500,
    cover_art_url: null,
  },
]

function resolveBundleDurationMs(bundle: ProjectBundle): number {
  if (bundle.project.media?.duration_ms && bundle.project.media.duration_ms > 0) {
    return bundle.project.media.duration_ms
  }
  if (bundle.doc?.metadata.duration_ms && bundle.doc.metadata.duration_ms > 0) {
    return bundle.doc.metadata.duration_ms
  }
  const lines = bundle.doc?.lines ?? []
  let maxEnd = 0
  for (const line of lines) {
    if (line.end_ms > maxEnd) maxEnd = line.end_ms
  }
  return maxEnd
}

export function createEmptyDocForProject(project: Project): LyricsDoc {
  return {
    version: '1.0',
    metadata: {
      title: project.meta.title,
      artist: project.meta.artist,
      album: project.meta.album,
      duration_ms: project.media?.duration_ms ?? 0,
      instrumental: false,
      language: project.meta.language || 'en',
    },
    lines: [],
  }
}

function loadBundleAudio(bundle: ProjectBundle, port: number): void {
  const { project, has_vocals: hasVocals } = bundle
  if (isTauriRuntime() && port > 0 && project.media && !project.media.missing) {
    void soundEngine.loadStems(
      mediaUrl(port, project.id, 'media'),
      hasVocals ? mediaUrl(port, project.id, 'vocals') : null,
      project.media.duration_ms,
    )
  } else {
    void soundEngine.loadStems(null, null)
  }
}

/** Tell the user what was damaged and what was done about it. */
function reportRepairs({ recovered = [] }: ProjectBundle): void {
  const options = { duration: 20_000 }
  if (recovered.includes('lyrics')) {
    toast.warning(
      'The lyrics file was damaged, so your last good version was opened. See File > Save history for others.',
      options,
    )
  }
  if (recovered.includes('lyrics-lost')) {
    toast.error(
      'The lyrics file is damaged and there is no earlier version. Please add the lyrics again.',
      options,
    )
  }
  if (recovered.includes('details')) {
    toast.warning(
      'The song details were damaged and have been restored. Check the title and the song file.',
      options,
    )
  }
}

const SAVE_TOAST = 'save-failed'

export const useProjectStore = create<ProjectStoreState>((set, get) => {
  const applyBundleToStores = (bundle: ProjectBundle, resetHistory = true) => {
    const port = bundle.media_server_port || get().mediaServerPort
    const durationMs = resolveBundleDurationMs(bundle)

    useEditorStore.getState().loadDoc(bundle.doc, resetHistory)

    const playback = usePlaybackStore.getState()
    playback.setIsPlaying(false)
    playback.setDurationMs(durationMs)
    playback.seekTo(0)

    loadBundleAudio(bundle, port)

    set({
      openingId: null,
      activeProject: bundle.project,
      activeBundle: bundle,
      hasVocals: bundle.has_vocals,
      mediaServerPort: port,
      saveLabel: 'Saved',
      saveError: null,
      lastSavedAt: bundle.project.modified || null,
      saveHistory: [],
    })

    const ui = useUiStore.getState()
    if (bundle.project.media?.missing) {
      ui.setRelinkMediaOpen(true)
    }
    ui.setView('workspace')
  }

  /** Show lyrics that were just written to disk. The previous lyrics stay one Undo away. */
  const adoptLyrics = (bundle: ProjectBundle, undoLabel: string) => {
    if (bundle.doc) useEditorStore.getState().replaceDoc(bundle.doc, undoLabel)
    set({
      activeProject: bundle.project,
      activeBundle: bundle,
      hasVocals: bundle.has_vocals,
      saveLabel: 'Saved',
      saveError: null,
      lastSavedAt: bundle.project.modified || Date.now(),
    })
  }

  let saving: Promise<boolean> | null = null

  const saveNow = async (reason: SaveReason): Promise<boolean> => {
    const { activeProject, activeBundle } = get()
    if (!activeProject || !activeBundle) return true

    // A running sync writes the lyrics itself; saving now could overwrite its result.
    if (useEditorStore.getState().locked && reason !== 'before-action') {
      if (reason === 'manual') toast.info('Your lyrics are saved when AI is done.')
      return !useEditorStore.getState().dirty
    }

    logAction('project', 'saveActiveProject', { projectId: activeProject.id, reason })
    // Words without a time are saved as they are. Only an export may fill in their times.
    // A drag that is still going on is not part of the lyrics yet.
    const finishedDoc = () => {
      const { doc, activeTransaction } = useEditorStore.getState()
      return activeTransaction?.baselineDoc ?? doc
    }
    const savedDoc = finishedDoc()
    const synced = isTimed(savedDoc, activeProject.synced)

    if (!isTauriRuntime()) {
      useEditorStore.getState().markClean()
      set((s) => ({
        saveLabel: 'Saved',
        lastSavedAt: Date.now(),
        activeBundle: s.activeBundle ? { ...s.activeBundle, doc: savedDoc } : null,
      }))
      logAction('project', 'saveActiveProject:ok', { projectId: activeProject.id, reason, preview: true })
      if (reason === 'manual') {
        toast.success('Saved project')
      }
      return true
    }

    set({ saveLabel: 'Saving…' })
    let modified: number
    try {
      const saved = await tauriApi.saveProject({
        projectId: activeProject.id,
        doc: savedDoc,
        meta: activeProject.meta,
        synced,
        reason,
      })
      modified = saved.modified
    } catch (err) {
      logError('project', 'saveActiveProject:error', err, { projectId: activeProject.id, reason })
      if (get().activeProject?.id !== activeProject.id) return false
      set({ saveLabel: 'Not saved', saveError: explainError(err, 'file') })
      // Leaving the project shows a window about it instead.
      if (reason !== 'switch' && reason !== 'exit') {
        toast.error(
          reason === 'autosave'
            ? 'Your last changes could not be saved. TuneText keeps trying.'
            : `Could not save: ${explainError(err, 'file')}`,
          { id: SAVE_TOAST },
        )
      }
      return false
    }

    logAction('project', 'saveActiveProject:ok', { projectId: activeProject.id, reason })
    const { activeProject: local, saveError } = get()
    if (local?.id !== activeProject.id) return true

    const isUnchanged =
      finishedDoc() === savedDoc &&
      local.meta === activeProject.meta &&
      local.synced === activeProject.synced
    if (isUnchanged) useEditorStore.getState().markClean()

    // Only the date and the "timed" sign are new. Everything else on screen may have changed since the save began.
    const project: Project = {
      ...local,
      modified,
      synced: local.synced === activeProject.synced ? synced : local.synced,
    }
    set((s) => ({
      saveLabel: isUnchanged ? 'Saved' : 'Unsaved',
      saveError: null,
      lastSavedAt: Date.now(),
      activeProject: project,
      activeBundle: s.activeBundle
        ? { ...s.activeBundle, project, doc: useEditorStore.getState().doc }
        : null,
    }))
    if (saveError) toast.dismiss(SAVE_TOAST)
    if (reason === 'manual') toast.success('Project saved')
    return true
  }

  return {
    projects: [],
    projectsLoading: false,
    openingId: null,
    activeProject: null,
    activeBundle: null,
    hasVocals: false,
    mediaServerPort: 0,
    mediaVersion: 1,
    reloadMedia: () => set((s) => ({ mediaVersion: s.mediaVersion + 1 })),
    saveLabel: 'Saved',
    lastSavedAt: null,
    saveError: null,
    saveHistory: [],

    initApp: async () => {
      logAction('project', 'initApp', { tauri: isTauriRuntime() })
      void useJobsStore.getState().initListeners()

      if (!isTauriRuntime()) {
        set({
          projects: BROWSER_DEMO_PROJECTS,
          projectsLoading: false,
        })
        useJobsStore.getState().setEngineStatus({
          state: 'idle',
          device: 'Browser Preview',
          model: null,
          vram_mb: null,
          ffmpeg_path: null,
        })
        return
      }

      set({ projectsLoading: true })
      try {
        const [projects, port, engineStatus, settings] = await Promise.all([
          tauriApi.listProjects().catch(() => [] as ProjectSummary[]),
          tauriApi.getMediaServerPort().catch(() => 0),
          tauriApi.getEngineStatus().catch(() => useJobsStore.getState().engineStatus),
          tauriApi.getSettings().catch(() => null),
        ])

        if (settings) {
          usePlaybackStore.getState().setAudioDelayMs(settings.latency_ms ?? 0)
        }

        set({
          projects,
          projectsLoading: false,
          mediaServerPort: port,
        })
        // After the project list: cut-off downloads start again now and need to know what is there.
        useJobsStore.getState().setEngineStatus(engineStatus)
        logAction('project', 'initApp:ready', { projectCount: projects.length, port })
      } catch (err) {
        logError('project', 'initApp:error', err)
        set({ projectsLoading: false })
      }
    },

    refreshProjects: async () => {
      if (!isTauriRuntime()) {
        logAction('project', 'refreshProjects', { count: BROWSER_DEMO_PROJECTS.length, preview: true })
        set({ projects: BROWSER_DEMO_PROJECTS })
        return
      }
      set({ projectsLoading: true })
      try {
        const projects = await tauriApi.listProjects()
        logAction('project', 'refreshProjects', { count: projects.length })
        set({ projects, projectsLoading: false })
      } catch (err) {
        logError('project', 'refreshProjects:error', err)
        set({ projectsLoading: false })
        toast.error(`Could not load projects: ${explainError(err, 'file')}`)
      }
    },

    openProject: async (projectId) => {
      logAction('project', 'openProject', { projectId })
      if (!isTauriRuntime()) {
        const bundle = createBrowserPreviewBundle()
        applyBundleToStores(bundle, true)
        return
      }

      set({ openingId: projectId })
      try {
        const bundle = await tauriApi.getProject(projectId)
        // Another project was clicked or created since: that one is on screen now.
        if (get().openingId !== projectId) return
        applyBundleToStores(bundle, true)
        reportRepairs(bundle)
        logAction('project', 'openProject:ok', { projectId: bundle.project.id, name: bundle.project.name })
      } catch (err) {
        logError('project', 'openProject:error', err, { projectId })
        if (get().openingId !== projectId) return
        set({ openingId: null })
        toast.error(`Could not open project: ${explainError(err, 'file')}`)
      }
    },

    closeProject: () => {
      const prevId = get().activeProject?.id ?? null
      logAction('project', 'closeProject', { projectId: prevId })
      soundEngine.dispose()
      const playback = usePlaybackStore.getState()
      playback.setIsPlaying(false)
      playback.setDurationMs(0)
      useEditorStore.getState().loadDoc(null, true)

      set({
        activeProject: null,
        activeBundle: null,
        hasVocals: false,
        saveLabel: 'Saved',
        saveError: null,
        saveHistory: [],
      })

      useUiStore.getState().setView('home')
      if (isTauriRuntime()) void get().refreshProjects()
    },

    createProject: async (params) => {
      logAction('project', 'createProject', {
        name: params.name,
        hasMedia: Boolean(params.mediaPath),
        mediaMode: params.mediaMode ?? null,
      })
      if (!isTauriRuntime()) {
        const demo = createBrowserPreviewBundle()
        demo.project.id = `demo-${Date.now()}`
        demo.project.name = params.name || 'Untitled Project'
        demo.project.meta = {
          title: params.meta.title || params.name || 'Untitled',
          artist: params.meta.artist || '',
          album: params.meta.album || '',
          language: params.meta.language || 'en',
        }
        applyBundleToStores(demo, true)
        set((s) => ({
          projects: [
            {
              id: demo.project.id,
              name: demo.project.name,
              title: demo.project.meta.title,
              artist: demo.project.meta.artist,
              album: demo.project.meta.album,
              created: Date.now(),
              modified: Date.now(),
              has_media: Boolean(params.mediaPath),
              media_kind: 'audio',
              media_missing: false,
              has_lyrics: true,
              synced: false,
              duration_ms: 214_500,
            },
            ...s.projects,
          ],
        }))
        logAction('project', 'createProject:ok', { projectId: demo.project.id, preview: true })
        toast.success(`Created "${demo.project.name}"`)
        return demo
      }

      try {
        const bundle = await tauriApi.createProject(params)
        applyBundleToStores(bundle, true)
        logAction('project', 'createProject:ok', { projectId: bundle.project.id, name: bundle.project.name })
        toast.success(`Created project "${bundle.project.name}"`)
        void get().refreshProjects()
        return bundle
      } catch (err) {
        logError('project', 'createProject:error', err, { name: params.name })
        toast.error(`Could not create project: ${explainError(err, 'file')}`)
        return null
      }
    },

    deleteProject: async (projectId) => {
      logAction('project', 'deleteProject', { projectId })
      if (!isTauriRuntime()) {
        const wasActive = get().activeProject?.id === projectId
        if (wasActive) {
          get().closeProject()
        }
        set((s) => ({
          projects: s.projects.filter((p) => p.id !== projectId),
        }))
        toast.success('Project removed')
        return
      }

      try {
        await tauriApi.deleteProject(projectId)
        usePendingLinks.getState().forget(projectId)
        useLyricsDrafts.getState().setDraft(projectId, null)
        const wasActive = get().activeProject?.id === projectId
        if (wasActive) {
          get().closeProject()
        }
        set((s) => ({
          projects: s.projects.filter((p) => p.id !== projectId),
        }))
        logAction('project', 'deleteProject:ok', { projectId })
        toast.success('Project deleted')
        // A list that was requested before the delete could still bring the project back.
        void get().refreshProjects()
      } catch (err) {
        logError('project', 'deleteProject:error', err, { projectId })
        toast.error(`Could not delete project: ${explainError(err, 'file')}`)
      }
    },

    renameProject: async (projectId, name) => {
      if (!name.trim() || !isTauriRuntime()) return
      logAction('project', 'renameProject', { projectId })
      try {
        await tauriApi.renameProject(projectId, name)
      } catch (err) {
        logError('project', 'renameProject:error', err, { projectId })
        toast.error(`Could not rename the project: ${explainError(err, 'file')}`)
      }
      await get().refreshProjects()
    },

    saveActiveProject: async (reason = 'manual') => {
      // One save at a time, so an older one can never land on top of a newer one.
      let waited = false
      while (saving) {
        waited = true
        await saving
      }
      if (waited && !useEditorStore.getState().dirty && reason !== 'manual') return true
      saving = saveNow(reason)
      try {
        return await saving
      } finally {
        saving = null
      }
    },

    loadSaveHistory: async () => {
      const { activeProject } = get()
      if (!activeProject || !isTauriRuntime()) {
        set({ saveHistory: [] })
        return
      }
      try {
        const saveHistory = await tauriApi.getSaveHistory(activeProject.id)
        logAction('project', 'loadSaveHistory', { projectId: activeProject.id, count: saveHistory.length })
        set({ saveHistory })
      } catch (err) {
        logError('project', 'loadSaveHistory:error', err, { projectId: activeProject.id })
        toast.error(`Could not load save history: ${explainError(err, 'file')}`)
      }
    },

    restoreSaveSnapshot: async (hash) => {
      const { activeProject } = get()
      if (!activeProject || !isTauriRuntime()) return false
      if (useEditorStore.getState().locked) {
        toast.info('Wait until AI is done, or cancel it, before restoring.')
        return false
      }
      logAction('project', 'restoreSaveSnapshot', { projectId: activeProject.id, hash })
      try {
        // What is on screen becomes a version too, so nothing is lost by going back.
        if (useEditorStore.getState().dirty) {
          await get().saveActiveProject('before-action')
          if (useEditorStore.getState().dirty) return false
        }
        const bundle = await tauriApi.restoreSaveSnapshot(activeProject.id, hash)
        if (get().activeProject?.id !== activeProject.id) return false
        adoptLyrics(bundle, 'Restore older version')
        logAction('project', 'restoreSaveSnapshot:ok', { projectId: activeProject.id, hash })
        toast.success('Older version restored. Undo brings back what you had.')
        return true
      } catch (err) {
        logError('project', 'restoreSaveSnapshot:error', err, { projectId: activeProject.id, hash })
        toast.error(`Could not restore that version: ${explainError(err, 'file')}`)
        return false
      }
    },

    relinkMedia: async (newPath) => {
      const { activeProject } = get()
      if (!activeProject || !isTauriRuntime()) return
      logAction('project', 'relinkMedia', { projectId: activeProject.id, newPath })
      try {
        const updated = await tauriApi.relinkMedia(activeProject.id, newPath)
        if (get().activeProject?.id !== activeProject.id) return

        const port = get().mediaServerPort
        const durationMs = updated.media?.duration_ms ?? usePlaybackStore.getState().durationMs
        usePlaybackStore.getState().setDurationMs(durationMs)

        if (port > 0 && updated.media && !updated.media.missing) {
          const mixUrl = mediaUrl(port, updated.id, 'media')
          void soundEngine.loadStems(mixUrl, null, durationMs)
        }

        set((s) => ({
          activeProject: updated,
          activeBundle: s.activeBundle
            ? { ...s.activeBundle, project: updated, has_vocals: false }
            : null,
          hasVocals: false,
        }))
        get().reloadMedia()
        useUiStore.getState().setRelinkMediaOpen(false)
        logAction('project', 'relinkMedia:ok', { projectId: activeProject.id })
        void get().refreshProjects()
        toast.success('Song file updated')
      } catch (err) {
        logError('project', 'relinkMedia:error', err, { projectId: activeProject.id, newPath })
        toast.error(`Could not use that file: ${explainError(err, 'file')}`)
      }
    },

    importLyricsText: async (kind, rawText) => {
      const { activeProject } = get()
      if (!activeProject) return false
      if (useEditorStore.getState().locked) {
        toast.info('Wait until AI is done, or cancel it, before adding lyrics.')
        return false
      }

      const { text, headings } =
        kind === 'txt' ? removeHeadings(rawText) : { text: rawText, headings: [] }
      logAction('project', 'importLyricsText', {
        projectId: activeProject.id,
        kind,
        chars: text.length,
      })

      if (!isTauriRuntime()) {
        const rawLines = text
          .split(/\r?\n/)
          .map((l) => l.trim())
          .filter(Boolean)
        const lines: Line[] = rawLines.map((lineText, idx) => {
          const start_ms = idx * 3000
          const end_ms = start_ms + 2800
          const tokens = lineText.split(/\s+/)
          const words = tokens.map((tok, wi) => ({
            text: wi < tokens.length - 1 ? `${tok} ` : tok,
            start_ms: Math.round(start_ms + (wi / Math.max(1, tokens.length)) * 2800),
          }))
          return { text: lineText, start_ms, end_ms, words }
        })
        const baseDoc = useEditorStore.getState().doc ?? createEmptyDocForProject(activeProject)
        const nextDoc: LyricsDoc = separateAddedLyrics({ ...baseDoc, lines })
        useEditorStore.getState().replaceDoc(nextDoc, 'Add lyrics')
        set((s) => ({
          activeBundle: s.activeBundle ? { ...s.activeBundle, doc: nextDoc } : null,
          saveLabel: 'Unsaved',
        }))
        useEditorStore.setState({ dirty: true })
        logAction('project', 'importLyricsText:ok', {
          projectId: activeProject.id,
          kind,
          lines: lines.length,
          preview: true,
        })
        toast.success(describeAddedLyrics(null, headings))
        return true
      }

      try {
        if (useEditorStore.getState().dirty) {
          await get().saveActiveProject('before-action')
          if (useEditorStore.getState().dirty) return false
        }
        const bundle = await tauriApi.importLyricsText(activeProject.id, kind, text)
        if (get().activeProject?.id !== activeProject.id) return false
        const doc = bundle.doc ? separateAddedLyrics(bundle.doc) : bundle.doc
        adoptLyrics({ ...bundle, doc }, 'Add lyrics')
        if (doc !== bundle.doc) {
          // The file on disk still has the background words mixed into the main lines.
          useEditorStore.setState({ dirty: true })
          set({ saveLabel: 'Unsaved' })
          await get().saveActiveProject('before-action')
        }
        logAction('project', 'importLyricsText:ok', {
          projectId: activeProject.id,
          kind,
          lines: bundle.doc?.lines.length ?? 0,
        })
        toast.success(describeAddedLyrics(doc, headings))
        return true
      } catch (err) {
        logError('project', 'importLyricsText:error', err, { projectId: activeProject.id, kind })
        toast.error(`Could not add lyrics: ${explainError(err, 'file')}`)
        return false
      }
    },

    applyJobResult: async (kind) => {
      const { activeProject, hasVocals } = get()
      if (!activeProject || !isTauriRuntime()) return false
      try {
        const bundle = await tauriApi.getProject(activeProject.id)
        const local = get().activeProject
        if (local?.id !== activeProject.id) return false

        if (kind === 'sync' || kind === 'resync') {
          adoptLyrics(bundle, 'Time with AI')
          if (bundle.has_vocals && !hasVocals) loadBundleAudio(bundle, get().mediaServerPort)
          return true
        }

        // Only the media changed, so keep whatever the user has typed since the job started.
        const editor = useEditorStore.getState()
        const project = editor.dirty ? { ...bundle.project, meta: local.meta } : bundle.project
        if (!editor.doc && bundle.doc) editor.loadDoc(bundle.doc, true)
        const durationMs = resolveBundleDurationMs(bundle)
        if (durationMs > 0) usePlaybackStore.getState().setDurationMs(durationMs)
        set({
          activeProject: project,
          activeBundle: { ...bundle, project, doc: useEditorStore.getState().doc },
          hasVocals: bundle.has_vocals,
        })
        if (kind === 'download') get().reloadMedia()
        loadBundleAudio(bundle, get().mediaServerPort)
        return true
      } catch (err) {
        logError('project', 'applyJobResult:error', err, { projectId: activeProject.id, kind })
        toast.error(`Could not load the result: ${explainError(err, 'file')}`)
        return false
      }
    },

    updateMeta: (patch) => {
      const { activeProject } = get()
      if (!activeProject || useEditorStore.getState().locked) return

      logAction('project', 'updateMeta', { keys: Object.keys(patch) })
      const nextMeta: SongMeta = { ...activeProject.meta, ...patch }
      const editor = useEditorStore.getState()
      if (editor.doc) {
        editor.mutateDoc(
          (doc) => ({
            ...doc,
            metadata: {
              ...doc.metadata,
              title: nextMeta.title,
              artist: nextMeta.artist,
              album: nextMeta.album,
              language: nextMeta.language,
            },
          }),
          { label: 'Update metadata', coalesceKey: 'meta' },
        )
      } else {
        useEditorStore.setState({ dirty: true })
      }

      set((s) => {
        if (!s.activeProject) return s
        const updatedProject: Project = { ...s.activeProject, meta: nextMeta }
        return {
          activeProject: updatedProject,
          activeBundle: s.activeBundle
            ? {
                ...s.activeBundle,
                project: updatedProject,
                doc: useEditorStore.getState().doc,
              }
            : null,
          saveLabel: 'Unsaved',
        }
      })
    },
  }
})

// Keep project saveLabel synchronized when editorStore marks the document dirty.
useEditorStore.subscribe((state, prevState) => {
  if (state.dirty && !prevState.dirty) {
    const { activeProject, saveLabel } = useProjectStore.getState()
    if (activeProject && saveLabel !== 'Saving…') {
      useProjectStore.setState({ saveLabel: 'Unsaved' })
    }
  }
})
