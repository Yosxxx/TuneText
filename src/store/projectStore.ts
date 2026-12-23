import { create } from 'zustand'
import { toast } from 'sonner'
import {
  DEFAULT_KARAOKE_STYLE,
  type ImportLyricsKind,
  type KaraokeStyle,
  type Line,
  type LyricsDoc,
} from '@/types/lyrics'
import type {
  AutosaveMode,
  MediaMode,
  Project,
  ProjectBundle,
  ProjectSummary,
  SaveHistoryEntry,
  SaveReason,
  SequenceConfig,
  SongMeta,
} from '@/types/project'
import { isTauriRuntime, mediaUrl, tauriApi } from '@/lib/tauri'
import { interpolateRemainingParkedWords } from '@/lib/editOps'
import { logAction, logError } from '@/lib/logger'
import { soundEngine } from '@/engine/audio/soundEngine'
import { useEditorStore } from '@/store/editorStore'
import { usePlaybackStore } from '@/store/playbackStore'
import { useJobsStore } from '@/store/jobsStore'
import { useUiStore } from '@/store/uiStore'

export type SaveLabel = 'Saved' | 'Unsaved' | 'Saving…' | 'Save Error'

export interface ProjectStoreState {
  projects: ProjectSummary[]
  projectsLoading: boolean
  activeProject: Project | null
  activeBundle: ProjectBundle | null
  hasVocals: boolean
  mediaServerPort: number
  saveLabel: SaveLabel
  lastSavedAt: number | null
  autosaveMode: AutosaveMode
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
  saveActiveProject: (reason?: SaveReason) => Promise<void>
  loadSaveHistory: () => Promise<void>
  restoreSaveSnapshot: (hash: string) => Promise<void>
  relinkMedia: (newPath: string) => Promise<void>
  importLyricsText: (kind: ImportLyricsKind, text: string) => Promise<void>
  updateMeta: (patch: Partial<SongMeta>) => void
  updateSequence: (patch: Partial<SequenceConfig>) => void
  updateKaraokeStyle: (patch: Partial<KaraokeStyle>) => void
  setAutosaveMode: (mode: AutosaveMode) => void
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
      name: 'Midnight Signal (Studio Preview)',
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
      sequence: {
        preset: '16:9',
        width: 1920,
        height: 1080,
        fit: 'contain',
        audio_bg_style: 'blurred-art',
      },
      karaoke_style: { ...DEFAULT_KARAOKE_STYLE },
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
    name: 'Midnight Signal (Studio Preview)',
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

function createEmptyDocForProject(project: Project): LyricsDoc {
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

function normalizeKaraokeStyle(style?: Partial<KaraokeStyle> | null): KaraokeStyle {
  const merged: KaraokeStyle = {
    ...DEFAULT_KARAOKE_STYLE,
    ...(style ?? {}),
  }
  if (!merged.base_color || !merged.base_color.trim()) {
    merged.base_color = DEFAULT_KARAOKE_STYLE.base_color
  }
  if (!merged.active_color || !merged.active_color.trim()) {
    merged.active_color = DEFAULT_KARAOKE_STYLE.active_color
  }
  return merged
}

export const useProjectStore = create<ProjectStoreState>((set, get) => {
  const applyBundleToStores = (bundle: ProjectBundle, resetHistory = true) => {
    const normalizedStyle = normalizeKaraokeStyle(bundle.project.karaoke_style)
    const normalizedProject: Project = {
      ...bundle.project,
      karaoke_style: normalizedStyle,
    }
    const normalizedBundle: ProjectBundle = {
      ...bundle,
      project: normalizedProject,
    }

    const port = normalizedBundle.media_server_port || get().mediaServerPort
    const durationMs = resolveBundleDurationMs(normalizedBundle)

    useEditorStore.getState().loadDoc(normalizedBundle.doc, resetHistory)

    const playback = usePlaybackStore.getState()
    playback.setIsPlaying(false)
    playback.setDurationMs(durationMs)
    playback.seekTo(0)

    if (
      isTauriRuntime() &&
      port > 0 &&
      normalizedProject.media &&
      !normalizedProject.media.missing
    ) {
      const mixUrl = mediaUrl(port, normalizedProject.id, 'media')
      const vocalsUrl = normalizedBundle.has_vocals
        ? mediaUrl(port, normalizedProject.id, 'vocals')
        : null
      void soundEngine.loadStems(mixUrl, vocalsUrl)
    } else {
      void soundEngine.loadStems(null, null)
    }

    set({
      activeProject: normalizedProject,
      activeBundle: normalizedBundle,
      hasVocals: normalizedBundle.has_vocals,
      mediaServerPort: port,
      saveLabel: 'Saved',
      lastSavedAt: normalizedProject.modified || null,
      saveHistory: [],
    })

    const ui = useUiStore.getState()
    if (normalizedProject.media?.missing) {
      ui.setRelinkMediaOpen(true)
    }
    ui.setView('workspace')
  }

  return {
    projects: [],
    projectsLoading: false,
    activeProject: null,
    activeBundle: null,
    hasVocals: false,
    mediaServerPort: 0,
    saveLabel: 'Saved',
    lastSavedAt: null,
    autosaveMode: 'change',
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
          model: 'large-v3-turbo',
          vram_mb: null,
          nvenc_available: true,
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

        useJobsStore.getState().setEngineStatus(engineStatus)
        if (settings) {
          usePlaybackStore.getState().setAudioDelayMs(settings.latency_ms ?? 0)
        }

        set({
          projects,
          projectsLoading: false,
          mediaServerPort: port,
          autosaveMode: settings?.autosave_mode ?? 'change',
        })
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
        toast.error(`Failed to load projects: ${String(err)}`)
      }
    },

    openProject: async (projectId) => {
      logAction('project', 'openProject', { projectId })
      if (!isTauriRuntime()) {
        const bundle = createBrowserPreviewBundle()
        applyBundleToStores(bundle, true)
        return
      }

      try {
        const bundle = await tauriApi.getProject(projectId)
        applyBundleToStores(bundle, true)
        logAction('project', 'openProject:ok', { projectId: bundle.project.id, name: bundle.project.name })
      } catch (err) {
        logError('project', 'openProject:error', err, { projectId })
        toast.error(`Could not open project: ${String(err)}`)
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
        saveHistory: [],
      })

      useUiStore.getState().setView('home')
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
        toast.success(`Created "${demo.project.name}" (preview mode)`)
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
        toast.error(`Failed to create project: ${String(err)}`)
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
        toast.success('Project removed (preview mode)')
        return
      }

      try {
        await tauriApi.deleteProject(projectId)
        const wasActive = get().activeProject?.id === projectId
        if (wasActive) {
          get().closeProject()
        }
        set((s) => ({
          projects: s.projects.filter((p) => p.id !== projectId),
        }))
        logAction('project', 'deleteProject:ok', { projectId })
        toast.success('Project deleted')
      } catch (err) {
        logError('project', 'deleteProject:error', err, { projectId })
        toast.error(`Failed to delete project: ${String(err)}`)
      }
    },

