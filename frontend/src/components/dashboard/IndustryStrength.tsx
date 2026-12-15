import { useQuery } from '@tanstack/react-query'
import { api, industryLabel, type IndustryMetrics } from '@/lib/api'
import { QK } from '@/lib/queryKeys'
import { fmtPct, priceColorClass } from '@/lib/format'
import { cn } from '@/lib/cn'
import { Card } from '@/components/Card'
import { StatusLine } from './StatusLine'

const LIST_LIMIT = 5

function IndustryList({ title, rows }: { title: string; rows: IndustryMetrics[] }) {
  return (
    <div className="min-w-0">
      <div className="mb-1 text-2xs text-muted">{title}</div>
      {rows.length === 0 ? (
        <div className="flex h-7 items-center text-xs text-muted">—</div>
      ) : (
        <ul>
          {rows.map(ind => (
            <li key={ind.industry} className="flex h-7 items-center justify-between gap-2 text-xs">
              <span className="truncate text-foreground" title={industryLabel(ind.industry)}>{industryLabel(ind.industry)}</span>
              <span className={cn('shrink-0 tabular-nums', priceColorClass(ind.average_change_pct))}>{fmtPct(ind.average_change_pct)}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

export function IndustryStrength() {
  // Shares TaiwanScreener's industry query key (turnover/desc) and ranks by average_change_pct client-side.
  const ind = useQuery({
    queryKey: QK.taiwanIndustryIntelligence('turnover', 'desc'),
    queryFn: () => api.taiwanIndustryIntelligence({ sort_by: 'turnover', order: 'desc' }),
    staleTime: 5 * 60 * 1000,
  })
  const sorted = (ind.data?.industries ?? [])
    .filter(i => i.average_change_pct != null)
    .sort((a, b) => (b.average_change_pct ?? 0) - (a.average_change_pct ?? 0))
  const topCount = Math.min(LIST_LIMIT, sorted.length)
  const bottomCount = Math.min(LIST_LIMIT, Math.max(0, sorted.length - topCount))
  const top = sorted.slice(0, topCount)
  const bottom = sorted.slice(sorted.length - bottomCount).reverse()
  const quality = ind.data?.data_quality?.overall_status

  return (
    <Card title="產業強弱" bodyClassName="px-5 pb-4 pt-3">
      {ind.isLoading ? (
        <StatusLine loading>正在讀取產業資料</StatusLine>
      ) : ind.isError || !ind.data ? (
        <StatusLine>產業強弱資料暫時無法讀取</StatusLine>
      ) : sorted.length === 0 ? (
        <StatusLine>尚無可比較的產業資料</StatusLine>
      ) : (
        <>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <IndustryList title="最強" rows={top} />
            <IndustryList title="最弱" rows={bottom} />
          </div>
          {quality && quality !== 'complete' && (
            <p className="mt-2 text-2xs text-muted">
              {quality === 'provisional' ? '產業統計為盤後初值，晚間定稿' : '產業資料尚未完整，僅供參考'}
            </p>
          )}
        </>
      )}
    </Card>
  )
}
