import { useEffect, useRef, useState } from 'react'
import { AlertCircle, BookOpen, FileText, FileUp, Loader2, Upload } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { logAction, logError } from '@/lib/logger'
import { cn } from '@/lib/utils'
import { useProjectStore } from '@/store/projectStore'
import type { ImportLyricsKind } from '@/types/lyrics'

export interface LyricsImportDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
}

const FORMAT_OPTIONS: Array<{
  kind: ImportLyricsKind
  label: string
  hint: string
  badge: string
}> = [
  {
    kind: 'lrc',
    label: 'LRC / eLRC',
    hint: 'Line [mm:ss.xx] or word <mm:ss.xx> timestamps',
    badge: '.lrc / .elrc',
  },
  {
    kind: 'yaml',
    label: 'LyricsFile YAML',
    hint: 'Structured .lyricsfile.yaml with word timing & roles',
    badge: '.yaml',
  },
  {
    kind: 'txt',
    label: 'Plain Text',
    hint: 'One lyric line per row (auto-spaced for tapping)',
    badge: '.txt',
  },
]

function detectKindFromFilename(filename: string): ImportLyricsKind | null {
  const lower = filename.toLowerCase()
  if (lower.endsWith('.yaml') || lower.endsWith('.yml')) return 'yaml'
  if (lower.endsWith('.lrc') || lower.endsWith('.elrc')) return 'lrc'
  if (lower.endsWith('.txt')) return 'txt'
  return null
}

