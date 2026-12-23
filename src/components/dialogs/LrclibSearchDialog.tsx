import { useEffect, useState } from 'react'
import { AlertCircle, Check, Disc3, Download, Info, Loader2, Music2, Search } from 'lucide-react'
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
import { Input } from '@/components/ui/input'
import { fmtDurationShort } from '@/lib/format'
import { logAction, logError } from '@/lib/logger'
import { isTauriRuntime, tauriApi } from '@/lib/tauri'
import { useProjectStore } from '@/store/projectStore'
import type { LrclibTrack } from '@/types/jobs'

export interface LrclibSearchDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
}

function buildPreview(text: string): string {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(0, 3)
    .join(' / ')
}

export function LrclibSearchDialog({ open, onOpenChange }: LrclibSearchDialogProps) {
  const activeProject = useProjectStore((s) => s.activeProject)

  const [query, setQuery] = useState('')
  const [trackName, setTrackName] = useState('')
  const [artistName, setArtistName] = useState('')
  const [results, setResults] = useState<LrclibTrack[]>([])
  const [searching, setSearching] = useState(false)
  const [hasSearched, setHasSearched] = useState(false)
  const [importingKey, setImportingKey] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const tauri = isTauriRuntime()

  useEffect(() => {
    if (!open) return
    const meta = useProjectStore.getState().activeProject?.meta
    setTrackName(meta?.title ?? '')
    setArtistName(meta?.artist ?? '')
    setQuery('')
    setResults([])
    setHasSearched(false)
    setImportingKey(null)
    setError(null)
    logAction('lrclib', 'openDialog', {
      title: meta?.title ?? '',
      artist: meta?.artist ?? '',
    })
  }, [open])

  const handleSearch = async (e: React.FormEvent) => {
    e.preventDefault()

    if (!tauri) {
      setError('LRCLIB.net search requires the native Tauri desktop runtime.')
      return
    }

    const q = query.trim() || null
    const t = trackName.trim() || null
    const a = artistName.trim() || null
    if (!q && !t && !a) {
      setError('Enter a query, track title, or artist name to search LRCLIB.net.')
      return
    }

    logAction('lrclib', 'search', { query: q, trackName: t, artistName: a })
    setError(null)
    setSearching(true)
    setHasSearched(true)
    try {
      const tracks = await tauriApi.searchLrclib({
        query: q,
        trackName: t,
        artistName: a,
      })
      setResults(tracks)
      logAction('lrclib', 'searchResults', { count: tracks.length })
    } catch (err) {
      logError('lrclib', 'search', err)
      setResults([])
      setError(`Search failed: ${err instanceof Error ? err.message : String(err)}`)
    } finally {
      setSearching(false)
    }
  }

  const handleImport = async (track: LrclibTrack, kind: 'lrc' | 'txt') => {
    if (!activeProject) {
      setError('Open a project before importing lyrics.')
      return
    }
    const payload = kind === 'lrc' ? track.syncedLyrics : track.plainLyrics
    if (!payload) return

    const key = `${track.id}:${kind}`
    logAction('lrclib', 'importTrack', {
      trackId: track.id,
      kind,
      trackName: track.trackName,
      artistName: track.artistName,
    })
    setError(null)
    setImportingKey(key)
    try {
      await useProjectStore.getState().importLyricsText(kind, payload)
      logAction('lrclib', 'importTrackDone', { trackId: track.id, kind })
      onOpenChange(false)
    } catch (err) {
      logError('lrclib', 'importTrack', err, { trackId: track.id, kind })
      setError(`Import failed: ${err instanceof Error ? err.message : String(err)}`)
    } finally {
      setImportingKey(null)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Search className="size-4 text-playhead" />
            Search LRCLIB.net
          </DialogTitle>
          <DialogDescription>
            Find synced LRC or plain lyrics on LRCLIB.net and import them directly into your active project.
          </DialogDescription>
        </DialogHeader>

        <div className="flex items-start gap-2 rounded-md border border-border bg-surface-recessed px-3 py-2 text-[11px] text-muted-foreground">
          <Info className="mt-0.5 size-3.5 shrink-0 text-playhead" />
          <span>
            LRCLIB.net provides main synced or plain lyrics{' '}
            <strong className="font-medium text-foreground">
              without background/ad-lib (<code className="font-timecode">role: &apos;bg&apos;</code>) tracks
            </strong>
            . Pair an imported baseline with{' '}
            <strong className="font-medium text-foreground">TuneText Custom Syncer</strong> in the
            AI Sync panel for word-level timing while preserving{' '}
            <code className="font-timecode">role: &apos;bg&apos;</code> lines.
          </span>
        </div>

        <form onSubmit={(e) => void handleSearch(e)} className="flex flex-col gap-3">
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            <div className="flex flex-col gap-1">
              <label htmlFor="lrclib-track" className="text-[11px] font-medium text-muted-foreground">
                Track Title
              </label>
              <Input
                id="lrclib-track"
                value={trackName}
                onChange={(e) => setTrackName(e.target.value)}
                placeholder="Song title…"
                className="text-xs"
              />
            </div>

            <div className="flex flex-col gap-1">
              <label htmlFor="lrclib-artist" className="text-[11px] font-medium text-muted-foreground">
                Artist
              </label>
              <Input
                id="lrclib-artist"
                value={artistName}
                onChange={(e) => setArtistName(e.target.value)}
                placeholder="Artist name…"
                className="text-xs"
              />
            </div>

            <div className="flex flex-col gap-1">
              <label htmlFor="lrclib-query" className="text-[11px] font-medium text-muted-foreground">
                Keywords (Optional)
              </label>
              <div className="flex items-center gap-1.5">
                <Input
                  id="lrclib-query"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Album or phrase…"
                  className="flex-1 text-xs"
                />
                <Button type="submit" disabled={searching}>
                  {searching ? <Loader2 className="animate-spin" /> : <Search />}
                  Search
                </Button>
              </div>
            </div>
          </div>

          {!tauri && (
            <div className="flex items-center gap-2 rounded-md border border-status-warn/40 bg-status-warn/10 px-3 py-2 text-xs text-status-warn">
              <AlertCircle className="size-3.5 shrink-0" />
              <span>
                LRCLIB.net requests run through the native Tauri backend and are unavailable in browser preview mode.
              </span>
            </div>
          )}

          {error && (
            <div className="flex items-center gap-2 rounded-md border border-status-err/40 bg-status-err/10 px-3 py-2 text-xs text-status-err">
              <AlertCircle className="size-3.5 shrink-0" />
              <span>{error}</span>
            </div>
          )}
        </form>

        {/* Results List */}
        <div className="max-h-80 overflow-y-auto rounded-md border border-border bg-surface-recessed">
          {searching ? (
            <div className="flex items-center justify-center gap-2 py-12 text-xs text-muted-foreground">
              <Loader2 className="size-4 animate-spin" />
              Searching LRCLIB.net…
            </div>
          ) : results.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-1.5 py-12 text-center text-xs text-muted-foreground">
              <Music2 className="size-5 opacity-60" />
              <span>
                {hasSearched
                  ? 'No matching tracks found on LRCLIB.net.'
                  : 'Enter a track title, artist, or keyword and click Search.'}
              </span>
            </div>
          ) : (
            <div className="divide-y divide-border-subtle">
              {results.map((track) => {
                const hasSynced = Boolean(track.syncedLyrics?.trim())
                const hasPlain = Boolean(track.plainLyrics?.trim())
                const previewText = buildPreview(track.syncedLyrics ?? track.plainLyrics ?? '')
                const durLabel =
                  typeof track.duration === 'number' && Number.isFinite(track.duration) && track.duration > 0
                    ? fmtDurationShort(track.duration * 1000)
                    : null

                return (
                  <div
                    key={track.id}
                    className="flex flex-col gap-2 px-3 py-2.5 transition-colors hover:bg-card/60"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="truncate text-xs font-medium text-foreground">
                            {track.trackName}
                          </span>
                          <span className="text-[11px] text-muted-foreground">
                            — {track.artistName}
                          </span>
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5 text-[10px] text-muted-foreground">
                          {track.albumName && (
                            <span className="inline-flex items-center gap-1 truncate">
                              <Disc3 className="size-2.5 shrink-0" />
                              {track.albumName}
                            </span>
                          )}
                          {durLabel && (
                            <span className="font-timecode rounded border border-border bg-card px-1 py-px text-foreground/80">
                              {durLabel}
                            </span>
                          )}
                          {track.instrumental && <Badge variant="outline">Instrumental</Badge>}
                          {hasSynced ? (
                            <Badge variant="success">
                              <Check />
                              Synced (No bg)
                            </Badge>
                          ) : hasPlain ? (
                            <Badge variant="secondary">Plain (No bg)</Badge>
                          ) : null}
                        </div>
                      </div>

                      <div className="flex shrink-0 items-center gap-1.5">
                        {hasSynced && (
                          <Button
                            size="sm"
                            variant="default"
                            disabled={!activeProject || Boolean(importingKey)}
                            onClick={() => void handleImport(track, 'lrc')}
                          >
                            {importingKey === `${track.id}:lrc` ? (
                              <Loader2 className="animate-spin" />
                            ) : (
                              <Download />
                            )}
                            Import Synced (LRC)
                          </Button>
                        )}
                        {hasPlain && (
                          <Button
                            size="sm"
                            variant="secondary"
                            disabled={!activeProject || Boolean(importingKey)}
                            onClick={() => void handleImport(track, 'txt')}
                          >
                            {importingKey === `${track.id}:txt` ? (
                              <Loader2 className="animate-spin" />
                            ) : (
                              <Download />
                            )}
                            Import Plain (TXT)
                          </Button>
                        )}
                      </div>
                    </div>

                    {previewText && (
                      <div className="font-timecode truncate rounded border border-border-subtle bg-card/70 px-2 py-1 text-[10px] text-muted-foreground">
                        {previewText}
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          )}
        </div>

        <DialogFooter>
          <Button
            variant="outline"
            onClick={() => {
              logAction('lrclib', 'closeDialog')
              onOpenChange(false)
            }}
          >
            Close
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
