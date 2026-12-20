import { useEffect, useMemo, useRef, useState } from 'react'
import { save as saveDialog } from '@tauri-apps/plugin-dialog'
import {
  AlertTriangle,
  ArrowDownUp,
  Clock,
  Command,
  Compass,
  Cpu,
  Download,
  FileText,
  History,
  Home,
  Keyboard,
  LayoutGrid,
  Link2,
  Magnet,
  Play,
  Redo2,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Sparkles,
  Trash2,
  Undo2,
  Upload,
  Video,
} from 'lucide-react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { fmtTimeMs } from '@/lib/format'
import { isTauriRuntime, tauriApi } from '@/lib/tauri'
import { cn } from '@/lib/utils'
import { useEditorStore } from '@/store/editorStore'
import { useJobsStore } from '@/store/jobsStore'
import { usePlaybackStore } from '@/store/playbackStore'
import { useProjectStore } from '@/store/projectStore'
import { useUiStore } from '@/store/uiStore'
import type { ExportFormat } from '@/types/lyrics'

interface PaletteItem {
  id: string
  group: 'Actions' | 'Issues' | 'Lines'
  label: string
  sublabel?: string
  shortcut?: string
  badge?: string
  badgeVariant?: 'default' | 'secondary' | 'outline' | 'success' | 'warning' | 'destructive' | 'bg'
  icon: React.ReactNode
  run: () => void
}

const EXPORT_PRESETS: Array<{ format: ExportFormat; label: string; ext: string }> = [
  { format: 'yaml', label: 'Export LyricsFile YAML (Extended)', ext: 'lyricsfile.yaml' },
  { format: 'lrc', label: 'Export Standard LRC (.lrc)', ext: 'lrc' },
  { format: 'elrc', label: 'Export Enhanced Word LRC (.elrc)', ext: 'elrc' },
  { format: 'ass', label: 'Export Styled Karaoke ASS (.ass)', ext: 'ass' },
  { format: 'srt', label: 'Export SubRip (.srt)', ext: 'srt' },
  { format: 'vtt', label: 'Export WebVTT (.vtt)', ext: 'vtt' },
  { format: 'txt', label: 'Export Plain Text (.txt)', ext: 'txt' },
]

