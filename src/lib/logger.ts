export type AppLogLevel = 'info' | 'warn' | 'error'

export interface AppLogEntry {
  id: number
  timestamp: number
  level: AppLogLevel
  category: string
  action: string
  detail?: unknown
}

export const MAX_LOG_ENTRIES = 1000

const INTERACTIVE_SELECTOR =
  'button, [role="button"], [role="menuitem"], [role="menuitemcheckbox"], [role="menuitemradio"], [role="tab"], a, select, [data-log-action]'

const INTERACTIVE_ROLES = new Set([
  'button',
  'menuitem',
  'menuitemcheckbox',
  'menuitemradio',
  'tab',
])

const INTERACTIVE_TAGS = new Set(['BUTTON', 'A', 'SELECT'])

let nextLogId = 1
const logBuffer: AppLogEntry[] = []
const subscribers = new Set<(logs: AppLogEntry[]) => void>()

function emit(): void {
  if (subscribers.size === 0) return
  const snapshot = logBuffer.slice()
  for (const cb of subscribers) {
    try {
      cb(snapshot)
    } catch {
      // Never allow a subscriber failure to break logging
    }
  }
}

function pushEntry(entry: AppLogEntry): AppLogEntry {
  logBuffer.push(entry)
  if (logBuffer.length > MAX_LOG_ENTRIES) {
    logBuffer.splice(0, logBuffer.length - MAX_LOG_ENTRIES)
  }
  emit()
  return entry
}

function serializeError(error: unknown): unknown {
  if (error instanceof Error) {
    return {
      name: error.name,
      message: error.message,
      stack: error.stack,
    }
  }
  if (typeof error === 'object' && error !== null) {
    return error
  }
  return String(error)
}

export function logAction(category: string, action: string, detail?: unknown): AppLogEntry {
  const entry: AppLogEntry = {
    id: nextLogId++,
    timestamp: Date.now(),
    level: 'info',
    category,
    action,
  }
  if (detail !== undefined) {
    entry.detail = detail
  }
  return pushEntry(entry)
}

export function logError(
  category: string,
  action: string,
  error: unknown,
  detail?: unknown,
): AppLogEntry {
  const serialized = serializeError(error)
  const payload =
    detail !== undefined
      ? { error: serialized, detail }
      : { error: serialized }

  return pushEntry({
    id: nextLogId++,
    timestamp: Date.now(),
    level: 'error',
    category,
    action,
    detail: payload,
  })
}

export function getAppLogs(): AppLogEntry[] {
  return logBuffer.slice()
}

export function clearAppLogs(): void {
  logBuffer.length = 0
  emit()
}

export function subscribeAppLogs(cb: (logs: AppLogEntry[]) => void): () => void {
  subscribers.add(cb)
  return () => {
    subscribers.delete(cb)
  }
}

interface ElementLike {
  tagName?: string
  id?: string
  textContent?: string | null
  getAttribute?: (name: string) => string | null
  closest?: (selector: string) => ElementLike | null
}

function resolveInteractiveElement(rawTarget: unknown): ElementLike | null {
  if (!rawTarget || typeof rawTarget !== 'object') return null
  const el = rawTarget as ElementLike

  if (typeof el.closest === 'function') {
    try {
      return el.closest(INTERACTIVE_SELECTOR)
    } catch {
      // Fallback below if selector check fails on mock target
    }
  }

  const tag = typeof el.tagName === 'string' ? el.tagName.toUpperCase() : ''
  const getAttr = typeof el.getAttribute === 'function' ? (k: string) => el.getAttribute!(k) : () => null
  const role = getAttr('role')
  const logAttr = getAttr('data-log-action')

  if (
    INTERACTIVE_TAGS.has(tag) ||
    (role && INTERACTIVE_ROLES.has(role)) ||
    Boolean(logAttr)
  ) {
    return el
  }

  return null
}

function extractControlLabel(el: ElementLike): string {
  const getAttr = typeof el.getAttribute === 'function' ? (k: string) => el.getAttribute!(k) : () => null
  const explicit = getAttr('data-log-action')?.trim()
  if (explicit) return explicit

  const ariaLabel = getAttr('aria-label')?.trim()
  if (ariaLabel) return ariaLabel

  const title = getAttr('title')?.trim()
  if (title) return title

  const text = typeof el.textContent === 'string'
    ? el.textContent.replace(/\s+/g, ' ').trim()
    : ''
  if (text) return text.slice(0, 80)

  const tag = typeof el.tagName === 'string' ? el.tagName.toLowerCase() : 'control'
  return el.id ? `${tag}#${el.id}` : tag
}

export function installActionLogger(target?: EventTarget): () => void {
  const clickTarget: EventTarget | undefined =
    target ?? (typeof document !== 'undefined' ? document : undefined)

  const cleanups: Array<() => void> = []

  if (clickTarget && typeof clickTarget.addEventListener === 'function') {
    const onClick = (event: Event) => {
      const rawTarget = (event as { target?: unknown }).target
      const control = resolveInteractiveElement(rawTarget)
      if (!control) return

      const getAttr =
        typeof control.getAttribute === 'function'
          ? (k: string) => control.getAttribute!(k)
          : () => null
      const action = extractControlLabel(control)
      const tag = typeof control.tagName === 'string' ? control.tagName.toLowerCase() : undefined
      const role = getAttr('role') ?? undefined
      const id = control.id || undefined

      logAction('ui.click', action, {
        ...(tag ? { tag } : {}),
        ...(role ? { role } : {}),
        ...(id ? { id } : {}),
      })
    }

    clickTarget.addEventListener('click', onClick, true)
    cleanups.push(() => {
      clickTarget.removeEventListener('click', onClick, true)
    })
  }

  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    const onError = (event: Event) => {
      const errEvent = event as ErrorEvent
      logError(
        'window',
        'error',
        errEvent.error ?? errEvent.message ?? 'Uncaught window error',
        {
          filename: errEvent.filename,
          lineno: errEvent.lineno,
          colno: errEvent.colno,
        },
      )
    }

    const onUnhandledRejection = (event: Event) => {
      const rejEvent = event as PromiseRejectionEvent
      logError('window', 'unhandledrejection', rejEvent.reason)
    }

    window.addEventListener('error', onError)
    window.addEventListener('unhandledrejection', onUnhandledRejection)
    cleanups.push(() => {
      window.removeEventListener('error', onError)
      window.removeEventListener('unhandledrejection', onUnhandledRejection)
    })
  }

  return () => {
    for (const fn of cleanups) {
      fn()
    }
  }
}
