import { useEffect, useMemo, useState, type SyntheticEvent } from 'react'
import { createPortal } from 'react-dom'
import type { ScreenerCached, ScreenerCachedRow } from '@/lib/api'
import { cn } from '@/lib/cn'
import { fmtPct, fmtPrice, priceColorClass } from '@/lib/format'
import { matrixColumns, pickRanks, type ConsensusPick, type RankedPick } from '@/lib/strategyConsensus'
import { MarketMark, symbolCode } from '@/components/stock-table/primitives'

// Opacities chosen so the text stays at 4.5:1 or better over the surface in both themes.
const TOP_RANK_CLASSES = [
  'bg-accent text-accent-fg',
  'bg-accent/55 text-foreground ring-1 ring-inset ring-accent/40',
  'bg-accent/40 text-foreground ring-1 ring-inset ring-accent/40',
  'bg-accent/30 text-foreground ring-1 ring-inset ring-accent/40',
  'bg-accent/20 text-foreground ring-1 ring-inset ring-accent/40',
]
const REST_RANK_CLASS = 'bg-border/70 text-secondary'

// Keep both on the same spacing step so keyboard focus scrolls a cell clear of the pinned column.
const PINNED_WIDTH = 'w-24 sm:w-44'
const PINNED_SCROLL_PADDING = 'scroll-pl-24 sm:scroll-pl-44'

const NOT_RECOMMENDED_HATCH = {
  backgroundImage: 'repeating-linear-gradient(135deg, hsl(var(--border) / 0.8) 0 1px, transparent 1px 6px)',
}

const GRADE_LABEL: Record<string, string> = { buy: '買進', watch: '觀察' }

function rankClass(rank: number, topN: number) {
  if (rank > topN) return REST_RANK_CLASS
  return TOP_RANK_CLASSES[Math.min(rank, TOP_RANK_CLASSES.length) - 1]
}

function fmtScore(score: number | null | undefined) {
  return typeof score === 'number' && Number.isFinite(score)
    ? score.toLocaleString('en-US', { maximumFractionDigits: 2 })
    : '無分數'
}

function cellDetail({ rank, row }: RankedPick) {
  return `第 ${rank} 名，${GRADE_LABEL[row.grade ?? ''] ?? '未評等'}，分數 ${fmtScore(row.score)}`
}

function RankBadge({ rank, topN }: { rank: number; topN: number }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        'inline-flex h-5 min-w-6 items-center justify-center rounded px-1 font-mono text-2xs tabular-nums',
        rankClass(rank, topN),
      )}
    >
      {rank}
    </span>
  )
}

interface Tip {
  title: string
  detail: string
  x: number
  y: number
}

interface ConsensusMatrixProps {
  picks: readonly ConsensusPick[]
  results: ScreenerCached['results']
  nameById: ReadonlyMap<string, string>
  notRecommended: ReadonlySet<string>
  topN: number
  onPreview: (stock: { symbol: string; name?: string }) => void
}

/** Stock x strategy grid of each strategy's rank for the stocks the consensus list shows, in its order. */
export function ConsensusMatrix({ picks, results, nameById, notRecommended, topN, onPreview }: ConsensusMatrixProps) {
  const [tip, setTip] = useState<Tip | null>(null)
  const nameOf = (sid: string) => nameById.get(sid) ?? sid
  const ranks = useMemo(() => pickRanks(results), [results])
  const columns = matrixColumns(picks, nameOf)
  const hasNotRecommended = columns.some(sid => notRecommended.has(sid))

  // The tip is fixed to viewport coordinates, so any scroll would leave it behind.
  useEffect(() => {
    if (!tip) return
    const hide = () => setTip(null)
    window.addEventListener('scroll', hide, true)
    window.addEventListener('resize', hide)
    return () => {
      window.removeEventListener('scroll', hide, true)
      window.removeEventListener('resize', hide)
    }
  }, [tip])

  const showTip = (event: SyntheticEvent<HTMLElement>, title: string, detail: string) => {
    const rect = event.currentTarget.getBoundingClientRect()
    setTip({ title, detail, x: rect.left + rect.width / 2, y: rect.top })
  }
  const hideTip = () => setTip(null)

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-2xs text-muted">
        <span className="inline-flex items-center gap-1.5">
          <RankBadge rank={1} topN={topN} />前 {topN} 名，顏色越深名次越前
        </span>
        <span className="inline-flex items-center gap-1.5">
          <RankBadge rank={topN + 1} topN={topN} />第 {topN + 1} 名以後
        </span>
        {hasNotRecommended && (
          <span className="inline-flex items-center gap-1.5">
            <span style={NOT_RECOMMENDED_HATCH} className="rounded border border-border px-1 text-3xs text-secondary">
              不建議
            </span>
            不建議策略；箭頭後是扣除不建議策略後的票數
          </span>
        )}
      </div>

      {/* -mx-5 bleeds to the edges of the parent Card, whose body padding is p-5. */}
      <div className={cn('-mx-5 max-h-96 overflow-auto border-y border-border/60 sm:mx-0 sm:rounded-md sm:border-x', PINNED_SCROLL_PADDING)}>
        <table className="w-max min-w-full border-separate border-spacing-0 text-xs">
          <thead>
            <tr>
              <th
                scope="col"
                className="sticky left-0 top-0 z-20 border-b border-r border-border bg-surface px-2 py-1.5 text-left text-2xs font-normal text-muted"
              >
                個股
              </th>
              <th
                scope="col"
                className="sticky top-0 z-10 border-b border-border bg-surface px-1.5 py-1.5 text-right text-2xs font-normal text-muted sm:px-2"
              >
                票數
              </th>
              {columns.map(sid => {
                const weak = notRecommended.has(sid)
                return (
                  <th
                    key={sid}
                    scope="col"
                    title={nameOf(sid)}
                    className="sticky top-0 z-10 border-b border-border bg-surface px-1 py-1.5 align-bottom text-2xs font-normal text-secondary"
                  >
                    <div style={weak ? NOT_RECOMMENDED_HATCH : undefined} className="rounded px-0.5 sm:px-1">
                      <div className="mx-auto line-clamp-2 w-10 break-all sm:line-clamp-1 sm:w-auto sm:max-w-24 sm:break-normal">{nameOf(sid)}</div>
                      {weak && <div className="text-3xs text-muted">不建議</div>}
                    </div>
                  </th>
                )
              })}
            </tr>
          </thead>
          <tbody>
            {picks.map(({ row, strategyIds }) => (
              <MatrixRow
                key={row.symbol}
                row={row}
                strategyIds={strategyIds}
                columns={columns}
                ranks={ranks.get(row.symbol)}
                nameOf={nameOf}
                notRecommended={notRecommended}
                topN={topN}
                onPreview={onPreview}
                onShowTip={showTip}
                onHideTip={hideTip}
              />
            ))}
          </tbody>
        </table>
      </div>

      {tip && createPortal(
        <div
          aria-hidden="true"
          style={{ left: tip.x, top: tip.y - 6 }}
          className="pointer-events-none fixed z-50 -translate-x-1/2 -translate-y-full rounded-md border border-border bg-elevated px-2 py-1 text-2xs shadow-lg"
        >
          <div className="text-foreground">{tip.title}</div>
          <div className="tabular-nums text-secondary">{tip.detail}</div>
        </div>,
        document.body,
      )}
    </div>
  )
}

