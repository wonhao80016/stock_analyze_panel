import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  AlertTriangle,
  ArrowLeft,
  BarChart3,
  ChevronDown,
  FileText,
  History,
  Loader2,
  RadioTower,
  RefreshCw,
  Scale,
  Search,
  ShieldAlert,
  Star,
} from 'lucide-react'
import {
  api,
  type ApiError,
  type TaiwanAIStockResearchReport,
  type TaiwanDailyItem,
  type TaiwanInstitutionalHistoryRow,
  type TaiwanMarginHistoryRow,
  type TaiwanSearchResult,
  type TaiwanStockDetailResponse,
  type TaiwanStockResearchContext,
} from '@/lib/api'
import { QK } from '@/lib/queryKeys'
import { cn } from '@/lib/cn'
import { loadLastCompareSymbols } from '@/lib/taiwanCompareSymbols'
import { addToCompareList } from '@/lib/compareList'
import { isBenchmarkSymbol } from '@/lib/benchmarks'
import { SHARES_PER_LOT, formatVolume, useVolumeUnit, volumeUnitLabel, type VolumeUnit } from '@/lib/volumeUnit'
import { Button } from '@/components/Button'
import { Card } from '@/components/Card'
import { symbolCode } from '@/components/stock-table/primitives'
import { Modal } from '@/components/Modal'
import { RuleEditor } from '@/components/monitor/RuleEditor'
import { conditionSummary } from '@/components/monitor/GenericRulesList'
import { EChartsCandlestick, type OHLC } from '@/components/EChartsCandlestick'
import { VolumeUnitToggle } from '@/components/VolumeUnitToggle'
import { TaiwanReferenceData, type ReferenceCoverage } from '@/components/taiwan/TaiwanReferenceData'
import { TaiwanQuarterlyFinancials } from '@/components/taiwan/TaiwanQuarterlyFinancials'
import { TaiwanMonthlyRevenue } from '@/components/taiwan/TaiwanMonthlyRevenue'
import { TaiwanCurrentSignals } from '@/components/taiwan/TaiwanCurrentSignals'
import { TaiwanPositioning } from '@/components/taiwan/TaiwanPositioning'
import { DataQualityBadge } from '@/components/taiwan/TaiwanDataQuality'
import { WatchlistAddMenu } from '@/components/WatchlistAddMenu'
import { useSafeBack } from '@/lib/useSafeBack'
import { taipeiSessionOpen, useMinuteClock } from '@/lib/taipeiSession'

const DAILY_CHART_HEIGHT = 520
const INDEX_CHART_HEIGHT = 400
// Index series carry no volume, so an index chart has no volume panel.
const STOCK_DAILY_INDICATORS = ['vol']
const INDEX_DAILY_INDICATORS: string[] = []

// The detail endpoint counts trading sessions, so each period is sent as its approximate session count.
const RANGE_OPTIONS = [
  { label: '1 個月', days: 21 },
  { label: '3 個月', days: 63 },
  { label: '6 個月', days: 126 },
  { label: '1 年', days: 245 },
]
const DEFAULT_RANGE_DAYS = 126
const DETAIL_REFRESH_MS = 10_000
const PUBLICATION_POLL_MS = 60_000

type TabId = 'chart' | 'fundamentals' | 'signals' | 'research'

const TAB_LABELS: Record<TabId, string> = {
  chart: '走勢',
  fundamentals: '基本面',
  signals: '訊號',
  research: '監控與研究',
}

const VALUATION_METRICS = ['pe', 'pb', 'dividend_yield']

const LINK_BUTTON = 'inline-flex h-7 shrink-0 items-center gap-1.5 rounded-btn border border-border bg-elevated px-2.5 text-xs font-medium text-foreground transition-colors hover:bg-border/60'

/** Reloads the detail when a post-close run publishes bars or chip data, since polling stops after the close. */
function useDetailPublicationRefresh(symbol: string) {
  const qc = useQueryClient()
  const status = useQuery({
    queryKey: QK.taiwanDataStatus,
    queryFn: api.taiwanDataStatus,
    staleTime: PUBLICATION_POLL_MS,
    refetchInterval: PUBLICATION_POLL_MS,
  })
  const datasetDates = status.data
    ? [status.data.daily_as_of, status.data.institutional_as_of, status.data.margin_as_of].join('|')
    : null
  const seen = useRef<string | null>(null)
  useEffect(() => {
    if (datasetDates == null) return
    const moved = seen.current != null && seen.current !== datasetDates
    seen.current = datasetDates
    if (!moved) return
    void qc.invalidateQueries({ queryKey: QK.taiwanStockDetail(symbol).slice(0, 2) })
    void qc.invalidateQueries({ queryKey: QK.taiwanCurrentSignals(symbol) })
    void qc.invalidateQueries({ queryKey: QK.taiwanPositioning(symbol) })
    void qc.invalidateQueries({ queryKey: QK.taiwanSignalStats(symbol) })
  }, [qc, symbol, datasetDates])
}

const ALERT_TIME_PARTS = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Taipei',
  month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
})

const formatAlertTime = (iso: string | null | undefined): string => {
  if (!iso) return '--'
  const at = new Date(iso)
  if (Number.isNaN(at.getTime())) return iso
  const part = Object.fromEntries(ALERT_TIME_PARTS.formatToParts(at).map(p => [p.type, p.value]))
  return `${part.month}-${part.day} ${part.hour}:${part.minute}:${part.second}`
}

// History tables list exact daily figures, so they skip the compact 萬/億 form.
const formatVolumeFull = (shares: number | null | undefined, unit: VolumeUnit): string => {
  if (shares == null || !Number.isFinite(shares)) return '—'
  const value = unit === 'lots' ? Math.round(shares / SHARES_PER_LOT) : shares
  return `${(Object.is(value, -0) ? 0 : value).toLocaleString('en-US')}${volumeUnitLabel(unit)}`
}

const formatPrice = (value: number | null | undefined) => (value != null ? value.toFixed(2) : '--')

export const signColorClass = (v: number | null | undefined) => {
  if (v == null || Number.isNaN(v) || v === 0) return 'text-muted'
  return v > 0 ? 'text-bull' : 'text-bear'
}

export const signPrefix = (v: number | null | undefined) => (v != null && v > 0 ? '+' : '')

const ETF_CATEGORY_LABELS: Record<string, string> = {
  domestic_equity: '國內成分',
  foreign_equity: '國外成分',
  bond: '債券',
  leveraged: '槓桿',
  inverse: '反向',
  futures: '期貨',
  unknown: '未分類',
}

export const etfCategoryLabel = (category: string) => ETF_CATEGORY_LABELS[category] ?? category

export const dailyRowsToOHLC = (rows: TaiwanDailyItem[]): OHLC[] =>
  rows.map(r => ({
    date: r.date,
    open: r.open,
    high: r.high,
    low: r.low,
    close: r.close,
    volume: r.volume,
    prev_close: r.prev_close ?? null,
    ref_base_missing: r.ref_base_missing === true,
    raw_close: r.raw_close ?? null,
    turnover_rate: r.turnover_rate ?? null,
  }))

/** The session the research figures belong to, when it is not the requested date. */
export const researchDataDate = (
  ctx: Pick<TaiwanStockResearchContext, 'as_of_date' | 'price_context'>,
): string | null =>
  ctx.price_context.trade_date && ctx.price_context.trade_date !== ctx.as_of_date
    ? ctx.price_context.trade_date
    : null

interface TaiwanStockDetailProps {
  /** Renders inside the preview dialog, which supplies its own chrome and chart. */
  embeddedSymbol?: string
  /** Embedded mode routes rule creation to the host dialog's own overlay. */
  onCreateRule?: () => void
}

