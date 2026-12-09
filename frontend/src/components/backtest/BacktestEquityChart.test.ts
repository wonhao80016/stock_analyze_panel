import { describe, expect, it } from 'vitest'
import { benchmarkLines, buildBacktestEquityOption } from './BacktestEquityChart'

const THEME = {
  text: '#aaa',
  textStrong: '#fff',
  grid: '#333',
  border: '#444',
  crosshair: '#555',
  crosshairLabelBg: '#111',
  tooltipBg: '#111',
  tooltipBorder: '#444',
  tooltipText: '#fff',
  infoBarBg: '#111',
  zoomFill: '#222',
  fillSubtle: '#222',
}

const EQUITY = [
  { date: '2025-01-02', value: 1_000_000 },
  { date: '2025-01-03', value: 1_050_000 },
  { date: '2025-01-06', value: 1_100_000 },
]
const DRAWDOWN = EQUITY.map(point => ({ date: point.date, value: 0 }))

describe('BacktestEquityChart', () => {
  it('將淨值與回撤對齊到各自日期', () => {
    const option = buildBacktestEquityOption(
      [{ date: '2025-01-02', value: 1_000_000 }, { date: '2025-01-03', value: 1_050_000 }],
      [{ date: '2025-01-02', value: 0 }, { date: '2025-01-03', value: -0.02 }],
      THEME,
    )

    expect(option.xAxis).toMatchObject({ data: ['2025-01-02', '2025-01-03'] })
    expect(option.series).toEqual(expect.arrayContaining([
      expect.objectContaining({ name: '策略淨值', data: [100, 105] }),
      expect.objectContaining({ name: '回撤', data: [0, -2] }),
    ]))
    expect(option.series).toHaveLength(2)
  })
})

describe('BacktestEquityChart 基準虛線', () => {
  const entries = [
    { id: 'taiex' as const, label: '加權指數', return: 0.02, excess: 0.08, status: 'ok' as const, reason: null, price_basis: 'price' as const, includes_dividends: false },
    { id: '0050_tr' as const, label: '0050 含息', return: 0.2, excess: -0.1, status: 'ok' as const, reason: null, price_basis: 'total_return' as const, includes_dividends: true },
  ]
  const curves = {
    taiex: [
      { date: '2025-01-02', value: 20000, close: 20000 },
      { date: '2025-01-03', value: 20200, close: 20200 },
      { date: '2025-01-06', value: 20400, close: 20400 },
    ],
    '0050_tr': [
      { date: '2025-01-02', value: 50, close: 50 },
      { date: '2025-01-06', value: 60, close: 60 },
    ],
  }

  it('兩條基準從初始資金起算, 以虛線畫在淨值的同一尺度並列入圖例', () => {
    const option = buildBacktestEquityOption(EQUITY, DRAWDOWN, THEME, benchmarkLines(entries, curves), 1_000_000)
    const series = option.series as any[]

    expect((option.legend as any).data).toEqual(['策略淨值', '加權指數', '0050 含息', '回撤'])
    const taiex = series.find(item => item.name === '加權指數')
    const etf = series.find(item => item.name === '0050 含息')
    expect(taiex.data).toEqual([100, 101, 102])
    expect(taiex.lineStyle.type).toBe('dashed')
    expect(etf.data[0]).toBe(100)
    expect(etf.data[1]).toBeNull()
    expect(etf.data[2]).toBeCloseTo(120)
    expect(etf.lineStyle.type).toBe('dashed')
  })

  it('首筆淨值不等於初始資金時, 基準仍以初始資金換算到同一尺度', () => {
    const equity = [{ date: '2025-01-02', value: 998_000 }, { date: '2025-01-03', value: 1_000_000 }]
    const option = buildBacktestEquityOption(equity, [], THEME, benchmarkLines(entries.slice(0, 1), curves), 1_000_000)
    const taiex = (option.series as any[]).find(item => item.name === '加權指數')

    expect(taiex.data[0]).toBeCloseTo(1_000_000 / 998_000 * 100)
    expect(taiex.data[1]).toBeCloseTo(1_010_000 / 998_000 * 100)
  })

  it('基準缺少起始日或沒有初始資金時不畫該線', () => {
    const late = { taiex: curves.taiex.slice(1), '0050_tr': curves['0050_tr'] }

    const option = buildBacktestEquityOption(EQUITY, DRAWDOWN, THEME, benchmarkLines(entries, late), 1_000_000)
    expect((option.legend as any).data).toEqual(['策略淨值', '0050 含息', '回撤'])

    const noCapital = buildBacktestEquityOption(EQUITY, DRAWDOWN, THEME, benchmarkLines(entries, curves), null)
    expect(noCapital.series).toHaveLength(2)
  })

  it('舊版結果沒有基準清單時只畫淨值與回撤', () => {
    expect(benchmarkLines(undefined, curves)).toEqual([])
    expect(benchmarkLines(entries, undefined)).toEqual([])
  })
})
