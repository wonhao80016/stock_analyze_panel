import { describe, expect, it } from 'vitest'
import type { ScreenerCached, StrategyDetail } from '@/lib/api'
import { bullOnlyPicked, matrixColumns, pickRanks, tallyConsensus } from './strategyConsensus'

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

const picks = (rows: Record<string, string[]>) =>
  Object.fromEntries(Object.entries(rows).map(([sid, symbols]) => [sid, {
    total: symbols.length, as_of: '2026-09-30', rows: symbols.map(symbol => ({ symbol })),
  }])) as unknown as ScreenerCached['results']

describe('pickRanks', () => {
  it('ranks each pick by its position in the strategy list, starting at 1', () => {
    const ranks = pickRanks(picks({ a: ['2330.TWSE', '2317.TWSE'], b: ['2317.TWSE'] }))
    expect(ranks.get('2330.TWSE')?.get('a')?.rank).toBe(1)
    expect(ranks.get('2317.TWSE')?.get('a')?.rank).toBe(2)
    expect(ranks.get('2317.TWSE')?.get('b')?.rank).toBe(1)
    expect(ranks.get('2330.TWSE')?.has('b')).toBe(false)
  })

  it('keeps the first rank when a strategy lists a symbol twice', () => {
    const ranks = pickRanks(picks({ a: ['2330.TWSE', '2317.TWSE', '2330.TWSE'] }))
    expect(ranks.get('2330.TWSE')?.get('a')?.rank).toBe(1)
  })

  it('tolerates a strategy without rows', () => {
    const results = { a: { total: 0, as_of: '2026-09-30' } } as unknown as ScreenerCached['results']
    expect(pickRanks(results).size).toBe(0)
  })
})

describe('matrixColumns', () => {
  const names: Record<string, string> = { a: '布林突破', b: 'MA 金叉', c: '趨勢突破' }
  const nameOf = (sid: string) => names[sid] ?? sid

  it('orders strategies by how many of the given stocks they picked, then by name', () => {
    const tally = tallyConsensus(picks({
      a: ['2330.TWSE'],
      b: ['2330.TWSE', '2317.TWSE'],
      c: ['2317.TWSE'],
    }))
    expect(matrixColumns(tally, nameOf)).toEqual(['b', 'a', 'c'])
  })

  it('only counts the stocks passed in, so filtered-out stocks add no columns', () => {
    const tally = tallyConsensus(picks({ a: ['2330.TWSE', '2317.TWSE'], b: ['2330.TWSE'], c: ['2317.TWSE'] }))
    const shown = tally.filter(p => p.row.symbol === '2330.TWSE')
    expect(matrixColumns(shown, nameOf)).toEqual(['a', 'b'])
  })

  it('leaves out excluded strategies because the tally already dropped them', () => {
    const tally = tallyConsensus(picks({ c: ['2330.TWSE'], a: ['2330.TWSE'], weak: ['2330.TWSE'] }), new Set(['weak']))
    expect(matrixColumns(tally, nameOf)).toEqual(['a', 'c'])
  })
})