export function LyricsImportDialog({ open, onOpenChange }: LyricsImportDialogProps) {
  const activeProject = useProjectStore((s) => s.activeProject)

  const [kind, setKind] = useState<ImportLyricsKind>('lrc')
  const [text, setText] = useState('')
  const [fileName, setFileName] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)

  const fileInputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (open) {
      setError(null)
      setSubmitting(false)
    }
  }, [open])

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return

    try {
      const content = await file.text()
      const detected = detectKindFromFilename(file.name)
      if (detected) {
        setKind(detected)
      }
      setText(content)
      setFileName(file.name)
      setError(null)
      logAction('lyricsImport', 'loadFile', {
        fileName: file.name,
        kind: detected ?? kind,
        bytes: content.length,
      })
    } catch (err) {
      logError('lyricsImport', 'readFileFailed', err, { fileName: file.name })
      setError(`Could not read file: ${err instanceof Error ? err.message : String(err)}`)
    }
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!activeProject) {
      setError('Open a project before importing lyrics.')
      return
    }
    if (!text.trim()) {
      setError('Paste lyrics text or choose a local .lrc, .elrc, .yaml, or .txt file.')
      return
    }

    setError(null)
    setSubmitting(true)
    logAction('lyricsImport', 'submit', { kind, lineCount })
    try {
      await useProjectStore.getState().importLyricsText(kind, text)
      logAction('lyricsImport', 'importSuccess', { kind, lineCount })
      setText('')
      setFileName(null)
      onOpenChange(false)
    } catch (err) {
      logError('lyricsImport', 'importFailed', err, { kind })
      setError(`Import failed: ${err instanceof Error ? err.message : String(err)}`)
    } finally {
      setSubmitting(false)
    }
  }

  const lineCount = text.trim() ? text.split(/\r?\n/).filter((l) => l.trim().length > 0).length : 0

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <FileUp className="size-4 text-playhead" />
            Import Lyrics
          </DialogTitle>
          <DialogDescription>
            Paste lyrics or load a local LRC, eLRC, LyricsFile YAML, or plain text file into the active project.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={(e) => void handleSubmit(e)} className="flex flex-col gap-3.5">
          {/* Format Selector */}
          <div className="flex flex-col gap-1.5">
            <span className="text-[11px] font-medium text-muted-foreground">Format</span>
            <div className="grid grid-cols-3 gap-1.5">
              {FORMAT_OPTIONS.map((opt) => {
                const selected = kind === opt.kind
                return (
                  <button
                    key={opt.kind}
                    type="button"
                    onClick={() => {
                      logAction('lyricsImport', 'selectFormat', { kind: opt.kind })
                      setKind(opt.kind)
                      setError(null)
                    }}
                    className={cn(
                      'flex flex-col items-start gap-1 rounded-md border px-2.5 py-2 text-left transition-colors outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/40',
                      selected
                        ? 'border-playhead/70 bg-surface-elevated text-foreground'
                        : 'border-border bg-surface-recessed text-muted-foreground hover:bg-accent/60 hover:text-foreground',
                    )}
                  >
                    <div className="flex w-full items-center justify-between gap-1">
                      <span className="text-xs font-medium">{opt.label}</span>
                      <Badge variant={selected ? 'default' : 'outline'} className="font-timecode">
                        {opt.badge}
                      </Badge>
                    </div>
                    <span className="text-[10px] leading-snug text-muted-foreground">{opt.hint}</span>
                  </button>
                )
              })}
            </div>
          </div>

          {/* Local File Picker */}
          <div className="flex items-center justify-between gap-2 rounded-md border border-border bg-surface-recessed px-3 py-2">
            <div className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
              <FileText className="size-3.5 shrink-0 text-playhead" />
              <span className="truncate">
                {fileName ? `Loaded: ${fileName}` : 'Load from local file (.lrc, .elrc, .yaml, .yml, .txt)'}
              </span>
            </div>
            <input
              ref={fileInputRef}
              type="file"
              accept=".lrc,.elrc,.yaml,.yml,.txt"
              onChange={(e) => void handleFileChange(e)}
              className="hidden"
            />
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => fileInputRef.current?.click()}
            >
              <Upload />
              Choose File…
            </Button>
          </div>

          {/* Format Quick Tips & Specification Reference */}
          <div className="flex items-start gap-2 rounded-md border border-border-subtle bg-surface-recessed/70 px-3 py-2 text-[10px] leading-relaxed text-muted-foreground">
            <BookOpen className="mt-0.5 size-3.5 shrink-0 text-playhead" />
            <div className="space-y-0.5">
              <div>
                <strong className="text-foreground/90">LRC / eLRC:</strong> Start lines with{' '}
                <code className="text-foreground">[mm:ss.xx]</code>, tag words with{' '}
                <code className="text-foreground">&lt;mm:ss.xx&gt;Word </code> (keep trailing space), and use an empty{' '}
                <code className="text-foreground">[mm:ss.xx]</code> line to mark silence.
              </div>
              <div>
                <strong className="text-foreground/90">YAML:</strong> Integer ms timestamps,{' '}
                <code className="text-foreground">role: &quot;bg&quot;</code> for background vocals, and{' '}
                <code className="text-foreground">_parked: true</code> for unstamped words. Spec:{' '}
                <code className="text-foreground">docs/LYRIC_IMPORT_FORMAT.md</code>
              </div>
            </div>
          </div>

          {/* Lyrics Textarea */}
          <div className="flex flex-col gap-1.5">
            <div className="flex items-center justify-between">
              <label htmlFor="lyrics-import-textarea" className="text-[11px] font-medium text-muted-foreground">
                Lyrics Content
              </label>
              <span className="font-timecode text-[10px] text-muted-foreground">
                {lineCount} non-empty {lineCount === 1 ? 'line' : 'lines'}
              </span>
            </div>
            <textarea
              id="lyrics-import-textarea"
              value={text}
              onChange={(e) => {
                setText(e.target.value)
                if (error) setError(null)
              }}
              rows={10}
              spellCheck={false}
              placeholder={
                kind === 'lrc'
                  ? '[00:04.20] City lights flicker through the midnight rain\n[00:09.60] Echoes on the wire calling out your name'
                  : kind === 'yaml'
                    ? 'version: "1.0"\nlines:\n  - text: "City lights flicker"\n    start_ms: 4200\n    end_ms: 8150'
                    : 'City lights flicker through the midnight rain\nEchoes on the wire calling out your name'
              }
              className="font-timecode min-h-44 w-full resize-y rounded-md border border-border bg-input px-3 py-2 text-xs leading-relaxed text-foreground placeholder:text-muted-foreground/60 focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/40 focus-visible:outline-none"
            />
          </div>

          {error && (
            <div className="flex items-center gap-2 rounded-md border border-status-err/40 bg-status-err/10 px-3 py-2 text-xs text-status-err">
              <AlertCircle className="size-3.5 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <DialogFooter>
            <Button
              type="button"
              variant="ghost"
              disabled={submitting}
              onClick={() => onOpenChange(false)}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={submitting || !activeProject}>
              {submitting ? <Loader2 className="animate-spin" /> : <FileUp />}
              Import Lyrics
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
