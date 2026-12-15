import { useMemo, useState, type ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { ExternalLink, Plus } from 'lucide-react'
import { api, BOARD_LOT_VOLUME_NOTE, type TaiwanRealtimeQuote } from '@/lib/api'

import { QK } from '@/lib/queryKeys'
import { cn } from '@/lib/cn'
import { Button } from '@/components/Button'
import { useStockPreview } from '@/components/StockPreviewProvider'
import { usePreferences } from '@/lib/useSharedQueries'
import { useQuoteStreamStatus } from '@/lib/useQuoteStream'
import { DataQualityBadge, formatQuoteTime } from '@/components/taiwan/TaiwanDataQuality'
import { MarketMark, symbolCode } from '@/components/stock-table/primitives'
import { taipeiSessionOpen, useMinuteClock } from '@/lib/taipeiSession'

interface TaiwanQuotePanelProps {
  onAddRuleForSymbol?: (quote: TaiwanRealtimeQuote) => void
}

// Shown only until the user has a watchlist of their own.
const PRESET_SYMBOLS = [
  '2330.TWSE',
  '0050.TWSE',
  '00631L.TWSE',
  '00632R.TWSE',
  '00646.TWSE',
  '8069.TPEX',
]

// The quote strip queries every symbol on each refresh, so keep it bounded.
const MAX_PANEL_SYMBOLS = 12

// Same cadence as the stock detail page's polling.
const FALLBACK_REFRESH_MS = 10_000

export interface MonitorQuoteRefresh {
  realtimeEnabled: boolean
  sseDriven: boolean
  now: number
}

/** Shared by the monitor quote strip and index bar so both refresh on the same terms. */
export function useMonitorQuoteRefresh(): MonitorQuoteRefresh {
  const { data: prefs } = usePreferences()
  const streamStatus = useQuoteStreamStatus()
  const now = useMinuteClock()
  const realtimeEnabled = prefs?.realtime_quotes_enabled === true
  // useQuoteStream invalidates taiwan-quotes only with realtime on, the stream open and the page not opted out.
  const sseDriven = realtimeEnabled
    && streamStatus === 'connected'
    && prefs?.sse_refresh_pages?.['taiwan-quotes'] !== false
  return { realtimeEnabled, sseDriven, now }
}

/** refetchInterval for a taiwanQuotes query: none while SSE refreshes it or outside the session. */
export function monitorQuoteInterval(
  refresh: MonitorQuoteRefresh,
  state: { data?: { quotes?: TaiwanRealtimeQuote[] }; dataUpdatedAt: number },
): number | false {
  if (refresh.sseDriven) return false
  const open = taipeiSessionOpen(refresh.now, state.data?.quotes?.[0]?.market_status, state.dataUpdatedAt)
  return open ? FALLBACK_REFRESH_MS : false
}

function quoteLevelClass(price: number, prevClose: number | null | undefined): string {
  if (!prevClose) return 'text-foreground'
  if (price > prevClose) return 'text-bull'
  if (price < prevClose) return 'text-bear'
  return 'text-foreground/80'
}

/** 格式化金額為易讀的 萬 / 億 或原始數值 */
function formatAmount(amt: number | null | undefined): string {
  if (amt == null) return '--'
  if (Math.abs(amt) >= 100_000_000) {
    return `${(amt / 100_000_000).toFixed(2)} 億`
  }
  if (Math.abs(amt) >= 10_000) {
    return `${(amt / 10_000).toFixed(2)} 萬`
  }
  return amt.toLocaleString()
}

/** price_limit_pct is a decimal (0.1 = 10%); null without is_no_limit means the rule is unknown. */
function limitRuleLabel(quote: TaiwanRealtimeQuote, sign: '+' | '-'): string {
  if (quote.is_no_limit) return '無限制'
  if (quote.price_limit_pct == null) return '未知'
  return `${sign}${Number((quote.price_limit_pct * 100).toFixed(2))}%`
}

/** 格式化股數 (可選擇切換顯示 張數 = 股數 / 1000) */
function formatVolume(shares: number | null | undefined, unit: 'shares' | 'lots'): string {
  if (shares == null) return '--'
  if (unit === 'lots') {
    const lots = (shares / 1000).toFixed(shares % 1000 === 0 ? 0 : 2)
    return `${Number(lots).toLocaleString()} 張`
  }
  return `${shares.toLocaleString()} 股`
}

/** 台灣市場狀態徽章 */
export function MarketStatusBadge({ status }: { status: string | undefined }) {
  const s = (status || '').toLowerCase()
  let text = '休市'
  let cls = 'bg-surface border-border text-muted'

  if (s === 'open') {
    text = '開盤'
    cls = 'bg-elevated border-border text-secondary'
  } else if (s === 'pre_open') {
    text = '盤前'
    cls = 'bg-elevated border-border text-secondary'
  } else if (s === 'closing_auction') {
    text = '收盤競價'
    cls = 'bg-elevated border-border text-secondary'
  } else if (s === 'post_close') {
    text = '盤後'
    cls = 'bg-elevated border-border text-secondary'
  } else if (s === 'scheduled_open_unverified') {
    text = '預定開盤・尚未確認'
    cls = 'bg-warning/10 border-warning/30 text-warning font-medium'
  } else if (s === 'non_trading_day') {
    text = '休市 (非交易日)'
    cls = 'bg-surface border-border text-muted'
  }

  return (
    <span className={cn('inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-3xs font-medium border', cls)}>
      <span className={cn('h-1.5 w-1.5 rounded-full', s === 'open' ? 'bg-accent' : 'bg-current opacity-60')} />
      {text}
    </span>
  )
}

/** 五檔盤口卡片 (Level 2 Order Book) */
function FiveLevelBook({
  bids = [],
  asks = [],
  prevClose,
  unit,
}: {
  bids?: [number, number][]
  asks?: [number, number][]
  prevClose?: number | null
  unit: 'shares' | 'lots'
}) {
  const paddedAsks = [...asks].slice(0, 5).reverse() // 賣五到賣一
  const paddedBids = [...bids].slice(0, 5)            // 買一到買五

  // 找五檔中最大量做條狀背景
  const maxVol = Math.max(
    ...paddedAsks.map(([, v]) => v || 0),
    ...paddedBids.map(([, v]) => v || 0),
    1
  )

  const getPriceClass = (p: number) => cn(quoteLevelClass(p, prevClose), prevClose && p !== prevClose && 'font-medium')

  return (
    <div className="text-xs">
      <div className="mb-1 flex items-center justify-between px-1 text-3xs text-muted">
        <span>檔位</span>
        <span>價格</span>
        <span>掛單</span>
      </div>

      {/* 賣五 ~ 賣一 */}
      <div className="space-y-0.5 mb-1.5">
        {paddedAsks.map(([p, v], i) => {
          const depthIdx = 5 - i
          const widthPct = Math.min(100, Math.round(((v || 0) / maxVol) * 100))
          return (
            <div key={`ask-${depthIdx}`} className="relative flex items-center justify-between px-1 py-0.5 rounded overflow-hidden">
              <div
                className="absolute right-0 top-0 bottom-0 bg-bear/10 dark:bg-bear/15 pointer-events-none transition-[width] duration-300"
                style={{ width: `${widthPct}%` }}
              />
              <span className="text-3xs text-muted z-10">賣{depthIdx}</span>
              <span className={cn('z-10 font-mono text-xs tabular-nums', getPriceClass(p))}>{p != null ? p.toFixed(2) : '--'}</span>
              <span className="z-10 font-mono text-2xs tabular-nums text-secondary">
                {formatVolume(v, unit)}
              </span>
            </div>
          )
        })}
      </div>

      <div className="my-1 border-t border-border" />

      {/* 買一 ~ 買五 */}
      <div className="space-y-0.5">
        {paddedBids.map(([p, v], i) => {
          const depthIdx = i + 1
          const widthPct = Math.min(100, Math.round(((v || 0) / maxVol) * 100))
          return (
            <div key={`bid-${depthIdx}`} className="relative flex items-center justify-between px-1 py-0.5 rounded overflow-hidden">
              <div
                className="absolute right-0 top-0 bottom-0 bg-bull/10 dark:bg-bull/15 pointer-events-none transition-[width] duration-300"
                style={{ width: `${widthPct}%` }}
              />
              <span className="text-3xs text-muted z-10">買{depthIdx}</span>
              <span className={cn('z-10 font-mono text-xs tabular-nums', getPriceClass(p))}>{p != null ? p.toFixed(2) : '--'}</span>
              <span className="z-10 font-mono text-2xs tabular-nums text-secondary">
                {formatVolume(v, unit)}
              </span>
            </div>
          )
        })}
      </div>
    </div>
  )
}

function signed(value: number | null | undefined, suffix = ''): string {
  if (value == null) return '--'
  return `${value > 0 ? '+' : ''}${value.toFixed(2)}${suffix}`
}

function Stat({ label, title, children }: { label: string; title?: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5">
      <dt className={cn('text-2xs text-muted', title && 'cursor-help underline decoration-dotted underline-offset-2')} title={title}>
        {label}
      </dt>
      <dd className="font-mono text-sm tabular-nums">{children}</dd>
    </div>
  )
}

const UNIT_OPTIONS: { id: 'lots' | 'shares'; label: string; title: string }[] = [
  { id: 'lots', label: '張', title: '以張顯示 (1 張 = 1,000 股)' },
  { id: 'shares', label: '股', title: '以原始股數顯示' },
]

interface TaiwanQuotePanelLayoutProps extends TaiwanQuotePanelProps {
  /** Rendered under the quote and order book, beside the symbol list. */
  children?: ReactNode
  className?: string
}

export function TaiwanQuotePanel({ onAddRuleForSymbol, children, className }: TaiwanQuotePanelLayoutProps) {
  const { openPreview } = useStockPreview()
  const [selectedSymbol, setSelectedSymbol] = useState<string | null>(null)
  const [volUnit, setVolUnit] = useState<'shares' | 'lots'>('lots')

  const watchlistQuery = useQuery({
    queryKey: QK.watchlist,
    queryFn: () => api.watchlistList(),
    staleTime: 60_000,
  })

  const ownSymbols = useMemo(
    () => (watchlistQuery.data?.symbols || []).map(entry => (entry.symbol || '').trim()).filter(Boolean),
    [watchlistQuery.data],
  )
  const panelSymbols = useMemo(
    () => (ownSymbols.length ? ownSymbols.slice(0, MAX_PANEL_SYMBOLS) : PRESET_SYMBOLS),
    [ownSymbols],
  )

  const refresh = useMonitorQuoteRefresh()
  const { realtimeEnabled, sseDriven } = refresh

  const quotesQuery = useQuery({
    queryKey: QK.taiwanQuotes(panelSymbols.join(',')),
    queryFn: () => api.taiwanQuotes(panelSymbols),
    staleTime: 3000,
    refetchInterval: query => monitorQuoteInterval(refresh, query.state),
  })

  const quotes = quotesQuery.data?.quotes || []
  const sessionOpen = taipeiSessionOpen(refresh.now, quotes[0]?.market_status, quotesQuery.dataUpdatedAt)
  // Removing the selected symbol from the watchlist must not blank the panel.
  const activeSymbol = selectedSymbol && panelSymbols.includes(selectedSymbol)
    ? selectedSymbol
    : panelSymbols[0]
  const currentQuote = quotes.find(q => q.symbol === activeSymbol)
  const boardLot = currentQuote?.source_meta?.is_realtime === true

  const isUp = (currentQuote?.change || 0) > 0
  const isDown = (currentQuote?.change || 0) < 0
  const colorCls = isUp ? 'text-bull' : isDown ? 'text-bear' : 'text-foreground'

  const refreshNote = currentQuote?.source_meta?.is_stale
    ? '目前顯示過期快照，請確認網路連線'
    : !sessionOpen
      ? '非交易時段'
      : sseDriven
        ? '即時行情自動同步中 (SSE)'
        : realtimeEnabled
          ? '即時串流未連線，每 10 秒更新一次'
          : '即時行情未開啟，每 10 秒更新一次'

  const listTitle = ownSymbols.length ? '自選' : '預設標的'
  const truncated = ownSymbols.length > MAX_PANEL_SYMBOLS

  return (
    <div className={cn('grid gap-4 lg:grid-cols-[260px_minmax(0,1fr)]', className)}>
      <section aria-label="報價清單" className="self-start rounded-card border border-border bg-surface">
        <header className="flex items-center justify-between px-3 py-2.5">
          <h2 className="text-sm font-semibold text-foreground">{listTitle}</h2>
          {truncated && <span className="text-2xs text-muted">前 {MAX_PANEL_SYMBOLS} 檔</span>}
        </header>
        <ul className="border-t border-border">
          {panelSymbols.map(sym => {
            const q = quotes.find(item => item.symbol === sym)
            const active = sym === activeSymbol
            const qColor = (q?.change || 0) > 0 ? 'text-bull' : (q?.change || 0) < 0 ? 'text-bear' : 'text-secondary'
            return (
              <li key={sym}>
                <button
                  type="button"
                  onClick={() => setSelectedSymbol(sym)}
                  aria-current={active ? 'true' : undefined}
                  title={sym}
                  className={cn(
                    'flex w-full items-center gap-2 border-l-2 px-3 py-2 text-left text-xs transition-colors duration-150 ease-smooth',
                    active ? 'border-accent bg-elevated' : 'border-transparent hover:bg-elevated/60',
                  )}
                >
                  <span className="flex min-w-0 flex-1 items-center gap-1.5">
                    <span className={cn('truncate', active ? 'text-foreground' : 'text-secondary')}>{q?.name || symbolCode(sym)}</span>
                    <span className="shrink-0 font-mono text-3xs tabular-nums text-muted">{symbolCode(sym)}</span>
                    <MarketMark symbol={sym} />
                  </span>
                  <span className={cn('shrink-0 font-mono tabular-nums', qColor)}>
                    {q?.last_price != null ? q.last_price.toFixed(2) : '--'}
                  </span>
                  <span className={cn('w-14 shrink-0 text-right font-mono text-2xs tabular-nums', qColor)}>
                    {q?.change_pct != null ? signed(q.change_pct, '%') : ''}
                  </span>
                </button>
              </li>
            )
          })}
        </ul>
      </section>

      <div className="flex min-w-0 flex-col gap-4">
        {currentQuote ? (
          <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_300px]">
            <section className="flex flex-col rounded-card border border-border bg-surface p-5">
              <header className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
                <div className="flex min-w-0 items-center gap-2">
                  <h2 className="truncate text-base font-semibold text-foreground">{currentQuote.name}</h2>
                  <button
                    type="button"
                    onClick={() => openPreview(currentQuote.symbol, currentQuote.name)}
                    className="inline-flex items-center gap-0.5 font-mono text-xs tabular-nums text-secondary hover:text-accent"
                    title="開啟個股視窗"
                  >
                    {symbolCode(currentQuote.symbol)}
                    <ExternalLink className="h-3 w-3" />
                  </button>
                  <MarketMark symbol={currentQuote.symbol} />
                </div>
                <div className="flex items-center gap-3">
                  <MarketStatusBadge status={currentQuote.market_status} />
                  {currentQuote.source_meta
                    ? <DataQualityBadge meta={currentQuote.source_meta} quoteTime={currentQuote.quote_time} />
                    : (
                      <span className="font-mono text-2xs tabular-nums text-muted" title="台灣時間 (Asia/Taipei)">
                        {formatQuoteTime(currentQuote.quote_time)}
                      </span>
                    )}
                  <div role="group" aria-label="成交量單位" className="inline-flex items-center rounded-btn border border-border p-0.5">
                    {UNIT_OPTIONS.map(option => (
                      <button
                        key={option.id}
                        type="button"
                        onClick={() => setVolUnit(option.id)}
                        aria-pressed={volUnit === option.id}
                        title={option.title}
                        className={cn(
                          'rounded px-1.5 py-0.5 text-2xs transition-colors duration-150 ease-smooth',
                          volUnit === option.id ? 'bg-elevated text-foreground' : 'text-muted hover:text-foreground',
                        )}
                      >
                        {option.label}
                      </button>
                    ))}
                  </div>
                </div>
              </header>

              <div className="mt-3 flex flex-wrap items-baseline gap-3">
                <span className={cn('font-mono text-3xl tabular-nums', colorCls)}>
                  {currentQuote.last_price != null ? currentQuote.last_price.toFixed(2) : '--'}
                </span>
                <span className={cn('font-mono text-base tabular-nums', colorCls)}>{signed(currentQuote.change)}</span>
                <span className={cn('font-mono text-base tabular-nums', colorCls)}>{signed(currentQuote.change_pct, '%')}</span>
              </div>

              <dl className="mt-4 grid grid-cols-2 gap-x-6 gap-y-3 border-t sm:grid-cols-4 2xl:grid-cols-8 border-border pt-4">
                <Stat label="開盤">{currentQuote.open != null ? currentQuote.open.toFixed(2) : '--'}</Stat>
                <Stat label="最高">
                  <span className={currentQuote.high != null ? quoteLevelClass(currentQuote.high, currentQuote.prev_close) : undefined}>
                    {currentQuote.high != null ? currentQuote.high.toFixed(2) : '--'}
                  </span>
                </Stat>
                <Stat label="最低">
                  <span className={currentQuote.low != null ? quoteLevelClass(currentQuote.low, currentQuote.prev_close) : undefined}>
                    {currentQuote.low != null ? currentQuote.low.toFixed(2) : '--'}
                  </span>
                </Stat>
                <Stat label="昨收">{currentQuote.prev_close != null ? currentQuote.prev_close.toFixed(2) : '--'}</Stat>
                <Stat label={`漲停 ${limitRuleLabel(currentQuote, '+')}`}>
                  <span className="text-bull">{currentQuote.limit_up != null ? currentQuote.limit_up.toFixed(2) : '--'}</span>
                </Stat>
                <Stat label={`跌停 ${limitRuleLabel(currentQuote, '-')}`}>
                  <span className="text-bear">{currentQuote.limit_down != null ? currentQuote.limit_down.toFixed(2) : '--'}</span>
                </Stat>
                <Stat label="成交量" title={boardLot ? BOARD_LOT_VOLUME_NOTE : undefined}>
                  {formatVolume(currentQuote.volume, volUnit)}
                </Stat>
                {currentQuote.amount != null && (
                  <Stat label="成交金額" title={boardLot ? BOARD_LOT_VOLUME_NOTE : `TWD ${currentQuote.amount.toLocaleString()}`}>
                    {formatAmount(currentQuote.amount)}
                  </Stat>
                )}
              </dl>

              <footer className="mt-auto flex flex-wrap items-center justify-between gap-2 pt-4">
                <span className={cn('text-2xs', currentQuote.source_meta?.is_stale ? 'text-warning' : 'text-muted')}>
                  {refreshNote}
                </span>
                <Button variant="soft" size="sm" onClick={() => onAddRuleForSymbol?.(currentQuote)}>
                  <Plus className="h-3.5 w-3.5" />
                  建立監控規則
                </Button>
              </footer>
            </section>

            <section className="rounded-card border border-border bg-surface p-4">
              <header className="mb-2 flex items-center justify-between px-1">
                <h2 className="text-sm font-semibold text-foreground">五檔</h2>
                <span className="font-mono text-2xs tabular-nums text-muted">
                  買 {formatVolume(currentQuote.bid_volume, volUnit)} / 賣 {formatVolume(currentQuote.ask_volume, volUnit)}
                </span>
              </header>
              <FiveLevelBook
                bids={currentQuote.bids}
                asks={currentQuote.asks}
                prevClose={currentQuote.prev_close}
                unit={volUnit}
              />
            </section>
          </div>
        ) : (
          <div className="rounded-card border border-border bg-surface px-5 py-4 text-sm text-muted">
            {quotesQuery.data ? '此標的暫無報價' : '尚未載入即時報價，請稍候或檢查後端服務'}
          </div>
        )}
        {children}
      </div>
    </div>
  )
}
