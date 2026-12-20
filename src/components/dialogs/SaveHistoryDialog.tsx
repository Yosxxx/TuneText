import { useEffect, useState } from 'react'
import { History, Loader2, RotateCcw } from 'lucide-react'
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
import { fmtRelativeDate } from '@/lib/format'
import { isTauriRuntime } from '@/lib/tauri'
import { useProjectStore } from '@/store/projectStore'
import { useUiStore } from '@/store/uiStore'

function fmtSnapshotTimestamp(ts: number): string {
  if (!ts || !Number.isFinite(ts)) return '—'
  const ms = ts < 1e12 ? ts * 1000 : ts
  return new Date(ms).toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  })
}

export function SaveHistoryDialog() {
  const open = useUiStore((s) => s.saveHistoryOpen)
  const setOpen = useUiStore((s) => s.setSaveHistoryOpen)

  const activeProject = useProjectStore((s) => s.activeProject)
  const saveHistory = useProjectStore((s) => s.saveHistory)
  const loadSaveHistory = useProjectStore((s) => s.loadSaveHistory)
  const restoreSaveSnapshot = useProjectStore((s) => s.restoreSaveSnapshot)

  const [loading, setLoading] = useState(false)
  const [restoringHash, setRestoringHash] = useState<string | null>(null)

  useEffect(() => {
    if (!open || !activeProject) return
    let cancelled = false
    setLoading(true)
    void loadSaveHistory().finally(() => {
      if (!cancelled) setLoading(false)
    })
    return () => {
      cancelled = true
    }
  }, [open, activeProject, loadSaveHistory])

  const handleRestore = async (hash: string) => {
    setRestoringHash(hash)
    try {
      await restoreSaveSnapshot(hash)
      setOpen(false)
    } finally {
      setRestoringHash(null)
    }
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <History className="size-4 text-wave-vocals" />
            Save History &amp; Snapshots
          </DialogTitle>
          <DialogDescription>
            SHA-256 deduplicated YAML snapshots recorded on manual saves, autosaves, and critical actions.
          </DialogDescription>
        </DialogHeader>

        <div className="max-h-80 overflow-y-auto rounded-md border border-border bg-surface-recessed">
          {!isTauriRuntime() ? (
            <div className="flex flex-col items-center justify-center gap-1.5 py-12 text-center text-xs text-muted-foreground">
              <History className="size-5 opacity-60" />
              <span>Save snapshot history is available in the native Tauri desktop runtime.</span>
            </div>
          ) : loading ? (
            <div className="flex items-center justify-center gap-2 py-12 text-xs text-muted-foreground">
              <Loader2 className="size-4 animate-spin" />
              Loading snapshots…
            </div>
          ) : saveHistory.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-1 py-12 text-center text-xs text-muted-foreground">
              <span>No saved snapshots recorded for this project yet.</span>
              <span className="text-[11px] opacity-75">
                Press Ctrl+S to record your first snapshot.
              </span>
            </div>
          ) : (
            <div className="divide-y divide-border-subtle">
              {saveHistory.map((entry, idx) => {
                const hash = entry.hash ?? ''
                const restoring = Boolean(hash) && restoringHash === hash
                return (
                  <div
                    key={`${hash || entry.time}:${idx}`}
                    className="flex items-center justify-between gap-3 px-3 py-2.5 transition-colors hover:bg-card/60"
                  >
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-xs font-medium text-foreground">
                          {fmtSnapshotTimestamp(entry.time)}
                        </span>
                        <span className="text-[10px] text-muted-foreground">
                          ({fmtRelativeDate(entry.time)})
                        </span>
                        <Badge
                          variant={
                            entry.reason === 'manual'
                              ? 'success'
                              : entry.reason === 'exit'
                                ? 'default'
                                : 'secondary'
                          }
                        >
                          {entry.reason}
                        </Badge>
                      </div>

                      <div className="font-timecode flex flex-wrap items-center gap-2 text-[10px] text-muted-foreground">
                        <span>
                          {entry.lines} {entry.lines === 1 ? 'line' : 'lines'} · {entry.words}{' '}
                          {entry.words === 1 ? 'word' : 'words'}
                        </span>
                        {hash && (
                          <span className="rounded border border-border bg-card px-1 py-px text-foreground/80">
                            #{hash.slice(0, 8)}
                          </span>
                        )}
                      </div>
                    </div>

                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={!hash || Boolean(restoringHash)}
                      onClick={() => hash && void handleRestore(hash)}
                    >
                      {restoring ? (
                        <Loader2 className="animate-spin" />
                      ) : (
                        <RotateCcw className="size-3" />
                      )}
                      Restore
                    </Button>
                  </div>
                )
              })}
            </div>
          )}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)}>
            Close
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
