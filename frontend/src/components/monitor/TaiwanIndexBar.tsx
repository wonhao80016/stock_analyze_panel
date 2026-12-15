import { useQuery } from '@tanstack/react-query'
import { api, type TaiwanRealtimeQuote } from '@/lib/api'

import { QK } from '@/lib/queryKeys'
import { cn } from '@/lib/cn'
import { BENCHMARK_SYMBOLS } from '@/lib/benchmarks'
import { useStockPreview } from '@/components/StockPreviewProvider'
import { DataQualityBadge, formatQuoteTime } from '@/components/taiwan/TaiwanDataQuality'
import { monitorQuoteInterval, useMonitorQuoteRefresh } from '@/components/monitor/TaiwanQuotePanel'

// MIS channel codes for the two benchmarks: tse_t00.tw and otc_o00.tw.
const INDEX_SYMBOLS = [...BENCHMARK_SYMBOLS]

const FALLBACK_NAMES: Record<string, string> = {
  't00.TWSE': '加權指數',
  'o00.TPEX': '櫃買指數',
}

function formatPoints(value: number | null | undefined): string {
  if (value == null) return '--'
  return value.toLocaleString('zh-TW', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}

function IndexCard({ symbol, quote }: { symbol: string; quote?: TaiwanRealtimeQuote }) {
  const { openPreview } = useStockPreview()
  const change = quote?.change ?? 0
  const isUp = change > 0
  const isDown = change < 0
  const colorCls = isUp
    ? 'text-bull'
    : isDown
      ? 'text-bear'
      : 'text-foreground'

  return (
    <button
      type="button"
      onClick={() => openPreview(symbol, quote?.name || FALLBACK_NAMES[symbol])}
      aria-label={`查看 ${quote?.name || FALLBACK_NAMES[symbol] || symbol}`}
      className={cn(
        'flex min-w-0 grow basis-[27.5rem] flex-wrap items-center gap-x-3 gap-y-1 rounded-card border border-border bg-surface px-4 py-2 text-left transition-colors duration-150 ease-smooth hover:bg-elevated',
      )}
    >
      <span className="shrink-0 text-xs font-medium text-foreground">
        {quote?.name || FALLBACK_NAMES[symbol] || symbol}
      </span>
      <span className={cn('font-mono text-base tabular-nums', colorCls)}>
        {formatPoints(quote?.last_price)}
      </span>
      <span className={cn('font-mono text-2xs tabular-nums', colorCls)}>
        {change > 0 ? '+' : ''}{formatPoints(quote?.change)}
        {' '}
        {(quote?.change_pct ?? 0) > 0 ? '+' : ''}
        {quote?.change_pct != null ? `${quote.change_pct.toFixed(2)}%` : '--'}
      </span>
      <span className="ml-auto flex shrink-0 items-center gap-2">
        {quote?.source_meta
          ? <DataQualityBadge meta={quote.source_meta} quoteTime={quote.quote_time} />
          : <span className="text-3xs text-muted">{quote ? formatQuoteTime(quote.quote_time) : '載入中'}</span>}
      </span>
    </button>
  )
}

export function TaiwanIndexBar() {
  const refresh = useMonitorQuoteRefresh()
  const indicesQuery = useQuery({
    queryKey: QK.taiwanQuotes(INDEX_SYMBOLS.join(',')),
    queryFn: () => api.taiwanQuotes(INDEX_SYMBOLS),
    staleTime: 3000,
    refetchInterval: query => monitorQuoteInterval(refresh, query.state),
  })

  const quotes = indicesQuery.data?.quotes || []

  if (indicesQuery.isError) {
    return (
      <div className="rounded-card border border-border bg-surface px-4 py-2 text-xs text-muted">
        大盤指數暫時無法取得
      </div>
    )
  }

  return (
    <div className="flex flex-wrap gap-2">
      {INDEX_SYMBOLS.map(sym => (
        <IndexCard key={sym} symbol={sym} quote={quotes.find(q => q.symbol === sym)} />
      ))}
    </div>
  )
}
