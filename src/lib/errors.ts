/** What the user was doing. It decides the advice when the error itself says nothing useful. */
export type ErrorContext = 'ai' | 'setup' | 'download' | 'search' | 'file'

const ADVICE: Record<ErrorContext, string> = {
  ai: 'The AI stopped unexpectedly. Try again. If it keeps happening, choose File > Set up AI and run it once more.',
  setup: 'The setup could not finish. Check your internet connection, then start it again.',
  download: 'The song could not be downloaded. Try again in a few minutes, or use a song file.',
  search: "LRCLIB can't be reached. Check your internet connection, then try again.",
  file: 'Something went wrong with a file. Try again, or restart TuneText.',
}

/** Causes the user can do something about, whatever program reported them. */
const CAUSES: ReadonlyArray<[pattern: RegExp, message: string]> = [
  [/no space left|disk full|os error (?:112|39)\b/i, 'Your disk is full. Make some room, then try again.'],
  [
    /out of memory|memoryerror|cannot allocate/i,
    'Your computer ran out of memory. Close other programs, or pick the quality Fast.',
  ],
  [
    /access is denied|permission denied|being used by another process|os error (?:5|32|33)\b/i,
    'Windows does not allow it right now. Another program may be using the file. Close it, then try again.',
  ],
  [
    /error sending request|timed out|timeout|connection|getaddrinfo|resolve host|network is unreachable/i,
    'There is no internet connection, or the site does not answer. Check it, then try again.',
  ],
]

/** Words that only mean something to a programmer. */
const TECHNICAL =
  /python|worker|traceback|exited with|command failed|errno|os error|panick|json|yaml:|ffmpeg|ffprobe|demucs|torch|cuda|whisper|pip\b|\buv\b|https?:|failed to|poisoned|invalid type|task failed|Error:|\bat line \d+ column/i

/** One plain sentence for the user. The original text belongs in the log. */
export function explainError(error: unknown, context: ErrorContext): string {
  const text = (error instanceof Error ? error.message : String(error ?? '')).trim()
  if (!text) return ADVICE[context]
  const cause = CAUSES.find(([pattern]) => pattern.test(text))
  if (cause && (TECHNICAL.test(text) || context === 'search')) {
    return context === 'search' && /connection, or the site/.test(cause[1]) ? ADVICE.search : cause[1]
  }
  return TECHNICAL.test(text) ? ADVICE[context] : text
}
