import type { ReactNode } from 'react'
import type { LucideIcon } from 'lucide-react'
import { cn } from '@/lib/cn'

interface CardProps {
  title?: ReactNode
  icon?: LucideIcon
  description?: ReactNode
  actions?: ReactNode
  className?: string
  bodyClassName?: string
  children?: ReactNode
}

export function Card({ title, icon: Icon, description, actions, className, bodyClassName, children }: CardProps) {
  const hasActions = actions != null && actions !== false
  const hasHeader = title != null || hasActions
  return (
    <section className={cn('rounded-card border border-border bg-surface', className)}>
      {hasHeader && (
        <header className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-5 pt-4">
          <div className="flex min-w-0 items-center gap-2">
            {Icon && <Icon className="h-4 w-4 shrink-0 text-muted" strokeWidth={1.75} />}
            {title != null && <h2 className="text-sm font-semibold text-foreground">{title}</h2>}
            {description != null && <span className="min-w-0 text-xs text-muted">{description}</span>}
          </div>
          {hasActions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
        </header>
      )}
      <div className={cn('p-5', hasHeader && 'pt-4', bodyClassName)}>{children}</div>
    </section>
  )
}
