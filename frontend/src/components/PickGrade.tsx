import type { MarketFilter, MarketRegime, MarketState, PickGradeReason, PickGrading, ScreenerCachedRow } from '@/lib/api'
import { INVESTMENT_DISCLAIMER } from '@/lib/disclaimer'
import { cn } from '@/lib/cn'
import { cnSignal } from '@/lib/signals'
import { Info } from 'lucide-react'

const MARKET_FILTER_TEXT: Record<MarketFilter, string> = {
  applied: '大盤：跌破 20 日均線，買進已降為觀察',
  passed: '大盤：未跌破 20 日均線',
  unavailable: '大盤狀態無法判定，濾鏡未套用',
}

const UNAVAILABLE_REASON_TEXT: Record<string, string> = {
  index_missing: '加權指數缺少基準日收盤',
  insufficient_history: '交易日不足 20 天',
  index_gap: '加權指數近 20 個交易日有缺漏',
}

const MARKET_UNCONFIRMED_TITLE = '這筆買進沒有經過大盤濾鏡檢查'
const INDEX_RETRY_NOTE = '系統會自動重抓，補上後重新整理頁面即可'

const PRICE_INDEX_NOTE = '（價格指數，不含股利）'

function regimeText(regime: MarketRegime) {
  const state = regime.status === 'ok' ? (regime.above_ma ? '站上' : '跌破') : '無法判定'
  return `加權指數 MA${regime.window}：${state}（回測大盤濾網依此判斷）`
}

function regimeTitle(regime: MarketRegime) {
  if (regime.status === 'ok') {
    return `加權指數 ${regime.as_of} 收盤 ${fmtIndex(regime.close)}，${regime.window} 日均線 ${fmtIndex(regime.ma)}${PRICE_INDEX_NOTE}；收盤高於均線才算站上`
  }
  if (regime.reason === 'insufficient_history') return `交易日不足 ${regime.window} 天`
  if (regime.reason === 'index_gap') return `加權指數近 ${regime.window} 個交易日有缺漏`
  return regime.reason ? UNAVAILABLE_REASON_TEXT[regime.reason] : undefined
}

// Worded for both an intraday price and a close: the flag is live intraday, published after the close.
const LIMIT_UP_LOCKED_TITLE = '價格已在漲停價，買單難以成交'

const WATCH_BADGE_TEXT: Partial<Record<PickGradeReason, string>> = {
  market_below_ma20: '觀察・大盤',
  market_below_ma60: '觀察・大盤',
  market_above_ma60: '觀察・大盤',
  score_unavailable: '觀察・資料不足',
}

const REGIME_REASON_TEXT: Partial<Record<PickGradeReason, string>> = {
  market_below_ma60: '大盤在 MA60 之下，此策略預設只在多頭進場',
  market_above_ma60: '大盤在 MA60 之上，此策略預設只在空頭進場',
}

function fmtIndex(v: number | null | undefined) {
  return typeof v === 'number' && Number.isFinite(v) ? v.toFixed(2) : '—'
}

function fieldLabels(fields: string[]) {
  return fields.map(field => cnSignal(field)).join('、')
}

function missingScoringTitle(row: ScreenerCachedRow) {
  const children = row.missing_scoring_children ?? []
  if (children.length > 0) {
    return `評分欄位缺值：${children.map(child => `${child.name}（${fieldLabels(child.fields)}）`).join('；')}`
  }
  const fields = row.missing_scoring_fields ?? []
  return fields.length > 0 ? `評分欄位缺值：${fieldLabels(fields)}` : undefined
}

function watchTitle(row: ScreenerCachedRow, marketState?: MarketState | null, topN?: number) {
  const reasons = row.grade_reasons?.length ? row.grade_reasons : row.grade_reason ? [row.grade_reason] : []
  const titles = reasons.map(reason => reasonTitle(reason, row, marketState, topN)).filter(Boolean)
  return titles.length > 0 ? titles.join('\n') : undefined
}

function reasonTitle(reason: PickGradeReason, row: ScreenerCachedRow, marketState?: MarketState | null, topN?: number) {
  switch (reason) {
    case 'market_below_ma60':
    case 'market_above_ma60':
      return REGIME_REASON_TEXT[reason]
    case 'market_below_ma20':
      return marketState
        ? `加權指數 ${marketState.as_of} 收盤 ${fmtIndex(marketState.close)} 低於 20 日均線 ${fmtIndex(marketState.ma)}${PRICE_INDEX_NOTE}`
        : '加權指數收盤低於 20 日均線'
    case 'score_unavailable':
      return missingScoringTitle(row) ?? '評分資料不足（分數 —）'
    case 'outside_top_n':
      return topN ? `排名在前 ${topN} 名之外` : '排名在前段之外'
    default:
      return undefined
  }
}

