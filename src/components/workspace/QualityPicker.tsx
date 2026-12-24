import { SYNC_QUALITIES } from '@/lib/format'
import { cn } from '@/lib/utils'
import { useUiStore } from '@/store/uiStore'

export function QualityPicker({ disabled = false }: { disabled?: boolean }) {
  const quality = useUiStore((s) => s.syncQuality)
  const setQuality = useUiStore((s) => s.setSyncQuality)
  const selected = SYNC_QUALITIES.find((q) => q.id === quality) ?? SYNC_QUALITIES[1]

  return (
    <div className="flex flex-col gap-1">
      <span className="text-[11px] font-medium text-muted-foreground">AI quality</span>
      <div
        role="group"
        aria-label="AI quality"
        className="grid grid-cols-3 gap-1 rounded-md border border-border bg-surface-recessed p-0.5"
      >
        {SYNC_QUALITIES.map((q) => (
          <button
            key={q.id}
            type="button"
            disabled={disabled}
            aria-pressed={q.id === quality}
            onClick={() => setQuality(q.id)}
            className={cn(
              'rounded px-1.5 py-1 text-[11px] font-medium transition-colors disabled:opacity-50',
              q.id === quality
                ? 'bg-secondary text-foreground shadow-xs'
                : 'text-muted-foreground hover:text-foreground',
            )}
          >
            {q.label}
          </button>
        ))}
      </div>
      <span className="text-[11px] text-muted-foreground">{selected.hint}</span>
    </div>
  )
}
