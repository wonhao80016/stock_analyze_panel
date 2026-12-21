import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { ChevronDown, Loader2 } from 'lucide-react'
import {
  api,
  ApiError,
  type StrategyFunnel,
  type StrategyFunnelCondition,
  type StrategyFunnelStock,
  type StrategyFunnelUnit,
} from '@/lib/api'
import { QK } from '@/lib/queryKeys'
import { cn } from '@/lib/cn'
import { Button } from '@/components/Button'
import { MarketMark, symbolCode } from '@/components/stock-table/primitives'

function formatValue(value: number | null, unit: StrategyFunnelUnit): string {
  if (value == null || !Number.isFinite(value)) return '—'
  switch (unit) {
    case 'price':
      return value.toFixed(2)
    case 'fraction':
      return `${(value * 100).toFixed(2)}%`
    case 'percent':
      return `${value.toFixed(2)}%`
    case 'ratio':
      return `${value.toFixed(2)} 倍`
    case 'amount':
      return value >= 1e8 ? `${(value / 1e8).toFixed(2)} 億` : `${Math.round(value / 1e4).toLocaleString()} 萬`
    case 'shares':
      return `${Math.round(value).toLocaleString()} 股`
    default:
      return String(Number(value.toPrecision(4)))
  }
}

function share(count: number, universe: number): string {
  if (universe <= 0 || count <= 0) return '0%'
  return `max(2px, ${(count / universe) * 100}%)`
}

/** The first condition the running count drops to zero at, or null when something passes them all. */
function zeroingIndex(funnel: StrategyFunnel): number | null {
  const index = funnel.conditions.findIndex(c => c.remaining === 0)
  if (index < 0) return null
  const before = index === 0 ? funnel.universe_count : funnel.conditions[index - 1].remaining
  return before > 0 ? index : null
}

function disjointNote(funnel: StrategyFunnel): string | null {
  if (funnel.disjoint_pairs.length === 0) return null
  const zeroing = zeroingIndex(funnel)
  const [first, second] = funnel.disjoint_pairs.find(([, later]) => later === zeroing) ?? funnel.disjoint_pairs[0]
  const a = funnel.conditions[first]
  const b = funnel.conditions[second]
  const pair = `「${a.label}」${a.alone} 檔、「${b.label}」${b.alone} 檔，兩者沒有交集`
  return second === zeroing ? `${pair}，所以第 ${second + 1} 條就歸零。` : `${pair}。`
}

const CLOSE_LABEL = '收盤'

function detailShowsClose(stock: StrategyFunnelStock, condition: StrategyFunnelCondition): boolean {
  return condition.value_label === CLOSE_LABEL && stock.value != null
}

function StockDetail({ stock, condition }: { stock: StrategyFunnelStock; condition: StrategyFunnelCondition }) {
  const parts: string[] = []
  if (condition.value_label && stock.value != null) {
    parts.push(`${condition.value_label} ${formatValue(stock.value, condition.unit)}`)
  }
  if (condition.threshold_label && stock.threshold != null) {
    parts.push(`${condition.threshold_label} ${formatValue(stock.threshold, condition.unit)}`)
  }
  return parts.length > 0 ? <span className="truncate text-muted">{parts.join('，')}</span> : null
}

function NearMisses({ condition }: { condition: StrategyFunnelCondition }) {
  const listed = condition.only_missing_stocks
  return (
    <div className="ml-2 border-l border-dashed border-border py-1 pl-3">
      <p className="text-2xs text-muted">
        只差「{condition.label}」的 {condition.only_missing} 檔
        {condition.only_missing > listed.length && `，列出代號最前的 ${listed.length} 檔`}
      </p>
      <ul className="mt-1 space-y-0.5">
        {listed.map(stock => (
          <li key={stock.symbol}>
            <Link
              to={`/stocks/${encodeURIComponent(stock.symbol)}`}
              className="flex items-center gap-2 rounded-md px-1 py-0.5 text-2xs transition-colors hover:bg-elevated"
            >
              <span className="truncate text-foreground">{stock.name || symbolCode(stock.symbol)}</span>
              <span title={stock.symbol} className="shrink-0 font-mono text-3xs text-muted">{symbolCode(stock.symbol)}</span>
              <MarketMark symbol={stock.symbol} />
              <StockDetail stock={stock} condition={condition} />
              {!detailShowsClose(stock, condition) && (
                <span className="ml-auto shrink-0 font-mono tabular-nums text-secondary">
                  {CLOSE_LABEL} {formatValue(stock.close, 'price')}
                </span>
              )}
            </Link>
          </li>
        ))}
      </ul>
    </div>
  )
}

function FunnelBar({ alone, remaining, universe }: { alone: number | null; remaining: number; universe: number }) {
  return (
    <span className="relative h-3 w-40 shrink-0 sm:w-72" aria-hidden>
      {alone == null ? (
        <i className="absolute inset-y-0 left-0 rounded-r bg-muted/60" style={{ width: share(remaining, universe) }} />
      ) : (
        <>
          <i className="absolute inset-y-0 left-0 rounded-r bg-muted/30" style={{ width: share(alone, universe) }} />
          <i className="absolute left-0 top-[3px] h-1.5 rounded-r bg-accent" style={{ width: share(remaining, universe) }} />
        </>
      )}
    </span>
  )
}

