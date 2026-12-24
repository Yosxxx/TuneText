import type * as React from 'react'
import { cva, type VariantProps } from 'class-variance-authority'
import { cn } from '@/lib/utils'

const badgeVariants = cva(
  'inline-flex shrink-0 items-center justify-center gap-1 rounded border px-1.5 py-0.5 text-[11px] font-medium leading-none whitespace-nowrap transition-colors select-none [&>svg]:size-2.5',
  {
    variants: {
      variant: {
        default: 'border-primary/40 bg-primary/15 text-playhead',
        secondary: 'border-border bg-secondary text-secondary-foreground',
        outline: 'border-border bg-transparent text-muted-foreground',
        success: 'border-track-word/35 bg-track-word/15 text-track-word',
        warning: 'border-status-warn/35 bg-status-warn/15 text-status-warn',
        destructive: 'border-status-err/35 bg-status-err/15 text-status-err',
        bg: 'border-track-bg/40 bg-track-bg/15 text-indigo-300',
        parked: 'border-track-parked/40 bg-track-parked/15 text-purple-300',
      },
    },
    defaultVariants: {
      variant: 'secondary',
    },
  },
)

function Badge({
  className,
  variant = 'secondary',
  ...props
}: React.ComponentProps<'span'> & VariantProps<typeof badgeVariants>) {
  return (
    <span
      data-slot="badge"
      className={cn(badgeVariants({ variant }), className)}
      {...props}
    />
  )
}

export { Badge, badgeVariants }