export function CommandPalette() {
  const open = useUiStore((s) => s.commandPaletteOpen)
  const setOpen = useUiStore((s) => s.setCommandPaletteOpen)
  const view = useUiStore((s) => s.view)
  const snap = useUiStore((s) => s.snap)
  const follow = useUiStore((s) => s.follow)
  const karaokePreview = useUiStore((s) => s.karaokePreview)

  const doc = useEditorStore((s) => s.doc)
  const issues = useEditorStore((s) => s.issues)
  const undoStackLen = useEditorStore((s) => s.undoStack.length)
  const redoStackLen = useEditorStore((s) => s.redoStack.length)
  const activeBundle = useProjectStore((s) => s.activeBundle)
  const isPlaying = usePlaybackStore((s) => s.isPlaying)

  const [query, setQuery] = useState('')
  const [activeIndex, setActiveIndex] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (open) {
      setQuery('')
      setActiveIndex(0)
      requestAnimationFrame(() => {
        inputRef.current?.focus()
      })
    }
  }, [open])

  const items = useMemo<PaletteItem[]>(() => {
    const out: PaletteItem[] = []
    const ui = useUiStore.getState()
    const editor = useEditorStore.getState()
    const playback = usePlaybackStore.getState()
    const project = useProjectStore.getState()

    const exportFile = async (format: ExportFormat, ext: string) => {
      if (!project.activeBundle) {
        toast.info('Open a project to export lyrics.')
        return
      }
      if (!isTauriRuntime()) {
        toast.info(`Export ${ext} requires the native Tauri runtime.`)
        return
      }
      try {
        const safeName = (
          project.activeBundle.project.meta.title ||
          project.activeBundle.project.name ||
          'lyrics'
        )
          .replace(/[<>:"/\\|?*]+/g, '_')
          .trim()
        const filePath = await saveDialog({
          defaultPath: `${safeName}.${ext}`,
          filters: [{ name: ext.toUpperCase(), extensions: [ext.split('.').pop() ?? 'txt'] }],
        })
        if (!filePath) return
        await tauriApi.exportLyricsText(project.activeBundle.project.id, format, filePath)
        toast.success(`Exported ${ext}`)
      } catch (err) {
        toast.error(`Export failed: ${String(err)}`)
      }
    }

    if (activeBundle) {
      out.push({
        id: 'action:save',
        group: 'Actions',
        label: 'Save Project',
        sublabel: 'Write project & create deduplicated save snapshot',
        shortcut: 'Ctrl+S',
        icon: <Save className="size-3.5 text-track-word" />,
        run: () => void project.saveActiveProject('manual'),
      })

      out.push({
        id: 'action:play',
        group: 'Actions',
        label: isPlaying ? 'Pause Playback' : 'Play Playback',
        shortcut: 'Space',
        icon: <Play className="size-3.5 text-playhead" />,
        run: () => playback.togglePlay(),
      })

      if (undoStackLen > 0) {
        out.push({
          id: 'action:undo',
          group: 'Actions',
          label: 'Undo Last Edit',
          shortcut: 'Ctrl+Z',
          icon: <Undo2 className="size-3.5" />,
          run: () => {
            editor.undo()
          },
        })
      }

      if (redoStackLen > 0) {
        out.push({
          id: 'action:redo',
          group: 'Actions',
          label: 'Redo Edit',
          shortcut: 'Ctrl+Shift+Z',
          icon: <Redo2 className="size-3.5" />,
          run: () => {
            editor.redo()
          },
        })
      }

      if (issues.length > 0) {
        out.push({
          id: 'action:next-issue',
          group: 'Actions',
          label: `Jump to Next Timing Issue (${issues.length})`,
          shortcut: 'N',
          icon: <AlertTriangle className="size-3.5 text-status-warn" />,
          run: () => {
            editor.jumpToIssue(1)
          },
        })
        out.push({
          id: 'action:prev-issue',
          group: 'Actions',
          label: 'Jump to Previous Timing Issue',
          shortcut: 'Shift+N',
          icon: <AlertTriangle className="size-3.5 text-status-warn" />,
          run: () => {
            editor.jumpToIssue(-1)
          },
        })
      }
    }

    if (view === 'workspace') {
      out.push(
        {
          id: 'action:layout-sync',
          group: 'Actions',
          label: 'Layout Preset: Sync',
          sublabel: 'Balanced lyrics, stage, inspector, and timeline',
          icon: <LayoutGrid className="size-3.5 text-playhead" />,
          run: () => ui.applyLayoutPreset('sync'),
        },
        {
          id: 'action:layout-timeline',
          group: 'Actions',
          label: 'Layout Preset: Timeline Focus',
          sublabel: 'Expanded 55% height canvas timeline',
          icon: <LayoutGrid className="size-3.5 text-playhead" />,
          run: () => ui.applyLayoutPreset('timeline'),
        },
        {
          id: 'action:layout-review',
          group: 'Actions',
          label: 'Layout Preset: Review & Stage',
          sublabel: 'Wide karaoke program monitor focus',
          icon: <LayoutGrid className="size-3.5 text-playhead" />,
          run: () => ui.applyLayoutPreset('review'),
        },
        {
          id: 'action:layout-reset',
          group: 'Actions',
          label: 'Reset Dock Layout',
          icon: <RotateCcw className="size-3.5" />,
          run: () => ui.resetLayout(),
        },
        {
          id: 'action:toggle-snap',
          group: 'Actions',
          label: `Toggle Magnetic Snapping (${snap ? 'On' : 'Off'})`,
          shortcut: 'S',
          icon: <Magnet className="size-3.5 text-playhead" />,
          run: () => ui.toggleSnap(),
        },
        {
          id: 'action:toggle-follow',
          group: 'Actions',
          label: `Toggle Follow Playhead (${follow ? 'On' : 'Off'})`,
          shortcut: 'F',
          icon: <Compass className="size-3.5 text-track-word" />,
          run: () => ui.toggleFollow(),
        },
        {
          id: 'action:toggle-karaoke',
          group: 'Actions',
          label: `Toggle Karaoke Overlay (${karaokePreview ? 'On' : 'Off'})`,
          shortcut: 'K',
          icon: <Sparkles className="size-3.5 text-track-bg" />,
          run: () => ui.toggleKaraokePreview(),
        },
        {
          id: 'action:export-video',
          group: 'Actions',
          label: 'Export Karaoke Video (.mp4)…',
          sublabel: 'Render burned-in karaoke MP4 via NVENC / libx264',
          icon: <Video className="size-3.5 text-playhead" />,
          run: () => ui.setExportVideoOpen(true),
        },
        {
          id: 'action:resync-selected',
          group: 'Actions',
          label: 'Re-sync Selected Line(s)…',
          sublabel: 'Warm faster-whisper re-alignment on selected range',
          icon: <RefreshCw className="size-3.5 text-track-word" />,
          run: () => {
            const st = useEditorStore.getState()
            const lo =
              st.rangeAnchorIdx !== null && st.rangeEndIdx !== null
                ? Math.min(st.rangeAnchorIdx, st.rangeEndIdx)
                : (st.selectedLineIdx ?? 0)
            const hi =
              st.rangeAnchorIdx !== null && st.rangeEndIdx !== null
                ? Math.max(st.rangeAnchorIdx, st.rangeEndIdx)
                : lo
            if ((st.doc?.lines.length ?? 0) > 0) {
              ui.openResyncDialog([lo, hi])
            } else {
              toast.info('Import or add lyric lines first.')
            }
          },
        },
        {
          id: 'action:engine-setup',
          group: 'Actions',
          label: 'AI Engine & VRAM Setup…',
          sublabel: 'Link .venv, install managed engine, or configure VRAM unload',
          icon: <Cpu className="size-3.5 text-playhead" />,
          run: () => ui.setEngineSetupOpen(true),
        },
        {
          id: 'action:free-vram',
          group: 'Actions',
          label: 'Free GPU VRAM (Unload Whisper)',
          sublabel: 'Release warm model memory from GPU immediately',
          icon: <Trash2 className="size-3.5 text-status-warn" />,
          run: () => {
            if (!isTauriRuntime()) return
            void tauriApi
              .freeVram()
              .then((st) => {
                useJobsStore.getState().setEngineStatus(st)
                toast.success('GPU VRAM released')
              })
              .catch((e) => toast.error(String(e)))
          },
        },
      )
    }

    out.push({
      id: 'action:audio-delay',
      group: 'Actions',
      label: 'Audio Stamping Delay Wizard…',
      sublabel: 'Tap-to-beat latency calibration for T stamping',
      icon: <Clock className="size-3.5 text-wave-audio" />,
      run: () => ui.setAudioDelayOpen(true),
    })

    if (activeBundle) {
      out.push(
        {
          id: 'action:save-history',
          group: 'Actions',
          label: 'Save History & Snapshots…',
          sublabel: 'Browse and restore SHA-256 deduplicated snapshots',
          icon: <History className="size-3.5 text-wave-vocals" />,
          run: () => ui.setSaveHistoryOpen(true),
        },
        {
          id: 'action:relink-media',
          group: 'Actions',
          label: 'Relink Source Media…',
          sublabel: 'Point project to moved or renamed audio/video file',
          icon: <Link2 className="size-3.5 text-status-warn" />,
          run: () => ui.setRelinkMediaOpen(true),
        },
        {
          id: 'action:import-lyrics',
          group: 'Actions',
          label: 'Import Lyrics Text / LRC / YAML…',
          icon: <Upload className="size-3.5" />,
          run: () => ui.setLyricsImportOpen(true),
        },
        {
          id: 'action:lrclib-search',
          group: 'Actions',
          label: 'Search LRCLIB.net…',
          icon: <Search className="size-3.5 text-playhead" />,
          run: () => ui.setLrclibSearchOpen(true),
        },
      )

      for (const exp of EXPORT_PRESETS) {
        out.push({
          id: `action:export:${exp.format}`,
          group: 'Actions',
          label: exp.label,
          icon: <Download className="size-3.5" />,
          run: () => void exportFile(exp.format, exp.ext),
        })
      }

      out.push({
        id: 'action:close-home',
        group: 'Actions',
        label: 'Close Project to Home Screen',
        icon: <Home className="size-3.5" />,
        run: () => {
          void (async () => {
            if (useEditorStore.getState().dirty && useProjectStore.getState().activeProject) {
              await useProjectStore.getState().saveActiveProject('switch')
            }
            useProjectStore.getState().closeProject()
          })()
        },
      })
    }

    out.push({
      id: 'action:shortcuts',
      group: 'Actions',
      label: 'Keyboard Shortcuts Reference',
      shortcut: '?',
      icon: <Keyboard className="size-3.5" />,
      run: () => ui.setShortcutsOpen(true),
    })

    // Issues
    for (const issue of issues) {
      out.push({
        id: `issue:${issue.id}`,
        group: 'Issues',
        label: issue.message,
        sublabel: `Line ${issue.lineIdx + 1} · ${fmtTimeMs(issue.seekMs)}`,
        badge: issue.severity === 'error' ? 'Error' : 'Warn',
        badgeVariant: issue.severity === 'error' ? 'destructive' : 'warning',
        icon: (
          <AlertTriangle
            className={cn(
              'size-3.5',
              issue.severity === 'error' ? 'text-status-err' : 'text-status-warn',
            )}
          />
        ),
        run: () => {
          editor.selectLine(issue.lineIdx, issue.wordIdx ?? null)
          playback.seekTo(Math.max(0, issue.seekMs - 300))
        },
      })
    }

    // Lyric lines
    if (doc) {
      doc.lines.forEach((line, lineIdx) => {
        out.push({
          id: `line:${lineIdx}`,
          group: 'Lines',
          label: line.text.trim() || `(Empty Line ${lineIdx + 1})`,
          sublabel: `Line ${lineIdx + 1} · ${fmtTimeMs(line.start_ms)} – ${fmtTimeMs(line.end_ms)}`,
          badge: line.role === 'bg' ? 'Ad-lib' : undefined,
          badgeVariant: line.role === 'bg' ? 'bg' : undefined,
          icon: <FileText className="size-3.5 text-muted-foreground" />,
          run: () => {
            editor.selectLine(lineIdx, line.words?.length ? 0 : null)
            playback.seekTo(line.start_ms)
          },
        })
      })
    }

    return out
  }, [activeBundle, doc, follow, isPlaying, issues, karaokePreview, redoStackLen, snap, undoStackLen, view])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) {
      // Show all Actions + up to 25 Issues/Lines when unfiltered for snappy browsing
      const actions = items.filter((i) => i.group === 'Actions')
      const rest = items.filter((i) => i.group !== 'Actions').slice(0, 30)
      return [...actions, ...rest]
    }
    const terms = q.split(/\s+/).filter(Boolean)
    return items.filter((item) => {
      const hay = `${item.group} ${item.label} ${item.sublabel ?? ''} ${item.badge ?? ''}`.toLowerCase()
      return terms.every((t) => hay.includes(t))
    })
  }, [items, query])

  useEffect(() => {
    if (activeIndex >= filtered.length) {
      setActiveIndex(Math.max(0, filtered.length - 1))
    }
  }, [activeIndex, filtered.length])

  useEffect(() => {
    const el = listRef.current?.querySelector<HTMLElement>(`[data-palette-idx="${activeIndex}"]`)
    el?.scrollIntoView({ block: 'nearest' })
  }, [activeIndex])

  const executeItem = (item: PaletteItem | undefined) => {
    if (!item) return
    setOpen(false)
    item.run()
  }

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setActiveIndex((idx) => (filtered.length === 0 ? 0 : (idx + 1) % filtered.length))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setActiveIndex((idx) =>
        filtered.length === 0 ? 0 : (idx - 1 + filtered.length) % filtered.length,
      )
    } else if (e.key === 'Enter') {
      e.preventDefault()
      executeItem(filtered[activeIndex])
    } else if (e.key === 'Escape') {
      e.preventDefault()
      setOpen(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent
        showCloseButton={false}
        className="gap-0 overflow-hidden border-border bg-popover p-0 sm:max-w-xl"
        onKeyDown={handleKeyDown}
      >
        <DialogTitle className="sr-only">Command Palette</DialogTitle>
        <DialogDescription className="sr-only">
          Search studio actions, timing issues, and lyric lines.
        </DialogDescription>

        {/* Search Input Header */}
        <div className="flex items-center gap-2 border-b border-border bg-surface-recessed px-3 py-2.5">
          <Command className="size-4 shrink-0 text-playhead" />
          <Input
            ref={inputRef}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value)
              setActiveIndex(0)
            }}
            placeholder="Type a command, lyric line, or timing issue…"
            className="h-7 border-0 bg-transparent px-1 text-xs shadow-none focus-visible:ring-0"
          />
          <kbd className="font-timecode shrink-0 rounded border border-border bg-card px-1.5 py-0.5 text-[10px] text-muted-foreground">
            ESC
          </kbd>
        </div>

        {/* Results */}
        <div ref={listRef} className="max-h-80 overflow-y-auto p-1.5">
          {filtered.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-1 py-10 text-center text-xs text-muted-foreground">
              <Search className="size-4 opacity-60" />
              <span>No matching commands, issues, or lyric lines.</span>
            </div>
          ) : (
            filtered.map((item, idx) => {
              const prevGroup = idx > 0 ? filtered[idx - 1].group : null
              const showHeader = item.group !== prevGroup
              const active = idx === activeIndex
              return (
                <div key={item.id}>
                  {showHeader && (
                    <div className="px-2 pt-2 pb-1 text-[10px] font-semibold tracking-wider text-muted-foreground uppercase">
                      {item.group}
                    </div>
                  )}
                  <button
                    type="button"
                    data-palette-idx={idx}
                    onMouseEnter={() => setActiveIndex(idx)}
                    onClick={() => executeItem(item)}
                    className={cn(
                      'flex w-full items-center gap-2.5 rounded-md px-2.5 py-1.5 text-left transition-colors',
                      active
                        ? 'bg-accent text-accent-foreground'
                        : 'text-foreground/90 hover:bg-accent/50',
                    )}
                  >
                    <span className="flex size-5 shrink-0 items-center justify-center rounded border border-border bg-card">
                      {item.icon}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-xs font-medium">{item.label}</div>
                      {item.sublabel && (
                        <div className="font-timecode truncate text-[10px] text-muted-foreground">
                          {item.sublabel}
                        </div>
                      )}
                    </div>
                    {item.badge && (
                      <Badge variant={item.badgeVariant ?? 'secondary'}>{item.badge}</Badge>
                    )}
                    {item.shortcut && (
                      <kbd className="font-timecode shrink-0 rounded border border-border bg-surface-recessed px-1.5 py-0.5 text-[10px] text-muted-foreground">
                        {item.shortcut}
                      </kbd>
                    )}
                  </button>
                </div>
              )
            })
          )}
        </div>

        {/* Footer Hints */}
        <div className="flex items-center justify-between border-t border-border bg-surface-recessed px-3 py-1.5 text-[10px] text-muted-foreground">
          <div className="flex items-center gap-3">
            <span className="inline-flex items-center gap-1">
              <ArrowDownUp className="size-2.5" />
              Navigate
            </span>
            <span>Enter to run / jump</span>
          </div>
          <span className="font-timecode">
            {filtered.length} {filtered.length === 1 ? 'result' : 'results'}
          </span>
        </div>
      </DialogContent>
    </Dialog>
  )
}
