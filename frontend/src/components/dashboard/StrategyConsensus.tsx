import { Fragment } from 'react'
import { Link } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { api, type ScreenerCached, type ScreenerCachedRow, type StrategyDetail } from '@/lib/api'
import { QK } from '@/lib/queryKeys'
import { fmtPct, fmtPrice, priceColorClass } from '@/lib/format'
import { cn } from '@/lib/cn'
import { Card } from '@/components/Card'
import { MarketFilterNote, PickGradeBadge } from '@/components/PickGrade'
import { strategyRuleText } from '@/components/StrategyRule'
import { MarketMark, symbolCode } from '@/components/stock-table/primitives'
import { StatusLine, cardActionLink } from './StatusLine'

const ROW_LIMIT = 8

export interface ConsensusPick {
  row: ScreenerCachedRow
  strategyIds: string[]
}

function gradeRank(row: ScreenerCachedRow) {
  return row.grade === 'buy' ? 2 : row.grade === 'watch' ? 1 : 0
}

/** Dedupes picks across strategies, most strategies first, then by change. */
export function rankConsensus(results: ScreenerCached['results']): ConsensusPick[] {
  const bySymbol = new Map<string, ConsensusPick>()
  for (const [sid, result] of Object.entries(results)) {
    for (const row of result?.rows ?? []) {
      const hit = bySymbol.get(row.symbol)
      if (!hit) {
        bySymbol.set(row.symbol, { row, strategyIds: [sid] })
        continue
      }
      if (!hit.strategyIds.includes(sid)) hit.strategyIds.push(sid)
      // Grades are per strategy; the merged row carries the strongest one.
      if (gradeRank(row) > gradeRank(hit.row)) hit.row = row
    }
  }
  return [...bySymbol.values()].sort((a, b) =>
    b.strategyIds.length - a.strategyIds.length || (b.row.change_pct ?? 0) - (a.row.change_pct ?? 0))
}

function StrategyNames({ ids, detailById }: { ids: string[]; detailById: Map<string, StrategyDetail> }) {
  return (
    <span className="min-w-0 truncate text-2xs text-muted">
      {ids.map((sid, i) => {
        const detail = detailById.get(sid)
        return (
          <Fragment key={sid}>
            {i > 0 && '、'}
            <span title={detail ? strategyRuleText(detail) : undefined}>{detail?.name || sid}</span>
            {detail?.not_recommended && (
              <span title={detail.not_recommended.reason} className="ml-1 text-warning">不建議</span>
            )}
          </Fragment>
        )
      })}
    </span>
  )
}

export function StrategyConsensus({ onStockClick }: { onStockClick: (symbol: string, name?: string) => void }) {
  const cached = useQuery({
    queryKey: QK.screenerCached(),
    queryFn: () => api.screenerCached(),
    staleTime: 60_000,
  })
  const strategies = useQuery({
    queryKey: QK.screenerStrategies('stock'),
    queryFn: () => api.screenerStrategies('stock'),
    staleTime: 300_000,
  })

  const detailById = new Map<string, StrategyDetail>(
    ((strategies.data?.presets ?? []) as StrategyDetail[]).map(s => [s.id, s]),
  )
  const results = cached.data?.results ?? {}
  const picks = rankConsensus(results)
  const shown = picks.slice(0, ROW_LIMIT)
  const failedNames = Object.keys(cached.data?.failures ?? {}).map(sid => detailById.get(sid)?.name || sid)

  return (
    <Card
      title="多策略共同選中"
      description={cached.data?.as_of ? `${cached.data.as_of} · ${picks.length} 檔` : undefined}
      actions={<Link to="/strategies" className={cardActionLink}>查看全部策略</Link>}
      bodyClassName="px-2 pb-4 pt-2"
    >
      {cached.isLoading ? (
        <StatusLine loading className="px-3 py-2">正在讀取策略選股結果</StatusLine>
      ) : cached.isError ? (
        <StatusLine className="px-3 py-2">策略選股結果暫時無法讀取</StatusLine>
      ) : picks.length === 0 && failedNames.length > 0 ? (
        <div className="space-y-1 px-3 py-2">
          <p className="text-xs text-danger">{failedNames.length} 支策略本次計算失敗，沒有選股結果</p>
          <p className="break-words text-2xs text-muted">{failedNames.join('、')}，失敗原因見策略庫</p>
        </div>
      ) : picks.length === 0 ? (
        <div className="space-y-1 px-3 py-2">
          <p className="text-xs text-secondary">今日尚無策略選股結果</p>
          <p className="text-2xs text-muted">盤後排程執行後會自動更新</p>
        </div>
      ) : (
        <ul>
          {shown.map(({ row, strategyIds }) => (
            <li key={row.symbol}>
              <button
                type="button"
                onClick={() => onStockClick(row.symbol, row.name ?? undefined)}
                aria-label={`查看 ${row.name || symbolCode(row.symbol)} 走勢`}
                className="flex min-h-10 w-full flex-wrap items-center gap-x-2 gap-y-0.5 rounded-md px-3 py-2 text-left transition-colors hover:bg-elevated md:flex-nowrap md:gap-x-4 md:py-0"
              >
                <span
                  title={`${strategyIds.length} 支策略選中`}
                  className={cn('w-4 shrink-0 text-right text-sm tabular-nums', strategyIds.length > 1 ? 'text-accent' : 'text-muted')}
                >
                  {strategyIds.length}
                </span>
                <span className="contents md:flex md:w-60 md:min-w-0 md:flex-none md:items-center md:gap-2">
                  <span className="min-w-0 flex-1 truncate text-sm text-foreground md:flex-initial">{row.name || symbolCode(row.symbol)}</span>
                  <span className="order-last flex w-full flex-wrap items-center gap-2 pl-6 empty:hidden md:contents">
                    <PickGradeBadge row={row} marketState={cached.data?.market_state} topN={cached.data?.grading?.top_n} />
                  </span>
                </span>
                <span title={row.symbol} className="hidden w-20 shrink-0 items-center gap-1 text-xs tabular-nums text-muted sm:flex">
                  {symbolCode(row.symbol)}
                  <MarketMark symbol={row.symbol} />
                </span>
                <span className="order-last flex w-full min-w-0 pl-6 md:order-none md:w-auto md:flex-1 md:pl-0">
                  <StrategyNames ids={strategyIds} detailById={detailById} />
                </span>
                <span className="w-16 shrink-0 text-right text-sm tabular-nums text-foreground sm:w-20">{fmtPrice(row.close)}</span>
                <span className={cn('w-16 shrink-0 text-right text-sm tabular-nums', priceColorClass(row.change_pct))}>
                  {fmtPct(row.change_pct)}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {cached.data && (
        <MarketFilterNote
          grading={cached.data.grading}
          marketState={cached.data.market_state}
          marketRegime={cached.data.market_regime}
          resultDates={Object.values(results).map(r => r?.as_of)}
          compact
          className="mt-3 px-3"
        />
      )}
    </Card>
  )
}
