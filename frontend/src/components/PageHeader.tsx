import { cn } from '@/lib/cn'

interface Props {
  title: string
  subtitle?: React.ReactNode
  /** Rendered between the title and the subtitle, e.g. a status badge. */
  titleExtra?: React.ReactNode
  right?: React.ReactNode
  className?: string
}

export function PageHeader({ title, subtitle, titleExtra, right, className }: Props) {
  return (
    <header
      className={cn(
        'flex min-h-14 shrink-0 flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-border px-6 py-2',
        className,
      )}
    >
      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
        <h1 className="shrink-0 whitespace-nowrap text-base font-semibold text-foreground">{title}</h1>
        {titleExtra}
        {subtitle && <span className="min-w-0 text-xs text-muted">{subtitle}</span>}
      </div>
      {right}
    </header>
  )
}
