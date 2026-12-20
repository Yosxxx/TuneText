import { create } from 'zustand'
import { toast } from 'sonner'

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

export interface UiStoreState {
  view: StudioView
  activeTool: TimelineTool
  snap: boolean
  follow: boolean
  pps: number
  layoutPreset: LayoutPreset
  layoutApplyNonce: number
  karaokePreview: boolean
  holdTPreview: HoldTPreview | null
  newProjectOpen: boolean
  legacyImportOpen: boolean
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
  applyLayoutPreset: (preset: LayoutPreset) => void
  resetLayout: () => void
  toggleKaraokePreview: () => void
  setHoldTPreview: (preview: HoldTPreview | null) => void
  setNewProjectOpen: (open: boolean) => void
  setLegacyImportOpen: (open: boolean) => void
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
  layoutPreset: 'sync',
  layoutApplyNonce: 0,
  karaokePreview: true,
  holdTPreview: null,

  newProjectOpen: false,
  legacyImportOpen: false,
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

  setView: (view) => set({ view }),
  setTool: (activeTool) => set({ activeTool }),
  toggleSnap: () => set((s) => ({ snap: !s.snap })),
  toggleFollow: () => set((s) => ({ follow: !s.follow })),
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

  toggleKaraokePreview: () => set((s) => ({ karaokePreview: !s.karaokePreview })),
  setHoldTPreview: (holdTPreview) => set({ holdTPreview }),

  setNewProjectOpen: (newProjectOpen) => set({ newProjectOpen }),
  setLegacyImportOpen: (legacyImportOpen) => set({ legacyImportOpen }),
  setAudioDelayOpen: (audioDelayOpen) => set({ audioDelayOpen }),
  setSaveHistoryOpen: (saveHistoryOpen) => set({ saveHistoryOpen }),
  setCommandPaletteOpen: (commandPaletteOpen) => set({ commandPaletteOpen }),
  setShortcutsOpen: (shortcutsOpen) => set({ shortcutsOpen }),
  setRelinkMediaOpen: (relinkMediaOpen) => set({ relinkMediaOpen }),
  setLyricsImportOpen: (lyricsImportOpen) => set({ lyricsImportOpen }),
  setLrclibSearchOpen: (lrclibSearchOpen) => set({ lrclibSearchOpen }),
  openResyncDialog: (resyncRange) => set({ resyncRange, resyncOpen: true }),
  setResyncOpen: (resyncOpen) => set({ resyncOpen }),
  setExportVideoOpen: (exportVideoOpen) => set({ exportVideoOpen }),
  setEngineSetupOpen: (engineSetupOpen) => set({ engineSetupOpen }),
  openContextMenu: (contextMenu) => set({ contextMenu }),
  closeContextMenu: () => set({ contextMenu: null }),
}))
