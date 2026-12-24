import { useRef, useState } from 'react'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'

interface CommitInputProps {
  value: string
  /** Called once, on Enter or when the user leaves the box. Return a message to refuse the text. */
  onCommit: (text: string) => string | null
  label: string
  disabled?: boolean
  className?: string
}

/** A text box that changes nothing while the user is still typing. Esc puts the old text back. */
export function CommitInput({ value, onCommit, label, disabled, className }: CommitInputProps) {
  const [typed, setTyped] = useState<string | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  // Enter commits and then leaves the box, which must not commit a second time.
  const typedRef = useRef<string | null>(null)

  const update = (text: string | null) => {
    typedRef.current = text
    setTyped(text)
  }

  const commit = (): boolean => {
    const text = typedRef.current
    const refused = text === null || text.trim() === value.trim() ? null : onCommit(text)
    setProblem(refused)
    if (refused) return false
    update(null)
    return true
  }

  return (
    <div className="flex min-w-0 flex-col gap-1">
      <Input
        aria-label={label}
        aria-invalid={problem !== null}
        disabled={disabled}
        value={typed ?? value}
        onChange={(e) => {
          update(e.target.value)
          setProblem(null)
        }}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return
          if (e.key === 'Enter') {
            e.preventDefault()
            if (commit()) e.currentTarget.blur()
          } else if (e.key === 'Escape') {
            e.preventDefault()
            update(null)
            setProblem(null)
            e.currentTarget.blur()
          }
        }}
        onBlur={() => {
          // A refused text goes back to the old one, but the reason stays on screen.
          if (typedRef.current !== null && !commit()) update(null)
        }}
        className={cn(problem && 'border-status-err', className)}
      />
      {problem && (
        <p role="alert" className="text-[10px] leading-snug text-status-err">
          {problem}
        </p>
      )}
    </div>
  )
}