export function TaiwanStockDetail({ embeddedSymbol, onCreateRule }: TaiwanStockDetailProps = {}) {
  const embedded = Boolean(embeddedSymbol)
  const { symbol: routeSymbol } = useParams<{ symbol: string }>()
  const navigate = useNavigate()
  const qc = useQueryClient()
  const goBack = useSafeBack('/taiwan-screener')
  const tabIdBase = useId()

  const rawSymbol = embeddedSymbol || routeSymbol || '2330.TWSE'
  const symbol = rawSymbol.toUpperCase()
  // Indices only have daily and intraday bars; the stock-only endpoints answer 404 for them.
  const isIndex = isBenchmarkSymbol(symbol)

  // An embedded index has no chart, order book or chips here, so its 走勢 tab would be empty.
  const tabs: TabId[] = isIndex
    ? (embedded ? ['research'] : ['chart', 'research'])
    : ['chart', 'fundamentals', 'signals', 'research']
  const [searchParams, setSearchParams] = useSearchParams()
  // The embedded page lives inside another page's URL, so it keeps its tab in local state.
  const [localTab, setLocalTab] = useState<TabId>('chart')
  const requestedTab = embedded ? localTab : (searchParams.get('tab') as TabId | null)
  const activeTab: TabId = requestedTab && tabs.includes(requestedTab) ? requestedTab : tabs[0]
  const selectTab = (tab: TabId) => {
    if (embedded) {
      setLocalTab(tab)
      return
    }
    setSearchParams(prev => {
      const next = new URLSearchParams(prev)
      if (tab === tabs[0]) next.delete('tab')
      else next.set('tab', tab)
      return next
    }, { replace: true })
  }

  const [selectedRange, setSelectedRange] = useState<number>(DEFAULT_RANGE_DAYS)
  const [isRuleEditorOpen, setIsRuleEditorOpen] = useState<boolean>(false)
  const [volumeUnit] = useVolumeUnit()
  const [historyModalType, setHistoryModalType] = useState<'institutional' | 'margin' | null>(null)

  const [searchQuery, setSearchQuery] = useState('')
  const [isSearchOpen, setIsSearchOpen] = useState(false)

  const searchQueryResult = useQuery({
    queryKey: QK.taiwanSearch(searchQuery),
    queryFn: () => api.taiwanSearch(searchQuery, 10),
    enabled: searchQuery.trim().length > 0,
    staleTime: 60_000,
  })

  const watchlist = useQuery({
    queryKey: QK.watchlist,
    queryFn: api.watchlistList,
  })
  const inWatchlist = (watchlist.data?.symbols ?? []).some(s => s.symbol === symbol)
  const toggleWatchlist = useMutation({
    mutationFn: ({ action, groupId }: { action: 'add' | 'remove'; groupId?: string | null }) =>
      action === 'remove' ? api.watchlistRemove(symbol) : api.watchlistAdd(symbol, '', groupId),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: QK.watchlist })
      qc.invalidateQueries({ queryKey: ['watchlist-enriched'] })
    },
  })

  const sessionClock = useMinuteClock()
  useDetailPublicationRefresh(symbol)

  const detailQuery = useQuery({
    queryKey: QK.taiwanStockDetail(symbol, selectedRange),
    // Only a refresh over data already shown stays quiet; the page shows that failure itself.
    queryFn: ({ queryKey }) => api.taiwanStockDetail(symbol, selectedRange, qc.getQueryData(queryKey) != null),
    // Only the quote moves intraday; the chip and daily sections change once per day.
    refetchInterval: query =>
      taipeiSessionOpen(sessionClock, query.state.data?.realtime?.market_status, query.state.dataUpdatedAt)
        ? DETAIL_REFRESH_MS
        : false,
  })

  const data = detailQuery.data
  const instrumentType = data?.identity?.instrument_type
  const isEtf = instrumentType === 'etf'
  const fundamentalsActive = activeTab === 'fundamentals'
  const signalsActive = activeTab === 'signals'
  const researchActive = activeTab === 'research'
  const hasCompanyFinancials = data != null && !isEtf

  const currentDataQuery = useQuery({
    queryKey: QK.taiwanCurrentData(symbol),
    queryFn: () => api.taiwanCurrentData(symbol),
    staleTime: 5 * 60_000,
    enabled: !isIndex && fundamentalsActive,
  })

  const quarterlyQuery = useQuery({
    queryKey: QK.taiwanQuarterlyFinancials(symbol),
    queryFn: () => api.taiwanQuarterlyFinancials(symbol),
    staleTime: 5 * 60_000,
    enabled: !isIndex && fundamentalsActive && hasCompanyFinancials,
  })

  const monthlyRevenueQuery = useQuery({
    queryKey: QK.taiwanMonthlyRevenue(symbol),
    queryFn: () => api.taiwanMonthlyRevenue(symbol),
    staleTime: 5 * 60_000,
    enabled: !isIndex && fundamentalsActive && hasCompanyFinancials,
  })

  const currentSignalsQuery = useQuery({
    queryKey: QK.taiwanCurrentSignals(symbol),
    queryFn: () => api.taiwanCurrentSignals(symbol),
    staleTime: 5 * 60_000,
    enabled: !isIndex && signalsActive,
  })

  const signalStatsQuery = useQuery({
    queryKey: QK.taiwanSignalStats(symbol),
    queryFn: () => api.taiwanSignalStats(symbol),
    staleTime: 5 * 60_000,
    enabled: !isIndex && signalsActive,
  })

  // Only ordinary stocks are ranked; an ETF or index page never asks.
  const isStockListing = !isIndex && instrumentType === 'stock'
  const positioningQuery = useQuery({
    queryKey: QK.taiwanPositioning(symbol),
    queryFn: () => api.taiwanPositioning(symbol),
    staleTime: 5 * 60_000,
    enabled: isStockListing && fundamentalsActive,
  })

  const researchQuery = useQuery({
    queryKey: ['taiwanStockResearchContext', symbol],
    queryFn: () => api.taiwanStockResearchContext(symbol),
    staleTime: 5 * 60_000,
    enabled: !isIndex && researchActive,
  })

  // The report is generated only on an explicit click and is never requested automatically.
  const [aiReport, setAiReport] = useState<TaiwanAIStockResearchReport | null>(null)
  const [isAiLoading, setIsAiLoading] = useState<boolean>(false)
  const [aiError, setAiError] = useState<string | null>(null)
  // AI state belongs to one symbol; switching clears it and discards responses still in flight.
  const [aiSymbol, setAiSymbol] = useState(symbol)
  const aiRequestId = useRef(0)
  if (aiSymbol !== symbol) {
    setAiSymbol(symbol)
    setAiReport(null)
    setAiError(null)
    setIsAiLoading(false)
  }
  useEffect(() => {
    aiRequestId.current += 1
  }, [symbol])

  const handleGenerateAiReport = async () => {
    const requestId = ++aiRequestId.current
    setIsAiLoading(true)
    setAiError(null)
    try {
      const res = await api.taiwanStockAIResearch(symbol)
      if (aiRequestId.current !== requestId) return
      if (res.status === 'success' && res.report) {
        setAiReport(res.report)
      } else {
        setAiError(res.error_message || 'AI 研究報告生成失敗')
      }
    } catch (e: any) {
      if (aiRequestId.current !== requestId) return
      setAiError(e?.message || 'AI 服務調用失敗，請稍後重試')
    } finally {
      if (aiRequestId.current === requestId) setIsAiLoading(false)
    }
  }

  const isLoading = detailQuery.isLoading
  const isError = detailQuery.isError
  const detailError = detailQuery.error
  const detailStatus = (detailError as Partial<ApiError> | null)?.status
  const isInvalidSymbol = detailStatus === 400 || detailStatus === 422
  const backtestAssetType = instrumentType === 'stock' || instrumentType === 'etf' ? instrumentType : null

  const ohlcRows: OHLC[] = useMemo(
    () => dailyRowsToOHLC(data?.daily_history?.rows ?? []),
    [data?.daily_history?.rows],
  )

  const formatVol = (shares: number | null | undefined) => formatVolume(shares, volumeUnit)

  const positioningCurrent = positioningQuery.data?.symbol === symbol ? positioningQuery.data : undefined
  const monthlyCurrent = monthlyRevenueQuery.data?.symbol === symbol ? monthlyRevenueQuery.data : undefined
  const quarterlyCurrent = quarterlyQuery.data?.symbol === symbol ? quarterlyQuery.data : undefined
  const coverage: ReferenceCoverage = {
    revenueMonths: monthlyCurrent?.months.filter(m => m.revenue != null).map(m => m.period),
    quarterEnds: quarterlyCurrent?.quarters.filter(q => q.cumulative.revenue != null).map(q => q.period_end),
    valuation: (isStockListing && positioningQuery.isLoading) || Boolean(
      positioningCurrent?.applicable && positioningCurrent.dimensions.some(
        d => d.id === 'valuation' && VALUATION_METRICS.every(id => d.metrics.some(m => m.id === id)),
      ),
    ),
  }

  const openRuleEditor = embedded ? onCreateRule : () => setIsRuleEditorOpen(true)

  const refreshFundamentals = () => {
    // refetch() ignores `enabled`, so each call repeats that query's own guard.
    void currentDataQuery.refetch()
    if (hasCompanyFinancials) {
      void quarterlyQuery.refetch()
      void monthlyRevenueQuery.refetch()
    }
    if (isStockListing) void positioningQuery.refetch()
  }
  const fundamentalsFetching = currentDataQuery.isFetching || quarterlyQuery.isFetching
    || monthlyRevenueQuery.isFetching || positioningQuery.isFetching

  return (
    <div className={cn('flex flex-col bg-base text-foreground', embedded ? 'pb-4' : 'min-h-screen pb-12')}>
      {!embedded && (
        <div className="sticky top-0 z-30 flex flex-wrap items-center justify-between gap-2 border-b border-border bg-surface px-6 py-2">
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" variant="ghost" onClick={goBack}>
              <ArrowLeft className="h-3.5 w-3.5" />
              <span>返回</span>
            </Button>
            <div className="h-4 w-px bg-border" />
            {inWatchlist ? (
              <Button
                size="sm"
                onClick={() => toggleWatchlist.mutate({ action: 'remove' })}
                disabled={toggleWatchlist.isPending}
                title="移出自選"
                aria-label={`將 ${symbol} 移出自選`}
                className="text-accent"
              >
                <Star className="h-3.5 w-3.5 fill-current" />
                已加自選
              </Button>
            ) : (
              <div className="flex items-center overflow-hidden rounded-btn border border-border bg-elevated">
                <button
                  type="button"
                  onClick={() => toggleWatchlist.mutate({ action: 'add' })}
                  disabled={toggleWatchlist.isPending}
                  title="加入自選"
                  aria-label={`將 ${symbol} 加入自選`}
                  className="flex h-7 items-center gap-1.5 px-2.5 text-xs font-medium text-foreground transition-colors hover:bg-border/60 disabled:opacity-50"
                >
                  <Star className="h-3.5 w-3.5" />
                  加入自選
                </button>
                <WatchlistAddMenu
                  onSelect={groupId => toggleWatchlist.mutate({ action: 'add', groupId })}
                  disabled={toggleWatchlist.isPending}
                  title="選擇分組加入自選"
                  ariaLabel={`選擇分組將 ${symbol} 加入自選`}
                  triggerClassName="flex h-7 items-center border-l border-border px-1.5 text-muted transition-colors hover:bg-border/60 hover:text-foreground disabled:opacity-50"
                >
                  <ChevronDown className="h-3.5 w-3.5" />
                </WatchlistAddMenu>
              </div>
            )}
            <Button
              size="sm"
              onClick={() => {
                const merged = addToCompareList(loadLastCompareSymbols(), symbol)
                if (merged) navigate(`/stocks/compare?symbols=${encodeURIComponent(merged.join(','))}`)
              }}
              title="加入多標的比較"
            >
              <Scale className="h-3.5 w-3.5" />
              加入比較
            </Button>
            {!isIndex && backtestAssetType && (
              <Link
                to={`/backtest?${new URLSearchParams({ symbol, asset_type: backtestAssetType })}`}
                className={LINK_BUTTON}
              >
                <BarChart3 className="h-3.5 w-3.5" />
                回測
              </Link>
            )}
            <Button variant="primary" size="sm" onClick={() => setIsRuleEditorOpen(true)}>
              <RadioTower className="h-3.5 w-3.5" />
              建立監控規則
            </Button>
          </div>

          <div className="relative flex items-center gap-2">
            <div className="relative">
              <Search className="absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted" />
              <input
                type="text"
                value={searchQuery}
                onChange={e => {
                  setSearchQuery(e.target.value)
                  setIsSearchOpen(true)
                }}
                onFocus={() => setIsSearchOpen(true)}
                placeholder="搜尋台股代號或名稱"
                aria-label="搜尋台股代號或名稱"
                className="h-7 w-48 rounded-input border border-border bg-base pl-8 pr-3 text-xs text-foreground placeholder:text-muted focus:border-accent focus:outline-none focus:ring-1 focus:ring-accent sm:w-64"
              />
            </div>

            {isSearchOpen && searchQuery.trim() && (
              <div className="absolute right-0 top-full z-50 mt-1.5 max-h-80 w-72 overflow-y-auto rounded-card border border-border bg-elevated p-1.5 shadow-lg">
                <div className="flex items-center justify-between border-b border-border/50 px-2 py-1 text-2xs text-muted">
                  <span>搜尋結果</span>
                  <button type="button" onClick={() => setIsSearchOpen(false)} className="text-3xs hover:text-foreground">
                    關閉
                  </button>
                </div>
                {searchQueryResult.isLoading && (
                  <div className="p-4 text-center text-xs text-muted">搜尋中...</div>
                )}
                {searchQueryResult.data?.results?.length === 0 && (
                  <div className="p-4 text-center text-xs text-muted">查無符合標的</div>
                )}
                {searchQueryResult.data?.results?.map((item: TaiwanSearchResult) => (
                  <button
                    type="button"
                    key={item.symbol}
                    onClick={() => {
                      setIsSearchOpen(false)
                      setSearchQuery('')
                      navigate(`/stocks/${item.symbol}`)
                    }}
                    className="flex w-full items-center justify-between rounded-btn p-2 text-left transition-colors hover:bg-surface"
                  >
                    <span className="flex items-center gap-2">
                      <span title={item.symbol} className="font-mono text-xs text-accent">{symbolCode(item.symbol)}</span>
                      <span className="text-xs text-foreground">{item.name}</span>
                    </span>
                    <span className="text-3xs text-muted">{item.exchange === 'TPEX' ? '上櫃' : '上市'}</span>
                  </button>
                ))}
              </div>
            )}

            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                detailQuery.refetch()
                // refetch() ignores `enabled`, so only the open tab's official data is reloaded.
                if (!isIndex && fundamentalsActive) currentDataQuery.refetch()
              }}
              disabled={detailQuery.isFetching || currentDataQuery.isFetching}
              title="手動重新整理"
              aria-label="手動重新整理"
            >
              <RefreshCw className={cn('h-3.5 w-3.5', (detailQuery.isFetching || currentDataQuery.isFetching) && 'animate-spin')} />
            </Button>
          </div>
        </div>
      )}

      {isLoading && (
        <div className="flex flex-1 items-center justify-center p-24">
          <div className="flex flex-col items-center gap-3 text-muted">
            <RefreshCw className="h-6 w-6 animate-spin text-accent" />
            <span className="text-xs">載入 {symbolCode(symbol)} 中...</span>
          </div>
        </div>
      )}

      {isError && data && (
        <div className="mx-4 mt-3 flex items-center gap-2 rounded-btn border border-warning/30 bg-warning/10 px-3 py-1.5 text-2xs text-warning">
          <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
          <span>最新資料更新失敗，目前顯示上次成功取得的資料</span>
          <button type="button" onClick={() => detailQuery.refetch()} className="ml-auto underline">
            重試
          </button>
        </div>
      )}

      {isError && !data && (
        <div className="m-6 rounded-card border border-border bg-surface p-6 text-center">
          <AlertTriangle className="mx-auto mb-2 h-6 w-6 text-danger" />
          <h3 className="text-sm font-medium text-danger">個股資料載入失敗</h3>
          <p className="mt-1 text-xs text-muted">
            {isInvalidSymbol
              ? '請確認標的代碼是否為標準台股規範（如 2330.TWSE、8069.TPEX）'
              : detailError?.message || '後端暫時無法提供個股資料，請稍後重試'}
          </p>
          <Button variant="primary" size="sm" onClick={() => detailQuery.refetch()} className="mt-4">
            重試連線
          </Button>
        </div>
      )}

      {data && !isLoading && (
        <div className={cn('w-full space-y-4 py-4', embedded ? 'mx-auto max-w-7xl px-4' : 'px-6')}>
          {!data.identity.is_supported && (
            <div className="flex items-center gap-2 rounded-card border border-warning/40 bg-warning/10 px-4 py-2 text-xs text-warning">
              <ShieldAlert className="h-4 w-4 shrink-0" />
              <span>權證、衍生品或未支援監控的標的，僅提供基本資訊與參考報價</span>
            </div>
          )}

          <QuoteHeader
            data={data}
            isIndex={isIndex}
            formatVol={formatVol}
            onCreateRule={embedded ? onCreateRule : undefined}
          />

          <DetailTabs tabs={tabs} active={activeTab} onSelect={selectTab} idBase={tabIdBase} />

          <div
            role="tabpanel"
            id={`${tabIdBase}-panel-${activeTab}`}
            aria-labelledby={`${tabIdBase}-tab-${activeTab}`}
            className="space-y-4"
          >
            {activeTab === 'chart' && (
              <>
                <div className={cn('grid grid-cols-1 gap-4', !isIndex && 'lg:grid-cols-3')}>
                  {!embedded && (
                    <Card
                      className={cn(!isIndex && 'lg:col-span-2')}
                      title={isIndex ? '歷史日 K 線' : '歷史日 K 線與成交量'}
                      description={data.daily_history.meta?.trade_date ? (
                        <span className="font-mono text-2xs tabular-nums">資料截至 {data.daily_history.meta.trade_date}</span>
                      ) : undefined}
                      actions={
                        <div role="group" aria-label="K 線期間" className="flex items-center gap-0.5 rounded-btn border border-border bg-base p-0.5">
                          {RANGE_OPTIONS.map(opt => (
                            <button
                              type="button"
                              key={opt.days}
                              aria-pressed={selectedRange === opt.days}
                              onClick={() => setSelectedRange(opt.days)}
                              className={cn(
                                'rounded-md px-2 py-0.5 text-xs transition-colors',
                                selectedRange === opt.days
                                  ? 'bg-accent text-accent-fg'
                                  : 'text-muted hover:text-foreground',
                              )}
                            >
                              {opt.label}
                            </button>
                          ))}
                        </div>
                      }
                    >
                      {ohlcRows.length > 0 ? (
                        <div className="w-full" style={{ height: isIndex ? INDEX_CHART_HEIGHT : DAILY_CHART_HEIGHT }}>
                          <EChartsCandlestick
                            data={ohlcRows}
                            height={isIndex ? INDEX_CHART_HEIGHT : DAILY_CHART_HEIGHT}
                            showMA={true}
                            activeIndicators={isIndex ? INDEX_DAILY_INDICATORS : STOCK_DAILY_INDICATORS}
                          />
                        </div>
                      ) : (
                        <div className="flex h-[400px] items-center justify-center rounded-card border border-dashed border-border text-xs text-muted">
                          暫無歷史 K 線資料
                        </div>
                      )}
                    </Card>
                  )}

                  {!isIndex && <OrderBook data={data} formatVol={formatVol} />}

                  {embedded && instrumentType !== 'index' && (
                    <ChipCard data={data} formatVol={formatVol} onHistory={setHistoryModalType} className="lg:col-span-2" />
                  )}
                </div>

                {!embedded && instrumentType !== 'index' && (
                  <ChipCard data={data} formatVol={formatVol} onHistory={setHistoryModalType} />
                )}
              </>
            )}

            {activeTab === 'fundamentals' && (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-2xs text-muted">官方資料，僅供目前參考，不用於歷史回測</p>
                  <Button size="xs" onClick={refreshFundamentals} disabled={fundamentalsFetching}>
                    <RefreshCw className={cn('h-3 w-3', fundamentalsFetching && 'animate-spin')} />
                    更新官方資料
                  </Button>
                </div>
                {isStockListing && (
                  <TaiwanPositioning
                    symbol={symbol}
                    response={positioningQuery.data}
                    isLoading={positioningQuery.isLoading}
                    isError={positioningQuery.isError}
                    isFetching={positioningQuery.isFetching}
                    onRetry={() => positioningQuery.refetch()}
                  />
                )}
                {hasCompanyFinancials && (
                  <TaiwanMonthlyRevenue
                    symbol={symbol}
                    response={monthlyRevenueQuery.data}
                    isLoading={monthlyRevenueQuery.isLoading}
                    isError={monthlyRevenueQuery.isError}
                    isFetching={monthlyRevenueQuery.isFetching}
                    onRetry={() => monthlyRevenueQuery.refetch()}
                  />
                )}
                {hasCompanyFinancials && (
                  <TaiwanQuarterlyFinancials
                    symbol={symbol}
                    response={quarterlyQuery.data}
                    isLoading={quarterlyQuery.isLoading}
                    isError={quarterlyQuery.isError}
                    isFetching={quarterlyQuery.isFetching}
                    onRetry={() => quarterlyQuery.refetch()}
                  />
                )}
                <TaiwanReferenceData
                  response={currentDataQuery.data}
                  securityClass={data.identity.security_class}
                  isLoading={currentDataQuery.isLoading}
                  isError={currentDataQuery.isError}
                  covered={coverage}
                />
              </>
            )}

            {activeTab === 'signals' && (
              <TaiwanCurrentSignals
                symbol={symbol}
                response={currentSignalsQuery.data}
                isLoading={currentSignalsQuery.isLoading}
                isError={currentSignalsQuery.isError}
                isFetching={currentSignalsQuery.isFetching}
                onRetry={() => currentSignalsQuery.refetch()}
                stats={{
                  response: signalStatsQuery.data,
                  isLoading: signalStatsQuery.isLoading,
                  isError: signalStatsQuery.isError,
                  isFetching: signalStatsQuery.isFetching,
                  onRetry: () => signalStatsQuery.refetch(),
                }}
              />
            )}

            {activeTab === 'research' && (
              <>
                <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                  <MonitorRulesCard data={data} onAdd={openRuleEditor} />
                  <RecentAlertsCard data={data} />
                </div>
                <AiReportCard
                  report={aiReport}
                  isLoading={isAiLoading}
                  error={aiError}
                  onGenerate={handleGenerateAiReport}
                  evidence={researchQuery.data?.symbol === symbol ? researchQuery.data : undefined}
                />
              </>
            )}
          </div>
        </div>
      )}

      {isRuleEditorOpen && (
        <Modal
          onClose={() => { setIsRuleEditorOpen(false); detailQuery.refetch() }}
          ariaLabel="加入監控"
          panelClassName="w-[92vw] max-w-lg max-h-[90vh] overflow-y-auto"
        >
          <RuleEditor
            rule={null}
            simple
            preset={{ scope: 'symbols', symbols: [symbol], type: 'signal', logic: 'or' }}
            onClose={() => { setIsRuleEditorOpen(false); detailQuery.refetch() }}
            onSaved={() => { setIsRuleEditorOpen(false); detailQuery.refetch() }}
          />
        </Modal>
      )}

      {historyModalType && (
        <ChipHistoryModal
          symbol={symbol}
          name={data?.identity?.name || symbol}
          type={historyModalType}
          formatVol={shares => formatVolumeFull(shares, volumeUnit)}
          onClose={() => setHistoryModalType(null)}
        />
      )}
    </div>
  )
}