export function PickGradeBadge({
  row,
  marketState,
  topN,
}: {
  row: ScreenerCachedRow
  marketState?: MarketState | null
  topN?: number
}) {
  if (row.grade !== 'buy' && row.grade !== 'watch') return null
  const buy = row.grade === 'buy'
  // Undefined means the response predates market_state; null means it could not be computed.
  const marketUnconfirmed = buy && marketState !== undefined && marketState?.status !== 'ok'
  const unconfirmedTitle = [
    MARKET_UNCONFIRMED_TITLE,
    marketState?.reason && UNAVAILABLE_REASON_TEXT[marketState.reason],
    marketState?.reason === 'index_missing' && INDEX_RETRY_NOTE,
  ].filter(Boolean).join('\n')
  return (
    <>
      <span
        title={buy ? undefined : watchTitle(row, marketState, topN)}
        className={cn(
          'shrink-0 rounded px-1 py-px text-3xs font-medium leading-tight',
          buy ? 'bg-danger/15 text-danger' : 'bg-muted/15 text-muted',
        )}
      >
        {buy ? '買進' : (row.grade_reason && WATCH_BADGE_TEXT[row.grade_reason]) || '觀察'}
      </span>
      {marketUnconfirmed && (
        <span
          title={unconfirmedTitle}
          className="shrink-0 rounded bg-warning/15 px-1 py-px text-3xs font-medium leading-tight text-warning"
        >
          大盤未確認
        </span>
      )}
      {row.limit_up_locked && (
        <span
          title={LIMIT_UP_LOCKED_TITLE}
          className="shrink-0 rounded bg-warning/15 px-1 py-px text-3xs font-medium leading-tight text-warning"
        >
          漲停鎖死
        </span>
      )}
    </>
  )
}

export function MarketFilterNote({
  grading,
  marketState,
  marketRegime,
  resultDates,
  compact = false,
  bullOnlyPicked = false,
  className,
}: {
  grading?: PickGrading
  marketState?: MarketState | null
  marketRegime?: MarketRegime | null
  resultDates?: (string | null | undefined)[]
  /** One short line; the disclaimer and the method move into the info tooltip. */
  compact?: boolean
  /** A bull-only strategy picked something, so an MA60 break downgrades its buys. */
  bullOnlyPicked?: boolean
  className?: string
}) {
  if (!grading) return null
  const basis = marketState?.as_of
  const laterResults = !!basis && (resultDates ?? []).some(d => !!d && d !== basis)
  const title = marketState?.status === 'ok'
    ? `加權指數 ${basis} 收盤 ${fmtIndex(marketState.close)}，20 日均線 ${fmtIndex(marketState.ma)}${PRICE_INDEX_NOTE}`
    : marketState?.reason
      ? UNAVAILABLE_REASON_TEXT[marketState.reason]
      : undefined
  if (compact) {
    return (
      <CompactMarketNote
        filter={grading.market_filter}
        filterTitle={title}
        marketRegime={marketRegime}
        bullOnlyPicked={bullOnlyPicked}
        laterBasis={laterResults ? basis : undefined}
        className={className}
      />
    )
  }
  return (
    <p className={cn('text-3xs leading-4 text-muted', className)}>
      <span
        title={title}
        className={grading.market_filter === 'passed' ? undefined : 'text-warning'}
      >
        {MARKET_FILTER_TEXT[grading.market_filter]}
      </span>
      {marketRegime && (
        <span title={regimeTitle(marketRegime)} className="ml-1">
          ｜{regimeText(marketRegime)}
        </span>
      )}
      {laterResults && <span>（大盤狀態依 {basis} 收盤）</span>}
      <span className="ml-1">{INVESTMENT_DISCLAIMER}</span>
    </p>
  )
}

function CompactMarketNote({
  filter,
  filterTitle,
  marketRegime,
  bullOnlyPicked,
  laterBasis,
  className,
}: {
  filter: MarketFilter
  filterTitle?: string
  marketRegime?: MarketRegime | null
  bullOnlyPicked: boolean
  laterBasis?: string
  className?: string
}) {
  const regimeState = marketRegime
    ? marketRegime.status === 'ok' ? (marketRegime.above_ma ? '站上' : '跌破') : '無法判定'
    : null
  const help = [
    MARKET_FILTER_TEXT[filter],
    marketRegime ? regimeText(marketRegime) : null,
    laterBasis ? `大盤狀態依 ${laterBasis} 收盤` : null,
    INVESTMENT_DISCLAIMER,
  ].filter(Boolean).join('\n')
  return (
    <p className={cn('flex flex-wrap items-center gap-x-2 text-2xs text-muted', className)}>
      <span title={filterTitle} className={filter === 'unavailable' ? 'text-warning' : undefined}>
        {filter === 'unavailable' ? (
          MARKET_FILTER_TEXT.unavailable
        ) : (
          <>
            大盤
            <span className={filter === 'applied' ? 'text-warning' : 'text-secondary'}>
              {filter === 'applied' ? '跌破' : '未跌破'}
            </span>
            {' '}MA20{filter === 'applied' && '，買進降為觀察'}
          </>
        )}
      </span>
      {marketRegime && (
        <span title={regimeTitle(marketRegime)}>
          MA60{' '}
          <span className={regimeState === '站上' ? 'text-secondary' : 'text-warning'}>{regimeState}</span>
          {regimeState === '跌破' && bullOnlyPicked && '，多頭限定策略的買進降為觀察'}
        </span>
      )}
      {laterBasis && <span className="tabular-nums">依 {laterBasis} 收盤</span>}
      <span title={help} aria-label={help} role="img" className="inline-flex cursor-help text-muted">
        <Info className="h-3.5 w-3.5" strokeWidth={1.75} />
      </span>
    </p>
  )
}
