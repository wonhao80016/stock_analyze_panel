import { useMemo, useState, type ReactNode } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate } from 'react-router-dom'
import {
  AlertCircle,
  ArrowDown,
  ArrowUp,
  BarChart3,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Loader2,
  RadioTower,
  Scale,
  Star,
} from 'lucide-react'
import { api, type ScreenerResultItem, type TaiwanScreenerResponse } from '@/lib/api'
import { QK } from '@/lib/queryKeys'
import { VOLUME_PATTERN_DEFINITIONS } from '@/lib/signals'
import { dailyExchangesNote, missingChipExchangesNote, staleQuoteDate } from '@/lib/screenerDegraded'
import { loadLastCompareSymbols } from '@/lib/taiwanCompareSymbols'
import { addToCompareList } from '@/lib/compareList'
import { WatchlistAddMenu } from '@/components/WatchlistAddMenu'
import { Modal } from '@/components/Modal'
import { RuleEditor } from '@/components/monitor/RuleEditor'
import { useStockPreview } from '@/components/StockPreviewProvider'
import { Button } from '@/components/Button'
import { Card } from '@/components/Card'
import { MarketMark, symbolCode } from '@/components/stock-table/primitives'
import { cn } from '@/lib/cn'

function signedClass(value: number): string {
  return value > 0 ? 'text-bull' : value < 0 ? 'text-bear' : 'text-muted'
}

function ChangePct({ value }: { value?: number | null }) {
  if (value === null || value === undefined) return <>-</>
  const pct = value * 100
  return <span className={signedClass(pct)}>{`${pct > 0 ? '+' : ''}${pct.toFixed(2)}%`}</span>
}

function formatPrice(val?: number | null) {
  if (val === null || val === undefined) return '-'
  return val >= 1000 ? val.toFixed(0) : val.toFixed(2)
}

function formatVolumeLots(shares?: number | null) {
  if (shares === null || shares === undefined) return '-'
  return `${(shares / 1000).toLocaleString(undefined, { maximumFractionDigits: 0 })} 張`
}

function formatAmount(amt?: number | null) {
  if (amt === null || amt === undefined) return '-'
  if (amt >= 100_000_000) return `${(amt / 100_000_000).toFixed(2)} 億`
  return `${(amt / 10_000).toFixed(0)} 萬`
}

function SignedLots({ shares }: { shares?: number | null }) {
  if (shares === null || shares === undefined) return <span className="text-muted">—</span>
  const lots = Math.round(shares / 1000)
  const formatted = lots.toLocaleString(undefined)
  return <span className={signedClass(lots)}>{lots > 0 ? '+' : ''}{formatted} 張</span>
}

function PlainLots({ shares }: { shares?: number | null }) {
  if (shares === null || shares === undefined) return <span className="text-muted">—</span>
  return <span className="text-secondary">{Math.round(shares / 1000).toLocaleString(undefined)} 張</span>
}

function VolumePatterns({ ids }: { ids?: string[] }) {
  const matched = VOLUME_PATTERN_DEFINITIONS.filter(vp => ids?.includes(vp.id))
  if (matched.length === 0) return <span className="text-muted/60">—</span>
  return (
    <div className="flex gap-1">
      {matched.map(vp => (
        <span key={vp.id} title={vp.formula} className="rounded border border-border bg-elevated px-1.5 py-0.5 text-3xs text-secondary">
          {vp.name}
        </span>
      ))}
    </div>
  )
}

const ACTION_CLASS = 'inline-flex h-6 w-6 items-center justify-center rounded text-muted transition-colors hover:bg-elevated hover:text-foreground disabled:opacity-50'

interface Props {
  data: TaiwanScreenerResponse | undefined
  isLoading: boolean
  isError: boolean
  error: unknown
  isPlaceholderData: boolean
  sortBy: string
  sortOrder: 'asc' | 'desc'
  onSort: (col: string) => void
  page: number
  pageSize: number
  onPageChange: (page: number) => void
  notice?: ReactNode
}

