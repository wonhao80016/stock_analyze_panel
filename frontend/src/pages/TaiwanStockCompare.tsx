import { useEffect, useMemo, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useSafeBack } from '@/lib/useSafeBack'
import {
  ArrowLeft,
  Search,
  X,
  AlertTriangle,
  FileText,
  Loader2,
} from 'lucide-react'
import {
  api,
  type TaiwanSearchResult,
  type TaiwanComparisonAIStockResearchReport,
} from '@/lib/api'
import { cn } from '@/lib/cn'
import { fmtDate } from '@/lib/format'
import { formatVolume, useVolumeUnit } from '@/lib/volumeUnit'
import { useCompareSymbols, MAX_COMPARE_SYMBOLS, MIN_COMPARE_SYMBOLS } from '@/lib/useCompareSymbols'
import { Button } from '@/components/Button'
import { Card } from '@/components/Card'
import { MarketMark, symbolCode } from '@/components/stock-table/primitives'
import { DatePicker } from '@/components/DatePicker'
import { PageHeader } from '@/components/PageHeader'

/** 台股多標的客觀比較頁 (Phase 7G / 7H / 7I)。
 * URL 查詢參數 (?symbols=A,B&date=YYYY-MM-DD) 為選取狀態之唯一真實來源，
 * 重新整理或分享連結皆可還原。無 date 參數代表「最新模式」——採用本機最新已
 * 入庫資料日 (daily_as_of)，而非行事曆上的最新交易日 (兩者可能相差數日)。
 * 確定性比較資料自動載入；AI 客觀比較報告需使用者主動點擊觸發（絕不自動呼叫）。
 */
