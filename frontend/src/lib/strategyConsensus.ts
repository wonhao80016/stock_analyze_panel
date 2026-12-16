import type { ScreenerCached, ScreenerCachedRow, StrategyDetail } from '@/lib/api'

export interface ConsensusPick {
  row: ScreenerCachedRow
  strategyIds: string[]
}

export function notRecommendedIds(presets: readonly StrategyDetail[]): Set<string> {
  return new Set(presets.filter(s => s.not_recommended).map(s => s.id))
}

/** Mirrors pick_grades.py: only these strategies lose their buys when the TAIEX closes below its MA60. */
export function bullOnlyPicked(results: ScreenerCached['results'], presets: readonly StrategyDetail[]): boolean {
  return presets.some(s => {
    const states = s.default_regime_filter?.states ?? []
    return states.includes('bull') && !states.includes('bear') && (results[s.id]?.rows?.length ?? 0) > 0
  })
}

function gradeRank(row: ScreenerCachedRow) {
  return row.grade === 'buy' ? 2 : row.grade === 'watch' ? 1 : 0
}

/** One entry per symbol with the strategies that picked it, most strategies first, then by change. */
export function tallyConsensus(
  results: ScreenerCached['results'],
  excluded: ReadonlySet<string> = new Set(),
): ConsensusPick[] {
  const bySymbol = new Map<string, ConsensusPick>()
  for (const [sid, result] of Object.entries(results)) {
    if (excluded.has(sid)) continue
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