interface MatrixRowProps {
  row: ScreenerCachedRow
  strategyIds: string[]
  columns: string[]
  ranks: ReadonlyMap<string, RankedPick> | undefined
  nameOf: (sid: string) => string
  notRecommended: ReadonlySet<string>
  topN: number
  onPreview: ConsensusMatrixProps['onPreview']
  onShowTip: (event: SyntheticEvent<HTMLElement>, title: string, detail: string) => void
  onHideTip: () => void
}

function MatrixRow({
  row, strategyIds, columns, ranks, nameOf, notRecommended, topN, onPreview, onShowTip, onHideTip,
}: MatrixRowProps) {
  const name = row.name || symbolCode(row.symbol)
  const votes = strategyIds.length
  const counted = strategyIds.filter(sid => !notRecommended.has(sid)).length
  const cellBorder = 'border-b border-border/60'
  return (
    <tr className="group">
      <th scope="row" className={cn(cellBorder, 'sticky left-0 z-10 border-r border-r-border bg-surface p-0 text-left font-normal group-hover:bg-elevated')}>
        <button
          type="button"
          onClick={() => onPreview({ symbol: row.symbol, name: row.name ?? undefined })}
          aria-label={`查看 ${name} 走勢`}
          className={cn(PINNED_WIDTH, 'grid px-1.5 py-1.5 text-left sm:px-2 sm:grid-cols-[minmax(0,1fr)_auto] sm:gap-x-2')}
        >
          <span className="min-w-0 truncate text-xs font-medium text-foreground sm:col-start-1 sm:row-start-1">{name}</span>
          <span className="flex items-center gap-1 sm:col-start-1 sm:row-start-2">
            <span title={row.symbol} className="font-mono text-3xs text-muted">{symbolCode(row.symbol)}</span>
            <MarketMark symbol={row.symbol} />
          </span>
          {/* Below sm the price pair shares one line under the code; from sm up it forms the right column. */}
          <span className="flex flex-wrap items-baseline gap-x-1 font-mono tabular-nums sm:contents">
            <span className="text-3xs text-foreground sm:col-start-2 sm:row-start-1 sm:text-right sm:text-xs">{fmtPrice(row.close)}</span>
            <span className={cn('text-3xs sm:col-start-2 sm:row-start-2 sm:text-right sm:text-2xs', priceColorClass(row.change_pct))}>{fmtPct(row.change_pct)}</span>
          </span>
        </button>
      </th>
      <td
        aria-label={counted === votes ? `${votes} 票` : `全部 ${votes} 票，扣除不建議後 ${counted} 票`}
        className={cn('whitespace-nowrap px-1.5 text-right sm:px-2 tabular-nums group-hover:bg-elevated/60', cellBorder)}
      >
        <span className="text-sm font-medium text-accent">{votes}</span>
        {counted !== votes && <span className="text-2xs text-muted"> → {counted}</span>}
      </td>
      {columns.map(sid => {
        const pick = ranks?.get(sid)
        const weak = notRecommended.has(sid)
        const hatch = weak ? NOT_RECOMMENDED_HATCH : undefined
        if (!pick) {
          return (
            <td key={sid} style={hatch} className={cn('px-1 group-hover:bg-elevated/60', cellBorder)}>
              <span className="sr-only">{nameOf(sid)}未選中</span>
            </td>
          )
        }
        const title = weak ? `${nameOf(sid)}（不建議）` : nameOf(sid)
        const detail = cellDetail(pick)
        return (
          <td
            key={sid}
            tabIndex={0}
            aria-label={`${title}：${detail}`}
            style={hatch}
            onMouseEnter={event => onShowTip(event, title, detail)}
            onFocus={event => onShowTip(event, title, detail)}
            onMouseLeave={onHideTip}
            onBlur={onHideTip}
            className={cn(
              'px-1 text-center outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent group-hover:bg-elevated/60',
              cellBorder,
            )}
          >
            <RankBadge rank={pick.rank} topN={topN} />
          </td>
        )
      })}
    </tr>
  )
}
