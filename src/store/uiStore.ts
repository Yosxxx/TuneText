import { create } from 'zustand'
import { toast } from 'sonner'
import { logAction } from '@/lib/logger'
import { parseVideoQuality, type SyncQuality, type VideoQuality } from '@/lib/format'
import { clampTimelinePps, USUAL_MIN_PPS } from '@/lib/timelineZoom'
import {
  DOCK_STORAGE_KEY,
  LEGACY_DOCK_STORAGE_KEYS,
  type StudioPanelId,
} from '@/lib/workspaceLayout'
import type { ExportFormat } from '@/types/lyrics'

export type StudioView = 'home' | 'workspace'
export type TimelineTool = 'select' | 'shift' | 'split'

export interface ToolMeta {
  id: TimelineTool
  key: string
  label: string
  hint: string
}

export const STUDIO_TOOLS: readonly ToolMeta[] = [
  {
    id: 'select',
    key: 'V',
    label: 'Select',
    hint: 'Click to select. Drag to move. Drag an edge to change when it starts or ends.',
  },
  {
    id: 'shift',
    key: 'A',
    label: 'Shift',
    hint: 'Drag a line to move it and everything after it.',
  },
  {
    id: 'split',
    key: 'C',
    label: 'Split',
    hint: 'Click a line to cut it in two.',
  },
]

export type StudioContextMenuState =
  | { kind: 'line'; x: number; y: number; lineIdx: number; timeMs: number; fromList?: boolean }
  | {
      kind: 'word'
      x: number
      y: number
      lineIdx: number
      wordIdx: number
      timeMs: number
      /** Opened in the Lyrics panel, where the mouse does not point at a time in the song. */
      fromList?: boolean
    }
  | { kind: 'breath_gap'; x: number; y: number; lineIdx: number; wordIdx: number; timeMs: number }
  | { kind: 'timeline'; x: number; y: number; timeMs: number }
  | { kind: 'monitor'; x: number; y: number }

export interface HoldTPreview {
  lineIdx: number
  wordIdx: number
  startMs: number
}

/** Where the user wants to go from the open project. */
export type LeaveTarget = 'home' | 'new-project' | 'exit'

export type AddLyricsTab = 'search' | 'paste' | 'file'

export interface PanelFocusRequest {
  id: StudioPanelId
  nonce: number
  /** Leave the panels alone when this one is closed or another one fills the window. */
  onlyIfOpen?: boolean
}

let nextPanelFocusNonce = 1

export interface UiStoreState {
  view: StudioView
  activeTool: TimelineTool
  snap: boolean
  follow: boolean
  pps: number
  /** Lowest zoom for this song in this window. */
  minPps: number
  fitTimelineNonce: number
  layoutApplyNonce: number
  panelFocusRequest: PanelFocusRequest | null
  /** Panels that are open, and the ones in front that can be seen. */
  panels: { open: StudioPanelId[]; visible: StudioPanelId[] }
  syncQuality: SyncQuality
  videoQuality: VideoQuality
  karaokePreview: boolean
  holdTPreview: HoldTPreview | null
  newProjectOpen: boolean
  audioDelayOpen: boolean
  saveHistoryOpen: boolean
  shortcutsOpen: boolean
  relinkMediaOpen: boolean
  addLyricsOpen: boolean
  addLyricsTab: AddLyricsTab
  resyncOpen: boolean
  resyncRange: [number, number] | null
  /** Export waiting for the user to decide what to do about words without a time. */
  pendingExport: ExportFormat | null
  engineSetupOpen: boolean
  guideOpen: boolean
  /** Set while the user wants to leave but the last changes could not be saved. */
  leaveBlocked: LeaveTarget | null
  /** Project being timed by hand, while the instructions are on screen. */
  handTimingId: string | null
  /** Project whose lyrics sync by themselves once the song, the words and AI are ready. */
  syncWhenReadyId: string | null
  contextMenu: StudioContextMenuState | null

