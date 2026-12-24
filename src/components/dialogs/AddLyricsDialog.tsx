import { useEffect, useRef, useState } from 'react'
import { AlertCircle, FileText, FileUp, Loader2, Search } from 'lucide-react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { explainError } from '@/lib/errors'
import { fmtDurationShort } from '@/lib/format'
import { logAction, logError } from '@/lib/logger'
import { useLyricsDrafts } from '@/lib/lyricsDrafts'
import { detectLyricsKind } from '@/lib/lyricsKind'
import { decodeTextFile } from '@/lib/textFile'
import { songTitleForSearch } from '@/lib/steps'
import { isTauriRuntime, tauriApi } from '@/lib/tauri'
import { useEditorStore } from '@/store/editorStore'
import { continueWaitingSync } from '@/lib/syncController'
import { useProjectStore } from '@/store/projectStore'
import { useUiStore } from '@/store/uiStore'
import type { LrclibTrack } from '@/types/jobs'

export function AddLyricsDialog() {
  const open = useUiStore((s) => s.addLyricsOpen)
  const setOpen = useUiStore((s) => s.setAddLyricsOpen)
  const replacing = useEditorStore((s) => (s.doc?.lines.length ?? 0) > 0)
  const { draft } = useDraft()

  return (
    // With text in the box, a click next to the window is a slip and must not close it.
    <Dialog open={open} onOpenChange={setOpen} disablePointerDismissal={Boolean(draft.trim())}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <FileUp className="size-4 text-playhead" />
            Add lyrics
          </DialogTitle>
          <DialogDescription>
            {replacing
              ? 'This replaces the lyrics you have now. Undo brings them back.'
              : 'Only the words are needed. AI or you can time them afterwards.'}
          </DialogDescription>
        </DialogHeader>
        <AddLyricsBody onDone={() => setOpen(false)} />
      </DialogContent>
    </Dialog>
  )
}

/** Text typed into the box. It stays with the project until the lyrics are added. */
function useDraft() {
  const projectId = useProjectStore((s) => s.activeProject?.id ?? '')
  const draft = useLyricsDrafts((s) => s.drafts[projectId] ?? '')
  const setDraft = useLyricsDrafts((s) => s.setDraft)
  return { draft, setDraft: (text: string | null) => setDraft(projectId, text) }
}

export function AddLyricsBody({ onDone }: { onDone: () => void }) {
  const [adding, setAdding] = useState(false)

  const add = async (text: string, fileName?: string): Promise<boolean> => {
    setAdding(true)
    try {
      const kind = detectLyricsKind(text, fileName)
      if (await useProjectStore.getState().importLyricsText(kind, text)) {
        onDone()
        void continueWaitingSync({ ask: true })
        return true
      }
      return false
    } finally {
      setAdding(false)
    }
  }

  return (
    <Tabs defaultValue={useUiStore.getState().addLyricsTab} className="gap-3">
      <TabsList className="w-full">
        <TabsTrigger value="search">Find online</TabsTrigger>
        <TabsTrigger value="paste">Paste or type</TabsTrigger>
        <TabsTrigger value="file">Open a file</TabsTrigger>
      </TabsList>
      <TabsContent value="paste">
        <PasteTab adding={adding} onAdd={add} />
      </TabsContent>
      <TabsContent value="file">
        <FileTab adding={adding} onAdd={add} />
      </TabsContent>
      <TabsContent value="search">
        <SearchTab adding={adding} onAdd={add} />
      </TabsContent>
    </Tabs>
  )
}

interface TabProps {
  adding: boolean
  /** Resolves to true once the lyrics are in the project. */
  onAdd: (text: string, fileName?: string) => Promise<boolean>
}

function ErrorNote({ children }: { children: React.ReactNode }) {
  return (
    <p
      role="alert"
      className="flex items-center gap-2 rounded-md border border-status-err/40 bg-status-err/10 px-3 py-2 text-xs text-status-err"
    >
      <AlertCircle className="size-3.5 shrink-0" />
      {children}
    </p>
  )
}

function PasteTab({ adding, onAdd }: TabProps) {
  const { draft: text, setDraft: setText } = useDraft()
  return (
    <div className="flex flex-col gap-3">
      <textarea
        aria-label="Lyrics"
        value={text}
        onChange={(e) => setText(e.target.value)}
        rows={12}
        spellCheck={false}
        placeholder={'One line of lyrics per row\nCity lights flicker through the midnight rain'}
        className="min-h-44 w-full resize-y rounded-md border border-border bg-input px-3 py-2 text-xs leading-relaxed text-foreground placeholder:text-muted-foreground/90 focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/40 focus-visible:outline-none"
      />
      <Button
        className="self-end"
        disabled={adding || !text.trim()}
        onClick={() => void onAdd(text).then((added) => added && setText(null))}
      >
        {adding && <Loader2 className="animate-spin" />}
        Add lyrics
      </Button>
    </div>
  )
}

