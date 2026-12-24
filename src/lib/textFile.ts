/** Old text files do not say how they are written. The language of the song is the best hint. */
const OLD_ENCODINGS: Record<string, string> = {
  ja: 'shift_jis',
  ko: 'euc-kr',
  zh: 'gb18030',
  ru: 'windows-1251',
  uk: 'windows-1251',
  el: 'windows-1253',
  tr: 'windows-1254',
  he: 'windows-1255',
  ar: 'windows-1256',
  fa: 'windows-1256',
  vi: 'windows-1258',
  th: 'windows-874',
  pl: 'windows-1250',
  cs: 'windows-1250',
  hu: 'windows-1250',
  ro: 'windows-1250',
}

function decode(bytes: Uint8Array, encoding: string): string | null {
  try {
    return new TextDecoder(encoding, { fatal: true }).decode(bytes)
  } catch {
    return null
  }
}

/**
 * Read the text of a file without ever replacing letters it cannot read. `guessed` is true when
 * the file does not say how it is written, so the user should check the accented letters.
 */
export function decodeTextFile(
  bytes: Uint8Array,
  language: string,
): { text: string; guessed: boolean } {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) {
    return { text: new TextDecoder('utf-16le').decode(bytes), guessed: false }
  }
  if (bytes[0] === 0xfe && bytes[1] === 0xff) {
    return { text: new TextDecoder('utf-16be').decode(bytes), guessed: false }
  }
  const utf8 = decode(bytes, 'utf-8')
  if (utf8 !== null) return { text: utf8, guessed: false }
  const old = decode(bytes, OLD_ENCODINGS[language] ?? 'windows-1252')
  return { text: old ?? new TextDecoder('windows-1252').decode(bytes), guessed: true }
}
