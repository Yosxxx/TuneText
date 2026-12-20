import { create } from 'zustand'
import { toast } from 'sonner'
import { DEFAULT_KARAOKE_STYLE, type KaraokeStyle, type Line, type LyricsDoc } from '@/types/lyrics'
import type {
  MediaMode,
  ProjectBundle,
  ProjectSummary,
  SaveReason,
  SequenceConfig,
  SongMeta,
} from '@/types/project'
import type { EngineStatus } from '@/types/jobs'
import { isTauriRuntime, tauriApi } from '@/lib/tauri'

export type StudioView = 'home' | 'workspace'
export type TimelineTool = 'select' | 'forward' | 'ripple' | 'razor' | 'hand'
export type StemMode = 'mix' | 'vocals' | 'blend'
export type LayoutPreset = 'sync' | 'timeline' | 'review'

export interface ToolMeta {
  id: TimelineTool
  key: string
  label: string
  hint: string
}

export const STUDIO_TOOLS: readonly ToolMeta[] = [
  { id: 'select', key: 'V', label: 'Select', hint: 'Select & trim clips · Ctrl fine · Alt unsnap · Ctrl+Alt breath gap' },
  { id: 'forward', key: 'A', label: 'Track Forward', hint: 'Shift selected clip and all following clips together' },
  { id: 'ripple', key: 'B', label: 'Ripple Trim', hint: 'Trim edge and ripple downstream timing' },
  { id: 'razor', key: 'C', label: 'Razor Split', hint: 'Split line or word span at clicked timestamp' },
  { id: 'hand', key: 'H', label: 'Hand Pan', hint: 'Drag timeline horizontally to pan viewport' },
]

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

export interface UiStoreState {
  // Navigation & projects
  view: StudioView
  projects: ProjectSummary[]
  projectsLoading: boolean
  activeBundle: ProjectBundle | null
  mediaServerPort: number

  // Timeline & workspace controls
  activeTool: TimelineTool
  snap: boolean
  follow: boolean
  stemMode: StemMode
  pps: number
  layoutPreset: LayoutPreset
  layoutApplyNonce: number

  // Document & save telemetry
  dirty: boolean
  saveLabel: string
  engineStatus: EngineStatus
  audioDelayMs: number

  // Selection & transport display state
  selectedLineIdx: number | null
  selectedWordIdx: number | null
  rangeAnchorIdx: number | null
  rangeEndIdx: number | null
  currentMs: number
  isPlaying: boolean
  karaokePreview: boolean

  // Dialog toggles
  newProjectOpen: boolean
  legacyImportOpen: boolean

  // Actions
  initApp: () => Promise<void>
  refreshProjects: () => Promise<void>
  setView: (view: StudioView) => void
  openProject: (projectId: string) => Promise<void>
  closeProject: () => void
  createProject: (params: {
    name: string
    meta: Partial<SongMeta>
    mediaPath?: string | null
    mediaMode?: MediaMode | null
  }) => Promise<ProjectBundle | null>
  deleteProject: (projectId: string) => Promise<void>
  importLegacyProject: (sourceDir: string, mediaMode?: MediaMode) => Promise<ProjectBundle | null>
  saveActiveProject: (reason?: SaveReason) => Promise<void>

  // Active document / metadata mutations
  updateDoc: (updater: (doc: LyricsDoc) => LyricsDoc) => void
  updateMeta: (patch: Partial<SongMeta>) => void
  updateSequence: (patch: Partial<SequenceConfig>) => void
  updateKaraokeStyle: (patch: Partial<KaraokeStyle>) => void

  // Tool & workspace controls
  setTool: (tool: TimelineTool) => void
  toggleSnap: () => void
  toggleFollow: () => void
  setStemMode: (mode: StemMode) => void
  setPps: (pps: number) => void
  applyLayoutPreset: (preset: LayoutPreset) => void
  resetLayout: () => void

  // Selection & transport
  selectLine: (lineIdx: number | null, wordIdx?: number | null) => void
  selectWord: (lineIdx: number, wordIdx: number) => void
  selectLineRange: (targetIdx: number) => void
  clearLineRange: () => void
  setCurrentMs: (ms: number) => void
  setIsPlaying: (playing: boolean) => void
  togglePlay: () => void
  toggleKaraokePreview: () => void

