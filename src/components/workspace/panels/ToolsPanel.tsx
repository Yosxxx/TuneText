import {
  ArrowRightToLine,
  Hand,
  MousePointer2,
  MoveHorizontal,
  Scissors,
} from 'lucide-react'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { cn } from '@/lib/utils'
import { STUDIO_TOOLS, useUiStore, type TimelineTool } from '@/store/uiStore'

const TOOL_ICONS: Record<TimelineTool, ReactNode> = {
  select: <MousePointer2 className="size-3.5 shrink-0" />,
  forward: <ArrowRightToLine className="size-3.5 shrink-0" />,
  ripple: <MoveHorizontal className="size-3.5 shrink-0" />,
  razor: <Scissors className="size-3.5 shrink-0" />,
  hand: <Hand className="size-3.5 shrink-0" />,
}

export type ToolsOrientation = 'vertical' | 'horizontal'

export function computeToolsOrientation(width: number, height: number): ToolsOrientation {
  return width > height * 1.3 ? 'horizontal' : 'vertical'
}

export function ToolsPanel() {
  const activeTool = useUiStore((s) => s.activeTool)
  const setTool = useUiStore((s) => s.setTool)

  const containerRef = useRef<HTMLDivElement | null>(null)
  const [size, setSize] = useState<{ width: number; height: number }>({
    width: 48,
    height: 220,
  })

  useEffect(() => {
    const el = containerRef.current
    if (!el) return

    const update = (w: number, h: number) => {
      if (w <= 0 && h <= 0) return
      setSize((prev) => (prev.width === w && prev.height === h ? prev : { width: w, height: h }))
    }

    update(el.clientWidth, el.clientHeight)

    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver((entries) => {
      const entry = entries[0]
      if (!entry) return
      const { width, height } = entry.contentRect
      update(Math.round(width), Math.round(height))
    })
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  const orientation = computeToolsOrientation(size.width, size.height)
  const isHorizontal = orientation === 'horizontal'
  const showLabels = isHorizontal ? size.width >= 420 : size.width >= 145

  return (
    <div
      ref={containerRef}
      data-orientation={orientation}
      className={cn(
        'flex h-full w-full overflow-auto bg-surface-recessed p-1 select-none',
        isHorizontal ? 'flex-row items-center' : 'flex-col items-center',
      )}
    >
      <div
        role="toolbar"
        aria-label="Studio Tools"
        aria-orientation={orientation}
        className={cn(
          'flex gap-1',
          isHorizontal
            ? 'w-full flex-row flex-wrap items-center justify-start'
            : cn('flex-col', showLabels ? 'w-full items-stretch' : 'items-center'),
        )}
      >
        {STUDIO_TOOLS.map((tool) => {
          const active = activeTool === tool.id
          return (
            <Tooltip key={tool.id}>
              <TooltipTrigger
                render={
                  <button
                    type="button"
                    data-tool={tool.id}
                    data-shortcut={tool.key}
                    aria-label={`${tool.label} (${tool.key})`}
                    aria-pressed={active}
                    onClick={() => setTool(tool.id)}
                    className={cn(
                      'group relative inline-flex items-center rounded-[5px] border text-[11px] font-medium transition-colors focus-visible:outline-2 focus-visible:outline-ring',
                      isHorizontal
                        ? showLabels
                          ? 'h-7 gap-1.5 px-2'
                          : 'h-7 gap-1 px-1.5'
                        : showLabels
                          ? 'h-7 w-full justify-between gap-2 px-2'
                          : 'h-8 w-8 flex-col justify-center gap-0.5 p-0.5',
                      active
                        ? 'border-primary/60 bg-primary text-primary-foreground shadow-xs'
                        : 'border-transparent text-muted-foreground hover:border-border hover:bg-accent/70 hover:text-foreground',
                    )}
                  />
                }
              >
                <span className="inline-flex items-center gap-1.5">
                  {TOOL_ICONS[tool.id]}
                  {showLabels && <span className="truncate">{tool.label}</span>}
                </span>
                <kbd
                  className={cn(
                    'font-timecode leading-none',
                    isHorizontal || showLabels
                      ? 'rounded px-1 py-0.5 text-[9px]'
                      : 'text-[8px]',
                    active
                      ? 'bg-primary-foreground/15 text-primary-foreground'
                      : 'text-muted-foreground/85 group-hover:text-foreground',
                  )}
                >
                  {tool.key}
                </kbd>
              </TooltipTrigger>
              <TooltipContent side={isHorizontal ? 'bottom' : 'right'}>
                <span className="font-semibold">{tool.label}</span>
                <span className="text-muted-foreground">({tool.key})</span>
                <span className="text-muted-foreground">· {tool.hint}</span>
              </TooltipContent>
            </Tooltip>
          )
        })}
      </div>
    </div>
  )
}
