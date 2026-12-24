export type StudioPanelId =
  | 'program'
  | 'timeline'
  | 'lyrics'
  | 'inspector'
  | 'sync'

export const DOCK_STORAGE_KEY = 'tunetext.dock.v4'
export const LEGACY_DOCK_STORAGE_KEYS = [
  'tunetext.dock.v1',
  'tunetext.dock.v2',
  'tunetext.dock.v3',
] as const

export const REQUIRED_PANELS: readonly StudioPanelId[] = [
  'program',
  'timeline',
  'lyrics',
  'inspector',
  'sync',
] as const

export interface PanelMeta {
  id: StudioPanelId
  title: string
  minWidth: number
  minHeight: number
}

export const PANEL_META: Record<StudioPanelId, PanelMeta> = {
  program: {
    id: 'program',
    title: 'Preview',
    minWidth: 280,
    minHeight: 200,
  },
  timeline: {
    id: 'timeline',
    title: 'Timeline',
    minWidth: 320,
    minHeight: 140,
  },
  lyrics: {
    id: 'lyrics',
    title: 'Lyrics',
    minWidth: 200,
    minHeight: 160,
  },
  inspector: {
    id: 'inspector',
    title: 'Edit',
    minWidth: 220,
    minHeight: 160,
  },
  sync: {
    id: 'sync',
    title: 'Steps',
    minWidth: 240,
    minHeight: 180,
  },
}

export interface PanelPlace {
  /** The panel to open next to. Left out: along the edge of the whole window. */
  next?: StudioPanelId
  direction: 'left' | 'right' | 'above' | 'below' | 'within'
}

/** Where a closed panel belongs. The first place whose neighbour is open is used. */
const HOME_PLACES: Record<StudioPanelId, readonly PanelPlace[]> = {
  lyrics: [{ next: 'program', direction: 'left' }, { next: 'sync', direction: 'left' }],
  program: [
    { next: 'lyrics', direction: 'right' },
    { next: 'sync', direction: 'left' },
    { next: 'inspector', direction: 'left' },
  ],
  sync: [{ next: 'inspector', direction: 'within' }, { next: 'program', direction: 'right' }],
  inspector: [{ next: 'sync', direction: 'within' }, { next: 'program', direction: 'right' }],
  timeline: [{ direction: 'below' }],
}

export function findPanelPlace(id: StudioPanelId, open: readonly StudioPanelId[]): PanelPlace {
  return (
    HOME_PLACES[id].find((place) => !place.next || open.includes(place.next)) ??
    (open.includes('timeline') ? { next: 'timeline', direction: 'above' } : { direction: 'right' })
  )
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function hasValidGrid(grid: unknown): boolean {
  if (!isPlainObject(grid)) return false
  if (!isPlainObject(grid.root)) return false
  if (typeof grid.width !== 'number' || !Number.isFinite(grid.width) || grid.width < 0) {
    return false
  }
  if (typeof grid.height !== 'number' || !Number.isFinite(grid.height) || grid.height < 0) {
    return false
  }
  return true
}

function hasRequiredPanels(panels: unknown): panels is Record<string, unknown> {
  if (!isPlainObject(panels)) return false
  return REQUIRED_PANELS.every(
    (id) => Object.prototype.hasOwnProperty.call(panels, id) && panels[id] != null,
  )
}

export function validateSerializedLayout(json: unknown): boolean {
  if (!isPlainObject(json)) return false
  if (!hasValidGrid(json.grid)) return false
  if (!hasRequiredPanels(json.panels)) return false
  return true
}

/**
 * Validates a saved layout that may have one or more panels intentionally
 * closed by the user (at least 1 known panel must remain open).
 */
export function validateRestorableLayout(json: unknown): boolean {
  if (!isPlainObject(json)) return false
  if (!hasValidGrid(json.grid)) return false
  const panels = json.panels
  if (!isPlainObject(panels)) return false
  const keys = Object.keys(panels)
  if (keys.length === 0) return false
  return keys.every(
    (k) => Object.prototype.hasOwnProperty.call(PANEL_META, k) && panels[k] != null,
  )
}

export type LayoutMigrationReason =
  | 'ok'
  | 'empty'
  | 'invalid_json'
  | 'invalid_structure'
  | 'missing_panels'

export interface LayoutMigrationResult {
  valid: boolean
  needsReset: boolean
  layout: Record<string, unknown> | null
  reason: LayoutMigrationReason
}

export function migrateOrResetLayout(
  raw: string | unknown | null | undefined,
): LayoutMigrationResult {
  if (raw == null || raw === '') {
    return { valid: false, needsReset: true, layout: null, reason: 'empty' }
  }

  let parsed: unknown = raw
  if (typeof raw === 'string') {
    try {
      parsed = JSON.parse(raw)
    } catch {
      return { valid: false, needsReset: true, layout: null, reason: 'invalid_json' }
    }
  }

  if (!isPlainObject(parsed) || !hasValidGrid(parsed.grid) || !isPlainObject(parsed.panels)) {
    return { valid: false, needsReset: true, layout: null, reason: 'invalid_structure' }
  }

  if (!hasRequiredPanels(parsed.panels)) {
    return { valid: false, needsReset: true, layout: null, reason: 'missing_panels' }
  }

  return { valid: true, needsReset: false, layout: parsed, reason: 'ok' }
}
