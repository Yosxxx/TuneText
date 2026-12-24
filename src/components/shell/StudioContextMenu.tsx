import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  AudioLines,
  Link2,
  Magnet,
  Maximize2,
  Merge,
  Minimize2,
  PinOff,
  Play,
  Plus,
  RefreshCw,
  Scissors,
  Sparkles,
  Tag,
  Timer,
  Trash2,
  Unlink,
  Volume2,
} from 'lucide-react'
import { soundEngine } from '@/engine/audio/soundEngine'
import {
  addLine,
  canSplitLine,
  detachWordBreathGap,
  getWordEffectiveEnd,
  glueWordToNext,
  mergeLines,
  parkWord,
  trimWordRightBreathGap,
} from '@/lib/editOps'
import { fmtTimeMs } from '@/lib/format'
import {
  deleteLines,
  getActionLines,
  setRole,
  setStartHere,
  splitBeforeWord,
  splitLine,
} from '@/lib/lineActions'
import { cn } from '@/lib/utils'
import { useEditorStore } from '@/store/editorStore'
import { usePlaybackStore, type StemMode } from '@/store/playbackStore'
import { useProjectStore } from '@/store/projectStore'
import { useUiStore } from '@/store/uiStore'

interface MenuActionItem {
  id: string
  label: string
  shortcut?: string
  icon?: React.ReactNode
  disabled?: boolean
  destructive?: boolean
  onSelect: () => void
}

type MenuRow =
  | { kind: 'header'; title: string }
  | { kind: 'separator' }
  | ({ kind: 'item' } & MenuActionItem)

/** Listening never changes the lyrics, so it stays possible while AI times them. */
const WORKS_WHILE_LOCKED = new Set([
  'line-audition',
  'word-audition',
  'tl-seek',
  'tl-snap',
  'mon-play',
  'mon-karaoke',
  'mon-stem',
])

