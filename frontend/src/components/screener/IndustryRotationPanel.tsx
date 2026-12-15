import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { api, industryLabel } from '@/lib/api'
import { QK } from '@/lib/queryKeys'
import { Card } from '@/components/Card'
import { Button } from '@/components/Button'
import { cn } from '@/lib/cn'
import { SnapshotStatusNote } from './SnapshotStatusNote'

const COLLAPSED_ROWS = 10

function signedClass(value: number): string {
  return value > 0 ? 'text-bull' : value < 0 ? 'text-bear' : 'text-secondary'
}

function SignedPct({ value }: { value: number | null }) {
  if (value === null) return <span className="text-muted">—</span>
  return <span className={signedClass(value)}>{value > 0 ? '+' : ''}{(value * 100).toFixed(2)}%</span>
}

function SignedLots({ shares }: { shares: number | null }) {
  if (shares === null) return <span className="text-muted">—</span>
  return <span className={signedClass(shares)}>{shares > 0 ? '+' : ''}{(shares / 1000).toLocaleString()} 張</span>
}

function SignedHundredMillion({ amount }: { amount: number | null }) {
  if (amount == null) return <span className="text-muted">—</span>
  return <span className={signedClass(amount)}>{amount > 0 ? '+' : ''}{(amount / 100_000_000).toFixed(2)} 億元</span>
}

