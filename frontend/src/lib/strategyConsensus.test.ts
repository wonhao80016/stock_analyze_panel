import { describe, expect, it } from 'vitest'
import type { ScreenerCached, StrategyDetail } from '@/lib/api'
import { bullOnlyPicked } from './strategyConsensus'

const preset = (id: string, states?: string[]) =>
  ({ id, name: id, default_regime_filter: states ? { states } : null }) as unknown as StrategyDetail

const results = (picked: Record<string, number>) =>
  Object.fromEntries(Object.entries(picked).map(([sid, n]) => [sid, {
    total: n, as_of: '2026-09-30', rows: Array.from({ length: n }, (_, i) => ({ symbol: `${1000 + i}.TWSE` })),
  }])) as unknown as ScreenerCached['results']

describe('bullOnlyPicked', () => {
  const presets = [preset('trend', ['bull']), preset('both', ['bull', 'bear']), preset('reversal')]

  it('is true only when a bull-only strategy has picks', () => {
    expect(bullOnlyPicked(results({ trend: 2 }), presets)).toBe(true)
    expect(bullOnlyPicked(results({ trend: 0, both: 3, reversal: 1 }), presets)).toBe(false)
    expect(bullOnlyPicked(results({ trend: 2 }), [])).toBe(false)
  })
})