export function StudioContextMenu() {
  const menu = useUiStore((s) => s.contextMenu)
  const closeContextMenu = useUiStore((s) => s.closeContextMenu)
  const snap = useUiStore((s) => s.snap)
  const karaokePreview = useUiStore((s) => s.karaokePreview)
  const doc = useEditorStore((s) => s.doc)
  const isPlaying = usePlaybackStore((s) => s.isPlaying)
  const stemMode = usePlaybackStore((s) => s.stemMode)
  const hasVocals = useProjectStore((s) => s.hasVocals)

  const menuRef = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState<{ left: number; top: number }>({ left: 0, top: 0 })

  useLayoutEffect(() => {
    if (!menu) return
    const el = menuRef.current
    const vw = window.innerWidth
    const vh = window.innerHeight
    const w = el?.offsetWidth ?? 220
    const h = el?.offsetHeight ?? 240
    const left = Math.max(8, Math.min(menu.x, vw - w - 8))
    const top = Math.max(8, Math.min(menu.y, vh - h - 8))
    setPos({ left, top })
  }, [menu])

  useEffect(() => {
    if (!menu) return

    const onPointerDown = (e: PointerEvent) => {
      if (menuRef.current && e.target instanceof Node && menuRef.current.contains(e.target)) {
        return
      }
      closeContextMenu()
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        closeContextMenu()
      }
    }
    const onWindowChange = () => closeContextMenu()

    window.addEventListener('pointerdown', onPointerDown, true)
    window.addEventListener('keydown', onKeyDown, true)
    window.addEventListener('blur', onWindowChange)
    window.addEventListener('resize', onWindowChange)

    return () => {
      window.removeEventListener('pointerdown', onPointerDown, true)
      window.removeEventListener('keydown', onKeyDown, true)
      window.removeEventListener('blur', onWindowChange)
      window.removeEventListener('resize', onWindowChange)
    }
  }, [menu, closeContextMenu])

  if (!menu) return null

  const editor = useEditorStore.getState()
  const playback = usePlaybackStore.getState()
  const ui = useUiStore.getState()

  const rows: MenuRow[] = []

  if (menu.kind === 'line') {
    const line = doc?.lines[menu.lineIdx]
    const isBg = line?.role === 'bg'
    const chosen = getActionLines(menu.lineIdx)
    const count = chosen[1] - chosen[0] + 1
    const many = count > 1
    const clock = playback.getClockMs()
    const songIsInLine = Boolean(line) && clock > line!.start_ms + 50 && clock < line!.end_ms - 50
    // The list has no position to split at, so use the song or the middle of the line.
    const splitMs = !menu.fromList
      ? menu.timeMs
      : songIsInLine
        ? clock
        : line
          ? (line.start_ms + line.end_ms) / 2
          : 0
    const canMerge = Boolean(doc) && menu.lineIdx < (doc?.lines.length ?? 0) - 1

    rows.push(
      {
        kind: 'header',
        title: many
          ? `Lines ${chosen[0] + 1}–${chosen[1] + 1} selected`
          : `Line ${menu.lineIdx + 1} · ${line?._untimed ? 'not timed' : fmtTimeMs(menu.timeMs)}`,
      },
      {
        kind: 'item',
        id: 'line-audition',
        label: 'Play line',
        shortcut: 'P',
        icon: <Volume2 className="size-3.5 text-wave-audio" />,
        disabled: !line,
        onSelect: () => {
          if (line) soundEngine.auditionSpan(line.start_ms, line.end_ms)
        },
      },
      {
        kind: 'item',
        id: 'line-role',
        label: `Mark ${many ? `${count} lines ` : ''}as ${isBg ? 'main' : 'background'} vocal`,
        icon: <Tag className="size-3.5 text-track-bg" />,
        disabled: !line,
        onSelect: () => setRole(chosen, isBg ? null : 'bg'),
      },
      {
        kind: 'item',
        id: 'line-resync',
        label: many ? 'Time these lines again…' : 'Time this line again…',
        icon: <RefreshCw className="size-3.5 text-playhead" />,
        disabled: !line || editor.locked,
        onSelect: () => ui.openResyncDialog(chosen),
      },
      { kind: 'separator' },
      {
        kind: 'item',
        id: 'line-split',
        label: menu.fromList && !songIsInLine ? 'Split in the middle' : 'Split here',
        shortcut: 'C',
        icon: <Scissors className="size-3.5" />,
        disabled: many || !canSplitLine(line),
        onSelect: () => splitLine(menu.lineIdx, splitMs),
      },
      {
        kind: 'item',
        id: 'line-merge',
        label: 'Join with next line',
        icon: <Merge className="size-3.5" />,
        disabled: many || !canMerge,
        onSelect: () => {
          editor.mutateDoc((d) => mergeLines(d, menu.lineIdx), {
            label: 'Merge lines',
          })
        },
      },
      {
        kind: 'item',
        id: 'line-add-after',
        label: 'Add line after',
        icon: <Plus className="size-3.5 text-track-word" />,
        disabled: !line,
        onSelect: () => {
          if (!line) return
          let insertedIdx: number | null = null
          editor.mutateDoc(
            (d) => {
              const res = addLine(d, line.end_ms + 100, 'New line')
              insertedIdx = res.lineIdx
              return res.doc
            },
            { label: 'Add line after' },
          )
          if (insertedIdx !== null) {
            editor.selectLine(insertedIdx, 0)
          }
        },
      },
      { kind: 'separator' },
      {
        kind: 'item',
        id: 'line-delete',
        label: many ? `Delete ${count} lines` : 'Delete line',
        shortcut: 'Del',
        icon: <Trash2 className="size-3.5" />,
        destructive: true,
        disabled: !line,
        onSelect: () => deleteLines(chosen),
      },
    )
  } else if (menu.kind === 'word') {
    const line = doc?.lines[menu.lineIdx]
    const word = line?.words?.[menu.wordIdx]
    const hasBreathGap = word?.end_ms != null

    rows.push(
      {
        kind: 'header',
        title: `Word "${word?.text.trim() ?? '?'}" · ${fmtTimeMs(menu.timeMs)}`,
      },
      {
        kind: 'item',
        id: 'word-audition',
        label: 'Play word',
        shortcut: 'P',
        icon: <Volume2 className="size-3.5 text-wave-audio" />,
        disabled: !line || !word || word._parked === true,
        onSelect: () => {
          if (line && word && !word._parked) {
            const endMs = getWordEffectiveEnd(line, menu.wordIdx)
            soundEngine.auditionSpan(word.start_ms, endMs)
          }
        },
      },
      {
        kind: 'item',
        id: 'word-stamp-here',
        label: 'Set start here',
        shortcut: 'T',
        icon: <Timer className="size-3.5 text-playhead" />,
        disabled: !word,
        // In the timeline "here" is where the mouse is, in the list it is the song position.
        onSelect: () =>
          setStartHere(
            menu.lineIdx,
            menu.wordIdx,
            menu.fromList || playback.isPlaying ? undefined : menu.timeMs,
          ),
      },
      {
        kind: 'item',
        id: 'word-split-before',
        label: 'Split line before this word',
        icon: <Scissors className="size-3.5" />,
        disabled: menu.wordIdx < 1 || !word || word._parked === true || !canSplitLine(line),
        onSelect: () => splitBeforeWord(menu.lineIdx, menu.wordIdx),
      },
      { kind: 'separator' },
      {
        kind: 'item',
        id: 'word-detach-gap',
        label: 'Add pause after word',
        shortcut: 'Ctrl+Alt+Drag',
        icon: <Unlink className="size-3.5 text-track-word" />,
        disabled: !word || word._parked === true,
        onSelect: () => {
          editor.mutateDoc((d) => detachWordBreathGap(d, menu.lineIdx, menu.wordIdx, 150), {
            label: 'Add pause after word',
          })
        },
      },
      {
        kind: 'item',
        id: 'word-glue-next',
        label: 'Remove pause after word',
        icon: <Link2 className="size-3.5" />,
        disabled: !word || word._parked === true || !hasBreathGap,
        onSelect: () => {
          editor.mutateDoc((d) => glueWordToNext(d, menu.lineIdx, menu.wordIdx), {
            label: 'Remove pause after word',
          })
        },
      },
      {
        kind: 'item',
        id: 'word-park',
        label: 'Unplace word',
        shortcut: 'Del',
        icon: <PinOff className="size-3.5 text-track-parked" />,
        disabled: !word || word._parked === true,
        onSelect: () => {
          editor.mutateDoc((d) => parkWord(d, menu.lineIdx, menu.wordIdx), {
            label: 'Unplace word',
          })
        },
      },
    )
  } else if (menu.kind === 'breath_gap') {
    const line = doc?.lines[menu.lineIdx]
    const word = line?.words?.[menu.wordIdx]

    rows.push(
      {
        kind: 'header',
        title: `Pause after "${word?.text.trim() ?? '?'}"`,
      },
      {
        kind: 'item',
        id: 'gap-glue',
        label: 'Remove pause',
        icon: <Link2 className="size-3.5 text-track-word" />,
        disabled: !word || word.end_ms == null,
        onSelect: () => {
          editor.mutateDoc((d) => glueWordToNext(d, menu.lineIdx, menu.wordIdx), {
            label: 'Remove pause after word',
          })
        },
      },
      {
        kind: 'item',
        id: 'gap-expand',
        label: 'Longer pause (+0.1 s)',
        icon: <Maximize2 className="size-3.5" />,
        disabled: !word || word.end_ms == null,
        onSelect: () => {
          if (!word?.end_ms) return
          const nextEnd = Math.max(word.start_ms + 20, word.end_ms - 100)
          editor.mutateDoc(
            (d) => trimWordRightBreathGap(d, menu.lineIdx, menu.wordIdx, nextEnd),
            { label: 'Longer pause' },
          )
        },
      },
      {
        kind: 'item',
        id: 'gap-shrink',
        label: 'Shorter pause (−0.1 s)',
        icon: <Minimize2 className="size-3.5" />,
        disabled: !word || word.end_ms == null,
        onSelect: () => {
          if (!word?.end_ms) return
          const nextEnd = word.end_ms + 100
          editor.mutateDoc(
            (d) => trimWordRightBreathGap(d, menu.lineIdx, menu.wordIdx, nextEnd),
            { label: 'Shorter pause' },
          )
        },
      },
    )
  } else if (menu.kind === 'timeline') {
    rows.push(
      { kind: 'header', title: `Timeline · ${fmtTimeMs(menu.timeMs)}` },
      {
        kind: 'item',
        id: 'tl-seek',
        label: 'Play from here',
        icon: <Play className="size-3.5 text-playhead" />,
        onSelect: () => {
          playback.seekTo(menu.timeMs)
          playback.setIsPlaying(true)
        },
      },
      {
        kind: 'item',
        id: 'tl-add-line',
        label: 'Add line here',
        icon: <Plus className="size-3.5 text-track-word" />,
        disabled: !doc,
        onSelect: () => {
          let insertedIdx: number | null = null
          editor.mutateDoc(
            (d) => {
              const res = addLine(d, menu.timeMs, 'New line')
              insertedIdx = res.lineIdx
              return res.doc
            },
            { label: 'Add line' },
          )
          if (insertedIdx !== null) {
            editor.selectLine(insertedIdx, 0)
          }
        },
      },
      { kind: 'separator' },
      {
        kind: 'item',
        id: 'tl-snap',
        label: snap ? 'Turn snap off' : 'Turn snap on',
        shortcut: 'S',
        icon: <Magnet className="size-3.5 text-playhead" />,
        onSelect: () => {
          ui.toggleSnap()
        },
      },
    )
  } else if (menu.kind === 'monitor') {
    const cycleNextStem = (): StemMode => {
      if (!hasVocals) return 'mix'
      if (stemMode === 'mix') return 'vocals'
      if (stemMode === 'vocals') return 'blend'
      return 'mix'
    }
    const stemTitle =
      stemMode === 'mix' ? 'song' : stemMode === 'vocals' ? 'vocals' : 'both'

    rows.push(
      { kind: 'header', title: 'Preview' },
      {
        kind: 'item',
        id: 'mon-play',
        label: isPlaying ? 'Pause' : 'Play',
        shortcut: 'Space',
        icon: <Play className="size-3.5 text-playhead" />,
        onSelect: () => {
          playback.togglePlay()
        },
      },
      {
        kind: 'item',
        id: 'mon-karaoke',
        label: karaokePreview ? 'Hide lyrics' : 'Show lyrics',
        shortcut: 'K',
        icon: <Sparkles className="size-3.5 text-track-bg" />,
        onSelect: () => {
          ui.toggleKaraokePreview()
        },
      },
      {
        kind: 'item',
        id: 'mon-stem',
        label: `Change what you hear (${stemTitle})`,
        icon: <AudioLines className="size-3.5 text-wave-vocals" />,
        disabled: !hasVocals,
        onSelect: () => {
          playback.setStemMode(cycleNextStem())
        },
      },
    )
  }

  if (editor.locked) {
    for (const row of rows) {
      if (row.kind === 'item' && !WORKS_WHILE_LOCKED.has(row.id)) row.disabled = true
    }
  }

  return (
    <div
      ref={menuRef}
      role="menu"
      style={{ left: pos.left, top: pos.top }}
      className="fixed z-50 min-w-52 rounded-md border border-border bg-popover p-1 text-popover-foreground shadow-xl select-none"
      onContextMenu={(e) => e.preventDefault()}
    >
      {rows.map((row, idx) => {
        if (row.kind === 'header') {
          return (
            <div
              key={`hdr:${idx}`}
              className="truncate px-2 py-1 text-[10px] font-semibold tracking-wider text-muted-foreground uppercase"
            >
              {row.title}
            </div>
          )
        }
        if (row.kind === 'separator') {
          return <div key={`sep:${idx}`} className="-mx-1 my-1 h-px bg-border" />
        }
        return (
          <button
            key={row.id}
            type="button"
            role="menuitem"
            disabled={row.disabled}
            onClick={() => {
              closeContextMenu()
              row.onSelect()
            }}
            className={cn(
              'flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-xs transition-colors outline-none disabled:pointer-events-none disabled:opacity-40',
              row.destructive
                ? 'text-status-err hover:bg-destructive/15'
                : 'text-popover-foreground hover:bg-accent hover:text-accent-foreground',
            )}
          >
            <span className="flex size-3.5 shrink-0 items-center justify-center">
              {row.icon}
            </span>
            <span className="flex-1 truncate">{row.label}</span>
            {row.shortcut && (
              <span className="font-timecode ml-2 shrink-0 text-[10px] text-muted-foreground">
                {row.shortcut}
              </span>
            )}
          </button>
        )
      })}
    </div>
  )
}