  setView: (view: StudioView) => void
  setTool: (tool: TimelineTool) => void
  toggleSnap: () => void
  toggleFollow: () => void
  setPps: (pps: number) => void
  setMinPps: (minPps: number) => void
  requestFitTimeline: () => void
  resetLayout: () => void
  focusPanel: (id: StudioPanelId) => void
  /** Bring a panel to the front, but never open it again when the user closed it. */
  revealPanel: (id: StudioPanelId) => void
  setSyncQuality: (quality: SyncQuality) => void
  setVideoQuality: (quality: VideoQuality) => void
  toggleKaraokePreview: () => void
  setHoldTPreview: (preview: HoldTPreview | null) => void
  setNewProjectOpen: (open: boolean) => void
  setAudioDelayOpen: (open: boolean) => void
  setSaveHistoryOpen: (open: boolean) => void
  setShortcutsOpen: (open: boolean) => void
  setRelinkMediaOpen: (open: boolean) => void
  setAddLyricsOpen: (open: boolean) => void
  openAddLyrics: (tab: AddLyricsTab) => void
  openResyncDialog: (range: [number, number]) => void
  setResyncOpen: (open: boolean) => void
  setPendingExport: (format: ExportFormat | null) => void
  setEngineSetupOpen: (open: boolean) => void
  setLeaveBlocked: (target: LeaveTarget | null) => void
  setGuideOpen: (open: boolean) => void
  setPanels: (panels: { open: StudioPanelId[]; visible: StudioPanelId[] }) => void
  setHandTimingId: (projectId: string | null) => void
  setSyncWhenReadyId: (projectId: string | null) => void
  openContextMenu: (menu: StudioContextMenuState) => void
  closeContextMenu: () => void
}

const VIDEO_QUALITY_KEY = 'tunetext.videoQuality.v1'

function readVideoQuality(): VideoQuality {
  try {
    return parseVideoQuality(localStorage.getItem(VIDEO_QUALITY_KEY))
  } catch {
    return parseVideoQuality(null)
  }
}