function DetailTabs({ tabs, active, onSelect, idBase }: {
  tabs: TabId[]
  active: TabId
  onSelect: (tab: TabId) => void
  idBase: string
}) {
  const refs = useRef<(HTMLButtonElement | null)[]>([])
  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const last = tabs.length - 1
    const target = event.key === 'ArrowRight' ? (index === last ? 0 : index + 1)
      : event.key === 'ArrowLeft' ? (index === 0 ? last : index - 1)
        : event.key === 'Home' ? 0
          : event.key === 'End' ? last
            : null
    if (target == null) return
    event.preventDefault()
    onSelect(tabs[target])
    refs.current[target]?.focus()
  }
  return (
    <div role="tablist" aria-label="個股資料分頁" className="flex gap-1 overflow-x-auto border-b border-border">
      {tabs.map((tab, index) => {
        const selected = tab === active
        return (
          <button
            key={tab}
            ref={node => { refs.current[index] = node }}
            type="button"
            role="tab"
            id={`${idBase}-tab-${tab}`}
            aria-selected={selected}
            aria-controls={`${idBase}-panel-${tab}`}
            tabIndex={selected ? 0 : -1}
            onClick={() => onSelect(tab)}
            onKeyDown={event => onKeyDown(event, index)}
            className={cn(
              '-mb-px whitespace-nowrap border-b-2 px-3 py-2 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent',
              selected ? 'border-accent font-medium text-foreground' : 'border-transparent text-muted hover:text-foreground',
            )}
          >
            {TAB_LABELS[tab]}
          </button>
        )
      })}
    </div>
  )
}

