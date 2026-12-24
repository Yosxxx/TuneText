/** Small texts kept per project id, so they survive leaving the project and restarting the app. */
export type ProjectTexts = Record<string, string>

export function readProjectTexts(key: string): ProjectTexts {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(key) ?? '{}')
    if (!parsed || typeof parsed !== 'object') return {}
    return Object.fromEntries(
      Object.entries(parsed).filter((entry): entry is [string, string] => typeof entry[1] === 'string'),
    )
  } catch {
    return {}
  }
}

/** Set or remove one project's text, and store the result. */
export function withProjectText(
  key: string,
  texts: ProjectTexts,
  projectId: string,
  text: string | null,
): ProjectTexts {
  const { [projectId]: _old, ...next } = texts
  if (text) next[projectId] = text
  try {
    localStorage.setItem(key, JSON.stringify(next))
  } catch {
    // Without storage it still lasts until the app closes.
  }
  return next
}