function mismatchText(funnel: StrategyFunnel, listTotal: number, listAsOf: string): string | null {
  if (funnel.as_of !== listAsOf) {
    return `與今日結果不一致：漏斗以 ${funnel.as_of} 計算，策略結果為 ${listAsOf || '未知日期'}，以下計數僅供參考`
  }
  if (!funnel.consistent || funnel.cached_total !== listTotal) {
    return `與今日結果不一致：漏斗算出 ${funnel.funnel_total} 檔，策略結果是 ${listTotal} 檔，以下計數僅供參考`
  }
  return null
}

function FunnelBody({ funnel, mismatch }: { funnel: StrategyFunnel; mismatch: string | null }) {
  const [openIndex, setOpenIndex] = useState<number | null>(null)
  const universe = funnel.universe_count
  const note = disjointNote(funnel)
  return (
    <div className="space-y-2">
      {mismatch && (
        <p role="status" className="rounded-md border border-warning/30 bg-warning/5 px-2 py-1 text-2xs leading-5 text-warning">
          {mismatch}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-3xs text-muted">
        <span className="tabular-nums">基準日 {funnel.as_of}</span>
        <span className="inline-flex items-center gap-1.5">
          <i className="h-2 w-3 rounded-sm bg-muted/30" aria-hidden />單獨通過這一條
        </span>
        <span className="inline-flex items-center gap-1.5">
          <i className="h-1.5 w-3 rounded-sm bg-accent" aria-hidden />依序通過到這一條（右側數字）
        </span>
      </div>
      <ol className="space-y-1">
        <li className="flex flex-wrap items-center gap-x-2 gap-y-1 text-2xs">
          <span className="w-full shrink-0 truncate text-secondary sm:w-56">通過基本門檻的股票</span>
          <FunnelBar alone={null} remaining={universe} universe={universe} />
          <span className="w-10 shrink-0 text-right font-mono tabular-nums text-foreground">{universe}</span>
        </li>
        {funnel.conditions.map((condition, index) => {
          const open = openIndex === index
          return (
            <li key={`${index}-${condition.label}`} className="space-y-1">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-2xs">
                <span title={condition.label} className="w-full shrink-0 truncate text-secondary sm:w-56">{condition.label}</span>
                <FunnelBar alone={condition.alone} remaining={condition.remaining} universe={universe} />
                <span className="w-10 shrink-0 text-right font-mono tabular-nums text-foreground">{condition.remaining}</span>
                <span className="shrink-0 tabular-nums text-muted">單獨 {condition.alone}</span>
                {condition.only_missing > 0 && (
                  <button
                    type="button"
                    onClick={() => setOpenIndex(open ? null : index)}
                    aria-expanded={open}
                    className="inline-flex h-5 shrink-0 items-center gap-1 rounded border border-accent/60 px-1.5 text-3xs tabular-nums text-accent transition-colors hover:bg-accent/10 cursor-pointer"
                  >
                    差這一條：{condition.only_missing} 檔
                    <ChevronDown className={cn('h-3 w-3 transition-transform', open && 'rotate-180')} strokeWidth={1.75} />
                  </button>
                )}
              </div>
              {open && <NearMisses condition={condition} />}
            </li>
          )
        })}
      </ol>
      {funnel.conditions.length === 0 && (
        <p className="text-2xs text-muted">這支策略目前的參數沒有啟用任何條件</p>
      )}
      {note && <p className="border-t border-dashed border-border pt-2 text-2xs text-muted">{note}</p>}
    </div>
  )
}

interface StrategyZeroFunnelProps {
  strategyId: string
  /** Pick count and basis date the strategy list shows. */
  listTotal: number
  listAsOf: string
  /** When the post-close cache was written; a rerun changes it, so the funnel is fetched again. */
  cacheVersion: number | null
}

// A refusal stays a refusal; only a server or network failure gets one more try.
function retryFunnel(failureCount: number, error: Error): boolean {
  if (error instanceof ApiError && error.status < 500) return false
  return failureCount < 1
}

/** Collapsed by default; expanding it computes why a strategy picked nothing, condition by condition. */
export function StrategyZeroFunnel({ strategyId, listTotal, listAsOf, cacheVersion }: StrategyZeroFunnelProps) {
  const [open, setOpen] = useState(false)
  const funnel = useQuery({
    queryKey: QK.screenerFunnel(strategyId, listAsOf, cacheVersion),
    queryFn: () => api.screenerFunnel(strategyId),
    enabled: open,
    staleTime: 300_000,
    retry: retryFunnel,
  })
  const data = funnel.data

  return (
    <div className="space-y-2">
      <Button size="xs" variant="ghost" onClick={() => setOpen(v => !v)} aria-expanded={open}>
        為何 0 檔
        <ChevronDown className={cn('h-3 w-3 transition-transform', open && 'rotate-180')} strokeWidth={1.75} />
      </Button>
      {open && (
        funnel.isPending ? (
          <p className="flex items-center gap-2 text-2xs text-muted">
            <Loader2 className="h-3.5 w-3.5 animate-spin" />正在逐條件計算…
          </p>
        ) : funnel.isError ? (
          <div role="alert" className="flex flex-wrap items-center gap-2 text-2xs text-danger">
            <span>條件漏斗無法計算：{(funnel.error as Error)?.message || '未知錯誤'}</span>
            <Button size="xs" onClick={() => funnel.refetch()} disabled={funnel.isFetching}>
              重試
            </Button>
          </div>
        ) : data ? (
          <FunnelBody funnel={data} mismatch={mismatchText(data, listTotal, listAsOf)} />
        ) : null
      )}
    </div>
  )
}
