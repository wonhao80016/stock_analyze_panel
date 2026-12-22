import { useEffect, useState } from 'react'
import type { PickCountSeries, PickHorizonStats, PickStrategyStats, PickVersionStatus } from '@/lib/api'
import { cn } from '@/lib/cn'
import { fmtPct } from '@/lib/format'
import { LOW_SAMPLE_SIGNAL_DAYS } from '@/components/StrategyPickPerformance'

const HORIZON = '20'
// A fixed scale keeps bar lengths comparable across strategies and across days.
const EXCESS_FULL_SCALE = 0.05

/**
 * Shared by the header and every row so the columns line up. Every track has fixed bounds, so separate
 * grids size them alike; the columns wait for xl because the sidebar can take 15rem of the width.
 */
export const LIST_ROW_GRID =
  'grid grid-cols-[minmax(0,1fr)_auto_auto] xl:grid-cols-[minmax(8rem,1fr)_4.5rem_minmax(7rem,14rem)_10rem_6rem_8.5rem_0.875rem]'

export type ListStatsState = 'loading' | 'error' | 'ready'

export interface ListStatsSource {
  state: ListStatsState
  /** Current-version stats; absent when the strategy has no current-version record. */
  stats?: PickStrategyStats
  /** Every other version combined, the same stats as the performance tab's legacy view. */
  legacy?: PickStrategyStats
  series?: PickCountSeries
  dates: string[]
}

function fmtRatio(v: number | null | undefined, digits = 0) {
  return v == null || Number.isNaN(v) ? '—' : `${(v * 100).toFixed(digits)}%`
}

function horizonOf(stats: PickStrategyStats | undefined): PickHorizonStats | undefined {
  return stats?.horizons[HORIZON]
}

interface ShownStats {
  version: PickVersionStatus
  h: PickHorizonStats
  currentDays: number
}

/**
 * The current version once it has LOW_SAMPLE_SIGNAL_DAYS settled days, else the legacy view when it has any;
 * the two are never merged. Null when neither version has a settled day.
 */
function shownStats(source: ListStatsSource): ShownStats | null {
  const current = horizonOf(source.stats)
  const legacy = horizonOf(source.legacy)
  const currentDays = current?.sample_days ?? 0
  if (current && currentDays >= LOW_SAMPLE_SIGNAL_DAYS) return { version: 'current', h: current, currentDays }
  if (legacy && legacy.sample_days > 0) return { version: 'legacy', h: legacy, currentDays }
  if (current && currentDays > 0) return { version: 'current', h: current, currentDays }
  return null
}

export function StrategyListHeader() {
  return (
    <div className={cn(LIST_ROW_GRID, 'hidden items-end gap-x-3 border-b border-border px-4 py-2 text-3xs text-muted xl:grid')}>
      <span>策略</span>
      <span className="text-right">今日</span>
      <span>近 60 個交易日每日檔數</span>
      <span className="text-right">T+20 每日等權超額（對 0050）</span>
      <span className="text-right">勝過 0050 日比例</span>
      <span className="text-right">樣本天數</span>
      <span />
    </div>
  )
}

export function StrategyListLegend({ dates, state }: { dates: string[]; state: ListStatsState }) {
  return (
    <p className="border-t border-border px-4 py-2 text-3xs leading-4 text-muted">
      {state === 'error' && <span className="text-warning">事後統計暫時無法讀取，表現欄位顯示 —。</span>}
      長條是每日入選檔數{dates.length > 0 && `（${dates[0]} ～ ${dates[dates.length - 1]}，最右為最新交易日，亮色）`}，
      每列以自己的峰值為滿格；空白＝當日沒有紀錄或未能計算，貼底細線＝0 檔，較淡＝舊版策略的紀錄。
      超額、勝過 0050 日比例與樣本天數是 T+20、每日等權、對 0050 含息的毛報酬統計：目前版本已結算滿 {LOW_SAMPLE_SIGNAL_DAYS} 天時用目前版本，
      未滿 {LOW_SAMPLE_SIGNAL_DAYS} 天時改顯示舊版（標「舊版」並淡化），兩版不合併，定義與「事後統計」分頁相同；
      超額長條滿格為 ±5%。樣本少於 {LOW_SAMPLE_SIGNAL_DAYS} 天標「樣本少」並淡化。滑鼠停在表現欄位或以鍵盤選到該列可看完整說明。
    </p>
  )
}

