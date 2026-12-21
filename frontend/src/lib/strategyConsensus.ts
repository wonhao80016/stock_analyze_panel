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

export interface RankedPick {
  rank: number
  row: ScreenerCachedRow
}

/** Symbol -> strategy id -> 1-based position of the row in the cached list, the rank assign_grades grades by. */
export function pickRanks(results: ScreenerCached['results']): Map<string, Map<string, RankedPick>> {
  const bySymbol = new Map<string, Map<string, RankedPick>>()
  for (const [sid, result] of Object.entries(results)) {
    for (const [index, row] of (result?.rows ?? []).entries()) {
      let ranks = bySymbol.get(row.symbol)
      if (!ranks) bySymbol.set(row.symbol, ranks = new Map())
      if (!ranks.has(sid)) ranks.set(sid, { rank: index + 1, row })
    }
  }
  return bySymbol
}

/** Strategies that picked any of these stocks, most picks among them first, then by name. */
export function matrixColumns(
  picks: readonly ConsensusPick[],
  nameOf: (sid: string) => string,
): string[] {
  const hits = new Map<string, number>()
  for (const { strategyIds } of picks) {
    for (const sid of strategyIds) hits.set(sid, (hits.get(sid) ?? 0) + 1)
  }
  return [...hits.keys()].sort((a, b) =>
    hits.get(b)! - hits.get(a)! || nameOf(a).localeCompare(nameOf(b), 'zh-Hant'))
}
