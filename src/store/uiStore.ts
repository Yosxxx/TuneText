import { create } from 'zustand'
import { toast } from 'sonner'
import { logAction } from '@/lib/logger'
import type { LyricSyncerSource } from '@/lib/lyricSync'
import { clampTimelinePps } from '@/lib/timelineZoom'
import {
  DOCK_STORAGE_KEY,
  LEGACY_DOCK_STORAGE_KEY,
  type StudioPanelId,
} from '@/lib/workspaceLayout'

export type StudioView = 'home' | 'workspace'
export type TimelineTool = 'select' | 'forward' | 'ripple' | 'razor' | 'hand'
export type LayoutPreset = 'sync' | 'timeline' | 'review'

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
    hint: 'Select & trim clips · Ctrl fine · Alt unsnap · Ctrl+Alt breath gap',
  },
  {
    id: 'forward',
    key: 'A',
    label: 'Track Forward',
    hint: 'Shift selected clip and all following clips together',
  },
  {
    id: 'ripple',
    key: 'B',
    label: 'Ripple Trim',
    hint: 'Trim edge and ripple downstream timing',
  },
  {
    id: 'razor',
    key: 'C',
    label: 'Razor Split',
    hint: 'Split line or word span at clicked timestamp',
  },
  {
    id: 'hand',
    key: 'H',
    label: 'Hand Pan',
    hint: 'Drag timeline horizontally to pan viewport',
  },
]

export type StudioContextMenuState =
  | { kind: 'line'; x: number; y: number; lineIdx: number; timeMs: number }
  | { kind: 'word'; x: number; y: number; lineIdx: number; wordIdx: number; timeMs: number }
  | { kind: 'breath_gap'; x: number; y: number; lineIdx: number; wordIdx: number; timeMs: number }
  | { kind: 'timeline'; x: number; y: number; timeMs: number }
  | { kind: 'monitor'; x: number; y: number }

export interface HoldTPreview {
  lineIdx: number
  wordIdx: number
  startMs: number
}

export interface PanelFocusRequest {
  id: StudioPanelId
  nonce: number
}

let nextPanelFocusNonce = 1

export interface UiStoreState {
  view: StudioView
  activeTool: TimelineTool
  snap: boolean
  follow: boolean
  pps: number
  fitTimelineNonce: number
  layoutPreset: LayoutPreset
  layoutApplyNonce: number
  panelFocusRequest: PanelFocusRequest | null
  lyricSyncerSource: LyricSyncerSource
  karaokePreview: boolean
  holdTPreview: HoldTPreview | null
  newProjectOpen: boolean
  audioDelayOpen: boolean
  saveHistoryOpen: boolean
  commandPaletteOpen: boolean
  shortcutsOpen: boolean
  relinkMediaOpen: boolean
  lyricsImportOpen: boolean
  lrclibSearchOpen: boolean
  resyncOpen: boolean
  resyncRange: [number, number] | null
  exportVideoOpen: boolean
  engineSetupOpen: boolean
  contextMenu: StudioContextMenuState | null

  setView: (view: StudioView) => void
  setTool: (tool: TimelineTool) => void
  toggleSnap: () => void
  toggleFollow: () => void
  setPps: (pps: number) => void
  requestFitTimeline: () => void
  applyLayoutPreset: (preset: LayoutPreset) => void
  resetLayout: () => void
  focusPanel: (id: StudioPanelId) => void
  setLyricSyncerSource: (src: LyricSyncerSource) => void
  toggleKaraokePreview: () => void
  setHoldTPreview: (preview: HoldTPreview | null) => void
  setNewProjectOpen: (open: boolean) => void
  setAudioDelayOpen: (open: boolean) => void
  setSaveHistoryOpen: (open: boolean) => void
  setCommandPaletteOpen: (open: boolean) => void
  setShortcutsOpen: (open: boolean) => void
  setRelinkMediaOpen: (open: boolean) => void
  setLyricsImportOpen: (open: boolean) => void
  setLrclibSearchOpen: (open: boolean) => void
  openResyncDialog: (range: [number, number]) => void
  setResyncOpen: (open: boolean) => void
  setExportVideoOpen: (open: boolean) => void
  setEngineSetupOpen: (open: boolean) => void
  openContextMenu: (menu: StudioContextMenuState) => void
  closeContextMenu: () => void
}

