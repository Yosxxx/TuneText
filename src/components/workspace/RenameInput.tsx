import { useRef } from 'react'
import { Input } from '@/components/ui/input'

/** Type a new name in place. Calls `onDone` once: with the name, or with null when nothing changes. */
export function RenameInput({
  value,
  label,
  onDone,
  className,
}: {
  value: string
  label: string
  onDone: (name: string | null) => void
  className?: string
}) {
  const finished = useRef(false)
  const finish = (name: string | null) => {
    if (finished.current) return
    finished.current = true
    const trimmed = name?.trim()
    onDone(trimmed && trimmed !== value ? trimmed : null)
  }
  return (
    <Input
      autoFocus
      aria-label={label}
      defaultValue={value}
      onFocus={(e) => e.currentTarget.select()}
      onClick={(e) => e.stopPropagation()}
      onBlur={(e) => finish(e.currentTarget.value)}
      onKeyDown={(e) => {
        e.stopPropagation()
        if (e.nativeEvent.isComposing) return
        if (e.key === 'Enter') finish(e.currentTarget.value)
        if (e.key === 'Escape') finish(null)
      }}
      className={className}
    />
  )
}
