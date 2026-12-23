export type StudioPanelId =
  | 'program'
  | 'timeline'
  | 'tools'
  | 'lyrics'
  | 'wordbank'
  | 'inspector'
  | 'projectSync'

export const DOCK_STORAGE_KEY = 'tunetext.dock.v2'
export const LEGACY_DOCK_STORAGE_KEY = 'tunetext.dock.v1'

export const REQUIRED_PANELS: readonly StudioPanelId[] = [
  'program',
  'timeline',
  'tools',
  'lyrics',
  'wordbank',
  'inspector',
  'projectSync',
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
    title: 'Program',
    minWidth: 280,
    minHeight: 200,
  },
  timeline: {
    id: 'timeline',
    title: 'Timeline',
    minWidth: 320,
    minHeight: 140,
  },
  tools: {
    id: 'tools',
    title: 'Tools',
    minWidth: 44,
    minHeight: 44,
  },
  lyrics: {
    id: 'lyrics',
    title: 'Lyrics',
    minWidth: 200,
    minHeight: 160,
  },
  wordbank: {
    id: 'wordbank',
    title: 'Word Bank',
    minWidth: 200,
    minHeight: 160,
  },
  inspector: {
    id: 'inspector',
    title: 'Inspector',
    minWidth: 220,
    minHeight: 160,
  },
  projectSync: {
    id: 'projectSync',
    title: 'Project / AI',
    minWidth: 240,
    minHeight: 180,
  },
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
 * Validates a saved v2 layout that may have one or more panels intentionally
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
