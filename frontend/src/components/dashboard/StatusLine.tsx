import type { ReactNode } from 'react'
import { Loader2 } from 'lucide-react'
import { cn } from '@/lib/cn'

export function StatusLine({ loading, className, children }: { loading?: boolean; className?: string; children: ReactNode }) {
  return (
    <p className={cn('flex items-center gap-2 text-xs text-muted', className)}>
      {loading && <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />}
      <span className="min-w-0">{children}</span>
    </p>
  )
}

export const cardActionLink = 'text-xs text-secondary transition-colors hover:text-accent'
