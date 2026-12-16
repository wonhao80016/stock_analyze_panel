import { afterEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { StrategyPickPerformance } from './StrategyPickPerformance'
import { api } from '@/lib/api'

vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api')
  return {
    ...actual,
    api: {
      ...actual.api,
      screenerPickPerformance: vi.fn(),
      screenerPickPerformanceDetail: vi.fn(),
      screenerPickBackfill: vi.fn(),
      screenerPickBackfillStatus: vi.fn(),
    },
  }
})

const METHOD = {
  entry: 'next_session_open', horizons: [1, 5, 10, 20], price_adjustment: 'forward_adjusted_incl_dividends',
  costs_included: false, slippage_included: false, exit_fill_simulated: false, return_unit: 'decimal',
}

// One crowded day makes the per-pick mean positive while most days lost money.
const CROWDED = {
  sample_count: 30, sample_days: 25, mean_return: 0.012, median_return: 0.008, positive_ratio: 0.7,
  adjustment_not_covered: 0, data_incomplete: 0, prices_incomplete: 0, stale_exit_count: 0, pending_count: 0,
  benchmark_sample_count: 30, mean_benchmark_return: 0.004, mean_excess_return: 0.008, beat_benchmark_ratio: 0.6,
  daily_mean_return: -0.0045, daily_median_return: -0.0061, daily_positive_ratio: 0.36,
  benchmark_sample_days: 25, daily_mean_benchmark_return: 0.0021, daily_mean_excess_return: -0.0066,
  daily_beat_benchmark_ratio: 0.32, max_day_share: 0.2, max_day_date: '2026-10-07',
}

function stats(horizons: Record<string, unknown>) {
  return {
    strategy_id: 'boll_breakout', signal_count: 40, signal_days: 30, filled_count: 40, not_filled_limit_up: 0,
    not_filled_no_trade: 0, limit_check_unknown: 0, pending_entry_count: 0, tracking_count: 0,
    completed_count: 40, entry_prices_incomplete_count: 0, entry_data_incomplete_count: 0, absent_count: 0,
    history_degraded_count: 0, excluded: { manifest_missing: 0, recorded_late: 0, universe_incomplete: 0 },
    horizons,
  }
}

function mockSummary(horizons: Record<string, unknown>) {
  vi.mocked(api.screenerPickPerformance).mockResolvedValue({
    method: { ...METHOD, benchmark: '0050.TWSE' },
    adjustment: { status: 'ok', reason: null, covered_through: '2026-11-24' },
    first_signal_date: '2026-09-02',
    last_signal_date: '2026-11-24',
    prices_through: '2026-11-24',
    strategies: [stats(horizons)],
    legacy_strategies: [],
    version_counts: { current: 40, legacy: 0 },
  } as any)
}

function renderPanel() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={qc}>
      <StrategyPickPerformance nameById={new Map([['boll_breakout', '布林突破']])} onPreview={() => {}} />
    </QueryClientProvider>,
  )
}

async function strategyRow() {
  return (await screen.findByRole('button', { name: '布林突破 的選股紀錄' })).closest('tr')!
}

afterEach(() => {
  vi.clearAllMocks()
})

describe('事後統計 — 每日等權', () => {
  it('主欄位顯示每日等權的數字, 欄名改為日的語意', async () => {
    mockSummary({ '1': CROWDED, '5': CROWDED, '10': CROWDED, '20': CROWDED })
    renderPanel()

    const row = within(await strategyRow())
    for (const name of ['每日平均報酬', '每日報酬中位數', '上漲日比例', '0050 每日平均報酬', '每日平均超額報酬', '勝過 0050 日比例']) {
      expect(screen.getByRole('columnheader', { name })).toBeInTheDocument()
    }
    expect(row.getByText('-0.45%')).toHaveClass('text-bear')
    expect(row.getByText('-0.61%')).toBeInTheDocument()
    expect(row.getByText('36.0%')).toBeInTheDocument()
    expect(row.getByText('+0.21%')).toBeInTheDocument()
    expect(row.getByText('-0.66%')).toHaveClass('text-bear')
    expect(row.getByText('32.0%')).toBeInTheDocument()
    expect(row.getByText('25 天／30 筆')).toBeInTheDocument()
    expect(row.queryByText('+1.20%')).not.toBeInTheDocument()
    expect(row.queryByText('70.0%')).not.toBeInTheDocument()
    expect(screen.getByText(/各欄為每日等權：同一訊號日的入選先平均成一個數/)).toBeInTheDocument()
  })

  it('滑鼠提示列出逐筆平均、中位數、正報酬比例、筆數與最大單日占比', async () => {
    mockSummary({ '1': CROWDED, '5': CROWDED, '10': CROWDED, '20': CROWDED })
    renderPanel()

    const cell = within(await strategyRow()).getByText('-0.45%')
    const tip = cell.getAttribute('title') ?? ''
    expect(tip).toContain('共 30 筆')
    expect(tip).toContain('平均 +1.20%')
    expect(tip).toContain('中位數 +0.80%')
    expect(tip).toContain('報酬為正比例 70.0%')
    expect(tip).toContain('勝過 0050 比例 60.0%')
    expect(tip).toContain('最大單日占比 20.0%（2026-10-07）')
    expect(within(await strategyRow()).getByText('32.0%')).toHaveAttribute('title', tip)
  })

  it('樣本少依所選持有期的訊號日數判定', async () => {
    const few = { ...CROWDED, sample_count: 6, sample_days: 5 }
    mockSummary({ '1': CROWDED, '5': CROWDED, '10': CROWDED, '20': few })
    renderPanel()

    const row = await strategyRow()
    expect(screen.getByRole('button', { name: 'T+20' })).toHaveAttribute('aria-pressed', 'true')
    expect(within(row).getByText('樣本少')).toBeInTheDocument()
    expect(row).toHaveClass('text-muted')

    fireEvent.click(screen.getByRole('button', { name: 'T+1' }))

    expect(within(row).queryByText('樣本少')).not.toBeInTheDocument()
    expect(row).toHaveClass('text-foreground')
  })

  it('只有部分訊號日有 0050 可比時註明比較天數', async () => {
    const partial = { ...CROWDED, benchmark_sample_days: 20 }
    mockSummary({ '1': partial, '5': partial, '10': partial, '20': partial })
    renderPanel()

    expect(within(await strategyRow()).getByText('比較 20 天')).toBeInTheDocument()
  })
})