    saveActiveProject: async (reason = 'manual') => {
      const { activeProject, activeBundle } = get()
      if (!activeProject || !activeBundle) return

      logAction('project', 'saveActiveProject', { projectId: activeProject.id, reason })
      const currentDoc = useEditorStore.getState().doc
      let docToSave = currentDoc
      if (docToSave) {
        const hasParked = docToSave.lines.some((l) => l.words?.some((w) => w._parked === true))
        if (hasParked) {
          docToSave = interpolateRemainingParkedWords(docToSave)
          useEditorStore.getState().mutateDoc(() => docToSave!, {
            skipHistory: true,
            label: 'Interpolate parked words',
          })
        }
      }

      if (!isTauriRuntime()) {
        useEditorStore.getState().markClean()
        set((s) => ({
          saveLabel: 'Saved',
          lastSavedAt: Date.now(),
          activeBundle: s.activeBundle ? { ...s.activeBundle, doc: docToSave } : null,
        }))
        logAction('project', 'saveActiveProject:ok', { projectId: activeProject.id, reason, preview: true })
        if (reason === 'manual') {
          toast.success('Saved project (preview mode)')
        }
        return
      }

      const savedDoc = docToSave
      set({ saveLabel: 'Saving…' })
      try {
        const updated = await tauriApi.saveProject({
          projectId: activeProject.id,
          doc: savedDoc,
          meta: activeProject.meta,
          sequence: activeProject.sequence,
          karaokeStyle: normalizeKaraokeStyle(activeProject.karaoke_style),
          synced: activeProject.synced,
          reason,
        })
        if (get().activeProject?.id !== activeProject.id) {
          return
        }
        const currentEditorState = useEditorStore.getState()
        const isUnchanged = currentEditorState.doc === savedDoc
        if (isUnchanged) {
          currentEditorState.markClean()
        }
        set((s) => ({
          saveLabel: isUnchanged ? 'Saved' : 'Unsaved',
          lastSavedAt: Date.now(),
          activeProject: updated,
          activeBundle: s.activeBundle
            ? {
                ...s.activeBundle,
                project: updated,
                doc: isUnchanged ? savedDoc : currentEditorState.doc,
              }
            : null,
        }))
        logAction('project', 'saveActiveProject:ok', { projectId: activeProject.id, reason })
        if (reason === 'manual') {
          toast.success('Project saved')
        }
        void get().refreshProjects()
      } catch (err) {
        logError('project', 'saveActiveProject:error', err, { projectId: activeProject.id, reason })
        set({ saveLabel: 'Save Error' })
        toast.error(`Save failed: ${String(err)}`)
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
        toast.error(`Failed to load save history: ${String(err)}`)
      }
    },

