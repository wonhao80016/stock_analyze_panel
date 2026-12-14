import { useState, useEffect, useMemo } from 'react'
import { useNavigate } from 'react-router-dom'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { motion, AnimatePresence } from 'framer-motion'
import { X, RefreshCw, Clock, LineChart, Star, RadioTower, Maximize2, Minimize2, Scale, ChevronDown } from 'lucide-react'
import { api } from '@/lib/api'
import { boardTag } from '@/components/stock-table/primitives'
import { QK } from '@/lib/queryKeys'
import { cn } from '@/lib/cn'
import { cnSignal } from '@/lib/signals'
import { StockPanel } from '@/components/StockPanel'
import { WatchlistAddMenu } from '@/components/WatchlistAddMenu'
import { StockMultiDayIntradayChart } from '@/components/StockMultiDayIntradayChart'
import { DatePicker } from '@/components/DatePicker'
import { RuleEditor } from '@/components/monitor/RuleEditor'
import { PriceAlertDialog } from '@/components/stock-analysis/PriceAlertDialog'
import { buildMonitorPriceLines } from '@/lib/price-alerts'
import { useChartTheme } from '@/lib/theme'
import { usePreferences, useQuoteStatus } from '@/lib/useSharedQueries'
import { setFocusSymbol, clearFocusSymbol } from '@/lib/useQuoteStream'
import { useDialogBackdrop } from '@/lib/useDialogBackdrop'
import { storage } from '@/lib/storage'
import { loadLastCompareSymbols } from '@/lib/taiwanCompareSymbols'
import { addToCompareList } from '@/lib/compareList'
import { ExtensionSlot } from '@/extensions/ExtensionSlot'
import { TaiwanStockDetail } from '@/pages/TaiwanStockDetail'

interface Props {
  symbol: string | null
  name?: string
  onClose: () => void
  /** 觸發信息 (來自監控觸發記錄, 有值時在頂欄下方顯示) */
  triggerInfo?: {
    price?: number | null
    changePct?: number | null
    ts?: number
    signals?: string[]
    message?: string
  } | null
}

// ===== 板塊標識（與 Screener 列表一致）=====

// 預設快捷範圍（只保留半年和1年）
const PRESETS: { label: string; months: number }[] = [
  { label: '半年', months: 6 },
  { label: '1年', months: 12 },
]

type PreviewView = 'daily' | 'intraday'
type DateRange = { start: string; end: string }
// A preset is resolved against the Taipei date on each render, so a long-lived dialog does not freeze its range.
type RangeChoice = { months: number } | DateRange
const DEFAULT_RANGE: RangeChoice = { months: 6 }

function taipeiToday(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Taipei', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(new Date())
}

function presetRange(months: number): DateRange {
  const end = taipeiToday()
  const [year, month, day] = end.split('-').map(Number)
  return { start: new Date(Date.UTC(year, month - 1 - months, day)).toISOString().slice(0, 10), end }
}

interface PriceAlertDraft {
  id: number
  targetPrice: number
  currentPrice: number
}
const INTRADAY_DAY_OPTIONS = [1, 5, 10, 20] as const

function loadIntradayDays(): number {
  const saved = storage.stockPreviewIntradayDays.get(10)
  return INTRADAY_DAY_OPTIONS.includes(saved as typeof INTRADAY_DAY_OPTIONS[number])
    ? saved
    : 10
}