export function TaiwanStockCompare() {
  const [volumeUnit] = useVolumeUnit()
  // DAILY_USE_CORE_UX_FIXES (P1-2): Compare 可從自選股/台股選股/StockPreview/
  // 監控中心等多處進入, 不再固定寫死「返回即時監控」→ /monitor。優先用瀏覽器
  // 站內 history back(navigate(-1)); 直接輸入網址等沒有可信站內來源時, 回退到
  // 自選股(比較功能最常見的起點)。
  const goBack = useSafeBack('/watchlist')
  const { selected, addSymbol, removeSymbol, date: explicitDate, setDate } = useCompareSymbols()
  const [searchQuery, setSearchQuery] = useState('')
  const [isSearchOpen, setIsSearchOpen] = useState(false)

  const searchQueryResult = useQuery({
    queryKey: ['taiwanSearch', searchQuery],
    queryFn: () => api.taiwanSearch(searchQuery, 10),
    enabled: searchQuery.trim().length > 0,
    staleTime: 60_000,
  })

  const canAddMore = selected.length < MAX_COMPARE_SYMBOLS
  const canCompare = selected.length >= MIN_COMPARE_SYMBOLS

  const handleAddSymbol = (symbol: string) => {
    addSymbol(symbol)
    setSearchQuery('')
    setIsSearchOpen(false)
  }

  // 本機資料新鮮度狀態 (既有端點，複用 TaiwanScreener.tsx 相同 queryKey 以共享快取)。
  // 用於將「最新模式」解析為本機實際已入庫的最新資料日，而非行事曆最新交易日。
  const dataStatusQuery = useQuery({
    queryKey: ['taiwanDataStatus'],
    queryFn: () => api.taiwanDataStatus(),
    staleTime: 60_000,
  })

  // 有效比較日期解析（僅前端邏輯，後端語意完全不變）：
  // 1. URL 明確指定日期 → 直接採用該日期。
  // 2. 否則，若資料新鮮度已成功取得且 daily_as_of 存在 → 採用 daily_as_of
  //    （本機實際最新已入庫資料日，而非行事曆最新交易日，避免「開啟即一片 N/A」）。
  // 3. 否則（資料新鮮度載入中/失敗/daily_as_of 為 null）→ 不傳日期，優雅回退為
  //    後端既有的「無日期→resolve_target_latest_trading_date()」語意，不阻塞頁面。
  const effectiveDate = explicitDate ?? (dataStatusQuery.data?.daily_as_of || undefined)

  // 是否已經知道「有效日期該用什麼」——避免資料新鮮度尚在載入時，先用行事曆最新
  // 日觸發一次比較請求、稍後又因 daily_as_of 到位而重新請求，造成畫面閃爍。
  const effectiveDateResolved =
    explicitDate != null || dataStatusQuery.isSuccess || dataStatusQuery.isError

  // 確定性比較：symbols 有效且有效日期已解析時自動載入 (不涉及 AI，0 AI 成本)。
  // queryKey 納入 effectiveDate——僅變更日期也必定觸發重新請求。
  const comparisonQuery = useQuery({
    queryKey: ['taiwanStockCompare', selected, effectiveDate ?? null],
    queryFn: () => api.taiwanStockCompare(selected, effectiveDate),
    enabled: canCompare && effectiveDateResolved,
    staleTime: 60_000,
  })

  const data = comparisonQuery.data
  // AI 請求識別鍵之權威日期：務必使用確定性回應已解析出的 comparison_date，
  // 絕不再次自行猜測/解析「最新」，避免 AI 與畫面表格所依據的日期不一致。
  const resolvedComparisonDate = data?.comparison_date ?? null

  // AI 客觀比較：手動觸發狀態 (MANUAL ONLY, NEVER AUTO-TRIGGER — 同 TaiwanStockDetail.tsx 慣例)
  const [aiComparison, setAiComparison] = useState<TaiwanComparisonAIStockResearchReport | null>(null)
  const [isAiLoading, setIsAiLoading] = useState(false)
  const [aiError, setAiError] = useState<string | null>(null)

  // 過期 AI 回應防護 (延伸 Phase 7H 既有機制，未新增第二套非同步機制)：
  // 請求鍵 = 正規化標的清單 + 確定性回應之權威解析日期。任一者變更、回應抵達時
  // 鍵不相符，該回應一律捨棄，絕不套用於 UI。
  const activeAiRequestKey = useRef<string | null>(null)
  const selectedKey = selected.join(',')
  const aiRequestKey = `${selectedKey}|${resolvedComparisonDate ?? ''}`

  // 選取標的或（確定性回應解析出的）比較日期變更時：立即清除舊 AI 結果/錯誤/
  // 載入狀態，並讓任何仍在途的舊請求失效。換日絕不自動重新生成 AI。
  useEffect(() => {
    activeAiRequestKey.current = null
    setAiComparison(null)
    setAiError(null)
    setIsAiLoading(false)
  }, [aiRequestKey])

  const handleGenerateAiComparison = async () => {
    if (!resolvedComparisonDate) return // 確定性資料尚未就緒，不應能觸發
    const requestKey = aiRequestKey
    activeAiRequestKey.current = requestKey
    setIsAiLoading(true)
    setAiError(null)
    try {
      const res = await api.taiwanStockCompareAIResearch(selected, resolvedComparisonDate)
      if (activeAiRequestKey.current !== requestKey) return // 標的或日期已變更，捨棄過期回應
      if (res.status === 'success' && res.report) {
        setAiComparison(res.report)
      } else {
        setAiError(res.error_message || 'AI 客觀比較生成失敗')
      }
    } catch (e: any) {
      if (activeAiRequestKey.current !== requestKey) return // 標的或日期已變更，捨棄過期錯誤
      setAiError(e?.message || 'AI 服務調用失敗，請稍後重試')
    } finally {
      if (activeAiRequestKey.current === requestKey) setIsAiLoading(false)
    }
  }

  const comparisonErrorMessage =
    comparisonQuery.error instanceof Error ? comparisonQuery.error.message : '比較資料載入失敗，請重試'
  // A null figure means the source has no value; inapplicable fields are labelled where they occur.
  const NO_DATA = '無資料'
  const fmtPct = (v: number | null | undefined) => (v == null ? NO_DATA : `${(v * 100).toFixed(2)}%`)
  const fmtNum = (v: number | null | undefined, digits = 2) => (v == null ? NO_DATA : v.toFixed(digits))

  // 資料新鮮度提示文字（單行、非儀表板）：依 comparison_date 與 daily_as_of
  // 之關係，明確區分「最新」「歷史比較」「要求日期超出本機範圍」「非交易日」
  // 「新鮮度未知」五種狀態，絕不將較舊之歷史日期誤稱為「與最新資料一致」。
  const dailyAsOf = dataStatusQuery.data?.daily_as_of || null
  const freshnessCaption = useMemo(() => {
    if (!data) return null
    const comparisonDate = data.comparison_date
    const allClosesNull = data.instruments.every(i => i.context.price_context.close == null)

    if (allClosesNull && dailyAsOf && comparisonDate <= dailyAsOf) {
      return { tone: 'neutral' as const, text: `${comparisonDate} 查無交易資料（可能為非交易日）` }
    }
    if (!dailyAsOf) {
      return { tone: 'neutral' as const, text: `比較基準日：${comparisonDate}` }
    }
    if (comparisonDate === dailyAsOf) {
      return { tone: 'neutral' as const, text: `最新資料：${comparisonDate}` }
    }
    if (comparisonDate < dailyAsOf) {
      return { tone: 'neutral' as const, text: `比較日期：${comparisonDate}｜最新本機資料：${dailyAsOf}` }
    }
    // comparisonDate > dailyAsOf — 要求日期超出本機已入庫範圍
    return {
      tone: 'amber' as const,
      text: `要求日期 ${comparisonDate} 超出本機資料範圍，最新本機資料至 ${dailyAsOf}`,
    }
  }, [data, dailyAsOf])

  return (
    <div className="w-full">
      <PageHeader
        title="多股比較"
        right={
          <Button variant="ghost" size="sm" onClick={goBack}>
            <ArrowLeft className="h-3.5 w-3.5" />
            返回
          </Button>
        }
      />

      <div className="space-y-4 px-6 py-4">
        <Card
          title={<span title="依本機資料計算，不經 AI">比較</span>}
          description={
            <span className="tabular-nums">
              {selected.length}/{MAX_COMPARE_SYMBOLS} 檔，至少 {MIN_COMPARE_SYMBOLS} 檔
            </span>
          }
          actions={canCompare && (
            <div className="flex items-center gap-2">
              <span className="text-2xs text-muted">比較日期</span>
              <DatePicker
                value={explicitDate || ''}
                onChange={v => setDate(v)}
                max={fmtDate(new Date())}
                placeholder="最新"
                align="right"
              />
              {explicitDate && (
                <Button
                  variant="ghost"
                  size="xs"
                  onClick={() => setDate(null)}
                  title="回到最新模式"
                  aria-label="回到最新模式"
                >
                  <X className="h-3 w-3" />
                </Button>
              )}
            </div>
          )}
          bodyClassName="space-y-4"
        >
          <div className="flex flex-wrap items-center gap-2">
            {selected.map(sym => (
              <span
                key={sym}
                title={sym}
                className="inline-flex h-7 items-center gap-1.5 rounded-btn border border-accent/40 bg-accent/10 px-2.5 font-mono text-xs font-medium text-accent"
              >
                {symbolCode(sym)}
                <MarketMark symbol={sym} className="font-sans" />
                <button
                  onClick={() => removeSymbol(sym)}
                  className="transition-colors hover:text-foreground cursor-pointer"
                  aria-label={`移除 ${sym}`}
                >
                  <X className="h-3 w-3" />
                </button>
              </span>
            ))}
            {canAddMore && (
              <div className="relative min-w-[200px] flex-1">
                <Search className="absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={e => {
                    setSearchQuery(e.target.value)
                    setIsSearchOpen(true)
                  }}
                  onFocus={() => setIsSearchOpen(true)}
                  placeholder="搜尋台股代號或名稱以加入比較..."
                  className="h-7 w-full rounded-input border border-border bg-base pl-8 pr-3 text-xs text-foreground placeholder:text-muted focus:border-accent focus:outline-none"
                />
                {isSearchOpen && searchQuery.trim() && (
                  <div className="absolute left-0 top-full z-50 mt-1 max-h-72 w-full overflow-y-auto rounded-card border border-border bg-elevated p-1 shadow-lg">
                    {searchQueryResult.isLoading && (
                      <div className="p-4 text-center text-xs text-muted">搜尋中...</div>
                    )}
                    {searchQueryResult.data?.results?.length === 0 && (
                      <div className="p-4 text-center text-xs text-muted">查無符合標的</div>
                    )}
                    {searchQueryResult.data?.results?.map((item: TaiwanSearchResult) => (
                      <button
                        key={item.symbol}
                        onClick={() => handleAddSymbol(item.symbol)}
                        disabled={selected.includes(item.symbol.toUpperCase())}
                        className="flex w-full items-center justify-between rounded-md p-2 text-left transition-colors hover:bg-surface cursor-pointer disabled:cursor-not-allowed disabled:opacity-40"
                      >
                        <div className="flex items-center gap-2">
                          <span title={item.symbol} className="font-mono text-xs font-medium text-accent">{symbolCode(item.symbol)}</span>
                          <span className="text-xs font-medium text-foreground">{item.name}</span>
                        </div>
                        <span className="text-3xs text-muted">{item.exchange === 'TPEX' ? '上櫃' : '上市'}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          {!canCompare && (
            <p className="py-8 text-center text-xs text-muted">
              {selected.length === 0 ? '尚未選擇標的，' : ''}至少選擇 {MIN_COMPARE_SYMBOLS} 檔標的以開始比較
            </p>
          )}

          {canCompare && comparisonQuery.isLoading && (
            <div className="py-8 text-center text-xs text-muted">載入比較資料中...</div>
          )}
          {canCompare && comparisonQuery.isError && (
            <div className="flex items-center gap-2 rounded-md border border-danger/30 bg-danger/5 p-3 text-xs text-danger">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              <span>{comparisonErrorMessage}</span>
            </div>
          )}

          {canCompare && data && (
            <>
              {data.unsupported_symbols.length > 0 && (
                <p className="rounded-md border border-warning/30 bg-warning/5 p-2 text-2xs text-warning">
                  無法解析之代碼：{data.unsupported_symbols.join(', ')}
                </p>
              )}
              <div className="-mx-5 overflow-x-auto px-5">
                <table className="w-full min-w-[600px] border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-border">
                      <th className="sticky left-0 min-w-[140px] bg-surface py-2 pr-3 text-left font-medium text-muted">
                        比較維度
                      </th>
                      {data.instruments.map(inst => (
                        <th key={inst.symbol} className="min-w-[140px] px-3 py-2 text-left font-medium text-foreground">
                          <div>{inst.context.identity.name}</div>
                          <div title={inst.symbol} className="flex items-center gap-1 font-mono text-3xs font-normal text-muted">
                            {symbolCode(inst.symbol)}
                            <MarketMark symbol={inst.symbol} className="font-sans" />
                          </div>
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/40">
                    <tr>
                      <td className="sticky left-0 bg-surface py-2 pr-3 text-muted">標的類型</td>
                      {data.instruments.map(inst => (
                        <td key={inst.symbol} className="px-3 py-2">
                          {inst.context.identity.instrument_type === 'etf' ? 'ETF' : '股票'}
                          {inst.context.etf_context.leverage_multiplier != null && (
                            <span className="ml-1 text-3xs text-muted">
                              (槓桿 {inst.context.etf_context.leverage_multiplier}x)
                            </span>
                          )}
                        </td>
                      ))}
                    </tr>
                    <tr>
                      <td className="sticky left-0 bg-surface py-2 pr-3 text-muted">收盤價</td>
                      {data.instruments.map(inst => (
                        <td key={inst.symbol} className="px-3 py-2 font-mono tabular-nums">
                          {fmtNum(inst.context.price_context.close)}
                        </td>
                      ))}
                    </tr>
                    <tr>
                      <td className="sticky left-0 bg-surface py-2 pr-3 text-muted">5 日報酬率</td>
                      {data.instruments.map(inst => (
                        <td key={inst.symbol} className="px-3 py-2 font-mono tabular-nums">
                          {fmtPct(inst.context.price_context.return_5d)}
                        </td>
                      ))}
                    </tr>
                    <tr>
                      <td className="sticky left-0 bg-surface py-2 pr-3 text-muted">20 日報酬率</td>
                      {data.instruments.map(inst => (
                        <td key={inst.symbol} className="px-3 py-2 font-mono tabular-nums">
                          {fmtPct(inst.context.price_context.return_20d)}
                        </td>
                      ))}
                    </tr>
                    <tr>
                      <td className="sticky left-0 bg-surface py-2 pr-3 text-muted">RSI(14)</td>
                      {data.instruments.map(inst => (
                        <td key={inst.symbol} className="px-3 py-2 font-mono tabular-nums">
                          {fmtNum(inst.context.technical_context.rsi14)}
                        </td>
                      ))}
                    </tr>
                    <tr>
                      <td className="sticky left-0 bg-surface py-2 pr-3 text-muted">外資買賣超 (1日)</td>
                      {data.instruments.map(inst => (
                        <td key={inst.symbol} className="px-3 py-2 font-mono tabular-nums">
                          {inst.context.institutional_context.foreign_net_1d == null
                            ? NO_DATA
                            : formatVolume(inst.context.institutional_context.foreign_net_1d, volumeUnit)}
                        </td>
                      ))}
                    </tr>
                    <tr>
                      <td className="sticky left-0 bg-surface py-2 pr-3 text-muted">本益比 (PE)</td>
                      {data.instruments.map(inst => (
                        <td key={inst.symbol} className="px-3 py-2 font-mono tabular-nums">
                          {inst.context.fundamentals_context.status === 'not_applicable'
                            ? 'ETF 不適用'
                            : fmtNum(inst.context.fundamentals_context.pe)}
                        </td>
                      ))}
                    </tr>
                    <tr>
                      <td className="sticky left-0 bg-surface py-2 pr-3 text-muted">異常訊號數</td>
                      {data.instruments.map(inst => (
                        <td key={inst.symbol} className="px-3 py-2 font-mono tabular-nums">
                          {inst.diagnostic_item == null ? '未評估' : inst.diagnostic_item.signal_count}
                        </td>
                      ))}
                    </tr>
                  </tbody>
                </table>
              </div>
              {freshnessCaption && (
                <p
                  className={cn(
                    'text-2xs tabular-nums',
                    freshnessCaption.tone === 'amber' ? 'text-warning' : 'text-muted',
                  )}
                >
                  {freshnessCaption.text}・所有標的共用同一交易日資料
                </p>
              )}
            </>
          )}
        </Card>

        {canCompare && data && (
          <Card
            title="AI 解讀"
            icon={FileText}
            description="只依上表資料，不排序、不給建議"
            actions={
              <Button variant="primary" size="sm" onClick={handleGenerateAiComparison} disabled={isAiLoading}>
                {isAiLoading ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    生成中
                  </>
                ) : (
                  aiComparison ? '重新生成' : '生成 AI 解讀'
                )}
              </Button>
            }
            bodyClassName="space-y-4"
          >
            {aiError && (
              <div className="flex items-center gap-2 rounded-md border border-danger/30 bg-danger/10 p-3 text-xs text-danger">
                <AlertTriangle className="h-4 w-4 shrink-0" />
                <span>{aiError}</span>
              </div>
            )}

            {!aiComparison && !isAiLoading && !aiError && (
              <p className="py-6 text-center text-xs text-muted">尚未生成 AI 解讀</p>
            )}

            {aiComparison && (
              <div className="space-y-4 text-xs">
                <section>
                  <h3 className="mb-1 text-xs font-medium text-foreground">比較摘要</h3>
                  <p className="leading-relaxed text-foreground">{aiComparison.comparison_overview}</p>
                </section>

                <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                {aiComparison.price_technical_comparison && (
                  <section>
                    <h3 className="mb-1 text-xs font-medium text-foreground">量價與技術位階比較</h3>
                    <p className="text-xs leading-relaxed text-secondary">{aiComparison.price_technical_comparison}</p>
                  </section>
                )}
                {aiComparison.institutional_comparison && (
                  <section>
                    <h3 className="mb-1 text-xs font-medium text-foreground">三大法人籌碼比較</h3>
                    <p className="text-xs leading-relaxed text-secondary">{aiComparison.institutional_comparison}</p>
                  </section>
                )}
                {aiComparison.margin_comparison && (
                  <section>
                    <h3 className="mb-1 text-xs font-medium text-foreground">融資融券比較</h3>
                    <p className="text-xs leading-relaxed text-secondary">{aiComparison.margin_comparison}</p>
                  </section>
                )}
                {aiComparison.fundamentals_comparison && (
                  <section>
                    <h3 className="mb-1 text-xs font-medium text-foreground">基本面 / ETF 屬性比較</h3>
                    <p className="text-xs leading-relaxed text-secondary">{aiComparison.fundamentals_comparison}</p>
                  </section>
                )}
                {aiComparison.abnormal_diagnostics_comparison && (
                  <section className="md:col-span-2">
                    <h3 className="mb-1 text-xs font-medium text-foreground">異常訊號比較</h3>
                    <p className="text-xs leading-relaxed text-secondary">{aiComparison.abnormal_diagnostics_comparison}</p>
                  </section>
                )}
                </div>

                {aiComparison.key_observations.length > 0 && (
                  <section>
                    <h3 className="mb-2 text-xs font-medium text-foreground">重點客觀比較觀察</h3>
                    <ul className="divide-y divide-border/60">
                      {aiComparison.key_observations.map((obs, idx) => (
                        <li key={idx} className="space-y-1 py-2">
                          <p className="leading-relaxed text-foreground">{obs.text}</p>
                          <div className="flex flex-wrap gap-1">
                            {obs.evidence_refs.map((ref, rIdx) => (
                              <span key={rIdx} className="rounded border border-border px-1.5 font-mono text-3xs text-secondary">
                                證據: {ref}
                              </span>
                            ))}
                          </div>
                        </li>
                      ))}
                    </ul>
                  </section>
                )}

                {aiComparison.risk_factors.length > 0 && (
                  <section>
                    <h3 className="mb-2 text-xs font-medium text-foreground">數據揭示之風險特徵</h3>
                    <ul className="divide-y divide-border/60">
                      {aiComparison.risk_factors.map((rsk, idx) => (
                        <li key={idx} className="space-y-1 py-2">
                          <p className="leading-relaxed text-foreground">{rsk.text}</p>
                          <div className="flex flex-wrap gap-1">
                            {rsk.evidence_refs.map((ref, rIdx) => (
                              <span key={rIdx} className="rounded border border-border px-1.5 font-mono text-3xs text-secondary">
                                依據: {ref}
                              </span>
                            ))}
                          </div>
                        </li>
                      ))}
                    </ul>
                  </section>
                )}

                {aiComparison.missing_information.length > 0 && (
                  <section className="text-2xs text-muted">
                    <h3 className="mb-1 text-xs font-medium text-foreground">系統數據覆蓋度說明</h3>
                    <ul className="list-inside list-disc space-y-0.5">
                      {aiComparison.missing_information.map((item, idx) => (
                        <li key={idx}>{item}</li>
                      ))}
                    </ul>
                  </section>
                )}

                <p className="border-t border-border pt-3 text-3xs text-muted">{aiComparison.disclaimer}</p>
              </div>
            )}
          </Card>
        )}
      </div>
    </div>
  )
}