function FileTab({ adding, onAdd }: TabProps) {
  const inputRef = useRef<HTMLInputElement>(null)
  const [error, setError] = useState<string | null>(null)

  const handleFile = async (file: File | undefined) => {
    if (!file) return
    setError(null)
    try {
      const language = useProjectStore.getState().activeProject?.meta.language ?? ''
      const { text, guessed } = decodeTextFile(new Uint8Array(await file.arrayBuffer()), language)
      if (!text.trim()) {
        setError('That file is empty.')
        return
      }
      logAction('addLyrics', 'openFile', { chars: text.length })
      if ((await onAdd(text, file.name)) && guessed) {
        toast.warning('This is an old kind of text file. Please check the accented letters.', {
          duration: 10_000,
        })
      }
    } catch (err) {
      logError('addLyrics', 'readFile:error', err)
      setError('Could not read that file.')
    }
  }

  return (
    <div className="flex flex-col gap-3">
      <input
        ref={inputRef}
        type="file"
        accept=".yaml,.yml,.lrc,.elrc,.txt"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0]
          e.target.value = ''
          void handleFile(file)
        }}
      />
      <button
        type="button"
        disabled={adding}
        onClick={() => inputRef.current?.click()}
        className="flex flex-col items-center gap-2 rounded-md border border-dashed border-border bg-surface-recessed px-4 py-10 text-center transition-colors hover:border-playhead/60 hover:bg-accent/40 disabled:opacity-60"
      >
        {adding ? (
          <Loader2 className="size-5 animate-spin text-playhead" />
        ) : (
          <FileText className="size-5 text-playhead" />
        )}
        <span className="text-xs font-medium text-foreground">Choose a file</span>
        <span className="text-[11px] text-muted-foreground">.yaml, .lrc or .txt</span>
      </button>
      {error && <ErrorNote>{error}</ErrorNote>}
    </div>
  )
}

function SearchTab({ adding, onAdd }: TabProps) {
  const [title, setTitle] = useState('')
  const [artist, setArtist] = useState('')
  const [results, setResults] = useState<LrclibTrack[] | null>(null)
  const [searching, setSearching] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    const meta = useProjectStore.getState().activeProject?.meta
    setTitle(songTitleForSearch(meta?.title ?? '', meta?.artist ?? ''))
    setArtist(meta?.artist ?? '')
  }, [])

  const handleSearch = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!isTauriRuntime()) {
      setError('Searching works in the TuneText desktop app.')
      return
    }
    setError(null)
    // Old results do not belong to the new search.
    setResults(null)
    setSearching(true)
    try {
      const tracks = await tauriApi.searchLrclib({
        trackName: title.trim() || null,
        artistName: artist.trim() || null,
      })
      setResults(tracks.filter((t) => t.syncedLyrics?.trim() || t.plainLyrics?.trim()))
    } catch (err) {
      logError('addLyrics', 'search:error', err)
      setError(explainError(err, 'search'))
    } finally {
      setSearching(false)
    }
  }

  return (
    <div className="flex flex-col gap-3">
      <form onSubmit={(e) => void handleSearch(e)} className="flex items-end gap-2">
        <label className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="text-[11px] font-medium text-muted-foreground">Title</span>
          <Input value={title} onChange={(e) => setTitle(e.target.value)} />
        </label>
        <label className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="text-[11px] font-medium text-muted-foreground">Artist</span>
          <Input value={artist} onChange={(e) => setArtist(e.target.value)} />
        </label>
        <Button type="submit" disabled={searching || (!title.trim() && !artist.trim())}>
          {searching ? <Loader2 className="animate-spin" /> : <Search />}
          Search
        </Button>
      </form>

      {error && <ErrorNote>{error}</ErrorNote>}

      <div className="max-h-72 min-h-32 overflow-y-auto rounded-md border border-border bg-surface-recessed">
        {results === null || results.length === 0 ? (
          <p className="px-3 py-12 text-center text-xs text-muted-foreground">
            {results === null
              ? 'Lyrics come from LRCLIB.net, a free lyrics library.'
              : 'Nothing found. Check the spelling, or paste the lyrics instead.'}
          </p>
        ) : (
          <ul className="divide-y divide-border-subtle">
            {results.map((track) => {
              const timed = track.syncedLyrics?.trim()
              const lyrics = timed || track.plainLyrics || ''
              return (
                <li key={track.id} className="flex items-center gap-3 px-3 py-2">
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-xs font-medium text-foreground">
                      {track.trackName}
                    </div>
                    <div className="truncate text-[11px] text-muted-foreground">
                      {[track.artistName, track.albumName].filter(Boolean).join(' · ')}
                    </div>
                  </div>
                  {track.duration ? (
                    <span className="font-timecode text-[11px] text-muted-foreground">
                      {fmtDurationShort(track.duration * 1000)}
                    </span>
                  ) : null}
                  <Badge variant={timed ? 'success' : 'secondary'}>
                    {timed ? 'Lines timed' : 'Words only'}
                  </Badge>
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={adding}
                    onClick={() => void onAdd(lyrics)}
                  >
                    Use
                  </Button>
                </li>
              )
            })}
          </ul>
        )}
      </div>
    </div>
  )
}