    restoreSaveSnapshot: async (hash) => {
      const { activeProject } = get()
      if (!activeProject || !isTauriRuntime()) return
      logAction('project', 'restoreSaveSnapshot', { projectId: activeProject.id, hash })
      try {
        const bundle = await tauriApi.restoreSaveSnapshot(activeProject.id, hash)
        applyBundleToStores(bundle, true)
        logAction('project', 'restoreSaveSnapshot:ok', { projectId: activeProject.id, hash })
        toast.success('Restored snapshot')
      } catch (err) {
        logError('project', 'restoreSaveSnapshot:error', err, { projectId: activeProject.id, hash })
        toast.error(`Failed to restore snapshot: ${String(err)}`)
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
          void soundEngine.loadStems(mixUrl, null)
        }

        set((s) => ({
          activeProject: updated,
          activeBundle: s.activeBundle
            ? { ...s.activeBundle, project: updated, has_vocals: false }
            : null,
          hasVocals: false,
        }))
        useUiStore.getState().setRelinkMediaOpen(false)
        logAction('project', 'relinkMedia:ok', { projectId: activeProject.id })
        void get().refreshProjects()
        toast.success('Media relinked')
      } catch (err) {
        logError('project', 'relinkMedia:error', err, { projectId: activeProject.id, newPath })
        toast.error(`Failed to relink media: ${String(err)}`)
      }
    },

    importLyricsText: async (kind, text) => {
      const { activeProject } = get()
      if (!activeProject) return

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
        const nextDoc: LyricsDoc = { ...baseDoc, lines }
        useEditorStore.getState().loadDoc(nextDoc, true)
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
        toast.success('Lyrics imported (preview mode)')
        return
      }

      try {
        const bundle = await tauriApi.importLyricsText(activeProject.id, kind, text)
        applyBundleToStores(bundle, true)
        logAction('project', 'importLyricsText:ok', {
          projectId: activeProject.id,
          kind,
          lines: bundle.doc?.lines.length ?? 0,
        })
        toast.success('Lyrics imported')
      } catch (err) {
        logError('project', 'importLyricsText:error', err, { projectId: activeProject.id, kind })
        toast.error(`Failed to import lyrics: ${String(err)}`)
      }
    },

    updateMeta: (patch) => {
      const { activeProject } = get()
      if (!activeProject) return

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

    updateSequence: (patch) => {
      if (!get().activeProject) return
      logAction('project', 'updateSequence', { patch })
      set((s) => {
        if (!s.activeProject) return s
        const updatedProject: Project = {
          ...s.activeProject,
          sequence: { ...s.activeProject.sequence, ...patch },
        }
        return {
          activeProject: updatedProject,
          activeBundle: s.activeBundle ? { ...s.activeBundle, project: updatedProject } : null,
          saveLabel: 'Unsaved',
        }
      })
      useEditorStore.setState({ dirty: true })
    },

    updateKaraokeStyle: (patch) => {
      if (!get().activeProject) return
      logAction('project', 'updateKaraokeStyle', { patch })
      set((s) => {
        if (!s.activeProject) return s
        const updatedProject: Project = {
          ...s.activeProject,
          karaoke_style: normalizeKaraokeStyle({
            ...s.activeProject.karaoke_style,
            ...patch,
          }),
        }
        return {
          activeProject: updatedProject,
          activeBundle: s.activeBundle ? { ...s.activeBundle, project: updatedProject } : null,
          saveLabel: 'Unsaved',
        }
      })
      useEditorStore.setState({ dirty: true })
    },

    setAutosaveMode: (autosaveMode) => {
      logAction('project', 'setAutosaveMode', { autosaveMode })
      set({ autosaveMode })
      if (isTauriRuntime()) {
        void tauriApi
          .getSettings()
          .then((settings) => tauriApi.saveSettings({ ...settings, autosave_mode: autosaveMode }))
          .catch((err) => {
            logError('project', 'setAutosaveMode:error', err, { autosaveMode })
          })
      }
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
