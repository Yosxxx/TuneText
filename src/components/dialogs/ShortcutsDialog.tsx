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
    title: 'Play and time words',
    items: [
      { keys: 'Space', description: 'Play or pause' },
      { keys: 'T', description: 'Start the word here, then go to the next. Hold T to set its end too' },
      { keys: 'Shift+T', description: 'End the line here' },
      { keys: '↑ / ↓', description: 'Previous or next line' },
      { keys: 'Ctrl + ← / →', description: 'Previous or next word' },
      { keys: 'P', description: 'Play the selected word or line' },
      { keys: 'N / Shift+N', description: 'Next or previous timing problem' },
    ],
  },
  {
    title: 'Tools',
    items: [
      { keys: 'V', description: 'Select' },
      { keys: 'A', description: 'Shift: move a line and everything after it' },
      { keys: 'C', description: 'Split a line in two' },
      { keys: 'S', description: 'Snap on or off' },
      { keys: 'F', description: 'Follow playback on or off' },
      { keys: 'K', description: 'Show or hide lyrics on the preview' },
    ],
  },
  {
    title: 'Move and zoom',
    items: [
      { keys: '← / →', description: 'Move the selection 0.01 s (Shift: 0.05 s)' },
      { keys: 'Alt + ← / →', description: 'Jump 2 seconds in the song (Shift: 5 seconds)' },
      { keys: '+ / -', description: 'Zoom the timeline' },
      { keys: '\\', description: 'Show the whole song' },
      { keys: 'Ctrl + scroll', description: 'Zoom at the mouse' },
    ],
  },
  {
    title: 'While dragging',
    items: [
      { keys: 'Ctrl', description: 'Move in small steps' },
      { keys: 'Alt', description: 'Skip snapping' },
      { keys: 'Shift', description: 'Also move everything after' },
      { keys: 'Ctrl+Alt', description: 'Make a pause after the word (drag its right edge)' },
    ],
  },
  {
    title: 'Edit and save',
    items: [
      { keys: 'Ctrl+Z', description: 'Undo' },
      { keys: 'Ctrl+Shift+Z', description: 'Redo' },
      { keys: 'Delete', description: 'Unplace the word (it stays, without a time), or delete the line' },
      { keys: 'Ctrl+S', description: 'Save' },
      { keys: 'Ctrl+N', description: 'New project' },
      { keys: '? / F1', description: 'Show this list' },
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
            Keyboard shortcuts
          </DialogTitle>
          <DialogDescription>You can do everything with the mouse too.</DialogDescription>
        </DialogHeader>

        <div className="grid max-h-[65vh] grid-cols-1 gap-3 overflow-y-auto pr-1 md:grid-cols-2">
          {SHORTCUT_GROUPS.map((group) => (
            <div
              key={group.title}
              className="flex flex-col gap-2 rounded-md border border-border bg-surface-recessed p-3"
            >
              <div className="text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">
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
                    <kbd className="font-timecode shrink-0 rounded border border-border bg-card px-1.5 py-0.5 text-[11px] text-playhead">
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