function Stat({ label, value, className, title, extra }: {
  label: string
  value: ReactNode
  className?: string
  title?: string
  extra?: ReactNode
}) {
  return (
    <div className="min-w-0" title={title}>
      <dt className="flex items-center gap-1.5 whitespace-nowrap text-2xs text-muted">
        {label}
        {extra}
      </dt>
      <dd className={cn('mt-0.5 font-mono text-sm tabular-nums text-foreground', className)}>{value}</dd>
    </div>
  )
}

function QuoteHeader({ data, isIndex, formatVol, onCreateRule }: {
  data: TaiwanStockDetailResponse
  isIndex: boolean
  formatVol: (shares: number | null | undefined) => string
  onCreateRule?: () => void
}) {
  const { identity, realtime, price_limit: limit, market_context: market } = data
  const change = realtime.change ?? 0
  const priceColor = change > 0 ? 'text-bull' : change < 0 ? 'text-bear' : 'text-foreground'
  const sign = change > 0 ? '+' : ''
  const prevClose = realtime.prev_close
  const levelColor = (price: number | null | undefined) =>
    price != null && prevClose ? signColorClass(price - prevClose) : undefined
  const showLimits = identity.instrument_type !== 'index'
  const limitTitle = `漲跌幅限制 ${limit.rule_type}`

  return (
    <section className="rounded-card border border-border bg-surface p-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0 space-y-2">
          <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
            <h1 className="text-lg font-semibold text-foreground">{identity.name}</h1>
            <span title={data.symbol} className="font-mono text-sm text-secondary">{symbolCode(data.symbol)}</span>
            <span className="text-xs text-muted">{identity.exchange === 'TPEX' ? '上櫃' : '上市'}</span>
            {identity.industry && <span className="text-xs text-muted">{identity.industry}</span>}
            {identity.security_class === 'tdr' && <span className="text-xs text-muted">存託憑證</span>}
            {identity.etf_category ? (
              <span className="text-xs text-accent">ETF · {etfCategoryLabel(identity.etf_category)}</span>
            ) : identity.instrument_type === 'etf' ? (
              <span className="text-xs text-accent">ETF</span>
            ) : null}
          </div>
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <span className={cn('font-mono text-3xl font-medium tabular-nums', priceColor)}>
              {formatPrice(realtime.last_price)}
            </span>
            {realtime.change != null && (
              <span className={cn('font-mono text-sm tabular-nums', priceColor)}>
                {sign}{realtime.change.toFixed(2)} ({sign}{realtime.change_pct?.toFixed(2)}%)
              </span>
            )}
            <DataQualityBadge meta={realtime.meta} quoteTime={realtime.quote_time} />
          </div>
        </div>

        <div className="flex flex-col items-end gap-2">
          {onCreateRule && (
            <Button variant="primary" size="sm" onClick={onCreateRule}>
              <RadioTower className="h-3.5 w-3.5" />
              建立監控規則
            </Button>
          )}
          {!isIndex && (
            <div
              className="flex flex-wrap items-baseline justify-end gap-x-2 text-2xs text-muted"
              title={market.benchmark_symbol}
              data-testid="benchmark"
            >
              <span>{market.benchmark_name}</span>
              <span className="font-mono tabular-nums text-secondary">{formatPrice(market.close)}</span>
              <span className={cn('font-mono tabular-nums', signColorClass(market.change_pct))}>
                {market.change_pct != null ? `${signPrefix(market.change_pct)}${market.change_pct.toFixed(2)}%` : '--'}
              </span>
              {market.meta?.trade_date && <span className="font-mono tabular-nums">{market.meta.trade_date}</span>}
              {market.meta?.is_stale && <span className="text-warning">非最新交易日</span>}
            </div>
          )}
        </div>
      </div>

      <dl className="mt-4 grid grid-cols-[repeat(auto-fill,minmax(6.5rem,1fr))] gap-x-4 gap-y-3 border-t border-border/60 pt-3 xl:grid-cols-7">
        <Stat label="昨收" value={formatPrice(realtime.prev_close)} />
        <Stat label="今開" value={formatPrice(realtime.open)} className={levelColor(realtime.open)} />
        <Stat label="最高" value={formatPrice(realtime.high)} className={levelColor(realtime.high)} />
        <Stat label="最低" value={formatPrice(realtime.low)} className={levelColor(realtime.low)} />
        {!isIndex && (
          <Stat label="成交量" value={formatVol(realtime.volume)} extra={<VolumeUnitToggle />} />
        )}
        {showLimits && (limit.is_no_limit ? (
          <Stat label="漲跌幅限制" value="無限制" title={limit.rule_type} />
        ) : (
          <>
            <Stat label="漲停" value={formatPrice(limit.limit_up)} className="text-bull" title={limitTitle} />
            <Stat label="跌停" value={formatPrice(limit.limit_down)} className="text-bear" title={limitTitle} />
          </>
        ))}
      </dl>
    </section>
  )
}

