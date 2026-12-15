import type { ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { api, type MarketBreadthStats } from '@/lib/api'
import { QK } from '@/lib/queryKeys'
import { fmtBigNum } from '@/lib/format'
import { cn } from '@/lib/cn'
import { Card } from '@/components/Card'
import { TaiwanIndexBar } from '@/components/monitor/TaiwanIndexBar'
import { StatusLine } from './StatusLine'

export function useMarketIntelligence() {
  return useQuery({
    queryKey: QK.taiwanMarketIntelligence,
    queryFn: () => api.taiwanMarketIntelligence(),
    staleTime: 5 * 60 * 1000,
  })
}

// Symmetric read of the advance/flat/decline counts, not a research signal.
function strengthLabel(advanceRatio: number): '偏強' | '中性' | '偏弱' {
  if (advanceRatio >= 0.55) return '偏強'
  if (advanceRatio <= 0.45) return '偏弱'
  return '中性'
}

function BreadthBar({ advance, decline, flat }: { advance: number; decline: number; flat: number }) {
  const total = Math.max(advance + decline + flat, 1)
  const upW = advance / total * 100
  const downW = decline / total * 100
  const flatW = Math.max(0, 100 - upW - downW)
  return (
    <div
      className="flex h-1.5 overflow-hidden rounded-full bg-elevated"
      role="img"
      aria-label={`上漲 ${advance} 檔, 平盤 ${flat} 檔, 下跌 ${decline} 檔`}
    >
      <div className="bg-bull" style={{ width: `${upW}%` }} />
      <div className="bg-muted/40" style={{ width: `${flatW}%` }} />
      <div className="bg-bear" style={{ width: `${downW}%` }} />
    </div>
  )
}

function Stat({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-baseline gap-2">
      <span className="text-xs text-muted">{label}</span>
      <span className="text-sm tabular-nums text-foreground">{children}</span>
    </div>
  )
}

function Breadth({ totals, foreignNet, label }: { totals: MarketBreadthStats; foreignNet: number | null; label: string | null }) {
  return (
    <div className="flex flex-wrap items-center gap-x-8 gap-y-3">
      <div className="flex items-baseline gap-4 text-sm tabular-nums">
        <span className="text-bull">漲 <span>{totals.advance_count}</span></span>
        <span className="text-muted">平 <span>{totals.flat_count}</span></span>
        <span className="text-bear">跌 <span>{totals.decline_count}</span></span>
        {label && (
          <span className={cn('text-xs', label === '偏強' ? 'text-bull' : label === '偏弱' ? 'text-bear' : 'text-muted')}>
            {label}
          </span>
        )}
      </div>
      <div className="min-w-[8rem] flex-1">
        <BreadthBar advance={totals.advance_count} decline={totals.decline_count} flat={totals.flat_count} />
      </div>
      <Stat label="漲停 / 跌停">
        <span className="text-bull">{totals.upper_limit_count}</span>
        <span className="text-muted"> / </span>
        <span className="text-bear">{totals.lower_limit_count}</span>
      </Stat>
      <Stat label="成交額">{fmtBigNum(totals.turnover)}</Stat>
      <Stat label="外資買賣超">
        {foreignNet != null ? `${foreignNet > 0 ? '+' : ''}${(foreignNet / 100_000_000).toFixed(2)} 億元` : '—'}
      </Stat>
    </div>
  )
}

export function MarketStrip() {
  const intel = useMarketIntelligence()
  const data = intel.data
  const totals = data?.market_totals
  const status = data?.data_quality?.overall_status
  const counted = totals ? totals.advance_count + totals.decline_count + totals.flat_count : 0
  const incomplete = status !== 'complete' && status !== 'provisional'
  // A partial snapshot covers a fraction of the market: its counts are shown, never a strength label.
  const partialCounts = status === 'partial' && counted > 0
  const label = status === 'complete' && totals && counted > 0 ? strengthLabel(totals.advance_count / counted) : null
  const previous = data?.data_quality?.previous_trade_date
  const incompleteNote = `今日市場資料尚未完整${previous ? `，前一交易日 ${previous}` : ''}`

  return (
    <Card bodyClassName="space-y-4 p-4">
      <TaiwanIndexBar />
      <section aria-label="今日市場強弱">
        {intel.isLoading ? (
          <StatusLine loading>正在讀取市場強弱</StatusLine>
        ) : intel.isError || !totals ? (
          <StatusLine>市場強弱資料暫時無法讀取</StatusLine>
        ) : incomplete && !partialCounts ? (
          <StatusLine>{incompleteNote}</StatusLine>
        ) : counted === 0 ? (
          <StatusLine>今日尚無漲跌統計</StatusLine>
        ) : (
          <>
            <Breadth totals={totals} foreignNet={data?.institutional?.foreign_net_amount ?? null} label={label} />
            {partialCounts && <p className="mt-2 text-2xs text-muted">{incompleteNote}</p>}
            {status === 'provisional' && <p className="mt-2 text-2xs text-muted">市場統計為盤後初值，晚間定稿</p>}
          </>
        )}
      </section>
    </Card>
  )
}