export function ScreenerResultsTable({
  data, isLoading, isError, error, isPlaceholderData,
  sortBy, sortOrder, onSort, page, pageSize, onPageChange, notice,
}: Props) {
  const navigate = useNavigate()
  const qc = useQueryClient()
  const { openPreview } = useStockPreview()
  const [showMoreColumns, setShowMoreColumns] = useState(false)
  const [monitorSymbol, setMonitorSymbol] = useState<string | null>(null)

  const watchlist = useQuery({ queryKey: QK.watchlist, queryFn: api.watchlistList })
  const watchlistSymbols = useMemo(
    () => new Set((watchlist.data?.symbols ?? []).map(s => s.symbol)),
    [watchlist.data],
  )
  const toggleWatchlist = useMutation({
    mutationFn: ({ symbol, action, groupId }: { symbol: string; action: 'add' | 'remove'; groupId?: string | null }) =>
      action === 'remove' ? api.watchlistRemove(symbol) : api.watchlistAdd(symbol, '', groupId),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: QK.watchlist })
      qc.invalidateQueries({ queryKey: ['watchlist-enriched'] })
    },
  })
  const handleAddToCompare = (symbol: string) => {
    const merged = addToCompareList(loadLastCompareSymbols(), symbol)
    if (!merged) return
    navigate(`/stocks/compare?symbols=${encodeURIComponent(merged.join(','))}`)
  }

  const totalPages = data ? Math.ceil(data.total / data.page_size) : 1
  // Data columns plus the actions column (9+1 default, 18+1 expanded); must match the header.
  const colSpan = showMoreColumns ? 19 : 10

  const sortTh = (col: string, label: string, align: 'left' | 'right' = 'right') => (
    <th
      className={cn('cursor-pointer px-3 py-2 font-medium hover:text-foreground', align === 'right' && 'text-right')}
      onClick={() => onSort(col)}
      aria-sort={sortBy === col ? (sortOrder === 'asc' ? 'ascending' : 'descending') : undefined}
    >
      <div className={cn('flex items-center gap-1', align === 'right' && 'justify-end')}>
        {label}
        {sortBy === col && (sortOrder === 'asc' ? <ArrowUp className="h-3 w-3 text-accent" /> : <ArrowDown className="h-3 w-3 text-accent" />)}
      </div>
    </th>
  )

  const degradedNotes = [
    data?.degraded_sections?.includes('indicators') ? '技術指標更新中，暫以空值顯示' : null,
    data?.degraded_sections?.includes('volume_patterns') ? '量價型態尚未發佈' : null,
    data?.degraded_sections?.includes('price_limits') ? '當日缺少漲跌停參考價，「逼近漲停／跌停」暫無法判斷' : null,
    dailyExchangesNote(data?.degraded_sections),
    missingChipExchangesNote(data?.degraded_sections),
  ].filter((note): note is string => Boolean(note))

  return (
    <>
      <Card className="flex flex-1 flex-col overflow-hidden" bodyClassName="flex flex-1 flex-col p-0">
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-b border-border px-4 py-2 text-xs">
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <span className="text-secondary">
              符合 <span className="font-mono tabular-nums text-foreground">{data ? data.total : '—'}</span> 檔
            </span>
            {notice}
          </div>
          <button
            type="button"
            onClick={() => setShowMoreColumns(prev => !prev)}
            aria-expanded={showMoreColumns}
            aria-controls="screener-results-table"
            title="投信、自營商、融資券與技術指標"
            className="flex items-center gap-1 text-2xs text-muted transition-colors hover:text-foreground"
          >
            <ChevronDown className={cn('h-3 w-3 transition-transform', showMoreColumns && 'rotate-180')} />
            {showMoreColumns ? '收起欄位' : '更多欄位'}
          </button>
        </div>
        {(degradedNotes.length > 0 || isPlaceholderData) && (
          <div className="space-y-0.5 border-b border-border px-4 py-1.5 text-2xs">
            {degradedNotes.map(note => (
              <p key={note} role="status" className="text-warning">{note}</p>
            ))}
            {isPlaceholderData && (
              <p role="status" className="flex items-center gap-1.5 text-secondary">
                <Loader2 className="h-3 w-3 animate-spin" />
                更新中，以下為上一個條件的結果
              </p>
            )}
          </div>
        )}
        <div
          id="screener-results-table"
          aria-busy={isPlaceholderData}
          className={cn('overflow-x-auto transition-opacity', isPlaceholderData && 'opacity-50')}
        >
          <table className="w-full text-left text-xs text-secondary">
            <thead className="sticky top-0 border-b border-border bg-elevated text-2xs text-muted">
              <tr>
                {sortTh('symbol', '代碼', 'left')}
                <th className="px-3 py-2 font-medium">名稱</th>
                <th className="whitespace-nowrap px-3 py-2 font-medium">類型</th>
                {sortTh('close', '收盤價')}
                {sortTh('change_pct', '漲跌幅')}
                {sortTh('volume', '成交量 (張)')}
                <th className="px-3 py-2 font-medium">量價型態</th>
                {sortTh('amount', '成交金額')}
                {sortTh('foreign_net', '外資買賣超')}
                {showMoreColumns && (
                  <>
                    {sortTh('investment_trust_net', '投信買賣超')}
                    {sortTh('dealer_net', '自營商')}
                    {sortTh('margin_balance_change', '融資變化')}
                    {sortTh('short_balance', '融券餘額')}
                    {sortTh('short_margin_ratio', '券資比')}
                    <th className="px-3 py-2 text-right font-medium">漲跌停幅度</th>
                    <th className="px-3 py-2 text-right font-medium">MA5 / MA20</th>
                    {sortTh('rsi_14', 'RSI (14)')}
                    {sortTh('momentum_5d', '5日動量')}
                  </>
                )}
                <th className="px-3 py-2 text-center font-medium">操作</th>
              </tr>
            </thead>

            <tbody className="divide-y divide-border/60">
              {isLoading ? (
                <tr>
                  <td colSpan={colSpan} className="py-12 text-center text-muted">
                    <div className="flex items-center justify-center gap-2">
                      <div className="h-4 w-4 animate-spin rounded-full border-2 border-muted border-t-transparent" />
                      <span>正在掃描台股市場…</span>
                    </div>
                  </td>
                </tr>
              ) : isError ? (
                <tr>
                  <td colSpan={colSpan} className="py-12 text-center text-danger">
                    <AlertCircle className="mx-auto mb-2 h-5 w-5" />
                    <span>選股執行失敗：{String(error)}</span>
                  </td>
                </tr>
              ) : !data || data.items.length === 0 ? (
                <tr>
                  <td colSpan={colSpan} className="py-12 text-center text-muted">
                    <span>{isPlaceholderData ? '正在依新條件掃描…' : '沒有符合當前條件的台股標的'}</span>
                  </td>
                </tr>
              ) : (
                data.items.map((item: ScreenerResultItem) => {
                  const staleDate = staleQuoteDate(item.quote_date, data.data_dates.daily_as_of)
                  return (
                    <tr key={item.symbol} className="transition-colors hover:bg-elevated/60">
                      <td className="px-3 py-2 font-mono tabular-nums">
                        <button
                          type="button"
                          onClick={() => openPreview(item.symbol, item.name)}
                          title={item.symbol}
                          className="text-foreground transition-colors hover:text-accent hover:underline"
                        >
                          {symbolCode(item.symbol)}
                        </button>
                        <MarketMark symbol={item.symbol} className="ml-1 font-sans" />
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 font-medium text-foreground">{item.name}</td>
                      <td className="whitespace-nowrap px-3 py-2 text-2xs text-muted">
                        {item.instrument_type === 'etf' ? 'ETF' : '股票'}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 text-right font-mono tabular-nums text-foreground">
                        {formatPrice(item.close)}
                        {staleDate && (
                          <span className="block text-3xs text-warning" title="此列為較早交易日的日線">{staleDate}</span>
                        )}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 text-right font-mono tabular-nums">
                        <ChangePct value={item.change_pct} />
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 text-right font-mono tabular-nums">{formatVolumeLots(item.volume)}</td>
                      <td className="whitespace-nowrap px-3 py-2"><VolumePatterns ids={item.volume_patterns} /></td>
                      <td className="whitespace-nowrap px-3 py-2 text-right font-mono tabular-nums text-muted">{formatAmount(item.amount)}</td>
                      <td className="whitespace-nowrap px-3 py-2 text-right font-mono tabular-nums"><SignedLots shares={item.foreign_net} /></td>

                      {showMoreColumns && (
                        <>
                          <td className="whitespace-nowrap px-3 py-2 text-right font-mono tabular-nums"><SignedLots shares={item.investment_trust_net} /></td>
                          <td className="whitespace-nowrap px-3 py-2 text-right font-mono tabular-nums"><SignedLots shares={item.dealer_net} /></td>
                          <td className="whitespace-nowrap px-3 py-2 text-right font-mono tabular-nums"><SignedLots shares={item.margin_balance_change} /></td>
                          <td className="whitespace-nowrap px-3 py-2 text-right font-mono tabular-nums"><PlainLots shares={item.short_balance} /></td>
                          <td className="whitespace-nowrap px-3 py-2 text-right font-mono tabular-nums">
                            {item.short_margin_ratio == null
                              ? <span className="text-muted">—</span>
                              : <span className="text-secondary">{item.short_margin_ratio.toFixed(2)}%</span>}
                          </td>
                          <td className="whitespace-nowrap px-3 py-2 text-right font-mono tabular-nums text-muted">
                            {item.is_no_limit ? <span className="text-3xs">無限制</span>
                              : item.price_limit_pct ? <>&plusmn;{(item.price_limit_pct * 100).toFixed(0)}%</>
                              : '-'}
                          </td>
                          <td className="whitespace-nowrap px-3 py-2 text-right font-mono tabular-nums text-muted">
                            <span>{item.ma5 ? item.ma5.toFixed(1) : '-'}</span>
                            <span className="mx-1 text-muted/60">/</span>
                            <span>{item.ma20 ? item.ma20.toFixed(1) : '-'}</span>
                          </td>
                          <td className="whitespace-nowrap px-3 py-2 text-right font-mono tabular-nums">
                            {item.rsi_14 != null ? (
                              <span className={item.rsi_14 >= 70 ? 'text-bull' : item.rsi_14 <= 30 ? 'text-bear' : ''}>
                                {item.rsi_14.toFixed(1)}
                              </span>
                            ) : '-'}
                          </td>
                          <td className="whitespace-nowrap px-3 py-2 text-right font-mono tabular-nums">
                            <ChangePct value={item.momentum_5d} />
                          </td>
                        </>
                      )}

                      <td className="whitespace-nowrap px-3 py-2 text-center">
                        <div className="inline-flex items-center gap-1">
                          {watchlistSymbols.has(item.symbol) ? (
                            <button
                              type="button"
                              onClick={() => toggleWatchlist.mutate({ symbol: item.symbol, action: 'remove' })}
                              disabled={toggleWatchlist.isPending}
                              title="移出自選"
                              aria-label={`將 ${item.symbol} 移出自選`}
                              className={cn(ACTION_CLASS, 'text-accent hover:text-accent')}
                            >
                              <Star className="h-3.5 w-3.5 fill-current" />
                            </button>
                          ) : (
                            <span className="inline-flex items-center">
                              <button
                                type="button"
                                onClick={() => toggleWatchlist.mutate({ symbol: item.symbol, action: 'add' })}
                                disabled={toggleWatchlist.isPending}
                                title="加入自選"
                                aria-label={`將 ${item.symbol} 加入自選`}
                                className={cn(ACTION_CLASS, 'hover:text-accent')}
                              >
                                <Star className="h-3.5 w-3.5" />
                              </button>
                              <WatchlistAddMenu
                                onSelect={groupId => toggleWatchlist.mutate({ symbol: item.symbol, action: 'add', groupId })}
                                disabled={toggleWatchlist.isPending}
                                title="選擇分組加入自選"
                                ariaLabel={`選擇分組將 ${item.symbol} 加入自選`}
                                triggerClassName="inline-flex items-center justify-center w-4 h-6 rounded text-muted hover:bg-elevated hover:text-accent transition-colors disabled:opacity-50"
                              >
                                <ChevronDown className="h-2.5 w-2.5" />
                              </WatchlistAddMenu>
                            </span>
                          )}
                          <button
                            type="button"
                            onClick={() => handleAddToCompare(item.symbol)}
                            title="加入比較"
                            aria-label={`將 ${item.symbol} 加入比較`}
                            className={ACTION_CLASS}
                          >
                            <Scale className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setMonitorSymbol(item.symbol)}
                            title="新增監控"
                            aria-label={`為 ${item.symbol} 新增監控`}
                            className={ACTION_CLASS}
                          >
                            <RadioTower className="h-3.5 w-3.5" />
                          </button>
                          <Link
                            to={`/backtest?${new URLSearchParams({
                              symbol: item.symbol,
                              asset_type: item.instrument_type === 'etf' ? 'etf' : 'stock',
                            })}`}
                            title="開啟回測"
                            aria-label={`使用 ${item.symbol} 回測`}
                            className={ACTION_CLASS}
                          >
                            <BarChart3 className="h-3.5 w-3.5" />
                          </Link>
                          <button
                            type="button"
                            onClick={() => openPreview(item.symbol, item.name)}
                            title="開啟個股視窗"
                            aria-label={`開啟 ${item.symbol} 個股視窗`}
                            className={ACTION_CLASS}
                          >
                            <ExternalLink className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  )
                })
              )}
            </tbody>
          </table>
        </div>

        {data && data.total > 0 && (
          <div className="flex items-center justify-between border-t border-border px-4 py-2 text-xs text-muted">
            <span className="font-mono tabular-nums">
              {(page - 1) * pageSize + 1}–{Math.min(page * pageSize, data.total)}
            </span>
            <div className="flex items-center gap-2">
              <Button
                variant="secondary"
                size="sm"
                onClick={() => onPageChange(Math.max(page - 1, 1))}
                disabled={page <= 1}
                aria-label="上一頁"
                className="w-7 px-0"
              >
                <ChevronLeft className="h-4 w-4" />
              </Button>
              <span className="px-1 font-mono tabular-nums">{page} / {totalPages}</span>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => onPageChange(Math.min(page + 1, totalPages))}
                disabled={page >= totalPages}
                aria-label="下一頁"
                className="w-7 px-0"
              >
                <ChevronRight className="h-4 w-4" />
              </Button>
            </div>
          </div>
        )}
      </Card>

      {monitorSymbol != null && (
        <Modal
          onClose={() => setMonitorSymbol(null)}
          ariaLabel="加入監控"
          panelClassName="w-[92vw] max-w-lg max-h-[90vh] overflow-y-auto"
        >
          <RuleEditor
            rule={null}
            simple
            preset={{ scope: 'symbols', symbols: [monitorSymbol], type: 'signal', logic: 'or' }}
            onClose={() => setMonitorSymbol(null)}
            onSaved={() => setMonitorSymbol(null)}
          />
        </Modal>
      )}
    </>
  )
}