export const useUiStore = create<UiStoreState>((set) => ({
  view: 'home',
  activeTool: 'select',
  snap: true,
  follow: true,
  pps: 80,
  fitTimelineNonce: 0,
  layoutPreset: 'sync',
  layoutApplyNonce: 0,
  panelFocusRequest: null,
  lyricSyncerSource: 'both',
  karaokePreview: true,
  holdTPreview: null,

  newProjectOpen: false,
  audioDelayOpen: false,
  saveHistoryOpen: false,
  commandPaletteOpen: false,
  shortcutsOpen: false,
  relinkMediaOpen: false,
  lyricsImportOpen: false,
  lrclibSearchOpen: false,
  resyncOpen: false,
  resyncRange: null,
  exportVideoOpen: false,
  engineSetupOpen: false,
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
    const clamped = clampTimelinePps(pps)
    logAction('ui.action', 'setPps', { pps: clamped })
    set({ pps: clamped })
  },

  requestFitTimeline: () => {
    logAction('ui.action', 'fitTimeline')
    set((s) => ({ fitTimelineNonce: s.fitTimelineNonce + 1 }))
  },

  applyLayoutPreset: (layoutPreset) => {
    logAction('ui.action', 'applyLayoutPreset', { preset: layoutPreset })
    set((s) => ({
      layoutPreset,
      layoutApplyNonce: s.layoutApplyNonce + 1,
    }))
  },

  resetLayout: () => {
    logAction('ui.action', 'resetLayout')
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.removeItem(DOCK_STORAGE_KEY)
        localStorage.removeItem(LEGACY_DOCK_STORAGE_KEY)
      }
    } catch {
      // ignore storage errors
    }
    set((s) => ({
      layoutPreset: 'sync',
      layoutApplyNonce: s.layoutApplyNonce + 1,
    }))
    toast.success('Workspace layout reset to Sync preset')
  },

  focusPanel: (id) => {
    const nonce = nextPanelFocusNonce++
    logAction('ui.action', 'focusPanel', { id })
    set({ panelFocusRequest: { id, nonce } })
  },

  setLyricSyncerSource: (lyricSyncerSource) => {
    logAction('ui.action', 'setLyricSyncerSource', { source: lyricSyncerSource })
    set({ lyricSyncerSource })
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
  setCommandPaletteOpen: (commandPaletteOpen) => {
    logAction('ui.action', 'setCommandPaletteOpen', { open: commandPaletteOpen })
    set({ commandPaletteOpen })
  },
  setShortcutsOpen: (shortcutsOpen) => {
    logAction('ui.action', 'setShortcutsOpen', { open: shortcutsOpen })
    set({ shortcutsOpen })
  },
  setRelinkMediaOpen: (relinkMediaOpen) => {
    logAction('ui.action', 'setRelinkMediaOpen', { open: relinkMediaOpen })
    set({ relinkMediaOpen })
  },
  setLyricsImportOpen: (lyricsImportOpen) => {
    logAction('ui.action', 'setLyricsImportOpen', { open: lyricsImportOpen })
    set({ lyricsImportOpen })
  },
  setLrclibSearchOpen: (lrclibSearchOpen) => {
    logAction('ui.action', 'setLrclibSearchOpen', { open: lrclibSearchOpen })
    set({ lrclibSearchOpen })
  },
  openResyncDialog: (resyncRange) => {
    logAction('ui.action', 'openResyncDialog', { resyncRange })
    set({ resyncRange, resyncOpen: true })
  },
  setResyncOpen: (resyncOpen) => {
    logAction('ui.action', 'setResyncOpen', { open: resyncOpen })
    set({ resyncOpen })
  },
  setExportVideoOpen: (exportVideoOpen) => {
    logAction('ui.action', 'setExportVideoOpen', { open: exportVideoOpen })
    set({ exportVideoOpen })
  },
  setEngineSetupOpen: (engineSetupOpen) => {
    logAction('ui.action', 'setEngineSetupOpen', { open: engineSetupOpen })
    set({ engineSetupOpen })
  },
  openContextMenu: (contextMenu) => set({ contextMenu }),
  closeContextMenu: () => set({ contextMenu: null }),
}))
