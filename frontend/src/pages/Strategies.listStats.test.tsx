import { afterEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { Strategies } from './Strategies'
import { api } from '@/lib/api'

vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api')
  return {
    ...actual,
    api: {
      ...actual.api,
      screenerStrategies: vi.fn(),
      screenerCached: vi.fn(),
      screenerPickPerformance: vi.fn(),
      screenerFunnel: vi.fn(),
    },
  }
})

function preset(id: string, name: string, extra: Record<string, unknown> = {}) {
  return {
    id, name, description: '', tags: [], params: [], entry_signals: [], exit_signals: [],
    source: 'builtin', execution_backend: 'matrix_native', ...extra,
  }
}

const PRESETS = [
  preset('steady', '穩定策略'),
  preset('fresh', '新上線策略'),
  preset('quiet', '安靜策略'),
  preset('newbie', '新手策略'),
  preset('empty', '空白策略'),
  preset('edge', '邊界策略'),
  preset('weak', '弱勢策略', { not_recommended: { reason: '落後大盤' } }),
]

function result(total: number) {
  return {
    total,
    as_of: '2026-12-22',
    rows: Array.from({ length: total }, (_, i) => ({ symbol: `${1101 + i}.TWSE`, name: `股${i}`, close: 10 })),
  }
}

function twenty(sampleDays: number, excess: number | null, beat: number | null, compared = sampleDays) {
  return {
    sample_count: sampleDays * 2,
    sample_days: sampleDays,
    mean_return: null, median_return: null, positive_ratio: null,
    adjustment_not_covered: 0, data_incomplete: 0, prices_incomplete: 0, stale_exit_count: 0, pending_count: 0,
    benchmark_sample_days: compared,
    daily_mean_excess_return: excess,
    daily_beat_benchmark_ratio: beat,
  }
}

function stats(id: string, h20: ReturnType<typeof twenty>) {
  return { strategy_id: id, horizons: { '1': h20, '5': h20, '10': h20, '20': h20 } }
}

const DATES = ['2026-12-17', '2026-12-18', '2026-12-19', '2026-12-22']

function summary() {
  return {
    method: {}, adjustment: { status: 'ok', reason: null, covered_through: '2026-12-22' },
    first_signal_date: '2026-09-02', last_signal_date: '2026-12-22', prices_through: '2026-12-22',
    strategies: [
      stats('steady', twenty(24, -0.0123, 0.375)),
      stats('fresh', twenty(3, 0.0456, 1)),
      stats('weak', twenty(30, 0.002, 0.6)),
      stats('newbie', twenty(1, 0.03, 1)),
      stats('empty', twenty(0, null, null)),
      // The backend always emits a current-version entry, with zero days when only legacy records exist.
      stats('quiet', twenty(0, null, null)),
      stats('edge', twenty(20, 0.011, 0.55)),
    ],
    legacy_strategies: [
      stats('steady', twenty(58, 0.07, 0.8)),
      stats('quiet', twenty(200, 0.09, 0.9)),
      stats('newbie', twenty(5, -0.02, 0.4)),
      stats('edge', twenty(40, -0.05, 0.1)),
    ],
    pick_counts: {
      dates: DATES,
      strategies: {
        steady: { counts: [4, 0, null, 7], version_status: ['legacy', 'current', null, 'current'] },
        fresh: { counts: [null, null, 1, 2], version_status: [null, null, 'current', 'current'] },
        weak: { counts: [1, 1, 1, 1], version_status: ['current', 'current', 'current', 'current'] },
      },
    },
  }
}