function OrderBook({ data, formatVol }: {
  data: TaiwanStockDetailResponse
  formatVol: (shares: number | null | undefined) => string
}) {
  const { realtime } = data
  const prevClose = realtime.prev_close
  const levelColor = (price: number) => (prevClose ? signColorClass(price - prevClose) : 'text-foreground')
  return (
    <Card title="五檔報價" bodyClassName="space-y-2">
      <div className="space-y-0.5">
        {realtime.asks && realtime.asks.length > 0 ? (
          realtime.asks.slice().reverse().map(([price, vol], idx, levels) => (
            <div key={`ask-${idx}`} className="flex items-center justify-between px-1 py-0.5 font-mono text-xs tabular-nums">
              <span className="text-3xs text-muted">賣 {levels.length - idx}</span>
              <span className={levelColor(price)}>{price.toFixed(2)}</span>
              <span className="text-muted">{formatVol(vol)}</span>
            </div>
          ))
        ) : (
          <div className="py-3 text-center text-xs text-muted">無賣盤報價</div>
        )}
      </div>
      <div className="h-px bg-border" />
      <div className="space-y-0.5">
        {realtime.bids && realtime.bids.length > 0 ? (
          realtime.bids.map(([price, vol], idx) => (
            <div key={`bid-${idx}`} className="flex items-center justify-between px-1 py-0.5 font-mono text-xs tabular-nums">
              <span className="text-3xs text-muted">買 {idx + 1}</span>
              <span className={levelColor(price)}>{price.toFixed(2)}</span>
              <span className="text-muted">{formatVol(vol)}</span>
            </div>
          ))
        ) : (
          <div className="py-3 text-center text-xs text-muted">無買盤報價</div>
        )}
      </div>
    </Card>
  )
}

