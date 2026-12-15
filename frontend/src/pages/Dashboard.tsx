import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { api, type AlertEvent } from '@/lib/api'
import { QK } from '@/lib/queryKeys'
import { PageHeader } from '@/components/PageHeader'
import { MarketStrip, useMarketIntelligence } from '@/components/dashboard/MarketStrip'
import { WatchlistMovers } from '@/components/dashboard/WatchlistMovers'
import { IndustryStrength } from '@/components/dashboard/IndustryStrength'
import { RecentAlerts } from '@/components/dashboard/RecentAlerts'
import { StrategyConsensus } from '@/components/dashboard/StrategyConsensus'

// The dialog pulls in the stock detail page and ECharts, so it stays out of the first-screen bundle.
const StockPreviewDialog = lazy(() =>
  import('@/components/StockPreviewDialog').then(m => ({ default: m.StockPreviewDialog })),
)

const PUBLICATION_POLL_MS = 60_000

/**
 * Refetches the published-data cards when a post-close run lands.
 * Dataset dates move when bars or chip data are written; the strategy cache write
 * closes both the 16:30 run and the evening run that finalizes provisional bars.
 */
function usePublicationRefresh() {
  const qc = useQueryClient()
  const status = useQuery({
    queryKey: QK.taiwanDataStatus,
    queryFn: api.taiwanDataStatus,
    staleTime: 60_000,
    refetchInterval: PUBLICATION_POLL_MS,
  })
  const summary = useQuery({
    queryKey: QK.screenerCachedSummary,
    queryFn: api.screenerCachedSummary,
    refetchInterval: PUBLICATION_POLL_MS,
  })
  const datasetDates = status.data
    ? [status.data.daily_as_of, status.data.institutional_as_of, status.data.margin_as_of].join('|')
    : null
  // undefined until the summary loads; null means no cache file has been written yet.
  const cacheWrittenAt = summary.data ? (summary.data.cache_updated_at ?? null) : undefined

  const seen = useRef<{ datasetDates: string | null; cacheWrittenAt: number | null | undefined }>({
    datasetDates: null,
    cacheWrittenAt: undefined,
  })
  useEffect(() => {
    const prev = seen.current
    const datesMoved = datasetDates != null && prev.datasetDates != null && datasetDates !== prev.datasetDates
    const cacheRewritten = cacheWrittenAt != null && prev.cacheWrittenAt !== undefined && cacheWrittenAt !== prev.cacheWrittenAt
    if (datasetDates != null) prev.datasetDates = datasetDates
    if (cacheWrittenAt !== undefined) prev.cacheWrittenAt = cacheWrittenAt
    if (!datesMoved && !cacheRewritten) return
    void qc.invalidateQueries({ queryKey: QK.taiwanMarketIntelligence })
    void qc.invalidateQueries({ queryKey: QK.taiwanIndustryIntelligence('turnover', 'desc').slice(0, 1) })
    if (cacheRewritten) {
      void qc.invalidateQueries({ queryKey: QK.screenerCached().slice(0, 2) })
      void qc.invalidateQueries({ queryKey: QK.taiwanDataStatus })
    }
  }, [qc, datasetDates, cacheWrittenAt])
}

export function Dashboard() {
  const [previewStock, setPreviewStock] = useState<{ symbol: string; name?: string; alert?: AlertEvent } | null>(null)
  // Stays mounted after the first open so the close animation still plays.
  const [previewRequested, setPreviewRequested] = useState(false)
  const openPreview = (stock: { symbol: string; name?: string; alert?: AlertEvent }) => {
    setPreviewRequested(true)
    setPreviewStock(stock)
  }
  const openStock = (symbol: string, name?: string) => openPreview({ symbol, name })
  usePublicationRefresh()
  const tradeDate = useMarketIntelligence().data?.trade_date

  return (
    <div className="min-h-full bg-background">
      <PageHeader title="看板" subtitle={tradeDate ? <span className="tabular-nums">交易日 {tradeDate}</span> : undefined} />

      <div className="space-y-4 px-6 py-4">
        <MarketStrip />

        <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-3">
          <WatchlistMovers onStockClick={openStock} className="xl:col-span-2" />
          <div className="space-y-4">
            <IndustryStrength />
            <RecentAlerts
              onStockClick={event => {
                if (event.symbol) openPreview({ symbol: event.symbol, name: event.name ?? undefined, alert: event })
              }}
            />
          </div>
        </div>

        <StrategyConsensus onStockClick={openStock} />
      </div>

      {previewRequested && (
        <Suspense fallback={null}>
          <StockPreviewDialog
            symbol={previewStock?.symbol ?? null}
            name={previewStock?.name}
            triggerInfo={previewStock?.alert ? {
              price: previewStock.alert.price ?? null,
              changePct: previewStock.alert.change_pct ?? null,
              ts: previewStock.alert.ts,
              signals: previewStock.alert.signals,
              message: previewStock.alert.message,
            } : null}
            onClose={() => setPreviewStock(null)}
          />
        </Suspense>
      )}
    </div>
  )
}
