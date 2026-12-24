import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  DOCK_STORAGE_KEY,
  LEGACY_DOCK_STORAGE_KEYS,
  PANEL_META,
  REQUIRED_PANELS,
  findPanelPlace,
  migrateOrResetLayout,
  validateRestorableLayout,
  validateSerializedLayout,
  type StudioPanelId,
} from '../workspaceLayout.ts'

function makeValidLayout(panelIds: readonly StudioPanelId[] = REQUIRED_PANELS): Record<string, unknown> {
  const panels: Record<string, unknown> = {}
  for (const id of panelIds) {
    panels[id] = { id, contentComponent: id, title: PANEL_META[id].title }
  }
  return {
    grid: {
      root: { type: 'branch', data: [] },
      width: 1280,
      height: 800,
    },
    panels,
  }
}

describe('workspaceLayout', () => {
  it('uses bumped dock storage key and includes all 5 panels', () => {
    assert.equal(DOCK_STORAGE_KEY, 'tunetext.dock.v4')
    assert.deepEqual([...LEGACY_DOCK_STORAGE_KEYS], ['tunetext.dock.v1', 'tunetext.dock.v2', 'tunetext.dock.v3'])
    assert.equal(REQUIRED_PANELS.length, 5)
    assert.deepEqual(new Set(REQUIRED_PANELS), new Set([
      'program',
      'timeline',
      'lyrics',
      'inspector',
      'sync',
    ]))
  })

  it('defines metadata and positive minimum dimensions for every required panel', () => {
    for (const id of REQUIRED_PANELS) {
      const meta = PANEL_META[id]
      assert.equal(meta.id, id)
      assert.ok(meta.title.length > 0)
      assert.ok(meta.minWidth > 0)
      assert.ok(meta.minHeight > 0)
    }
    assert.deepEqual(
      REQUIRED_PANELS.map((id) => PANEL_META[id].title),
      ['Preview', 'Timeline', 'Lyrics', 'Edit', 'Steps'],
    )
  })

  it('validates complete serialized dockview layouts and rejects malformed or incomplete ones', () => {
    const valid = makeValidLayout()
    assert.equal(validateSerializedLayout(valid), true)

    assert.equal(validateSerializedLayout(null), false)
    assert.equal(validateSerializedLayout([]), false)
    assert.equal(validateSerializedLayout({ grid: { root: {}, width: -1, height: 100 }, panels: valid.panels }), false)

    const missingEdit = makeValidLayout(REQUIRED_PANELS.filter((id) => id !== 'inspector'))
    assert.equal(validateSerializedLayout(missingEdit), false)
  })

  it('migrateOrResetLayout accepts valid layouts and resets missing-panel, v1-shaped, or corrupt layouts', () => {
    const valid = makeValidLayout()
    const okResult = migrateOrResetLayout(JSON.stringify(valid))
    assert.equal(okResult.valid, true)
    assert.equal(okResult.needsReset, false)
    assert.equal(okResult.reason, 'ok')
    assert.deepEqual(okResult.layout, valid)

    const emptyRes = migrateOrResetLayout(null)
    assert.deepEqual(emptyRes, { valid: false, needsReset: true, layout: null, reason: 'empty' })

    const invalidJsonRes = migrateOrResetLayout('{not-json')
    assert.deepEqual(invalidJsonRes, { valid: false, needsReset: true, layout: null, reason: 'invalid_json' })

    const badStructRes = migrateOrResetLayout({ grid: null, panels: {} })
    assert.deepEqual(badStructRes, { valid: false, needsReset: true, layout: null, reason: 'invalid_structure' })

    // Simulate legacy v1 layout that predates standalone 'tools' panel
    const v1Layout = makeValidLayout(REQUIRED_PANELS.filter((id) => id !== 'inspector'))
    const v1Res = migrateOrResetLayout(JSON.stringify(v1Layout))
    assert.deepEqual(v1Res, { valid: false, needsReset: true, layout: null, reason: 'missing_panels' })
  })

  it('validateRestorableLayout preserves user-closed panels while rejecting empty or unknown panels', () => {
    const partial = makeValidLayout(['program', 'timeline', 'lyrics'])
    assert.equal(validateRestorableLayout(partial), true)
    assert.equal(validateRestorableLayout(makeValidLayout([])), false)
    assert.equal(
      validateRestorableLayout({
        grid: { root: { type: 'branch', data: [] }, width: 1280, height: 800 },
        panels: { unknownPanel: { id: 'unknownPanel' } },
      }),
      false,
    )
  })

  it('opens a closed panel where it belongs, whatever else is open', () => {
    const without = (...closed: StudioPanelId[]) => REQUIRED_PANELS.filter((id) => !closed.includes(id))
    assert.deepEqual(findPanelPlace('timeline', without('timeline')), { direction: 'below' })
    assert.deepEqual(findPanelPlace('lyrics', without('lyrics')), { next: 'program', direction: 'left' })
    assert.deepEqual(findPanelPlace('lyrics', without('lyrics', 'program')), { next: 'sync', direction: 'left' })
    assert.deepEqual(findPanelPlace('inspector', without('inspector')), { next: 'sync', direction: 'within' })
    assert.deepEqual(findPanelPlace('sync', ['timeline']), { next: 'timeline', direction: 'above' })
    for (const id of REQUIRED_PANELS) assert.ok(findPanelPlace(id, []).direction)
  })
})