function SignedVolume({ value, formatVol, strong }: {
  value: number | null | undefined
  formatVol: (shares: number | null | undefined) => string
  strong?: boolean
}) {
  return (
    <span className={cn('font-mono tabular-nums', strong && 'font-medium', signColorClass(value))}>
      {signPrefix(value)}{formatVol(value)}
    </span>
  )
}

function ChipColumnHeading({ title, date, historyLabel, onHistory }: {
  title: string
  date?: string | null
  historyLabel: string
  onHistory: () => void
}) {
  return (
    <div className="mb-2 flex items-center justify-between gap-2">
      <div className="flex items-baseline gap-2">
        <h3 className="text-xs font-medium text-foreground">{title}</h3>
        {date && <span className="font-mono text-2xs tabular-nums text-muted">{date}</span>}
      </div>
      <Button size="xs" variant="ghost" onClick={onHistory} title={historyLabel} aria-label={historyLabel}>
        <History className="h-3.5 w-3.5" />
        歷史
      </Button>
    </div>
  )
}

function ChipCard({ data, formatVol, onHistory, className }: {
  data: TaiwanStockDetailResponse
  formatVol: (shares: number | null | undefined) => string
  onHistory: (type: 'institutional' | 'margin') => void
  className?: string
}) {
  const { institutional: inst, margin, factors } = data
  const rows = [
    { label: '外資及陸資', day: inst.foreign_net, week: inst.foreign_net_5d ?? factors.foreign_net_5d },
    { label: '投信', day: inst.investment_trust_net, week: inst.investment_trust_net_5d ?? factors.investment_trust_net_5d },
    { label: '自營商', day: inst.dealer_net, week: inst.dealer_net_5d ?? factors.dealer_net_5d },
  ]
  const hasWeek = rows.some(row => row.week != null)
  return (
    <Card title="籌碼" className={className} bodyClassName="grid grid-cols-1 gap-6 md:grid-cols-2">
      <div>
        <ChipColumnHeading
          title="三大法人買賣超"
          date={inst.meta?.trade_date}
          historyLabel="查看三大法人歷史資料"
          onHistory={() => onHistory('institutional')}
        />
        {inst.status === 'available' ? (
          <table className="w-full text-xs" data-testid="institutional-table">
            <thead>
              <tr className="text-2xs text-muted">
                <th className="py-1 text-left font-normal">法人</th>
                <th className="py-1 text-right font-normal">當日</th>
                {hasWeek && <th className="py-1 text-right font-normal">近 5 日</th>}
              </tr>
            </thead>
            <tbody>
              {rows.map(row => (
                <tr key={row.label} className="border-t border-border/50">
                  <th scope="row" className="py-1.5 text-left font-normal text-muted">{row.label}</th>
                  <td className="py-1.5 text-right"><SignedVolume value={row.day} formatVol={formatVol} /></td>
                  {hasWeek && <td className="py-1.5 text-right"><SignedVolume value={row.week} formatVol={formatVol} /></td>}
                </tr>
              ))}
              <tr className="border-t border-border">
                <th scope="row" className="py-1.5 text-left font-medium text-foreground">合計</th>
                <td className="py-1.5 text-right"><SignedVolume value={inst.total_net} formatVol={formatVol} strong /></td>
                {hasWeek && <td />}
              </tr>
            </tbody>
          </table>
        ) : (
          <p className="py-4 text-xs text-muted">暫無法人買賣超資料</p>
        )}
      </div>

      <div>
        <ChipColumnHeading
          title="融資融券"
          date={margin.meta?.trade_date}
          historyLabel="查看融資融券歷史資料"
          onHistory={() => onHistory('margin')}
        />
        {margin.status === 'available' ? (
          <dl className="text-xs" data-testid="margin-list">
            {[
              { label: '融資餘額', value: <span className="font-mono tabular-nums">{formatVol(margin.margin_balance)}</span> },
              { label: '融資增減', value: <SignedVolume value={margin.margin_change} formatVol={formatVol} /> },
              { label: '融券餘額', value: <span className="font-mono tabular-nums">{formatVol(margin.short_balance)}</span> },
              { label: '融券增減', value: <SignedVolume value={margin.short_change} formatVol={formatVol} /> },
            ].map(item => (
              <div key={item.label} className="flex items-center justify-between border-t border-border/50 py-1.5">
                <dt className="text-muted">{item.label}</dt>
                <dd>{item.value}</dd>
              </div>
            ))}
            <div className="flex items-center justify-between border-t border-border py-1.5">
              <dt className="font-medium text-foreground">券資比</dt>
              <dd className="font-mono font-medium tabular-nums text-foreground">
                {margin.short_margin_ratio != null ? `${margin.short_margin_ratio.toFixed(2)}%` : '--'}
              </dd>
            </div>
          </dl>
        ) : (
          <p className="py-4 text-xs text-muted">暫無資券籌碼資料</p>
        )}
      </div>
    </Card>
  )
}

