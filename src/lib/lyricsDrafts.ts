import { create } from 'zustand'
import { readProjectTexts, withProjectText, type ProjectTexts } from '@/lib/projectStorage'

const STORAGE_KEY = 'tunetext.lyricsDrafts.v1'

interface LyricsDraftsState {
  /** Lyrics typed into the Add lyrics window but not added yet, by project id. */
  drafts: ProjectTexts
  setDraft: (projectId: string, text: string | null) => void
}

export const useLyricsDrafts = create<LyricsDraftsState>((set) => ({
  drafts: readProjectTexts(STORAGE_KEY),
  setDraft: (projectId, text) =>
    set((s) => ({ drafts: withProjectText(STORAGE_KEY, s.drafts, projectId, text) })),
}))
