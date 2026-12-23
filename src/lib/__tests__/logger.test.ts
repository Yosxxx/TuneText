import { beforeEach, describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  MAX_LOG_ENTRIES,
  clearAppLogs,
  getAppLogs,
  installActionLogger,
  logAction,
  logError,
  subscribeAppLogs,
  type AppLogEntry,
} from '../logger.ts'

class MockEventTarget implements EventTarget {
  private listeners = new Map<string, Set<{ cb: EventListenerOrEventListenerObject; capture: boolean }>>()

  addEventListener(
    type: string,
    callback: EventListenerOrEventListenerObject | null,
    options?: boolean | AddEventListenerOptions,
  ): void {
    if (!callback) return
    const capture = typeof options === 'boolean' ? options : Boolean(options?.capture)
    let set = this.listeners.get(type)
    if (!set) {
      set = new Set()
      this.listeners.set(type, set)
    }
    set.add({ cb: callback, capture })
  }

  removeEventListener(
    type: string,
    callback: EventListenerOrEventListenerObject | null,
    options?: boolean | EventListenerOptions,
  ): void {
    if (!callback) return
    const capture = typeof options === 'boolean' ? options : Boolean(options?.capture)
    const set = this.listeners.get(type)
    if (!set) return
    for (const item of set) {
      if (item.cb === callback && item.capture === capture) {
        set.delete(item)
      }
    }
  }

  dispatchEvent(event: Event): boolean {
    const set = this.listeners.get(event.type)
    if (!set) return true
    for (const item of set) {
      if (typeof item.cb === 'function') {
        item.cb(event)
      } else {
        item.cb.handleEvent(event)
      }
    }
    return true
  }
}

describe('application logger', () => {
  beforeEach(() => {
    clearAppLogs()
  })

  it('records structured action and error entries and supports subscribers + clear', () => {
    const snapshots: AppLogEntry[][] = []
    const unsub = subscribeAppLogs((logs) => {
      snapshots.push(logs)
    })

    const a1 = logAction('ui.action', 'setTool', { tool: 'razor' })
    const e1 = logError('ipc', 'run_auto_sync:error', new Error('Worker offline'), { elapsedMs: 12 })

    assert.equal(a1.level, 'info')
    assert.equal(a1.category, 'ui.action')
    assert.equal(a1.action, 'setTool')
    assert.deepEqual(a1.detail, { tool: 'razor' })

    assert.equal(e1.level, 'error')
    assert.equal(e1.category, 'ipc')
    assert.equal(e1.action, 'run_auto_sync:error')
    const errDetail = e1.detail as { error: { name: string; message: string }; detail: { elapsedMs: number } }
    assert.equal(errDetail.error.name, 'Error')
    assert.equal(errDetail.error.message, 'Worker offline')
    assert.deepEqual(errDetail.detail, { elapsedMs: 12 })

    assert.equal(getAppLogs().length, 2)
    assert.equal(snapshots.length, 2)

    clearAppLogs()
    assert.equal(getAppLogs().length, 0)
    assert.equal(snapshots.length, 3)

    unsub()
    logAction('ui.action', 'afterUnsub')
    assert.equal(snapshots.length, 3)
  })

  it('caps the ring buffer at MAX_LOG_ENTRIES (1000) retaining the most recent entries', () => {
    assert.equal(MAX_LOG_ENTRIES, 1000)
    for (let i = 0; i < 1050; i++) {
      logAction('stress', `act-${i}`)
    }
    const logs = getAppLogs()
    assert.equal(logs.length, 1000)
    assert.equal(logs[0].action, 'act-50')
    assert.equal(logs[logs.length - 1].action, 'act-1049')
  })

  it('installActionLogger captures interactive control clicks and cleans up listener on dispose', () => {
    const target = new MockEventTarget()
    const dispose = installActionLogger(target)

    // Button click resolved via closest()
    const buttonEl = {
      tagName: 'BUTTON',
      id: 'play-btn',
      textContent: '  Play   Audio ',
      getAttribute: (k: string) => (k === 'aria-label' ? 'Play / Pause' : null),
    }
    const childIcon = {
      closest: (selector: string) => (selector.includes('button') ? buttonEl : null),
    }
    target.dispatchEvent({ type: 'click', target: childIcon } as unknown as Event)

    // Menuitem and tab without closest() (fallback tag/role detection)
    target.dispatchEvent({
      type: 'click',
      target: {
        tagName: 'DIV',
        textContent: 'Sync Layout',
        getAttribute: (k: string) => (k === 'role' ? 'menuitem' : null),
      },
    } as unknown as Event)

    target.dispatchEvent({
      type: 'click',
      target: {
        tagName: 'BUTTON',
        textContent: 'Lyric Settings',
        getAttribute: (k: string) => (k === 'role' ? 'tab' : null),
      },
    } as unknown as Event)

    // Non-interactive element should be ignored
    target.dispatchEvent({
      type: 'click',
      target: {
        tagName: 'DIV',
        textContent: 'Background canvas',
        getAttribute: () => null,
      },
    } as unknown as Event)

    const logs = getAppLogs()
    assert.equal(logs.length, 3)
    assert.equal(logs[0].category, 'ui.click')
    assert.equal(logs[0].action, 'Play / Pause')
    assert.deepEqual(logs[0].detail, { tag: 'button', id: 'play-btn' })
    assert.equal(logs[1].action, 'Sync Layout')
    assert.deepEqual(logs[1].detail, { tag: 'div', role: 'menuitem' })
    assert.equal(logs[2].action, 'Lyric Settings')
    assert.deepEqual(logs[2].detail, { tag: 'button', role: 'tab' })

    dispose()
    target.dispatchEvent({
      type: 'click',
      target: buttonEl,
    } as unknown as Event)
    assert.equal(getAppLogs().length, 3)
  })
})
