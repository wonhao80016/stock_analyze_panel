import { cn } from '@/lib/cn'

type SnapshotStatus = 'complete' | 'provisional' | 'partial' | 'unavailable' | undefined

export function SnapshotStatusNote({ status, provisionalText, incompleteText, className }: {
  status: SnapshotStatus
  provisionalText: string
  incompleteText: string
  className?: string
}) {
  if (!status || status === 'complete') return null
  return (
    <span className={cn('text-2xs', status === 'provisional' ? 'text-muted' : 'text-warning', className)}>
      {status === 'provisional' ? provisionalText : incompleteText}
    </span>
  )
}
