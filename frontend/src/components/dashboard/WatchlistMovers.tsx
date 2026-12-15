import { Link } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { api } from '@/lib/api'
import { QK } from '@/lib/queryKeys'
import { fmtPct, fmtPrice, priceColorClass } from '@/lib/format'
import { cn } from '@/lib/cn'
import { Card } from '@/components/Card'
import { MarketMark, symbolCode } from '@/components/stock-table/primitives'
import { StatusLine, cardActionLink } from './StatusLine'

const ROW_LIMIT = 8

interface MoverRow {
  symbol: string
  name?: string | null
  close?: number | null
  change_pct?: number | null
}

export function WatchlistMovers({ onStockClick, className }: { onStockClick: (symbol: string, name?: string) => void; className?: string }) {
  const enriched = useQuery({
    queryKey: QK.watchlistEnriched(''),
    queryFn: () => api.watchlistEnriched(''),
    staleTime: 30_000,
  })
  const rows: MoverRow[] = enriched.data?.rows ?? []
  // Missing change_pct sorts as 0, so the stable sort falls back to watchlist order.
  const movers = [...rows]
    .sort((a, b) => Math.abs(b.change_pct ?? 0) - Math.abs(a.change_pct ?? 0))
    .slice(0, ROW_LIMIT)

  return (
    <Card
      title="自選股動態"
      description={rows.length > 0 ? `共 ${rows.length} 檔` : undefined}
      actions={<Link to="/watchlist" className={cardActionLink}>前往自選股</Link>}
      className={className}
      bodyClassName="px-2 pb-3 pt-2"
    >
      {enriched.isLoading ? (
        <StatusLine loading className="px-3 py-2">正在讀取自選股</StatusLine>
      ) : enriched.isError ? (
        <StatusLine className="px-3 py-2">自選股資料暫時無法讀取</StatusLine>
      ) : rows.length === 0 ? (
        <StatusLine className="px-3 py-2">尚未加入任何自選股</StatusLine>
      ) : (
        <ul>
          {movers.map(r => (
            <li key={r.symbol}>
              <button
                type="button"
                onClick={() => onStockClick(r.symbol, r.name ?? undefined)}
                aria-label={`查看 ${r.name || symbolCode(r.symbol)} 走勢`}
                className="flex h-9 w-full items-center gap-2 rounded-md px-3 text-left transition-colors hover:bg-elevated sm:gap-4"
              >
                <span className="min-w-0 flex-1 truncate text-sm text-foreground sm:w-48 sm:flex-initial">{r.name || symbolCode(r.symbol)}</span>
                <span title={r.symbol} className="hidden w-20 shrink-0 items-center gap-1 text-xs tabular-nums text-muted sm:flex">
                  {symbolCode(r.symbol)}
                  <MarketMark symbol={r.symbol} />
                </span>
                <span className="hidden flex-1 sm:block" />
                <span className="w-16 shrink-0 text-right text-sm tabular-nums text-foreground sm:w-20">{fmtPrice(r.close)}</span>
                <span className={cn('w-16 shrink-0 text-right text-sm tabular-nums', priceColorClass(r.change_pct))}>
                  {fmtPct(r.change_pct)}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </Card>
  )
}