function PickCountSpark({ series, dates }: { series?: PickCountSeries; dates: string[] }) {
  const counts = series?.counts ?? dates.map(() => null)
  const known = counts.filter((c): c is number => c != null)
  const peak = known.length > 0 ? Math.max(...known) : 0
  const last = counts.length - 1
  return (
    <span aria-hidden="true" className="flex w-full items-center gap-2 md:w-56 xl:w-full">
      <span data-testid="pick-count-spark" className="flex h-5 min-w-0 flex-1 items-end gap-px xl:max-w-40">
        {counts.map((count, i) => (
          <span
            key={dates[i] ?? i}
            data-count={count ?? 'none'}
            data-version={series?.version_status[i] ?? 'none'}
            className={cn(
              'min-w-0 flex-1',
              count == null
                ? ''
                : i === last
                  ? 'bg-accent'
                  : series?.version_status[i] === 'legacy' ? 'bg-muted/35' : 'bg-muted',
            )}
            style={count == null ? undefined : { height: count === 0 || peak === 0 ? '1px' : `${Math.max(8, (count / peak) * 100)}%` }}
          />
        ))}
      </span>
      <span className="w-12 shrink-0 text-3xs tabular-nums text-muted">
        {known.length > 0 ? `峰 ${peak}` : ''}
      </span>
    </span>
  )
}

function ExcessBar({ value, faint }: { value: number | null | undefined; faint: boolean }) {
  const width = value == null ? 0 : Math.min(Math.abs(value) / EXCESS_FULL_SCALE, 1) * 50
  return (
    <span aria-hidden="true" className="relative hidden h-2 w-16 md:block">
      <span className="absolute -inset-y-0.5 left-1/2 w-px bg-border" />
      {value != null && value !== 0 && (
        <span
          className={cn('absolute inset-y-0', value > 0 ? 'bg-bull' : 'bg-bear', faint && 'opacity-40')}
          style={value > 0 ? { left: '50%', width: `${width}%` } : { right: '50%', width: `${width}%` }}
        />
      )}
    </span>
  )
}

function trackRecordText(source: ListStatsSource) {
  const { state, series, dates } = source
  const shown = state === 'ready' ? shownStats(source) : null
  const legacyShown = shown?.version === 'legacy'
  const lines = [
    `T+20 事後統計（${legacyShown ? '舊版' : '目前版本'}）`,
    '口徑：訊號隔日開盤進場、持有 20 個交易日，毛報酬（未扣成本與滑點）；同一訊號日的入選先平均成一個數（每日等權），再與同期 0050（含息）比較。',
  ]
  if (state === 'loading') lines.push('正在讀取事後統計…')
  else if (state === 'error') lines.push('事後統計暫時無法讀取。')
  else if (!shown) {
    lines.push('目前版本與舊版都沒有 T+20 已結算的訊號日，不顯示超額與勝率。')
  } else {
    const { h, currentDays } = shown
    if (legacyShown) {
      lines.push(`目前版本 ${currentDays} 天，未滿 ${LOW_SAMPLE_SIGNAL_DAYS} 天，改顯示舊版 ${h.sample_days} 天。`)
    } else if (currentDays < LOW_SAMPLE_SIGNAL_DAYS) {
      lines.push(`目前版本 ${currentDays} 天，未滿 ${LOW_SAMPLE_SIGNAL_DAYS} 天；舊版沒有已結算的訊號日。`)
    }
    const compared = h.benchmark_sample_days ?? 0
    const beat = h.daily_beat_benchmark_ratio
    lines.push(`平均超額 ${fmtPct(h.daily_mean_excess_return)}（比較 ${compared} 日）`)
    lines.push(beat == null
      ? '勝過 0050：無可比較的日子'
      : `勝過 0050：${Math.round(beat * compared)}／${compared} 日（${fmtRatio(beat, 1)}）`)
    lines.push(`樣本：${h.sample_days} 個已結算訊號日${h.sample_days < LOW_SAMPLE_SIGNAL_DAYS ? `，少於 ${LOW_SAMPLE_SIGNAL_DAYS} 日，樣本少` : ''}`)
  }
  lines.push(legacyShown
    ? '版本範圍：舊版是策略程式、META、參數或選股範圍與目前不同，或無法確認版本的紀錄，合併統計，與「事後統計」分頁的「舊版」相同；不與目前版本合併。'
    : `版本範圍：只計目前版本的紀錄；目前版本未滿 ${LOW_SAMPLE_SIGNAL_DAYS} 天時才改顯示舊版，兩版不合併。`)
  if (dates.length > 0) {
    const counts = series?.counts ?? []
    const known = counts.filter((c): c is number => c != null)
    const latest = counts[dates.length - 1]
    const legacy = (series?.version_status ?? []).filter(v => v === 'legacy').length
    lines.push(
      `近 ${dates.length} 日每日入選檔數：${dates[0]} ～ ${dates[dates.length - 1]}，`
        + (known.length > 0
          ? `最高 ${Math.max(...known)} 檔，${latest != null ? `最新 ${latest} 檔` : '最新一日無紀錄'}，`
          : '')
        + `${dates.length - known.length} 日無紀錄或未能計算`
        + (legacy > 0 ? `，${legacy} 日為舊版紀錄（較淡）` : ''),
    )
  }
  return lines.join('\n')
}

