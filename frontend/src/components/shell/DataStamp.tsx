import { NavLink } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { Database } from 'lucide-react'
import { api, type TaiwanDataStatus } from '@/lib/api'
import { QK } from '@/lib/queryKeys'
import { cn } from '@/lib/cn'

const FRESHNESS_LABEL: Record<string, string> = {
  current: '最新',
  stale: '過期',
  unavailable: '尚無資料',
}

const DATA_STATUS_POLL_MS = 5 * 60_000

function shortDate(date: string | null | undefined): string {
  if (!date) return '—'
  return /^\d{4}-\d{2}-\d{2}$/.test(date) ? date.slice(5) : date
}

function datasetRows(status: TaiwanDataStatus) {
  return [
    { label: '日K', asOf: status.daily_as_of, freshness: status.daily_status },
    { label: '三大法人', asOf: status.institutional_as_of, freshness: status.institutional_status },
    { label: '融資融券', asOf: status.margin_as_of, freshness: status.margin_status },
  ]
}

export function DataStamp({ collapsed, sourceName }: { collapsed: boolean; sourceName: string }) {
  const { data, isError } = useQuery({
    queryKey: QK.taiwanDataStatus,
    queryFn: api.taiwanDataStatus,
    staleTime: 60_000,
    refetchInterval: DATA_STATUS_POLL_MS,
  })

  const rows = data ? datasetRows(data) : []
  const stale = rows.some(r => r.freshness === 'stale')
  const title = [
    ...(data
      ? rows.map(r => `${r.label} ${r.asOf ?? '—'} ${FRESHNESS_LABEL[r.freshness] ?? r.freshness}`)
      : [isError ? '無法讀取台股資料狀態' : '正在讀取台股資料狀態']),
    `資料來源 ${sourceName}`,
  ].join('\n')

  if (collapsed) {
    return (
      <NavLink
        to="/settings?tab=data-sources"
        title={title}
        aria-label="台股資料狀態"
        data-stale={stale || undefined}
        className="flex h-8 w-8 items-center justify-center rounded-btn transition-colors duration-150 hover:bg-elevated/70"
      >
        <span className={cn('h-1.5 w-1.5 rounded-full', stale ? 'bg-warning' : 'bg-muted')} />
      </NavLink>
    )
  }

  return (
    <NavLink
      to="/settings?tab=data-sources"
      title={title}
      aria-label="台股資料狀態"
      data-stale={stale || undefined}
      className={cn(
        'flex h-7 items-center gap-3 rounded-btn px-3 text-2xs transition-colors duration-150 hover:bg-elevated/70',
        stale ? 'text-warning' : 'text-muted hover:text-secondary',
      )}
    >
      <span className="flex w-4 shrink-0 justify-center">
        <Database className="h-3.5 w-3.5" />
      </span>
      <span>
        資料 <span className="font-mono tabular-nums">{shortDate(data?.daily_as_of)}</span>
      </span>
    </NavLink>
  )
}