export const useUiStore = create<UiStoreState>((set, get) => ({
  view: 'home',
  activeTool: 'select',
  snap: true,
  follow: true,
  pps: 80,
  minPps: USUAL_MIN_PPS,
  fitTimelineNonce: 0,
  layoutApplyNonce: 0,
  panelFocusRequest: null,
  panels: { open: [], visible: [] },
  syncQuality: 'balanced',
  videoQuality: readVideoQuality(),
  karaokePreview: true,
  holdTPreview: null,

  newProjectOpen: false,
  audioDelayOpen: false,
  saveHistoryOpen: false,
  shortcutsOpen: false,
  relinkMediaOpen: false,
  addLyricsOpen: false,
  addLyricsTab: 'search',
  resyncOpen: false,
  resyncRange: null,
  pendingExport: null,
  engineSetupOpen: false,
  guideOpen: false,
  leaveBlocked: null,
  handTimingId: null,
  syncWhenReadyId: null,
  contextMenu: null,

  setView: (view) => {
    logAction('ui.action', 'setView', { view })
    set({ view })
  },

  setTool: (activeTool) => {
    logAction('ui.action', 'setTool', { tool: activeTool })
    set({ activeTool })
  },

  toggleSnap: () =>
    set((s) => {
      const snap = !s.snap
      logAction('ui.action', 'toggleSnap', { snap })
      return { snap }
    }),

  toggleFollow: () =>
    set((s) => {
      const follow = !s.follow
      logAction('ui.action', 'toggleFollow', { follow })
      return { follow }
    }),

  setPps: (pps) => {
    const clamped = clampTimelinePps(pps, get().minPps)
    logAction('ui.action', 'setPps', { pps: clamped })
    set({ pps: clamped })
  },

  setMinPps: (minPps) => {
    if (get().minPps === minPps) return
    set((s) => ({ minPps, pps: Math.max(minPps, s.pps) }))
  },

  requestFitTimeline: () => {
    logAction('ui.action', 'fitTimeline')
    set((s) => ({ fitTimelineNonce: s.fitTimelineNonce + 1 }))
  },

  resetLayout: () => {
    logAction('ui.action', 'resetLayout')
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.removeItem(DOCK_STORAGE_KEY)
        for (const key of LEGACY_DOCK_STORAGE_KEYS) localStorage.removeItem(key)
      }
    } catch {
      // ignore storage errors
    }
    set((s) => ({ layoutApplyNonce: s.layoutApplyNonce + 1 }))
    toast.success('Layout reset')
  },

  focusPanel: (id) => {
    const nonce = nextPanelFocusNonce++
    logAction('ui.action', 'focusPanel', { id })
    set({ panelFocusRequest: { id, nonce } })
  },

  revealPanel: (id) =>
    set({ panelFocusRequest: { id, nonce: nextPanelFocusNonce++, onlyIfOpen: true } }),

  setVideoQuality: (videoQuality) => {
    logAction('ui.action', 'setVideoQuality', { quality: videoQuality })
    set({ videoQuality })
    try {
      localStorage.setItem(VIDEO_QUALITY_KEY, videoQuality)
    } catch {
      // Without storage the choice lasts until the app closes.
    }
  },

  setSyncQuality: (syncQuality) => {
    logAction('ui.action', 'setSyncQuality', { quality: syncQuality })
    set({ syncQuality })
  },

  toggleKaraokePreview: () =>
    set((s) => {
      const karaokePreview = !s.karaokePreview
      logAction('ui.action', 'toggleKaraokePreview', { karaokePreview })
      return { karaokePreview }
    }),

  setHoldTPreview: (holdTPreview) => set({ holdTPreview }),

  setNewProjectOpen: (newProjectOpen) => {
    logAction('ui.action', 'setNewProjectOpen', { open: newProjectOpen })
    set({ newProjectOpen })
  },
  setAudioDelayOpen: (audioDelayOpen) => {
    logAction('ui.action', 'setAudioDelayOpen', { open: audioDelayOpen })
    set({ audioDelayOpen })
  },
  setSaveHistoryOpen: (saveHistoryOpen) => {
    logAction('ui.action', 'setSaveHistoryOpen', { open: saveHistoryOpen })
    set({ saveHistoryOpen })
  },
  setShortcutsOpen: (shortcutsOpen) => {
    logAction('ui.action', 'setShortcutsOpen', { open: shortcutsOpen })
    set({ shortcutsOpen })
  },
  setRelinkMediaOpen: (relinkMediaOpen) => {
    logAction('ui.action', 'setRelinkMediaOpen', { open: relinkMediaOpen })
    set({ relinkMediaOpen })
  },
  openAddLyrics: (addLyricsTab) => {
    logAction('ui.action', 'openAddLyrics', { tab: addLyricsTab })
    set({ addLyricsTab, addLyricsOpen: true })
  },
  setAddLyricsOpen: (addLyricsOpen) => {
    logAction('ui.action', 'setAddLyricsOpen', { open: addLyricsOpen })
    set({ addLyricsOpen })
  },
  openResyncDialog: (resyncRange) => {
    logAction('ui.action', 'openResyncDialog', { resyncRange })
    set({ resyncRange, resyncOpen: true })
  },
  setResyncOpen: (resyncOpen) => {
    logAction('ui.action', 'setResyncOpen', { open: resyncOpen })
    set({ resyncOpen })
  },
  setPendingExport: (pendingExport) => {
    logAction('ui.action', 'setPendingExport', { format: pendingExport })
    set({ pendingExport })
  },
  setLeaveBlocked: (leaveBlocked) => set({ leaveBlocked }),
  setGuideOpen: (guideOpen) => set({ guideOpen }),
  setPanels: (panels) =>
    set((s) =>
      // The layout reports very often. Only a real change may redraw the menus.
      s.panels.open.join() === panels.open.join() &&
      s.panels.visible.join() === panels.visible.join()
        ? s
        : { panels },
    ),
  setHandTimingId: (handTimingId) => set({ handTimingId }),
  setSyncWhenReadyId: (syncWhenReadyId) => set({ syncWhenReadyId }),
  setEngineSetupOpen: (engineSetupOpen) => {
    logAction('ui.action', 'setEngineSetupOpen', { open: engineSetupOpen })
    set({ engineSetupOpen })
  },
  openContextMenu: (contextMenu) => set({ contextMenu }),
  closeContextMenu: () => set({ contextMenu: null }),
}))