export function StockPreviewDialog({ symbol, name, onClose, triggerInfo }: Props) {
  const [view, setView] = useState<PreviewView>('daily')
  const [intradayDays, setIntradayDays] = useState(loadIntradayDays)
  const [rangeChoice, setRangeChoice] = useState<RangeChoice>(DEFAULT_RANGE)
  const dateRange = 'months' in rangeChoice ? presetRange(rangeChoice.months) : rangeChoice
  const [showMonitorEditor, setShowMonitorEditor] = useState(false)
  const [priceAlertDraft, setPriceAlertDraft] = useState<PriceAlertDraft | null>(null)
  const [maximized, setMaximized] = useState(false)
  const qc = useQueryClient()
  const navigate = useNavigate()
  const backdrop = useDialogBackdrop(onClose)

  // The compare page and the research workbench only accept Taiwan symbols.
  const isTaiwanSymbol = !!symbol && (symbol.endsWith('.TWSE') || symbol.endsWith('.TPEX'))

  const watchlist = useQuery({
    queryKey: QK.watchlist,
    queryFn: api.watchlistList,
    enabled: !!symbol,
  })
  const monitorRules = useQuery({
    queryKey: QK.monitorRules,
    queryFn: api.monitorRulesList,
    enabled: !!symbol,
  })
  const ct = useChartTheme()
  const monitorPriceLines = useMemo(
    () => symbol ? buildMonitorPriceLines(monitorRules.data?.rules ?? [], symbol, ct) : [],
    [monitorRules.data?.rules, symbol, ct],
  )
  const inWatchlist = (watchlist.data?.symbols ?? []).some((s: any) => s.symbol === symbol)

  const toggleWatchlist = useMutation({
    mutationFn: ({
      action,
      groupId,
    }: {
      action: 'add' | 'remove'
      groupId?: string | null
    }) => action === 'remove'
      ? api.watchlistRemove(symbol!)
      : api.watchlistAdd(symbol!, '', groupId),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: QK.watchlist })
      qc.invalidateQueries({ queryKey: ['watchlist-enriched'] })
    },
  })

  // ESC 關閉
  useEffect(() => {
    if (!symbol) return
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !priceAlertDraft) onClose()
    }
    document.addEventListener('keydown', handler)
    return () => document.removeEventListener('keydown', handler)
  }, [symbol, onClose, priceAlertDraft])

  useEffect(() => {
    if (symbol) {
      setView('daily')
      setRangeChoice(DEFAULT_RANGE)
    }
    setPriceAlertDraft(null)
  }, [symbol])

  // SSE quotes_updated refreshes only the focus symbol's daily K so its last candle follows the
  // live price; the registration is cleared on close or symbol change.
  useEffect(() => {
    if (!symbol) return
    setFocusSymbol(symbol)
    return () => clearFocusSymbol()
  }, [symbol])

  // 分時圖實時輪詢: 複用自選列表的「分時刷新開關 + 間隔」偏好。
  // 僅實時行情運行 且 用戶開啟分時刷新時才輪詢; 否則 undefined (定格)。
  const { data: prefs } = usePreferences()
  const { data: quoteStatus } = useQuoteStatus()
  const realtimeRunning = quoteStatus?.running ?? false
  const intradayRefreshOn = prefs?.minute_intraday_refresh ?? false
  const intradayRefetchMs = (intradayRefreshOn && realtimeRunning)
    ? (prefs?.minute_intraday_refresh_interval ?? 6) * 1000
    : undefined

  const handleRefresh = () => {
    if (!symbol) return
    if (view === 'daily') {
      qc.invalidateQueries({ queryKey: ['kline', symbol] })
    } else {
      qc.invalidateQueries({ queryKey: ['kline-minute-range', symbol] })
      qc.invalidateQueries({ queryKey: ['kline-minute', symbol!] })
    }
  }

  const selectIntradayDays = (days: number) => {
    setIntradayDays(days)
    storage.stockPreviewIntradayDays.set(days)
  }

  const openPriceAlert = (targetPrice: number, currentPrice: number) => {
    setPriceAlertDraft({ id: Date.now(), targetPrice, currentPrice })
  }

  return (
    <AnimatePresence>
      {symbol && (
        <div className="fixed inset-0 z-50 flex items-center justify-center">
          {/* 遮罩 */}
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.15 }}
            className="absolute inset-0 bg-black/60"
            {...backdrop}
          />

          {/* 彈窗主體 */}
          <motion.div
            initial={{ opacity: 0, scale: 0.95, y: 12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.97, y: 8 }}
            transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
            className={cn(
              'relative rounded-card border border-border bg-base shadow-2xl overflow-hidden flex flex-col transition-[width,height,max-width,max-height] duration-200 ease-smooth',
              maximized ? 'w-screen h-screen max-w-none max-h-none' : 'w-[92vw] max-w-[1100px] max-h-[95vh]',
            )}
          >
            {/* 頂欄 */}
            <div className="flex items-center justify-between gap-3 px-4 py-3 sm:px-5 shrink-0">
              <div className="flex min-w-0 items-center gap-2">
                {(() => {
                  const board = symbol ? boardTag(symbol) : null
                  return board ? (
                    <span className={`inline-flex items-center justify-center whitespace-nowrap px-1 h-[18px] rounded text-[9px] font-medium leading-none border ${board.color}`}>
                      {board.label}
                    </span>
                  ) : null
                })()}
                <span className="shrink-0 font-mono text-sm font-medium text-foreground">{symbol}</span>
                {name && <span className="truncate text-xs text-muted">{name}</span>}
              </div>

              <div className="flex shrink-0 items-center gap-1">
                {/* 區間選擇 — 隨視圖切換 */}
                {view === 'daily' ? (
                  <div className="flex items-center gap-1">
                    {PRESETS.map(p => {
                      const isActive = 'months' in rangeChoice && rangeChoice.months === p.months
                      return (
                        <button
                          key={p.label}
                          onClick={() => setRangeChoice({ months: p.months })}
                          className={`h-6 px-1.5 rounded text-[11px] transition-colors cursor-pointer
                            ${isActive
                              ? 'bg-accent/20 text-accent font-medium border border-accent/30'
                              : 'text-muted hover:text-foreground hover:bg-elevated border border-transparent'
                            }`}
                        >
                          {p.label}
                        </button>
                      )
                    })}
                    <DatePicker
                      value={dateRange.start}
                      onChange={(v) => setRangeChoice({ ...dateRange, start: v })}
                      max={dateRange.end}
                    />
                    <span className="text-muted/40 text-[10px]">~</span>
                    <DatePicker
                      value={dateRange.end}
                      onChange={(v) => setRangeChoice({ ...dateRange, end: v })}
                      min={dateRange.start}
                    />
                  </div>
                ) : (
                  <div className="flex items-center gap-1">
                    <div className="inline-flex shrink-0 items-center rounded border border-border bg-elevated p-0.5" aria-label="分時週期">
                      {INTRADAY_DAY_OPTIONS.map(days => (
                        <button
                          key={days}
                          type="button"
                          aria-pressed={intradayDays === days}
                          onClick={() => selectIntradayDays(days)}
                          className={`h-5 rounded px-1.5 font-mono text-[10px] transition-colors ${
                            intradayDays === days
                              ? 'bg-accent/20 text-accent'
                              : 'text-muted hover:text-secondary'
                          }`}
                        >
                          {days}日
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                <span className="mx-0.5 h-4 w-px shrink-0 bg-border" />

                {/* 日K / 分時 切換 */}
                <div role="tablist" aria-label="圖表視圖" className="inline-flex shrink-0 items-center rounded border border-border bg-elevated p-0.5">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={view === 'daily'}
                    onClick={() => setView('daily')}
                    className={`inline-flex h-6 items-center gap-1 rounded px-2 text-[11px] transition-colors ${
                      view === 'daily' ? 'bg-surface text-foreground shadow-sm' : 'text-muted hover:text-secondary'
                    }`}
                  >
                    <LineChart className="h-3 w-3" />
                    日 K
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={view === 'intraday'}
                    onClick={() => setView('intraday')}
                    className={`inline-flex h-6 items-center gap-1 rounded px-2 text-[11px] transition-colors ${
                      view === 'intraday' ? 'bg-surface text-foreground shadow-sm' : 'text-muted hover:text-secondary'
                    }`}
                  >
                    <Clock className="h-3 w-3" />
                    分時
                  </button>
                </div>

                <span className="mx-0.5 h-4 w-px shrink-0 bg-border" />

                {/* 自選 — Phase 8C-A fix: ⭐ 主按鈕 1 click 直接加入未分組(canonical
                    group_id=null, 與既有「未分組」選項相同 backend 語意), 選特定分組
                    改為旁邊小 chevron 觸發既有 WatchlistAddMenu, quick-add 不再彈選單。 */}
                {inWatchlist ? (
                  <button
                    type="button"
                    onClick={() => toggleWatchlist.mutate({ action: 'remove' })}
                    disabled={toggleWatchlist.isPending}
                    className="rounded-btn p-1.5 text-accent transition-colors cursor-pointer hover:bg-elevated disabled:opacity-50"
                    title="移出自選"
                    aria-label={`將 ${symbol} 移出自選`}
                  >
                    <Star className="h-4 w-4" />
                  </button>
                ) : (
                  <div className="flex items-center">
                    <button
                      type="button"
                      onClick={() => toggleWatchlist.mutate({ action: 'add' })}
                      disabled={toggleWatchlist.isPending}
                      className="rounded-btn p-1.5 text-muted transition-colors cursor-pointer hover:bg-elevated hover:text-foreground disabled:opacity-50"
                      title="加入自選"
                      aria-label={`將 ${symbol} 加入自選`}
                    >
                      <Star className="h-4 w-4" />
                    </button>
                    <WatchlistAddMenu
                      onSelect={groupId => toggleWatchlist.mutate({ action: 'add', groupId })}
                      disabled={toggleWatchlist.isPending}
                      triggerClassName="rounded-btn p-0.5 text-muted transition-colors cursor-pointer hover:bg-elevated hover:text-foreground disabled:opacity-50"
                      title="選擇分組加入自選"
                      ariaLabel={`選擇分組將 ${symbol} 加入自選`}
                    >
                      <ChevronDown className="h-3 w-3" />
                    </WatchlistAddMenu>
                  </div>
                )}
                {/* 加監控 */}
                <button
                  onClick={() => setShowMonitorEditor(true)}
                  className="p-1.5 rounded-btn text-secondary hover:bg-elevated hover:text-foreground transition-colors cursor-pointer"
                  title="加監控"
                >
                  <RadioTower className="h-4 w-4" />
                </button>

                {/* 加入比較 (Phase 8C-A, 僅台股標的) */}
                {isTaiwanSymbol && (
                  <button
                    onClick={() => {
                      const merged = addToCompareList(loadLastCompareSymbols(), symbol!)
                      if (merged) navigate(`/stocks/compare?symbols=${encodeURIComponent(merged.join(','))}`)
                    }}
                    className="p-1.5 rounded-btn text-secondary hover:bg-elevated hover:text-foreground transition-colors cursor-pointer"
                    title="加入多標的比較"
                    aria-label={`將 ${symbol} 加入比較`}
                  >
                    <Scale className="h-4 w-4" />
                  </button>
                )}

                {/* 刷新 */}
                <button
                  onClick={handleRefresh}
                  className="p-1.5 rounded-btn text-secondary hover:text-foreground hover:bg-elevated transition-colors"
                  title="重新整理"
                >
                  <RefreshCw className="h-4 w-4" />
                </button>

                {/* 放大 / 縮小 */}
                <button
                  onClick={() => setMaximized(v => !v)}
                  className="p-1.5 rounded-btn text-secondary hover:text-foreground hover:bg-elevated transition-colors"
                  title={maximized ? '縮小' : '放大'}
                >
                  {maximized ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
                </button>

                <button
                  onClick={onClose}
                  className="shrink-0 rounded-btn p-1.5 text-secondary transition-colors hover:bg-elevated hover:text-foreground"
                  aria-label="關閉個股詳細資料"
                  title="關閉"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            {/* 觸發信息條 (來自監控觸發記錄) */}
            {triggerInfo && (
              <div className="flex items-center gap-4 border-b border-border bg-elevated/60 px-5 py-2 shrink-0">
                {/* 左: 觸發標記 + 時間 */}
                <div className="flex items-center gap-2 shrink-0">
                  <span className="text-[10px] font-semibold text-accent">觸發</span>
                  {triggerInfo.ts && (
                    <span className="text-[11px] text-secondary font-mono">
                      {new Date(triggerInfo.ts).toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })}
                    </span>
                  )}
                </div>

                {/* 中: 價格 + 漲跌幅 */}
                <div className="flex items-center gap-2 shrink-0">
                  {triggerInfo.price != null && (
                    <span className="text-[11px] font-mono text-foreground/80">{triggerInfo.price.toFixed(2)}</span>
                  )}
                  {triggerInfo.changePct != null && (
                    <span className={`text-[11px] font-mono font-medium ${triggerInfo.changePct >= 0 ? 'text-bull' : 'text-bear'}`}>
                      {triggerInfo.changePct >= 0 ? '+' : ''}{(triggerInfo.changePct * 100).toFixed(2)}%
                    </span>
                  )}
                </div>

                {/* 右: 消息 + 訊號標籤 */}
                <div className="flex items-center gap-2 flex-wrap min-w-0">
                  {triggerInfo.message && (
                    <span className="text-[11px] text-foreground/70 truncate">{triggerInfo.message}</span>
                  )}
                  {triggerInfo.signals && triggerInfo.signals.length > 0 && (
                    <div className="flex items-center gap-1 flex-wrap">
                      {triggerInfo.signals.map((s, j) => (
                        <span key={j} className="rounded bg-accent/10 px-1.5 py-0.5 text-[9px] text-accent/80">{cnSignal(s)}</span>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* 圖表內容 */}
            <div className="flex-1 overflow-auto p-4">
              {view === 'daily' ? (
                <>
                <StockPanel
                  symbol={symbol}
                  height={420}
                  showIntraday
                  dateRange={dateRange}
                  priceLines={monitorPriceLines}
                  onPriceDoubleClick={openPriceAlert}
                  refetchIntervalMs={dateRange.end === taipeiToday() ? intradayRefetchMs : undefined}
                />
                {/* Research workbench below the chart; it brings its own data queries. */}
                {isTaiwanSymbol && symbol && (
                  <div className="mt-4 border-t border-border pt-2">
                    <TaiwanStockDetail
                      embeddedSymbol={symbol}
                      onCreateRule={() => setShowMonitorEditor(true)}
                    />
                  </div>
                )}
                </>
              ) : (
                <>
                <StockPanel
                  symbol={symbol}
                  dateRange={dateRange}
                  infoBarOnly
                />
                <StockMultiDayIntradayChart
                  symbol={symbol}
                  days={intradayDays}
                  height={480}
                  refetchIntervalMs={intradayRefetchMs}
                  priceLines={monitorPriceLines}
                  onPriceDoubleClick={openPriceAlert}
                />
                </>
              )}
            </div>

            {/* 擴展插槽: 對話框底部二開區 (無註冊時不渲染) */}
            <div className="shrink-0">
              <ExtensionSlot
                name="stock-preview.footer"
                context={{ symbol, name: name ?? null, view }}
              />
            </div>

            {/* 加監控編輯器彈層 */}
            <AnimatePresence>
              {showMonitorEditor && symbol && (
                <motion.div
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  className="absolute inset-0 z-20 flex items-start justify-center overflow-auto bg-black/40 p-4"
                  onClick={() => setShowMonitorEditor(false)}
                >
                  <div className="mt-8 w-full max-w-2xl" onClick={e => e.stopPropagation()}>
                    <RuleEditor
                      rule={null}
                      simple
                      preset={{
                        scope: 'symbols',
                        symbols: [symbol],
                        type: 'signal',
                        logic: 'or',
                      }}
                      onClose={() => setShowMonitorEditor(false)}
                      onSaved={() => setShowMonitorEditor(false)}
                    />
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </motion.div>
        </div>
      )}
      {symbol && priceAlertDraft && (
        <PriceAlertDialog
          key={`${symbol}-${priceAlertDraft.id}`}
          symbol={symbol}
          name={name ?? ''}
          initialTarget={priceAlertDraft.targetPrice}
          initialCurrentPrice={priceAlertDraft.currentPrice}
          onClose={() => setPriceAlertDraft(null)}
        />
      )}
    </AnimatePresence>
  )
}
