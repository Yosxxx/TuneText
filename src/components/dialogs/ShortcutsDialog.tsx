import { Keyboard } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { useUiStore } from '@/store/uiStore'

interface ShortcutGroup {
  title: string
  items: Array<{ keys: string; description: string }>
}

const SHORTCUT_GROUPS: ShortcutGroup[] = [
  {
    title: 'Transport & Word Stamping',
    items: [
      { keys: 'Space', description: 'Play / Pause playback' },
      { keys: 'T', description: 'Tap-stamp word start & advance (Hold ≥ 140ms to stamp start + end)' },
      { keys: 'Shift+T', description: 'Stamp active line end at heard playhead' },
      { keys: 'P', description: 'Audition selected word or line span' },
      { keys: 'N / Shift+N', description: 'Jump to next / previous timing issue' },
    ],
  },
  {
    title: 'Timeline Tools & Modifiers',
    items: [
      { keys: 'V / A / B / C / H', description: 'Select · Track Forward · Ripple Trim · Razor Split · Hand Pan' },
      { keys: 'S', description: 'Toggle magnetic snapping' },
      { keys: 'F', description: 'Toggle Follow Playhead auto-scroll' },
      { keys: 'K', description: 'Toggle Karaoke stage overlay' },
      { keys: 'Ctrl+Alt+Drag', description: 'Detach / adjust explicit breath gap on word right edge' },
      { keys: 'Ctrl+Drag', description: '0.1× fine precision drag mode' },
      { keys: 'Alt+Drag', description: 'Temporarily bypass magnetic snapping' },
    ],
  },
  {
    title: 'Navigation & Nudge',
    items: [
      { keys: 'J / L / ← / →', description: 'Nudge selected word or line by ±10 ms' },
      { keys: 'Shift + J/L/←/→', description: 'Nudge selected word or line by ±50 ms' },
      { keys: 'Alt + J/L/←/→', description: 'Seek playhead ±2 s (Shift for ±5 s)' },
      { keys: '+ / - / \\', description: 'Zoom timeline in / out / fit song' },
      { keys: 'Ctrl or Alt + Scroll', description: 'Cursor-centered horizontal timeline zoom' },
    ],
  },
  {
    title: 'Editing & Workspace',
    items: [
      { keys: 'Ctrl+Z / Ctrl+Shift+Z', description: 'Undo / Redo (300-step transaction history)' },
      { keys: 'Delete / Backspace', description: 'Park selected word in Word Bank (preserves text)' },
      { keys: 'Ctrl+K', description: 'Open Command Palette (actions, lines, issues)' },
      { keys: 'Ctrl+S', description: 'Save project & record SHA-256 snapshot' },
      { keys: 'Ctrl+N', description: 'New studio project' },
      { keys: '? / F1', description: 'Show this shortcuts reference' },
    ],
  },
]

export function ShortcutsDialog() {
  const open = useUiStore((s) => s.shortcutsOpen)
  const setOpen = useUiStore((s) => s.setShortcutsOpen)

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Keyboard className="size-4 text-playhead" />
            Studio Keyboard Shortcuts
          </DialogTitle>
          <DialogDescription>
            NLE-grade transport, stamping, and timeline precision controls.
          </DialogDescription>
        </DialogHeader>

        <div className="grid max-h-[65vh] grid-cols-1 gap-3 overflow-y-auto pr-1 md:grid-cols-2">
          {SHORTCUT_GROUPS.map((group) => (
            <div
              key={group.title}
              className="flex flex-col gap-2 rounded-md border border-border bg-surface-recessed p-3"
            >
              <div className="text-[10px] font-semibold tracking-wider text-muted-foreground uppercase">
                {group.title}
              </div>
              <div className="divide-y divide-border-subtle">
                {group.items.map((item) => (
                  <div
                    key={item.keys}
                    className="flex items-start justify-between gap-2 py-1.5 first:pt-0 last:pb-0"
                  >
                    <span className="text-[11px] leading-snug text-foreground/90">
                      {item.description}
                    </span>
                    <kbd className="font-timecode shrink-0 rounded border border-border bg-card px-1.5 py-0.5 text-[10px] text-playhead">
                      {item.keys}
                    </kbd>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>

        <DialogFooter>
          <Button variant="secondary" onClick={() => setOpen(false)}>
            Done
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
