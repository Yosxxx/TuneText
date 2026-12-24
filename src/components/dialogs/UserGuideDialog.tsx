import { Fragment, useMemo, useRef, type ReactNode } from 'react'
import { BookOpen } from 'lucide-react'
import guideText from '../../../docs/USER_GUIDE.md?raw'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { parseGuide, splitInline, type GuideBlock } from '@/lib/guide'
import { useUiStore } from '@/store/uiStore'

function Inline({ text }: { text: string }): ReactNode {
  return splitInline(text).map((part, i) => {
    if (part.kind === 'bold') {
      return (
        <strong key={i} className="font-semibold text-foreground">
          {part.text}
        </strong>
      )
    }
    if (part.kind === 'code') {
      return (
        <code key={i} className="font-timecode rounded bg-surface-recessed px-1 text-[11px]">
          {part.text}
        </code>
      )
    }
    return <Fragment key={i}>{part.text}</Fragment>
  })
}

function Block({ block }: { block: GuideBlock }) {
  switch (block.kind) {
    case 'heading':
      return block.level <= 2 ? (
        <h2 id={block.id} className="pt-3 text-sm font-semibold text-foreground">
          {block.text}
        </h2>
      ) : (
        <h3 className="pt-1 text-xs font-semibold text-foreground">{block.text}</h3>
      )
    case 'paragraph':
      return (
        <p>
          <Inline text={block.text} />
        </p>
      )
    case 'code':
      return (
        <pre className="font-timecode overflow-x-auto rounded-md border border-border bg-surface-recessed p-2.5 text-[11px]">
          {block.text}
        </pre>
      )
    case 'list': {
      const List = block.ordered ? 'ol' : 'ul'
      return (
        <List className={block.ordered ? 'list-decimal pl-5' : 'list-disc pl-5'}>
          {block.items.map((item, i) => (
            <li key={i} className="py-0.5">
              <Inline text={item.text} />
              {item.children.length > 0 && (
                <ul className="list-disc pl-4">
                  {item.children.map((child, c) => (
                    <li key={c} className="py-0.5">
                      <Inline text={child} />
                    </li>
                  ))}
                </ul>
              )}
            </li>
          ))}
        </List>
      )
    }
    case 'table':
      return (
        <table className="w-full border-collapse text-left">
          <thead>
            <tr>
              {block.head.map((cell, i) => (
                <th key={i} className="border-b border-border py-1 pr-3 font-semibold text-foreground">
                  <Inline text={cell} />
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {block.rows.map((row, r) => (
              <tr key={r}>
                {row.map((cell, i) => (
                  <td key={i} className="border-b border-border-subtle py-1 pr-3 align-top">
                    <Inline text={cell} />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      )
  }
}

/** The user guide from the docs folder, so the app and the guide can never say different things. */
export function UserGuideDialog() {
  const open = useUiStore((s) => s.guideOpen)
  const setOpen = useUiStore((s) => s.setGuideOpen)
  const blocks = useMemo(() => parseGuide(guideText), [])
  const chapters = blocks.filter((b) => b.kind === 'heading' && b.level === 2)
  const bodyRef = useRef<HTMLDivElement>(null)

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <BookOpen className="size-4 text-playhead" />
            User guide
          </DialogTitle>
          <DialogDescription>Everything TuneText does, step by step.</DialogDescription>
        </DialogHeader>
        <div className="grid min-h-0 grid-cols-[10rem_1fr] gap-4">
          <nav aria-label="Chapters" className="flex flex-col gap-0.5">
            {chapters.map(
              (b) =>
                b.kind === 'heading' && (
                  <button
                    key={b.id}
                    type="button"
                    onClick={() =>
                      bodyRef.current?.querySelector(`#${CSS.escape(b.id)}`)?.scrollIntoView()
                    }
                    className="rounded px-2 py-1 text-left text-xs text-muted-foreground hover:bg-accent hover:text-foreground"
                  >
                    {b.text}
                  </button>
                ),
            )}
          </nav>
          <div
            ref={bodyRef}
            tabIndex={0}
            className="flex max-h-[60vh] flex-col gap-2 overflow-y-auto pr-2 text-xs leading-relaxed text-muted-foreground outline-none"
          >
            {blocks.map((block, i) => (
              <Block key={i} block={block} />
            ))}
          </div>
        </div>
        <DialogFooter>
          <Button variant="secondary" onClick={() => setOpen(false)}>
            Close
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
