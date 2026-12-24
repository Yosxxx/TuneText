import { create } from 'zustand'
import { readProjectTexts, withProjectText, type ProjectTexts } from '@/lib/projectStorage'

const WAITING_KEY = 'tunetext.pendingLinks.v1'
const LAST_TRIED_KEY = 'tunetext.lastLinks.v1'

interface PendingLinksState {
  /**
   * Song links that still have to arrive, by project id: they wait for the AI setup or are
   * downloading now. Kept when the app restarts, so a cut-off download starts again.
   */
  links: ProjectTexts
  setLink: (projectId: string, url: string | null) => void
  /** The last link each project tried, so a failed download can be tried again. */
  lastTried: ProjectTexts
  setLastTried: (projectId: string, url: string | null) => void
  /** The project has its song, or is gone. */
  forget: (projectId: string) => void
}

export const usePendingLinks = create<PendingLinksState>((set, get) => ({
  links: readProjectTexts(WAITING_KEY),
  setLink: (projectId, url) =>
    set((s) => ({ links: withProjectText(WAITING_KEY, s.links, projectId, url) })),
  lastTried: readProjectTexts(LAST_TRIED_KEY),
  setLastTried: (projectId, url) =>
    set((s) => ({ lastTried: withProjectText(LAST_TRIED_KEY, s.lastTried, projectId, url) })),
  forget: (projectId) => {
    if (get().links[projectId]) get().setLink(projectId, null)
    if (get().lastTried[projectId]) get().setLastTried(projectId, null)
  },
}))