  // Engine & dialogs
  setEngineStatus: (status: EngineStatus) => void
  setNewProjectOpen: (open: boolean) => void
  setLegacyImportOpen: (open: boolean) => void
}

const DEFAULT_ENGINE_STATUS: EngineStatus = {
  state: 'idle',
  device: 'CUDA',
  model: 'large-v3-turbo',
  vram_mb: null,
  nvenc_available: true,
  ffmpeg_path: null,
}

export const useUiStore = create<UiStoreState>((set, get) => ({
  view: 'home',
  projects: [],
  projectsLoading: false,
  activeBundle: null,
  mediaServerPort: 0,

  activeTool: 'select',
  snap: true,
  follow: true,
  stemMode: 'mix',
  pps: 80,
  layoutPreset: 'sync',
  layoutApplyNonce: 0,

  dirty: false,
  saveLabel: 'Saved',
  engineStatus: DEFAULT_ENGINE_STATUS,
  audioDelayMs: 0,

  selectedLineIdx: 0,
  selectedWordIdx: 0,
  rangeAnchorIdx: null,
  rangeEndIdx: null,
  currentMs: 0,
  isPlaying: false,
  karaokePreview: true,

  newProjectOpen: false,
  legacyImportOpen: false,

  initApp: async () => {
    if (!isTauriRuntime()) {
      set({
        projects: BROWSER_DEMO_PROJECTS,
        projectsLoading: false,
        engineStatus: {
          ...DEFAULT_ENGINE_STATUS,
          state: 'idle',
          device: 'Browser Preview',
        },
      })
      return
    }

    set({ projectsLoading: true })
    try {
      const [projects, port, engineStatus, settings] = await Promise.all([
        tauriApi.listProjects().catch(() => [] as ProjectSummary[]),
        tauriApi.getMediaServerPort().catch(() => 0),
        tauriApi.getEngineStatus().catch(() => DEFAULT_ENGINE_STATUS),
        tauriApi.getSettings().catch(() => null),
      ])
      set({
        projects,
        projectsLoading: false,
        mediaServerPort: port,
        engineStatus,
        audioDelayMs: settings?.latency_ms ?? 0,
      })
    } catch {
      set({ projectsLoading: false })
    }
  },

  refreshProjects: async () => {
    if (!isTauriRuntime()) {
      set({ projects: BROWSER_DEMO_PROJECTS })
      return
    }
    set({ projectsLoading: true })
    try {
      const projects = await tauriApi.listProjects()
      set({ projects, projectsLoading: false })
    } catch (err) {
      set({ projectsLoading: false })
      toast.error(`Failed to load projects: ${String(err)}`)
    }
  },

  setView: (view) => set({ view }),

  openProject: async (projectId) => {
    if (!isTauriRuntime()) {
      const bundle = createBrowserPreviewBundle()
      set({
        activeBundle: bundle,
        view: 'workspace',
        dirty: false,
        saveLabel: 'Saved',
        selectedLineIdx: bundle.doc?.lines.length ? 0 : null,
        selectedWordIdx: bundle.doc?.lines[0]?.words?.length ? 0 : null,
        rangeAnchorIdx: null,
        rangeEndIdx: null,
        currentMs: bundle.doc?.lines[0]?.start_ms ?? 0,
        isPlaying: false,
      })
      return
    }

    try {
      const bundle = await tauriApi.getProject(projectId)
      const hasLines = Boolean(bundle.doc && bundle.doc.lines.length > 0)
      const hasFirstWord = Boolean(bundle.doc?.lines[0]?.words?.length)
      set({
        activeBundle: bundle,
        mediaServerPort: bundle.media_server_port || get().mediaServerPort,
        view: 'workspace',
        dirty: false,
        saveLabel: 'Saved',
        selectedLineIdx: hasLines ? 0 : null,
        selectedWordIdx: hasFirstWord ? 0 : null,
        rangeAnchorIdx: null,
        rangeEndIdx: null,
        currentMs: 0,
        isPlaying: false,
      })
    } catch (err) {
      toast.error(`Could not open project: ${String(err)}`)
    }
  },

  closeProject: () => {
    set({
      view: 'home',
      isPlaying: false,
    })
  },

  createProject: async (params) => {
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
      set((s) => ({
        activeBundle: demo,
        view: 'workspace',
        dirty: false,
        saveLabel: 'Saved',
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
      toast.success(`Created "${demo.project.name}" (preview mode)`)
      return demo
    }

    try {
      const bundle = await tauriApi.createProject(params)
      set({
        activeBundle: bundle,
        mediaServerPort: bundle.media_server_port || get().mediaServerPort,
        view: 'workspace',
        dirty: false,
        saveLabel: 'Saved',
        selectedLineIdx: bundle.doc?.lines.length ? 0 : null,
        selectedWordIdx: null,
        rangeAnchorIdx: null,
        rangeEndIdx: null,
        currentMs: 0,
        isPlaying: false,
      })
      toast.success(`Created project "${bundle.project.name}"`)
      void get().refreshProjects()
      return bundle
    } catch (err) {
      toast.error(`Failed to create project: ${String(err)}`)
      return null
    }
  },

  deleteProject: async (projectId) => {
    if (!isTauriRuntime()) {
      set((s) => ({
        projects: s.projects.filter((p) => p.id !== projectId),
        activeBundle: s.activeBundle?.project.id === projectId ? null : s.activeBundle,
      }))
      toast.success('Project removed (preview mode)')
      return
    }

    try {
      await tauriApi.deleteProject(projectId)
      set((s) => ({
        projects: s.projects.filter((p) => p.id !== projectId),
        activeBundle: s.activeBundle?.project.id === projectId ? null : s.activeBundle,
        view: s.activeBundle?.project.id === projectId ? 'home' : s.view,
      }))
      toast.success('Project deleted')
    } catch (err) {
      toast.error(`Failed to delete project: ${String(err)}`)
    }
  },

  importLegacyProject: async (sourceDir, mediaMode = 'linked') => {
    if (!isTauriRuntime()) {
      toast.info('Legacy import requires the native TuneText Tauri runtime.')
      return null
    }
    try {
      const bundle = await tauriApi.importLegacyProject(sourceDir, mediaMode)
      set({
        activeBundle: bundle,
        mediaServerPort: bundle.media_server_port || get().mediaServerPort,
        view: 'workspace',
        dirty: false,
        saveLabel: 'Saved',
        selectedLineIdx: bundle.doc?.lines.length ? 0 : null,
        selectedWordIdx: bundle.doc?.lines[0]?.words?.length ? 0 : null,
        rangeAnchorIdx: null,
        rangeEndIdx: null,
        currentMs: 0,
        isPlaying: false,
        legacyImportOpen: false,
      })
      toast.success(`Imported "${bundle.project.name}"`)
      void get().refreshProjects()
      return bundle
    } catch (err) {
      toast.error(`Import failed: ${String(err)}`)
      return null
    }
  },

  saveActiveProject: async (reason = 'manual') => {
    const bundle = get().activeBundle
    if (!bundle) return

    if (!isTauriRuntime()) {
      set({ dirty: false, saveLabel: 'Saved' })
      toast.success('Saved project (preview mode)')
      return
    }

    set({ saveLabel: 'Saving…' })
    try {
      const updated = await tauriApi.saveProject({
        projectId: bundle.project.id,
        doc: bundle.doc,
        meta: bundle.project.meta,
        sequence: bundle.project.sequence,
        karaokeStyle: bundle.project.karaoke_style,
        synced: bundle.project.synced,
        reason,
      })
      set((s) => ({
        dirty: false,
        saveLabel: 'Saved',
        activeBundle: s.activeBundle ? { ...s.activeBundle, project: updated } : null,
      }))
      if (reason === 'manual') {
        toast.success('Project saved')
      }
      void get().refreshProjects()
    } catch (err) {
      set({ saveLabel: 'Save Error' })
      toast.error(`Save failed: ${String(err)}`)
    }
  },

  updateDoc: (updater) => {
    set((s) => {
      if (!s.activeBundle) return s
      const baseDoc: LyricsDoc = s.activeBundle.doc ?? {
        version: '1.0',
        metadata: {
          title: s.activeBundle.project.meta.title,
          artist: s.activeBundle.project.meta.artist,
          album: s.activeBundle.project.meta.album,
          duration_ms: s.activeBundle.project.media?.duration_ms ?? 0,
          instrumental: false,
          language: s.activeBundle.project.meta.language || 'en',
        },
        lines: [],
      }
      const nextDoc = updater(baseDoc)
      return {
        activeBundle: { ...s.activeBundle, doc: nextDoc },
        dirty: true,
        saveLabel: 'Unsaved',
      }
    })
  },

  updateMeta: (patch) => {
    set((s) => {
      if (!s.activeBundle) return s
      const nextMeta = { ...s.activeBundle.project.meta, ...patch }
      const nextDoc = s.activeBundle.doc
        ? {
            ...s.activeBundle.doc,
            metadata: {
              ...s.activeBundle.doc.metadata,
              title: nextMeta.title,
              artist: nextMeta.artist,
              album: nextMeta.album,
              language: nextMeta.language,
            },
          }
        : null
      return {
        activeBundle: {
          ...s.activeBundle,
          project: { ...s.activeBundle.project, meta: nextMeta },
          doc: nextDoc,
        },
        dirty: true,
        saveLabel: 'Unsaved',
      }
    })
  },

  updateSequence: (patch) => {
    set((s) => {
      if (!s.activeBundle) return s
      return {
        activeBundle: {
          ...s.activeBundle,
          project: {
            ...s.activeBundle.project,
            sequence: { ...s.activeBundle.project.sequence, ...patch },
          },
        },
        dirty: true,
        saveLabel: 'Unsaved',
      }
    })
  },

  updateKaraokeStyle: (patch) => {
    set((s) => {
      if (!s.activeBundle) return s
      return {
        activeBundle: {
          ...s.activeBundle,
          project: {
            ...s.activeBundle.project,
            karaoke_style: { ...s.activeBundle.project.karaoke_style, ...patch },
          },
        },
        dirty: true,
        saveLabel: 'Unsaved',
      }
    })
  },

  setTool: (activeTool) => set({ activeTool }),
  toggleSnap: () => set((s) => ({ snap: !s.snap })),
  toggleFollow: () => set((s) => ({ follow: !s.follow })),
  setStemMode: (stemMode) => set({ stemMode }),
  setPps: (pps) => set({ pps: Math.max(15, Math.min(600, Math.round(pps))) }),

  applyLayoutPreset: (layoutPreset) =>
    set((s) => ({
      layoutPreset,
      layoutApplyNonce: s.layoutApplyNonce + 1,
    })),

  resetLayout: () => {
    try {
      localStorage.removeItem('tunetext.dock.v1')
    } catch {
      // ignore storage errors
    }
    set((s) => ({
      layoutPreset: 'sync',
      layoutApplyNonce: s.layoutApplyNonce + 1,
    }))
    toast.success('Workspace layout reset to Sync preset')
  },

  selectLine: (lineIdx, wordIdx = null) =>
    set({
      selectedLineIdx: lineIdx,
      selectedWordIdx: wordIdx,
      rangeAnchorIdx: lineIdx,
      rangeEndIdx: null,
    }),

  selectWord: (lineIdx, wordIdx) =>
    set({
      selectedLineIdx: lineIdx,
      selectedWordIdx: wordIdx,
      rangeAnchorIdx: lineIdx,
      rangeEndIdx: null,
    }),

  selectLineRange: (targetIdx) =>
    set((s) => {
      const anchor = s.rangeAnchorIdx ?? s.selectedLineIdx ?? targetIdx
      return {
        selectedLineIdx: targetIdx,
        selectedWordIdx: null,
        rangeAnchorIdx: anchor,
        rangeEndIdx: targetIdx,
      }
    }),

  clearLineRange: () => set({ rangeAnchorIdx: null, rangeEndIdx: null }),

  setCurrentMs: (ms) => set({ currentMs: Math.max(0, Math.round(ms)) }),
  setIsPlaying: (isPlaying) => set({ isPlaying }),
  togglePlay: () => set((s) => ({ isPlaying: !s.isPlaying })),
  toggleKaraokePreview: () => set((s) => ({ karaokePreview: !s.karaokePreview })),

  setEngineStatus: (engineStatus) => set({ engineStatus }),
  setNewProjectOpen: (newProjectOpen) => set({ newProjectOpen }),
  setLegacyImportOpen: (legacyImportOpen) => set({ legacyImportOpen }),
}))