// Market-wide figures the dashboard summary does not show; breadth, limits, turnover and foreign net live there.
function MarketFlowLine() {
  const { data } = useQuery({
    queryKey: QK.taiwanMarketIntelligence,
    queryFn: () => api.taiwanMarketIntelligence(),
    staleTime: 5 * 60 * 1000,
  })
  if (!data) return null
  const items: Array<[string, React.ReactNode]> = [
    ['上市成交', <span className="text-foreground">{(data.by_exchange.twse.turnover / 100_000_000).toFixed(0)} 億</span>],
    ['上櫃成交', <span className="text-foreground">{(data.by_exchange.tpex.turnover / 100_000_000).toFixed(0)} 億</span>],
    ['成交檔數', <span className="text-foreground">{data.market_totals.traded_count} / {data.market_totals.supported_count}</span>],
    ['投信買賣超', <SignedHundredMillion amount={data.institutional.investment_trust_net_amount} />],
    ['自營商買賣超', <SignedHundredMillion amount={data.institutional.dealer_net_amount} />],
    ['融資增減', <SignedLots shares={data.margin.margin_balance_change} />],
    ['券資比', <span className="text-foreground">{data.margin.aggregate_short_margin_ratio ? `${data.margin.aggregate_short_margin_ratio.toFixed(2)}%` : '—'}</span>],
  ]
  return (
    <div className="space-y-1">
      <div className="flex flex-wrap items-baseline gap-x-2 text-2xs text-muted">
        <span>全市場</span>
        <span className="font-mono tabular-nums">交易日 {data.trade_date}</span>
        {/* trade_date is the expected latest session, not the stored data date; non-complete means figures may not reflect it. */}
        <SnapshotStatusNote
          status={data.data_quality?.overall_status ?? 'unavailable'}
          provisionalText="盤後初值，晚間定稿"
          incompleteText="尚無完整市場資料，以下統計非今日實際行情"
        />
      </div>
      <dl className="flex flex-wrap gap-x-5 gap-y-1 text-xs">
        {items.map(([label, value]) => (
          <div key={label} className="flex items-baseline gap-1.5">
            <dt className="text-2xs text-muted">{label}</dt>
            <dd className="font-mono tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
    </div>
  )
}

export function IndustryRotationPanel({ activeIndustry, onApplyIndustry }: {
  activeIndustry: string
  onApplyIndustry: (industry: string) => void
}) {
  const [sortBy, setSortBy] = useState<string>('turnover')
  const [order, setOrder] = useState<'desc' | 'asc'>('desc')
  const [showAll, setShowAll] = useState(false)
  const { data, isLoading, isError } = useQuery({
    queryKey: QK.taiwanIndustryIntelligence(sortBy, order),
    queryFn: () => api.taiwanIndustryIntelligence({ sort_by: sortBy, order }),
    staleTime: 5 * 60 * 1000,
  })
  const rows = data ? (showAll ? data.industries : data.industries.slice(0, COLLAPSED_ROWS)) : []

  return (
    <Card
      title="產業輪動"
      description={data ? <span className="tabular-nums">{data.industries.length} 類股，點產業名稱可套用為選股條件</span> : undefined}
      actions={
        <>
          <select
            value={sortBy}
            onChange={e => setSortBy(e.target.value)}
            aria-label="產業排序"
            className="h-7 rounded-input border border-border bg-base px-2 text-xs text-foreground focus:border-accent focus:outline-none"
          >
            <option value="turnover">成交金額</option>
            <option value="relative_strength_5d">5日相對強弱</option>
            <option value="relative_strength_20d">20日相對強弱</option>
            <option value="median_change_pct">今日漲跌中位數</option>
            <option value="advance_ratio">上漲家數比例</option>
            <option value="foreign_net">外資買賣超</option>
            <option value="investment_trust_net">投信買賣超</option>
          </select>
          <Button variant="ghost" size="sm" onClick={() => setOrder(prev => prev === 'desc' ? 'asc' : 'desc')}>
            {order === 'desc' ? '降序' : '升序'}
          </Button>
        </>
      }
      bodyClassName="space-y-3 text-xs"
    >
      <MarketFlowLine />

      <SnapshotStatusNote
        status={data?.data_quality?.overall_status}
        provisionalText="產業統計為盤後初值，晚間定稿"
        incompleteText="產業資料尚未完整，以下結果僅供參考"
        className="block"
      />

      {!data && isLoading && <p role="status" className="py-6 text-center text-muted">正在載入產業統計…</p>}
      {!data && isError && <p role="alert" className="py-6 text-center text-danger">產業統計載入失敗，請稍後再試</p>}

      {data && (
        <div id="industry-intelligence-table" className={cn('overflow-x-auto', showAll && 'max-h-[640px] overflow-y-auto')}>
          <table className="w-full border-collapse text-left">
            <thead className="sticky top-0 border-b border-border bg-surface text-2xs text-muted whitespace-nowrap">
              <tr>
                <th className="px-2 py-1.5 font-medium">產業名稱</th>
                <th className="px-2 py-1.5 text-right font-medium">標的數</th>
                <th className="px-2 py-1.5 text-right font-medium">漲 / 跌 / 平</th>
                <th className="px-2 py-1.5 text-right font-medium">上漲比</th>
                <th className="px-2 py-1.5 text-right font-medium">中位漲跌</th>
                <th className="px-2 py-1.5 text-right font-medium">成交金額</th>
                <th className="px-2 py-1.5 text-right font-medium">成交佔比</th>
                <th className="px-2 py-1.5 text-right font-medium">5D 相對強弱</th>
                <th className="px-2 py-1.5 text-right font-medium">20D 相對強弱</th>
                <th className="px-2 py-1.5 text-right font-medium">外資買賣超</th>
                <th className="px-2 py-1.5 text-right font-medium">投信買賣超</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/40 font-mono text-2xs tabular-nums whitespace-nowrap">
              {rows.length === 0 ? (
                <tr><td colSpan={11} className="py-6 text-center font-sans text-muted">尚無產業統計</td></tr>
              ) : rows.map(ind => (
                <tr key={ind.industry} className="transition-colors hover:bg-elevated/60">
                  <td className="px-2 py-1.5 font-sans font-medium">
                    <button
                      type="button"
                      onClick={() => onApplyIndustry(ind.industry)}
                      title="套用為選股產業條件"
                      className={cn(
                        'text-left hover:text-accent hover:underline',
                        ind.industry === activeIndustry ? 'text-accent' : 'text-foreground',
                      )}
                    >
                      {industryLabel(ind.industry)}
                    </button>
                  </td>
                  <td className="px-2 py-1.5 text-right text-muted">{ind.supported_symbol_count}</td>
                  <td className="px-2 py-1.5 text-right">
                    <span className="text-bull">{ind.advance_count}</span>
                    <span className="mx-0.5 text-muted/60">/</span>
                    <span className="text-bear">{ind.decline_count}</span>
                    <span className="mx-0.5 text-muted/60">/</span>
                    <span className="text-muted">{ind.flat_count}</span>
                  </td>
                  <td className="px-2 py-1.5 text-right text-secondary">
                    {ind.advance_ratio !== null ? `${(ind.advance_ratio * 100).toFixed(0)}%` : '—'}
                  </td>
                  <td className="px-2 py-1.5 text-right"><SignedPct value={ind.median_change_pct} /></td>
                  <td className="px-2 py-1.5 text-right text-foreground">{(ind.turnover / 100_000_000).toFixed(1)} 億</td>
                  <td className="px-2 py-1.5 text-right text-muted">{(ind.turnover_share * 100).toFixed(1)}%</td>
                  <td className="px-2 py-1.5 text-right"><SignedPct value={ind.relative_strength_5d} /></td>
                  <td className="px-2 py-1.5 text-right"><SignedPct value={ind.relative_strength_20d} /></td>
                  <td className="px-2 py-1.5 text-right"><SignedLots shares={ind.foreign_net} /></td>
                  <td className="px-2 py-1.5 text-right"><SignedLots shares={ind.investment_trust_net} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {data && data.industries.length > COLLAPSED_ROWS && (
        <Button
          variant="ghost"
          size="sm"
          onClick={() => setShowAll(prev => !prev)}
          aria-expanded={showAll}
          aria-controls="industry-intelligence-table"
          className="w-full"
        >
          {showAll ? '收合' : `顯示全部 ${data.industries.length} 類`}
        </Button>
      )}
    </Card>
  )
}