function renderPage(performance: Promise<unknown> = Promise.resolve(summary())) {
  vi.mocked(api.screenerStrategies).mockResolvedValue({ presets: PRESETS, load_errors: [] } as any)
  vi.mocked(api.screenerCached).mockResolvedValue({
    as_of: '2026-12-22',
    results: { steady: result(7), fresh: result(2), quiet: result(0), newbie: result(0), empty: result(0), edge: result(0), weak: result(1) },
    updated_at: null,
  } as any)
  vi.mocked(api.screenerPickPerformance).mockReturnValue(performance as any)
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={['/strategies']}>
        <Strategies />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

function rowOf(name: string) {
  return screen.getByRole('button', { name: `${name} 的細節` })
}

afterEach(() => {
  vi.clearAllMocks()
})

describe('策略清單每列的事後表現', () => {
  it('同一列顯示今日檔數、近 60 日長條、T+20 超額、勝過 0050 日比例與樣本天數', async () => {
    renderPage()
    await screen.findByRole('button', { name: '穩定策略 的細節' })
    const row = rowOf('穩定策略')
    await within(row).findByText('-1.23%')

    expect(within(row).getByText('7 檔')).toBeInTheDocument()
    expect(within(row).getByTestId('list-excess')).toHaveClass('text-bear')
    expect(within(row).getByTestId('list-beat')).toHaveTextContent('38%')
    expect(within(row).getByTestId('list-samples')).toHaveTextContent('24 天')
    expect(within(row).queryByText('樣本少')).not.toBeInTheDocument()

    const positive = rowOf('新上線策略')
    expect(within(positive).getByText('+4.56%')).toBeInTheDocument()

    expect(screen.getByText('T+20 每日等權超額（對 0050）')).toBeInTheDocument()
    expect(screen.getByText('近 60 個交易日每日檔數')).toBeInTheDocument()
  })

  it('目前版本滿 20 天時用目前版本, 不混入舊版數字', async () => {
    renderPage()
    const row = await screen.findByRole('button', { name: '穩定策略 的細節' })
    await within(row).findByText('-1.23%')

    expect(within(row).queryByText('+7.00%')).not.toBeInTheDocument()
    expect(within(row).queryByText('舊版')).not.toBeInTheDocument()
    expect(within(row).getByTestId('list-excess')).toHaveClass('text-bear')
    expect(within(row).getByTestId('list-beat')).toHaveClass('text-secondary')
    const tip = document.getElementById(row.getAttribute('aria-describedby')!)!.textContent!
    expect(tip).toContain('T+20 事後統計（目前版本）')
    expect(tip).not.toContain('58 天')
  })

  it('目前版本恰好 20 天時已用目前版本', async () => {
    renderPage()
    const edge = await screen.findByRole('button', { name: '邊界策略 的細節' })
    await within(edge).findByText('+1.10%')

    expect(within(edge).getByTestId('list-samples')).toHaveTextContent('20 天')
    expect(within(edge).queryByText('舊版')).not.toBeInTheDocument()
    expect(within(edge).queryByText('樣本少')).not.toBeInTheDocument()
    expect(within(edge).queryByText('-5.00%')).not.toBeInTheDocument()
  })

  it('目前版本未滿 20 天時改用舊版, 標「舊版」並淡化, 說明框寫出兩版天數', async () => {
    renderPage()
    const quiet = await screen.findByRole('button', { name: '安靜策略 的細節' })
    await within(quiet).findByText('+9.00%')

    expect(within(quiet).getByTestId('list-samples')).toHaveTextContent('200 天')
    expect(within(quiet).getByText('舊版')).toBeInTheDocument()
    expect(within(quiet).queryByText('樣本少')).not.toBeInTheDocument()
    expect(within(quiet).getByTestId('list-excess')).toHaveClass('text-muted')
    expect(within(quiet).getByTestId('list-excess')).not.toHaveClass('text-bull')
    expect(within(quiet).getByTestId('list-beat')).toHaveClass('text-muted')
    expect(within(quiet).getByTestId('list-beat')).toHaveTextContent('90%')
    const tip = document.getElementById(quiet.getAttribute('aria-describedby')!)!.textContent!
    expect(tip).toContain('T+20 事後統計（舊版）')
    expect(tip).toContain('目前版本 0 天，未滿 20 天，改顯示舊版 200 天')
    expect(tip).toContain('與「事後統計」分頁的「舊版」相同')
  })

  it('兩版都不足 20 天時標「樣本少」; 舊版沒有資料時才留在目前版本', async () => {
    renderPage()
    const newbie = await screen.findByRole('button', { name: '新手策略 的細節' })
    await within(newbie).findByText('-2.00%')

    expect(within(newbie).getByTestId('list-samples')).toHaveTextContent('5 天')
    expect(within(newbie).getByText('舊版')).toBeInTheDocument()
    expect(within(newbie).getByText('樣本少')).toBeInTheDocument()
    expect(within(newbie).getByTestId('list-excess')).toHaveClass('text-muted')
    expect(within(newbie).getByTestId('list-beat')).toHaveClass('text-muted')
    expect(document.getElementById(newbie.getAttribute('aria-describedby')!)!.textContent)
      .toContain('目前版本 1 天，未滿 20 天，改顯示舊版 5 天')

    const fresh = rowOf('新上線策略')
    expect(within(fresh).getByText('+4.56%')).toBeInTheDocument()
    expect(within(fresh).getByTestId('list-samples')).toHaveTextContent('3 天')
    expect(within(fresh).getByText('樣本少')).toBeInTheDocument()
    expect(within(fresh).queryByText('舊版')).not.toBeInTheDocument()
    expect(within(fresh).getByTestId('list-excess')).toHaveClass('text-muted')
  })

  it('兩版都沒有已結算的日子時三欄顯示 —', async () => {
    renderPage()
    const empty = await screen.findByRole('button', { name: '空白策略 的細節' })
    await within(rowOf('穩定策略')).findByText('-1.23%')

    expect(within(empty).getByTestId('list-excess')).toHaveTextContent('—')
    expect(within(empty).getByTestId('list-beat')).toHaveTextContent('—')
    expect(within(empty).getByTestId('list-samples')).toHaveTextContent('—')
    expect(within(empty).queryByText('樣本少')).not.toBeInTheDocument()
    expect(within(empty).queryByText('舊版')).not.toBeInTheDocument()
    expect(document.getElementById(empty.getAttribute('aria-describedby')!)!.textContent)
      .toContain('目前版本與舊版都沒有 T+20 已結算的訊號日')
  })

  it('長條的無紀錄日留空, 和 0 檔的貼底細線分開; 最新一天用強調色, 舊版紀錄較淡', async () => {
    renderPage()
    await screen.findByRole('button', { name: '穩定策略 的細節' })
    const row = rowOf('穩定策略')
    await within(row).findByText('-1.23%')

    const spark = within(row).getByTestId('pick-count-spark')
    expect(spark.parentElement).toHaveAttribute('aria-hidden', 'true')
    const bars = Array.from(spark.querySelectorAll<HTMLElement>('[data-count]'))
    expect(bars.map(b => b.dataset.count)).toEqual(['4', '0', 'none', '7'])
    expect(bars[0]).toHaveClass('bg-muted/35')
    expect(bars[1].style.height).toBe('1px')
    expect(bars[1]).toHaveClass('bg-muted')
    expect(bars[2].style.height).toBe('')
    expect(bars[2].className).not.toMatch(/bg-/)
    expect(bars[3]).toHaveClass('bg-accent')
    expect(bars[3].style.height).toBe('100%')

    const quiet = within(rowOf('安靜策略')).getByTestId('pick-count-spark')
    expect(Array.from(quiet.querySelectorAll<HTMLElement>('[data-count]')).map(b => b.dataset.count))
      .toEqual(['none', 'none', 'none', 'none'])
  })

  it('不建議策略收合在清單底部的群組, 展開後列的樣式與其他相同', async () => {
    renderPage()
    await screen.findByRole('button', { name: '穩定策略 的細節' })

    const group = screen.getByRole('button', { name: /不建議策略（1 支）/ })
    expect(group).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByRole('button', { name: '弱勢策略 的細節' })).not.toBeInTheDocument()
    const items = screen.getAllByRole('listitem')
    expect(items[items.length - 1]).toContainElement(group)

    fireEvent.click(group)
    expect(group).toHaveAttribute('aria-expanded', 'true')
    const weak = rowOf('弱勢策略')
    expect(weak.className).toBe(rowOf('穩定策略').className)
    expect(within(weak).getByText('不建議')).toBeInTheDocument()
    expect(within(weak).getByTestId('list-samples')).toHaveTextContent('30 天')

    fireEvent.click(group)
    expect(screen.queryByRole('button', { name: '弱勢策略 的細節' })).not.toBeInTheDocument()
  })

  it('0 檔策略留在原位, 展開後仍有「為何 0 檔」入口', async () => {
    renderPage()
    await screen.findByRole('button', { name: '安靜策略 的細節' })
    const names = screen.getAllByRole('button', { name: / 的細節$/ }).map(b => b.getAttribute('aria-label'))
    expect(names).toEqual(['穩定策略 的細節', '新上線策略 的細節', '安靜策略 的細節', '新手策略 的細節', '空白策略 的細節', '邊界策略 的細節'])

    fireEvent.click(rowOf('安靜策略'))
    const item = rowOf('安靜策略').closest('li')!
    expect(within(item).getByRole('button', { name: /為何 0 檔/ })).toBeInTheDocument()
  })

  it('列的說明寫明口徑與版本範圍, 鍵盤選到該列時也讀得到', async () => {
    renderPage()
    await screen.findByRole('button', { name: '穩定策略 的細節' })
    const row = rowOf('穩定策略')
    await within(row).findByText('-1.23%')

    const tooltip = document.getElementById(row.getAttribute('aria-describedby')!)!
    expect(tooltip).toHaveAttribute('role', 'tooltip')
    const text = tooltip.textContent!
    for (const phrase of ['隔日開盤進場', '持有 20 個交易日', '毛報酬', '每日等權', '0050（含息）', '只計目前版本']) {
      expect(text).toContain(phrase)
    }
    expect(text).toContain('勝過 0050：9／24 日（37.5%）')
    expect(text).toContain('近 4 日每日入選檔數：2026-12-17 ～ 2026-12-22，最高 7 檔，最新 7 檔，1 日無紀錄或未能計算，1 日為舊版紀錄')
    expect(row).toHaveAccessibleDescription(expect.stringContaining('只計目前版本'))
    expect(row).toHaveAccessibleDescription(expect.stringContaining('最高 7 檔，最新 7 檔'))
  })

  it('說明框可按 Esc 關閉, 再次移入或聚焦時恢復', async () => {
    renderPage()
    const row = await screen.findByRole('button', { name: '穩定策略 的細節' })
    await within(row).findByText('-1.23%')
    const popup = document.getElementById(row.getAttribute('aria-describedby')!)!.parentElement!
    expect(popup).not.toHaveClass('!hidden')

    fireEvent.keyDown(document, { key: 'Escape' })
    expect(popup).toHaveClass('!hidden')
    fireEvent.mouseEnter(within(row).getByTestId('list-excess'))
    expect(popup).not.toHaveClass('!hidden')

    fireEvent.keyDown(document, { key: 'Escape' })
    expect(popup).toHaveClass('!hidden')
    fireEvent.focusIn(row)
    expect(popup).not.toHaveClass('!hidden')
  })

  it('說明框以列的摘要按鈕定位, 展開細節時不會跑到細節下方', async () => {
    renderPage()
    const row = await screen.findByRole('button', { name: '穩定策略 的細節' })
    fireEvent.click(row)
    const popup = document.getElementById(row.getAttribute('aria-describedby')!)!.parentElement!
    expect(row).toHaveClass('relative')
    expect(row).toContainElement(popup)
    expect(row.closest('li')).not.toHaveClass('relative')

  })

  it('事後統計讀取中顯示 …, 清單本身照常顯示', async () => {
    renderPage(new Promise(() => {}))
    const row = await screen.findByRole('button', { name: '穩定策略 的細節' })
    expect(within(row).getByTestId('list-excess')).toHaveTextContent('…')
    expect(within(row).getByText('7 檔')).toBeInTheDocument()
  })

  it('事後統計讀取失敗時表現欄位顯示 —, 圖例說明原因', async () => {
    renderPage(Promise.reject(new Error('boom')))
    expect(await screen.findByText(/事後統計暫時無法讀取，表現欄位顯示 —/)).toBeInTheDocument()
    const row = rowOf('穩定策略')
    expect(within(row).getByTestId('list-excess')).toHaveTextContent('—')
    expect(within(row).getByTestId('list-samples')).toHaveTextContent('—')
    expect(within(row).getByText('7 檔')).toBeInTheDocument()
  })
})
