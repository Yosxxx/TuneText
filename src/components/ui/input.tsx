import type * as React from 'react'
import { cn } from '@/lib/utils'

function Input({ className, type, ...props }: React.ComponentProps<'input'>) {
  return (
    <input
      type={type}
      data-slot="input"
      className={cn(
        'flex h-7 w-full min-w-0 rounded-md border border-border bg-input px-2 py-1 text-xs text-foreground shadow-none transition-colors outline-none placeholder:text-muted-foreground/90 focus-visible:border-ring focus-visible:ring-1 focus-visible:ring-ring/40 disabled:cursor-not-allowed disabled:opacity-50 select-text',
        className,
      )}
      {...props}
    />
  )
}

export { Input }
