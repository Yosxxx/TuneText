/**
 * Text boxes keep what is typed until Enter or until the user leaves the box. Call this before
 * something that does not take the focus away by itself, such as saving with a key.
 */
export function commitTyping(): void {
  if (typeof document === 'undefined') return
  const active = document.activeElement
  if (
    (active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement) &&
    !active.closest('[role="dialog"]')
  ) {
    active.blur()
  }
}
