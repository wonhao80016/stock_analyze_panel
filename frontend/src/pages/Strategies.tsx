import { useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { BarChart3, ChevronDown, Info, Loader2 } from 'lucide-react'
import { api, type StrategyDetail } from '@/lib/api'
import { QK } from '@/lib/queryKeys'
import { usePickPerformanceSummary } from '@/lib/useSharedQueries'
import { StrategyRule, strategyRuleText } from '@/components/StrategyRule'
import { StockPreviewDialog } from '@/components/StockPreviewDialog'
import { StrategyPickPerformance } from '@/components/StrategyPickPerformance'
import { StrategyZeroFunnel } from '@/components/StrategyZeroFunnel'
import { MarketFilterNote, PickGradeBadge } from '@/components/PickGrade'
import { cn } from '@/lib/cn'
import { bullOnlyPicked, notRecommendedIds, tallyConsensus } from '@/lib/strategyConsensus'
import { Button } from '@/components/Button'
import { Card } from '@/components/Card'
import { MarketMark, symbolCode } from '@/components/stock-table/primitives'
import { PageHeader } from '@/components/PageHeader'
import { ConsensusMatrix } from '@/components/ConsensusMatrix'
import {
  LIST_ROW_GRID,
  StrategyListHeader,
  StrategyListLegend,
  StrategyListStats,
  type ListStatsState,
} from '@/components/StrategyListStats'

const TABS = [
  { key: 'list', label: '策略清單' },
  { key: 'performance', label: '事後統計' },
] as const

type TabKey = (typeof TABS)[number]['key']

const CONSENSUS_VIEWS = [
  { key: 'list', label: '清單' },
  { key: 'matrix', label: '矩陣' },
] as const

type ConsensusView = (typeof CONSENSUS_VIEWS)[number]['key']

function n(v: number | null | undefined) {
  return typeof v === 'number' && Number.isFinite(v) ? v : null
}

function fmtPrice(v: number | null | undefined) {
  const x = n(v)
  return x == null ? '—' : x.toFixed(2)
}

function fmtPct(v: number | null | undefined) {
  const x = n(v)
  if (x == null) return '—'
  return `${x >= 0 ? '+' : ''}${(x * 100).toFixed(2)}%`
}

function pctClass(v: number | null | undefined) {
  const x = n(v)
  if (x == null) return 'text-muted'
  return x > 0 ? 'text-bull' : x < 0 ? 'text-bear' : 'text-secondary'
}

type RunState = 'hits' | 'empty' | 'failed' | 'unrun'
type Filter = 'all' | RunState

const FILTERS: { key: Filter; label: string }[] = [
  { key: 'all', label: '全部' },
  { key: 'hits', label: '今日有選股' },
  { key: 'empty', label: '今日零命中' },
  { key: 'failed', label: '計算失敗' },
  { key: 'unrun', label: '未執行' },
]

function runState(row: { ran: boolean; failure: string | null; total: number }): RunState {
  if (row.failure != null) return 'failed'
  if (!row.ran) return 'unrun'
  return row.total > 0 ? 'hits' : 'empty'
}

const MIN_HITS_OPTIONS = [2, 3, 4, 5] as const

const RESONANCE_HELP = '數字是這檔股票出現在幾支策略的選股清單中，不等於它符合幾支策略的條件'

function NotRecommendedMark() {
  return <span className="ml-1 text-warning">不建議</span>
}

/** The cap a run actually applied: a saved display_limit overrides the module's. */
function effectiveLimit(detail: StrategyDetail): number | null {
  const value = detail.display_limit ?? detail.limit
  return typeof value === 'number' && value > 0 ? value : null
}

export function Strategies() {
  const [searchParams, setSearchParams] = useSearchParams()
  const tabParam = searchParams.get('tab') as TabKey | null
  const activeTab = TABS.find(t => t.key === tabParam) ?? TABS[0]
  const isList = activeTab.key === 'list'
  const consensusView: ConsensusView = searchParams.get('consensus') === 'matrix' ? 'matrix' : 'list'
  const setConsensusView = (view: ConsensusView) => setSearchParams(prev => {
    const next = new URLSearchParams(prev)
    if (view === 'matrix') next.set('consensus', view)
    else next.delete('consensus')
    return next
  }, { replace: true })
  const [expanded, setExpanded] = useState<string | null>(null)
  const [minHits, setMinHits] = useState<number>(2)
  // Strategies a stock must ALL be picked by. Empty means no constraint, so a
  // strategy added later never silently narrows what was already on screen.
  const [required, setRequired] = useState<Set<string>>(new Set())
  const [includeNotRecommended, setIncludeNotRecommended] = useState(false)
  const [preview, setPreview] = useState<{ symbol: string; name?: string } | null>(null)
  const [filter, setFilter] = useState<Filter>('all')
  const [showNotRecommended, setShowNotRecommended] = useState(false)

  const strategies = useQuery({
    queryKey: QK.screenerStrategies('stock'),
    queryFn: () => api.screenerStrategies('stock'),
    staleTime: 300_000,
  })
  const cached = useQuery({
    queryKey: QK.screenerCached(),
    queryFn: () => api.screenerCached(),
    staleTime: 60_000,
  })

  const pickPerformance = usePickPerformanceSummary(isList)
  const statsState: ListStatsState = pickPerformance.data ? 'ready' : pickPerformance.isError ? 'error' : 'loading'
  const currentStats = useMemo(
    () => new Map((pickPerformance.data?.strategies ?? []).map(s => [s.strategy_id, s])),
    [pickPerformance.data],
  )
  const legacyStats = useMemo(
    () => new Map((pickPerformance.data?.legacy_strategies ?? []).map(s => [s.strategy_id, s])),
    [pickPerformance.data],
  )
  const pickCounts = pickPerformance.data?.pick_counts

  const results = cached.data?.results ?? {}
  const failures = cached.data?.failures
  // Without the cache every strategy would look unrun, so run states wait for it.
  const resultsKnown = cached.data != null

  const rows = useMemo(() => {
    const presets = (strategies.data?.presets ?? []) as StrategyDetail[]
    return presets
      .map(detail => {
        const result = results[detail.id]
        return {
          detail,
          // A strategy absent from the cache did not run at all, which is not the
          // same as running and finding nothing; the card only ever showed hits,
          // so both cases were invisible.
          ran: result != null,
          failure: failures?.[detail.id]?.error ?? null,
          total: result?.total ?? 0,
          picks: (result?.rows ?? []) as any[],
        }
      })
      .sort((a, b) => Number(b.ran) - Number(a.ran) || b.total - a.total)
  }, [strategies.data, results, failures])

  // A stock several strategies agree on is the thing a per-strategy list cannot
  // show: each list holds it once, and nothing says the others hold it too.
  const nameById = useMemo(
    () => new Map(((strategies.data?.presets ?? []) as StrategyDetail[]).map(s => [s.id, s.name || s.id])),
    [strategies.data],
  )

  /** Strategies that picked something, so the chips never offer an empty one. */
  const detailById = useMemo(
    () => new Map(((strategies.data?.presets ?? []) as StrategyDetail[]).map(s => [s.id, s])),
    [strategies.data],
  )

  // Votes wait for the strategy list: without it the not-recommended strategies cannot be excluded.
  const tallyReady = strategies.data != null
  const notRecommended = useMemo(
    () => notRecommendedIds((strategies.data?.presets ?? []) as StrategyDetail[]),
    [strategies.data],
  )
  const excluded = useMemo(
    () => (includeNotRecommended ? new Set<string>() : notRecommended),
    [includeNotRecommended, notRecommended],
  )

  const pickedIds = useMemo(
    () => Object.entries(results)
      .filter(([, r]) => ((r as any)?.rows?.length ?? 0) > 0)
      .map(([sid]) => sid)
      .sort((a, b) => (nameById.get(a) ?? a).localeCompare(nameById.get(b) ?? b, 'zh-Hant')),
    [results, nameById],
  )
  const contributors = pickedIds.filter(sid => !excluded.has(sid))
  const excludedCount = pickedIds.length - contributors.length
  const pinnedCount = [...required].filter(sid => !excluded.has(sid)).length

  const resonance = useMemo(() => {
    const pinned = [...required].filter(sid => !excluded.has(sid))
    return tallyConsensus(results, excluded)
      // Every pinned strategy must have picked it, so pinning narrows towards the
      // intersection; with nothing pinned this is the plain multi-hit list.
      .filter(h => pinned.every(sid => h.strategyIds.includes(sid)))
      .filter(h => h.strategyIds.length >= 2)
  }, [results, excluded, required])

  const resonanceShown = resonance.filter(h => h.strategyIds.length >= minHits)

  // A strategy at its cap published its top N by score, not everything that
  // matched, so a stock it ranked below the cut is missing from the tally below.
  const cappedNames = rows
    .filter(r => r.ran && !excluded.has(r.detail.id)
      && effectiveLimit(r.detail) != null && r.total === effectiveLimit(r.detail))
    .map(r => r.detail.name)

  const shown = rows.filter(r => filter === 'all' || runState(r) === filter)
  const shownRecommended = shown.filter(r => !r.detail.not_recommended)
  const shownNotRecommended = shown.filter(r => r.detail.not_recommended)

  const counts: Record<Filter, number> = { all: rows.length, hits: 0, empty: 0, failed: 0, unrun: 0 }
  for (const r of rows) counts[runState(r)] += 1

  function renderRow({ detail, ran, failure, total, picks }: (typeof rows)[number]) {
    const open = expanded === detail.id
    const capped = ran && total > 0 && total === effectiveLimit(detail)
    const tooltipId = `strategy-track-record-${detail.id}`
    return (
      <li key={detail.id}>
        <button
          type="button"
          onClick={() => setExpanded(open ? null : detail.id)}
          aria-expanded={open}
          aria-label={`${detail.name} 的細節`}
          aria-describedby={tooltipId}
          className={cn(
            LIST_ROW_GRID,
            'group/row relative w-full cursor-pointer items-center gap-x-3 gap-y-1.5 px-4 py-2 text-left transition-colors hover:bg-elevated/60 xl:min-h-10 xl:py-1.5',
          )}
        >
          <span className="flex min-w-0 items-center gap-3">
            <span title={`${detail.name}（${detail.id}）`} className="min-w-0 truncate text-sm text-foreground">{detail.name}</span>
            {detail.not_recommended && (
              <span
                title={detail.not_recommended.reason}
                className="shrink-0 rounded border border-border px-1 text-3xs text-muted"
              >
                不建議
              </span>
            )}
          </span>
          <span className="flex shrink-0 items-center justify-end gap-2 text-xs tabular-nums">
            {capped && <span className="text-2xs text-warning">已達上限</span>}
            {failure != null ? (
              <span title={failure} className="text-danger">計算失敗</span>
            ) : !ran ? (
              <span className="text-warning">未執行</span>
            ) : total > 0 ? (
              <span className="text-foreground">{total} 檔</span>
            ) : (
              <span className="text-muted">0 檔</span>
            )}
          </span>
          <StrategyListStats
            tooltipId={tooltipId}
            source={{
              state: statsState,
              stats: currentStats.get(detail.id),
              legacy: legacyStats.get(detail.id),
              series: pickCounts?.strategies[detail.id],
              dates: pickCounts?.dates ?? [],
            }}
          />
          <ChevronDown
            className={cn('h-3.5 w-3.5 text-muted transition-transform', open && 'rotate-180')}
            strokeWidth={1.75}
          />
        </button>

        {open && (
          <div className="space-y-2 px-4 pb-4">
            {failure != null ? (
              <p className="break-words rounded-md border border-danger/30 bg-danger/5 px-2 py-1 text-2xs leading-5 text-danger">
                此策略本次計算失敗：{failure}
              </p>
            ) : !ran && (
              <p className="rounded-md border border-warning/30 bg-warning/5 px-2 py-1 text-2xs leading-5 text-warning">
                這支策略本輪沒有執行，通常是它需要的欄位在台股沒有資料
                （例如換手率需要流通股數，台灣官方不公布），詳情記在後端日誌
              </p>
            )}
            <div className="flex justify-end">
              <Link
                to={`/backtest?${new URLSearchParams({ strategy_id: detail.id })}`}
                className="inline-flex h-7 items-center gap-1.5 rounded-btn border border-border bg-elevated px-2.5 text-xs font-medium text-secondary transition-colors hover:text-accent"
              >
                <BarChart3 className="h-3.5 w-3.5" />
                回測此策略
              </Link>
            </div>
            <StrategyRule detail={detail} />
            {ran && total > 0 && (
              <ul className="max-h-80 divide-y divide-border/60 overflow-y-auto">
                {picks.map(r => (
                  <li key={r.symbol}>
                    <button
                      type="button"
                      onClick={() => setPreview({ symbol: r.symbol, name: r.name ?? undefined })}
                      aria-label={`查看 ${r.name || symbolCode(r.symbol)} 走勢`}
                      className="flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left transition-colors hover:bg-elevated"
                    >
                      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
                        <span className="truncate text-xs text-foreground">{r.name || symbolCode(r.symbol)}</span>
                        <span title={r.symbol} className="shrink-0 font-mono text-3xs text-muted">{symbolCode(r.symbol)}</span>
                        <MarketMark symbol={r.symbol} />
                        <PickGradeBadge
                          row={r}
                          marketState={cached.data?.market_state}
                          topN={cached.data?.grading?.top_n}
                        />
                      </div>
                      <div className="flex shrink-0 items-baseline gap-3 font-mono tabular-nums">
                        <span className="text-xs text-foreground">{fmtPrice(r.close)}</span>
                        <span className={`w-16 text-right text-2xs ${pctClass(r.change_pct)}`}>
                          {fmtPct(r.change_pct)}
                        </span>
                      </div>
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {ran && total === 0 && (
              <p className="text-2xs text-muted">基準日沒有任何標的符合這支策略的條件</p>
            )}
            {ran && total === 0 && failure == null
              && detail.source === 'builtin' && detail.execution_backend === 'matrix_native' && (
              <StrategyZeroFunnel
                strategyId={detail.id}
                listTotal={total}
                listAsOf={results[detail.id]?.as_of ?? cached.data?.as_of ?? ''}
                cacheVersion={cached.data?.cache_updated_at ?? null}
              />
            )}
          </div>
        )}
      </li>
    )
  }

  return (
    <div className="w-full">
      <PageHeader
        title="策略庫"
        subtitle={isList && cached.data?.as_of && (
          <span className="tabular-nums">選股基準日 {cached.data.as_of}</span>
        )}
        right={isList && cached.data && (
          <MarketFilterNote
            compact
            grading={cached.data.grading}
            marketState={cached.data.market_state}
            marketRegime={cached.data.market_regime}
            bullOnlyPicked={bullOnlyPicked(results, (strategies.data?.presets ?? []) as StrategyDetail[])}
            resultDates={Object.values(results).map(r => r?.as_of)}
          />
        )}
      />

      <div className="space-y-4 px-6 py-4">
        <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-2 border-b border-border">
          <div role="tablist" aria-label="策略庫分頁" className="flex gap-1">
            {TABS.map(t => (
              <button
                key={t.key}
                type="button"
                role="tab"
                aria-selected={activeTab.key === t.key}
                onClick={() => setSearchParams({ tab: t.key }, { replace: true })}
                className={cn(
                  '-mb-px border-b-2 px-3 py-2 text-xs transition-colors cursor-pointer',
                  activeTab.key === t.key
                    ? 'border-accent text-foreground'
                    : 'border-transparent text-muted hover:text-foreground',
                )}
              >
                {t.label}
              </button>
            ))}
          </div>
          {isList && (
            <div className="flex flex-wrap gap-1 pb-2">
              {FILTERS.map(f => (
                <button
                  key={f.key}
                  type="button"
                  onClick={() => setFilter(f.key)}
                  aria-pressed={filter === f.key}
                  className={cn(
                    'h-6 rounded-md px-2 text-2xs tabular-nums transition-colors cursor-pointer',
                    filter === f.key
                      ? 'bg-accent/10 text-accent'
                      : 'text-muted hover:bg-elevated hover:text-foreground',
                  )}
                >
                  {f.label}{resultsKnown && ` ${counts[f.key]}`}
                </button>
              ))}
            </div>
          )}
        </div>

        {isList && pickedIds.length >= 2 && !tallyReady && (
          <Card className="border-accent/30" title="多策略共振">
            {strategies.isError ? (
              <p className="text-xs text-muted">策略清單暫時無法讀取，無法排除不建議策略</p>
            ) : (
              <p className="flex items-center gap-2 text-xs text-muted">
                <Loader2 className="h-3.5 w-3.5 animate-spin" />正在讀取策略清單，讀完才計票
              </p>
            )}
          </Card>
        )}

        {isList && pickedIds.length >= 2 && tallyReady && (
          <Card
            className="border-accent/30"
            title="多策略共振"
            description={
              <span className="inline-flex items-center gap-1 tabular-nums">
                {resonanceShown.length} 檔同時被 {minHits} 支以上策略選中
                <span
                  role="img"
                  aria-label={RESONANCE_HELP}
                  title={RESONANCE_HELP}
                  className="inline-flex cursor-help"
                >
                  <Info className="h-3.5 w-3.5" strokeWidth={1.75} />
                </span>
              </span>
            }
            actions={
              <div className="flex gap-1">
                {MIN_HITS_OPTIONS.map(v => {
                  const count = resonance.filter(h => h.strategyIds.length >= v).length
                  return (
                    <button
                      key={v}
                      type="button"
                      disabled={count === 0}
                      onClick={() => setMinHits(v)}
                      aria-pressed={minHits === v}
                      className={cn(
                        'h-6 rounded-md px-2 text-2xs tabular-nums transition-colors',
                        count === 0
                          ? 'cursor-not-allowed text-muted/40'
                          : minHits === v
                            ? 'cursor-pointer bg-accent/10 text-accent'
                            : 'cursor-pointer text-muted hover:bg-elevated hover:text-foreground',
                      )}
                    >
                      ≥{v} 支 {count}
                    </button>
                  )
                })}
              </div>
            }
            bodyClassName="space-y-3"
          >
            <div className="flex flex-wrap items-center gap-1">
              <span className="mr-1 text-2xs text-secondary">必須命中</span>
              {contributors.map(sid => {
                const on = required.has(sid)
                return (
                  <button
                    key={sid}
                    type="button"
                    role="checkbox"
                    aria-checked={on}
                    aria-label={nameById.get(sid) ?? sid}
                    title={(() => {
                      const d = detailById.get(sid)
                      return d ? strategyRuleText(d) : (nameById.get(sid) ?? sid)
                    })()}
                    onClick={() => setRequired(prev => {
                      const next = new Set(prev)
                      if (next.has(sid)) next.delete(sid)
                      else next.add(sid)
                      return next
                    })}
                    className={cn(
                      'h-6 rounded-md border px-2 text-2xs transition-colors cursor-pointer',
                      on
                        ? 'border-accent/60 bg-accent/10 text-accent'
                        : 'border-border text-secondary hover:text-foreground',
                    )}
                  >
                    {nameById.get(sid) ?? sid}
                    {notRecommended.has(sid) && <NotRecommendedMark />}
                    <span className="ml-1 tabular-nums text-muted">
                      {(results as any)[sid]?.rows?.length ?? 0}
                    </span>
                  </button>
                )
              })}
              <span className="ml-1 text-2xs text-muted">
                {pinnedCount === 0 ? '未指定，列出所有重複命中' : `已指定 ${pinnedCount} 支，需全部命中`}
              </span>
              {pinnedCount > 0 && (
                <Button size="xs" variant="ghost" onClick={() => setRequired(new Set())}>
                  清除
                </Button>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-2xs">
              <label className="inline-flex cursor-pointer items-center gap-1.5 text-secondary">
                <input
                  type="checkbox"
                  checked={includeNotRecommended}
                  onChange={event => setIncludeNotRecommended(event.target.checked)}
                  className="h-3.5 w-3.5 accent-accent"
                />
                包含不建議策略
              </label>
              {excludedCount > 0 && (
                <span className="text-muted">{excludedCount} 支不建議策略的選股未計入</span>
              )}
              <div role="group" aria-label="共振檢視方式" className="ml-auto flex gap-1">
                {CONSENSUS_VIEWS.map(v => (
                  <Button
                    key={v.key}
                    size="xs"
                    variant={consensusView === v.key ? 'soft' : 'ghost'}
                    aria-pressed={consensusView === v.key}
                    onClick={() => setConsensusView(v.key)}
                  >
                    {v.label}
                  </Button>
                ))}
              </div>
            </div>

            {cappedNames.length > 0 && (
              <p className="text-2xs text-muted">
                <span className="text-warning">{cappedNames.join('、')} 已達各自的選股上限</span>
                ，排在上限之外的標的不會計入
              </p>
            )}
            {resonanceShown.length === 0 ? (
              <p className="py-3 text-center text-2xs text-muted">
                {pinnedCount > 0
                  ? '沒有個股同時被指定的這幾支策略選中'
                  : '目前的門檻下沒有被重複命中的個股'}
              </p>
            ) : consensusView === 'matrix' ? (
              <ConsensusMatrix
                picks={resonanceShown}
                results={results}
                nameById={nameById}
                notRecommended={notRecommended}
                topN={cached.data?.grading?.top_n ?? 5}
                onPreview={setPreview}
              />
            ) : (
              <ul className="max-h-96 divide-y divide-border/60 overflow-y-auto">
                {resonanceShown.map(({ row, strategyIds }) => (
                  <li key={row.symbol}>
                    <button
                      type="button"
                      onClick={() => setPreview({ symbol: row.symbol, name: row.name ?? undefined })}
                      aria-label={`查看 ${row.name || symbolCode(row.symbol)} 走勢`}
                      className="flex w-full items-center gap-3 rounded-md px-2 py-2 text-left transition-colors hover:bg-elevated"
                    >
                      <span className="w-6 shrink-0 text-center text-sm font-medium tabular-nums text-accent">
                        {strategyIds.length}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-baseline gap-2">
                          <span className="truncate text-xs font-medium text-foreground">{row.name || symbolCode(row.symbol)}</span>
                          <span title={row.symbol} className="shrink-0 font-mono text-3xs text-muted">{symbolCode(row.symbol)}</span>
                          <MarketMark symbol={row.symbol} />
                        </div>
                        <div className="mt-1 flex flex-wrap gap-1">
                          {strategyIds.map(sid => {
                            const d = detailById.get(sid)
                            const name = nameById.get(sid) ?? sid
                            return (
                              <span
                                key={sid}
                                title={d ? strategyRuleText(d) : name}
                                className="rounded border border-border px-1 text-3xs text-muted"
                              >
                                {name}
                                {notRecommended.has(sid) && <NotRecommendedMark />}
                              </span>
                            )
                          })}
                        </div>
                      </div>
                      <div className="shrink-0 text-right tabular-nums">
                        <div className="font-mono text-xs text-foreground">{fmtPrice(row.close)}</div>
                        <div className={`font-mono text-2xs ${pctClass(row.change_pct)}`}>
                          {fmtPct(row.change_pct)}
                        </div>
                      </div>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        )}

        {!isList ? (
          <StrategyPickPerformance nameById={nameById} onPreview={setPreview} />
        ) : strategies.isLoading ? (
          <div className="flex items-center gap-2 py-6 text-xs text-muted">
            <Loader2 className="h-3.5 w-3.5 animate-spin" />正在讀取策略清單…
          </div>
        ) : strategies.isError ? (
          <p className="py-6 text-xs text-muted">目前無法讀取策略清單</p>
        ) : cached.isPending ? (
          <div className="flex items-center gap-2 py-6 text-xs text-muted">
            <Loader2 className="h-3.5 w-3.5 animate-spin" />正在讀取策略選股結果…
          </div>
        ) : !resultsKnown ? (
          <div role="alert" className="flex items-center gap-2 py-6 text-xs text-muted">
            <span>目前無法讀取策略選股結果</span>
            <Button size="xs" onClick={() => cached.refetch()} disabled={cached.isFetching}>
              重試
            </Button>
          </div>
        ) : shown.length === 0 ? (
          <p className="py-6 text-center text-xs text-muted">此分類沒有策略</p>
        ) : (
          <Card bodyClassName="p-0">
            <StrategyListHeader />
            <ul className="divide-y divide-border [&>li:first-child>button]:rounded-t-card xl:[&>li:first-child>button]:rounded-none">
              {shownRecommended.map(renderRow)}
              {shownNotRecommended.length > 0 && (
                <li>
                  <button
                    type="button"
                    onClick={() => setShowNotRecommended(v => !v)}
                    aria-expanded={showNotRecommended}
                    className="flex w-full cursor-pointer items-center gap-2 px-4 py-2 text-left transition-colors hover:bg-elevated/60"
                  >
                    <ChevronDown
                      className={cn('h-3.5 w-3.5 shrink-0 text-muted transition-transform', showNotRecommended && 'rotate-180')}
                      strokeWidth={1.75}
                    />
                    <span className="shrink-0 text-xs text-secondary">不建議策略（{shownNotRecommended.length} 支）</span>
                    <span className="min-w-0 truncate text-2xs text-muted">
                      {shownNotRecommended.map(r => r.detail.name).join('、')}
                    </span>
                  </button>
                </li>
              )}
              {showNotRecommended && shownNotRecommended.map(renderRow)}
            </ul>
            <StrategyListLegend dates={pickCounts?.dates ?? []} state={statsState} />
          </Card>
        )}
      </div>

      {preview && (
        <StockPreviewDialog
          symbol={preview.symbol}
          name={preview.name}
          onClose={() => setPreview(null)}
        />
      )}
    </div>
  )
}
