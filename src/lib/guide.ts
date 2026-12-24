/** Just enough Markdown to show docs/USER_GUIDE.md inside the app. */

export type GuideBlock =
  | { kind: 'heading'; level: number; text: string; id: string }
  | { kind: 'paragraph'; text: string }
  | { kind: 'code'; text: string }
  | { kind: 'list'; ordered: boolean; items: Array<{ text: string; children: string[] }> }
  | { kind: 'table'; head: string[]; rows: string[][] }

export interface InlinePart {
  kind: 'text' | 'bold' | 'code'
  text: string
}

/** Links lead to files outside the app, so only their words are kept. */
export function splitInline(text: string): InlinePart[] {
  const plain = text.replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
  const parts: InlinePart[] = []
  let from = 0
  for (const match of plain.matchAll(/\*\*(.+?)\*\*|`([^`]+)`/g)) {
    if (match.index > from) parts.push({ kind: 'text', text: plain.slice(from, match.index) })
    parts.push(
      match[1] !== undefined
        ? { kind: 'bold', text: match[1].replace(/`/g, '') }
        : { kind: 'code', text: match[2] },
    )
    from = match.index + match[0].length
  }
  if (from < plain.length) parts.push({ kind: 'text', text: plain.slice(from) })
  return parts
}

const cells = (row: string) =>
  row
    .trim()
    .replace(/^\||\|$/g, '')
    .split(/(?<!\\)\|/)
    .map((cell) => cell.trim())

const LIST_ITEM = /^(\s*)(?:[-*]|(\d+)\.)\s+(.*)$/

export function parseGuide(markdown: string): GuideBlock[] {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n')
  const blocks: GuideBlock[] = []
  let i = 0
  while (i < lines.length) {
    const line = lines[i]
    const heading = /^(#{1,4})\s+(.*)$/.exec(line)
    if (heading) {
      const text = heading[2].trim()
      // The first heading only repeats the title of the window.
      if (heading[1].length > 1) {
        const id = `guide-${text.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`
        blocks.push({ kind: 'heading', level: heading[1].length, text, id })
      }
      i++
    } else if (line.startsWith('```')) {
      const end = lines.findIndex((l, n) => n > i && l.startsWith('```'))
      const stop = end === -1 ? lines.length : end
      blocks.push({ kind: 'code', text: lines.slice(i + 1, stop).join('\n') })
      i = stop + 1
    } else if (line.startsWith('|')) {
      const rows: string[][] = []
      while (i < lines.length && lines[i].startsWith('|')) rows.push(cells(lines[i++]))
      const [head, , ...body] = rows
      blocks.push({ kind: 'table', head, rows: body })
    } else if (LIST_ITEM.test(line)) {
      const items: Array<{ text: string; children: string[] }> = []
      const ordered = LIST_ITEM.exec(line)![2] !== undefined
      for (let match = LIST_ITEM.exec(line); match; match = LIST_ITEM.exec(lines[i] ?? '')) {
        if (match[1].length > 0 && items.length > 0) items.at(-1)!.children.push(match[3])
        else items.push({ text: match[3], children: [] })
        i++
      }
      blocks.push({ kind: 'list', ordered, items })
    } else if (line.trim() === '') {
      i++
    } else {
      const text: string[] = []
      while (i < lines.length && lines[i].trim() && !/^(?:#|\||```)/.test(lines[i]) && !LIST_ITEM.test(lines[i])) {
        text.push(lines[i++].trim())
      }
      blocks.push({ kind: 'paragraph', text: text.join(' ') })
    }
  }
  return blocks
}
