/** Every counter of timing problems looks the same: red when one of them is an error. */
export function problemClass(hasError: boolean): string {
  return `inline-flex h-6 items-center gap-1 rounded px-1.5 text-[11px] font-medium transition-colors ${
    hasError
      ? 'bg-status-err/15 text-status-err hover:bg-status-err/25'
      : 'bg-status-warn/15 text-status-warn hover:bg-status-warn/25'
  }`
}