function MonitorRulesCard({ data, onAdd }: { data: TaiwanStockDetailResponse; onAdd?: () => void }) {
  const { rules, rule_count: count } = data.monitor_summary
  return (
    <Card
      title="標的監控規則"
      description={<span className="tabular-nums">{count} 條</span>}
      actions={onAdd && (
        <Button size="xs" variant="ghost" onClick={onAdd}>新增規則</Button>
      )}
    >
      {rules.length > 0 ? (
        <ul className="space-y-2">
          {rules.map(r => (
            <li key={r.rule_id} className="flex items-center justify-between gap-2 rounded-btn border border-border/80 bg-base p-2.5 text-xs">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="font-medium text-foreground">{r.name}</span>
                  <span
                    className={cn('h-1.5 w-1.5 rounded-full', r.enabled ? 'bg-accent' : 'bg-muted')}
                    title={r.enabled ? '啟用中' : '已停用'}
                  />
                  {r.scope === 'all' && <span className="text-3xs text-muted">全市場</span>}
                </div>
                <p className="mt-0.5 text-2xs text-muted">{conditionSummary(r)}</p>
              </div>
              <span className="shrink-0 font-mono text-3xs text-muted">{r.severity}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-xs text-muted">尚未建立監控規則</p>
      )}
    </Card>
  )
}

function RecentAlertsCard({ data }: { data: TaiwanStockDetailResponse }) {
  return (
    <Card title="最近警報事件" description="近 7 日">
      {data.recent_alerts.length > 0 ? (
        <ul className="max-h-64 space-y-2 overflow-y-auto">
          {data.recent_alerts.map(a => (
            <li key={a.alert_id} className="rounded-btn border border-border/80 bg-base p-2.5 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="font-medium text-foreground">{a.rule_name}</span>
                <span className="font-mono text-3xs tabular-nums text-muted" title="台北時間">{formatAlertTime(a.triggered_at)}</span>
              </div>
              <p className="mt-1 text-2xs text-muted">{a.message}</p>
              <span className="font-mono text-3xs tabular-nums text-muted">
                {`觸發價 ${a.trigger_price != null ? a.trigger_price.toFixed(2) : '--'}`}
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-xs text-muted">近 7 日沒有警報</p>
      )}
    </Card>
  )
}

const percentText = (value: number | null) => (value !== null ? `${(value * 100).toFixed(2)}%` : '—')

function ResearchEvidence({ context }: { context: TaiwanStockResearchContext }) {
  const dataDate = researchDataDate(context)
  const { price_context: price, technical_context: tech, industry_context: industry } = context
  return (
    <details className="rounded-btn border border-border bg-base p-3 text-xs" data-testid="research-evidence">
      <summary className="flex cursor-pointer select-none flex-wrap items-baseline gap-x-2 gap-y-1">
        <span className="font-medium text-foreground">報告使用的資料</span>
        <span className="text-2xs text-muted">{context.data_quality.overall_status === 'complete' ? '完整' : '部分'}</span>
        {dataDate && <span className="font-mono text-2xs tabular-nums text-warning">資料日期 {dataDate}</span>}
        <span className="font-mono text-2xs tabular-nums text-muted">
          已認證事實 {context.evidence_summary.known_fields_count} 項・衍生計算 {context.evidence_summary.derived_fields_count} 項
        </span>
      </summary>
      <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2 sm:grid-cols-4">
        <div>
          <dt className="text-3xs text-muted">5日報酬率</dt>
          <dd className={cn('font-mono tabular-nums', signColorClass(price.return_5d))}>{percentText(price.return_5d)}</dd>
        </div>
        <div>
          <dt className="text-3xs text-muted">20日報酬率</dt>
          <dd className={cn('font-mono tabular-nums', signColorClass(price.return_20d))}>{percentText(price.return_20d)}</dd>
        </div>
        <div>
          <dt className="text-3xs text-muted">距 MA20 乖離</dt>
          <dd className={cn('font-mono tabular-nums', signColorClass(tech.distance_to_ma20))}>{percentText(tech.distance_to_ma20)}</dd>
        </div>
        <div>
          <dt className="text-3xs text-muted">5日均量比</dt>
          <dd className="font-mono tabular-nums text-foreground">{tech.vol_ratio_5d !== null ? `${tech.vol_ratio_5d}x` : '—'}</dd>
        </div>
      </dl>
      {industry.industry && (
        <p className="mt-3 flex flex-wrap items-baseline gap-x-4 gap-y-1 text-2xs text-muted">
          <span>產業輪動背景 <span className="text-foreground">{industry.industry}</span></span>
          <span className="font-mono tabular-nums">
            成交佔比 {industry.turnover_share !== null ? `${(industry.turnover_share * 100).toFixed(1)}%` : '—'}
          </span>
          <span className="font-mono tabular-nums">
            5D RS {industry.relative_strength_5d !== null ? `${(industry.relative_strength_5d * 100).toFixed(2)}%` : '—'}
          </span>
        </p>
      )}
    </details>
  )
}

const INTERPRETATIONS: { key: keyof TaiwanAIStockResearchReport; label: string; wide?: boolean }[] = [
  { key: 'market_interpretation', label: '大盤環境解讀' },
  { key: 'industry_interpretation', label: '產業輪動解讀' },
  { key: 'price_technical_interpretation', label: '量價與技術位階解讀' },
  { key: 'institutional_interpretation', label: '三大法人籌碼解讀' },
  { key: 'margin_interpretation', label: '融資融券信用交易解讀' },
  { key: 'fundamentals_interpretation', label: '基本面 / 財務營收解讀' },
  { key: 'abnormal_diagnostics_interpretation', label: '異常異動與資金流向解讀', wide: true },
]

function EvidenceList({ title, items, refLabel }: {
  title: string
  items: { text: string; evidence_refs: string[] }[]
  refLabel: string
}) {
  return (
    <div className="space-y-2 rounded-btn border border-border bg-base p-3">
      <h4 className="text-xs font-medium text-foreground">{title}</h4>
      <ul className="space-y-2">
        {items.map((item, idx) => (
          <li key={idx} className="flex flex-col gap-1 rounded-btn border border-border bg-surface p-2">
            <span className="text-xs leading-normal text-foreground">{item.text}</span>
            <span className="flex flex-wrap gap-1">
              {item.evidence_refs.map((ref, rIdx) => (
                <span key={rIdx} className="rounded border border-border bg-elevated px-1.5 py-px font-mono text-3xs text-secondary">
                  {refLabel}: {ref}
                </span>
              ))}
            </span>
          </li>
        ))}
      </ul>
    </div>
  )
}

function AiReportCard({ report, isLoading, error, onGenerate, evidence }: {
  report: TaiwanAIStockResearchReport | null
  isLoading: boolean
  error: string | null
  onGenerate: () => void
  evidence?: TaiwanStockResearchContext
}) {
  return (
    <Card
      title="AI 客觀研究報告"
      icon={FileText}
      description={<span title="PROMPT v1">依結構化資料摘要，不提供買賣建議</span>}
      actions={
        <Button variant="primary" size="sm" onClick={onGenerate} disabled={isLoading}>
          {isLoading ? (
            <>
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              正在客觀分析中...
            </>
          ) : (
            report ? '重新生成 AI 研究報告' : '生成 AI 研究報告'
          )}
        </Button>
      }
      bodyClassName="space-y-4"
    >
      {error && (
        <div className="flex items-center gap-2 rounded-btn border border-danger/30 bg-danger/10 p-3 text-xs text-danger">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {!report && !isLoading && !error && (
        <div className="text-xs">
          <p className="text-secondary">尚未生成 AI 研究報告</p>
          <p className="mt-1 text-2xs text-muted">只在按下按鈕時生成，不會自動呼叫</p>
        </div>
      )}

      {report && (
        <div className="space-y-4 text-xs">
          <div className="rounded-btn border border-border bg-base p-3">
            <h4 className="mb-1 text-xs font-medium text-foreground">研究摘要</h4>
            <p className="leading-relaxed text-foreground">{report.overview}</p>
          </div>

          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {INTERPRETATIONS.map(({ key, label, wide }) => {
              const text = report[key]
              if (typeof text !== 'string' || !text) return null
              return (
                <div key={key} className={cn('rounded-btn border border-border bg-base p-3', wide && 'md:col-span-2')}>
                  <h4 className="mb-1 text-xs font-medium text-foreground">{label}</h4>
                  <p className="text-2xs leading-normal text-foreground">{text}</p>
                </div>
              )
            })}
          </div>

          {report.key_observations && report.key_observations.length > 0 && (
            <EvidenceList title="重點客觀觀察" items={report.key_observations} refLabel="證據" />
          )}

          {report.risk_factors && report.risk_factors.length > 0 && (
            <EvidenceList title="數據揭示之風險特徵" items={report.risk_factors} refLabel="依據" />
          )}

          {report.missing_information && report.missing_information.length > 0 && (
            <div className="rounded-btn border border-border bg-base p-3 text-2xs text-muted">
              <h4 className="mb-1 text-xs font-medium text-foreground">系統數據覆蓋度說明</h4>
              <ul className="list-inside list-disc space-y-0.5 font-mono text-3xs">
                {report.missing_information.map((item, idx) => (
                  <li key={idx}>{item}</li>
                ))}
              </ul>
            </div>
          )}

          <p className="text-center text-3xs text-muted">{report.disclaimer}</p>
        </div>
      )}

      {evidence && <ResearchEvidence context={evidence} />}
    </Card>
  )
}

const HISTORY_DAY_OPTIONS = [20, 60, 120]

interface ChipHistoryModalProps {
  symbol: string
  name: string
  type: 'institutional' | 'margin'
  formatVol: (shares: number | null | undefined) => string
  onClose: () => void
}

function ChipHistoryModal({ symbol, name, type, formatVol, onClose }: ChipHistoryModalProps) {
  const [days, setDays] = useState<number>(60)
  const isInstitutional = type === 'institutional'

  const instQuery = useQuery({
    queryKey: QK.taiwanInstitutionalHistory(symbol, days),
    queryFn: () => api.taiwanInstitutionalHistory(symbol, days),
    enabled: isInstitutional,
  })
  const marginQuery = useQuery({
    queryKey: QK.taiwanMarginHistory(symbol, days),
    queryFn: () => api.taiwanMarginHistory(symbol, days),
    enabled: !isInstitutional,
  })

  const query = isInstitutional ? instQuery : marginQuery
  const institutionalRows: TaiwanInstitutionalHistoryRow[] = instQuery.data?.rows ?? []
  const marginRows: TaiwanMarginHistoryRow[] = marginQuery.data?.rows ?? []
  const rowCount = isInstitutional ? institutionalRows.length : marginRows.length

  const signClass = (v: number | null | undefined) => cn('font-mono tabular-nums', signColorClass(v))

  return (
    <Modal
      onClose={onClose}
      ariaLabel={isInstitutional ? '三大法人歷史資料' : '融資融券歷史資料'}
      panelClassName="w-[92vw] max-w-2xl max-h-[85vh] overflow-y-auto bg-surface border border-border rounded-card shadow-xl"
    >
      <div className="p-4">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-foreground">
              {isInstitutional ? '三大法人買賣超歷史' : '融資融券餘額與變化歷史'}
            </h3>
            <p title={symbol} className="mt-0.5 font-mono text-2xs text-muted">{symbolCode(symbol)} {name}</p>
          </div>
          <div className="flex items-center gap-0.5 rounded-btn border border-border bg-base p-0.5">
            {HISTORY_DAY_OPTIONS.map(d => (
              <button
                key={d}
                type="button"
                aria-pressed={days === d}
                onClick={() => setDays(d)}
                className={cn(
                  'rounded-md px-2 py-0.5 text-xs transition-colors',
                  days === d ? 'bg-accent text-accent-fg' : 'text-muted hover:text-foreground',
                )}
              >
                {d} 日
              </button>
            ))}
          </div>
        </div>

        <p className="mb-3 text-2xs text-muted">
          僅顯示已回補的交易日，日期不連續代表該區間尚未回補，非資料異常
        </p>

        {query.isLoading ? (
          <div className="py-10 text-center text-xs text-muted">載入中...</div>
        ) : query.isError ? (
          <div className="py-10 text-center text-xs text-danger">歷史資料載入失敗，請稍後再試</div>
        ) : rowCount === 0 ? (
          <div className="py-10 text-center text-xs text-muted">此區間尚無已回補的歷史資料</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-border text-muted">
                  <th className="py-1.5 pr-2 text-left font-normal">日期</th>
                  {isInstitutional ? (
                    <>
                      <th className="px-2 py-1.5 text-right font-normal">外資及陸資</th>
                      <th className="px-2 py-1.5 text-right font-normal">投信基金</th>
                      <th className="px-2 py-1.5 text-right font-normal">自營商合計</th>
                      <th className="py-1.5 pl-2 text-right font-normal">三大法人合計</th>
                    </>
                  ) : (
                    <>
                      <th className="px-2 py-1.5 text-right font-normal">融資餘額</th>
                      <th className="px-2 py-1.5 text-right font-normal">融資增減</th>
                      <th className="px-2 py-1.5 text-right font-normal">融券餘額</th>
                      <th className="px-2 py-1.5 text-right font-normal">融券增減</th>
                      <th className="py-1.5 pl-2 text-right font-normal">券資比</th>
                    </>
                  )}
                </tr>
              </thead>
              <tbody>
                {isInstitutional
                  ? institutionalRows.map(r => (
                      <tr key={r.date} className="border-b border-border/40">
                        <td className="py-1.5 pr-2 font-mono tabular-nums text-muted">{r.date}</td>
                        <td className={cn('px-2 py-1.5 text-right', signClass(r.foreign_net))}>
                          {signPrefix(r.foreign_net)}{formatVol(r.foreign_net)}
                        </td>
                        <td className={cn('px-2 py-1.5 text-right', signClass(r.investment_trust_net))}>
                          {signPrefix(r.investment_trust_net)}{formatVol(r.investment_trust_net)}
                        </td>
                        <td className={cn('px-2 py-1.5 text-right', signClass(r.dealer_net))}>
                          {signPrefix(r.dealer_net)}{formatVol(r.dealer_net)}
                        </td>
                        <td className={cn('py-1.5 pl-2 text-right font-medium', signClass(r.total_net))}>
                          {signPrefix(r.total_net)}{formatVol(r.total_net)}
                        </td>
                      </tr>
                    ))
                  : marginRows.map(r => (
                      <tr key={r.date} className="border-b border-border/40">
                        <td className="py-1.5 pr-2 font-mono tabular-nums text-muted">{r.date}</td>
                        <td className="px-2 py-1.5 text-right font-mono tabular-nums">{formatVol(r.margin_balance)}</td>
                        <td className={cn('px-2 py-1.5 text-right', signClass(r.margin_change))}>
                          {signPrefix(r.margin_change)}{formatVol(r.margin_change)}
                        </td>
                        <td className="px-2 py-1.5 text-right font-mono tabular-nums">{formatVol(r.short_balance)}</td>
                        <td className={cn('px-2 py-1.5 text-right', signClass(r.short_change))}>
                          {signPrefix(r.short_change)}{formatVol(r.short_change)}
                        </td>
                        <td className="py-1.5 pl-2 text-right font-mono tabular-nums text-foreground">
                          {r.short_margin_ratio != null ? `${r.short_margin_ratio.toFixed(2)}%` : '--'}
                        </td>
                      </tr>
                    ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </Modal>
  )
}