/**
 * The spark, excess, beat-ratio and sample cells of one list row, plus their tooltip.
 * The parent row button must carry `group/row` and `relative`, so the tooltip opens under that row.
 */
export function StrategyListStats({ source, tooltipId }: { source: ListStatsSource; tooltipId: string }) {
  const { state, series, dates } = source
  const [dismissed, setDismissed] = useState(false)
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') setDismissed(true) }
    const reset = () => setDismissed(false)
    document.addEventListener('keydown', onKey)
    document.addEventListener('focusin', reset)
    return () => {
      document.removeEventListener('keydown', onKey)
      document.removeEventListener('focusin', reset)
    }
  }, [])
  const ready = state === 'ready'
  const shown = ready ? shownStats(source) : null
  const h = shown?.h
  const legacy = shown?.version === 'legacy'
  const low = h != null && h.sample_days < LOW_SAMPLE_SIGNAL_DAYS
  const excess = h?.daily_mean_excess_return
  const beat = h?.daily_beat_benchmark_ratio
  const placeholder = state === 'loading' ? '…' : '—'
  // Legacy or low-sample numbers drop to the muted text token, which keeps 4.5:1 contrast in both themes.
  const dim = legacy || low

  return (
    <span
      onMouseEnter={() => setDismissed(false)}
      className="group/stats order-last col-span-full flex flex-wrap items-center gap-x-2 gap-y-1 text-2xs xl:order-none xl:contents"
    >
      <PickCountSpark series={series} dates={dates} />
      <span className="flex items-center justify-end gap-2">
        <span className="text-muted xl:hidden">超額</span>
        <ExcessBar value={excess} faint={dim} />
        <span
          data-testid="list-excess"
          className={cn(
            'text-right font-mono tabular-nums xl:w-14',
            dim || excess == null ? 'text-muted' : excess > 0 ? 'text-bull' : excess < 0 ? 'text-bear' : 'text-secondary',
          )}
        >
          {h ? fmtPct(excess) : placeholder}
        </span>
      </span>
      <span data-testid="list-beat" className={cn('text-right font-mono tabular-nums', dim ? 'text-muted' : 'text-secondary')}>
        <span className="mr-1 font-sans text-muted xl:hidden">勝 0050</span>
        {h ? fmtRatio(beat) : placeholder}
      </span>
      <span data-testid="list-samples" className="flex items-center justify-end gap-1 tabular-nums">
        <span className={cn('font-mono', dim ? 'text-muted' : 'text-secondary')}>
          {h ? `${h.sample_days} 天` : placeholder}
        </span>
        {legacy && <span className="rounded border border-dashed border-border px-1 text-3xs text-muted">舊版</span>}
        {low && <span className="rounded border border-border px-1 text-3xs text-muted">樣本少</span>}
      </span>
      {/* The transparent top padding overlaps the row, so the pointer can move onto the tooltip without it closing. */}
      <span
        className={cn(
          'absolute right-4 top-full z-20 -mt-3 hidden w-80 max-w-[calc(100%-2rem)] pt-2 group-hover/stats:block group-focus-visible/row:block',
          dismissed && '!hidden',
        )}
        onClick={event => event.stopPropagation()}
      >
        <span
          id={tooltipId}
          role="tooltip"
          className="block whitespace-pre-line rounded-md border border-border bg-elevated px-3 py-2 text-left text-2xs leading-5 text-secondary shadow-md"
        >
          {trackRecordText(source)}
        </span>
      </span>
    </span>
  )
}
