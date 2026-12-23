import { create } from 'zustand'

const STORAGE_KEY = 'tunetext.pendingLinks.v1'

function readLinks(): Record<string, string> {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}')
    if (!parsed || typeof parsed !== 'object') return {}
    return Object.fromEntries(
      Object.entries(parsed).filter((entry): entry is [string, string] => typeof entry[1] === 'string'),
    )
  } catch {
    return {}
  }
}

interface PendingLinksState {
  /** Song links waiting for the AI setup, by project id. Kept when the app restarts. */
  links: Record<string, string>
  setLink: (projectId: string, url: string | null) => void
  /** The last link each project tried, so a failed download can be tried again. */
  lastTried: Record<string, string>
  setLastTried: (projectId: string, url: string) => void
}

export const usePendingLinks = create<PendingLinksState>((set, get) => ({
  links: readLinks(),
  lastTried: {},
  setLastTried: (projectId, url) =>
    set((s) => ({ lastTried: { ...s.lastTried, [projectId]: url } })),
  setLink: (projectId, url) => {
    const { [projectId]: _old, ...links } = get().links
    if (url) links[projectId] = url
    set({ links })
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(links))
    } catch {
      // Without storage the link still waits until the app closes.
    }
  },
}))
