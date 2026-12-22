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
      screenerPickPerformance: vi.fn(() => new Promise(() => {})),
      screenerFunnel: vi.fn(),
    },
  }
})

function preset(id: string, name: string, source = 'builtin', executionBackend = 'matrix_native') {
  return {
    id, name, description: '', tags: [], params: [], entry_signals: [], exit_signals: [],
    source, execution_backend: executionBackend,
  }
}

const PRESETS = [
  preset('boll_breakout', '布林突破'),
  preset('oversold_bounce', '超跌反彈'),
  preset('strong_open', '強勢高開'),
  preset('high_turnover_surge', '高換手拉升'),
  preset('my_custom', '自訂突破', 'custom', 'polars_expr'),
  preset('my_ai', 'AI 選股', 'ai', 'matrix_native'),
  preset('my_combo', '組合策略', 'composite', 'composite'),
]

const ZERO = { total: 0, as_of: '2026-12-18', rows: [] }

function renderPage() {
  vi.mocked(api.screenerStrategies).mockResolvedValue({ presets: PRESETS, load_errors: [] } as any)
  vi.mocked(api.screenerCached).mockResolvedValue({
    as_of: '2026-12-18',
    results: {
      boll_breakout: { total: 1, as_of: '2026-12-18', rows: [{ symbol: '2330.TWSE', name: '台積電', close: 1000 }] },
      oversold_bounce: ZERO,
      my_custom: ZERO,
      my_ai: ZERO,
      my_combo: ZERO,
    },
    failures: { strong_open: { error: 'boom' } },
    today_ever_matched: null,
    today_ever_rows: null,
    updated_at: null,
  } as any)
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={['/strategies']}>
        <Strategies />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

function detailOf(name: string) {
  fireEvent.click(screen.getByRole('button', { name: `${name} 的細節` }))
  return screen.getByRole('button', { name: `${name} 的細節` }).closest('li')!
}

afterEach(() => {
  vi.clearAllMocks()
})

describe('策略清單的為何 0 檔入口', () => {
  it('只有今日 0 檔的策略有入口; 有選股、計算失敗與未執行的都沒有', async () => {
    renderPage()
    await screen.findByText('超跌反彈')

    for (const name of ['布林突破', '強勢高開', '高換手拉升']) {
      const item = detailOf(name)
      expect(within(item).queryByRole('button', { name: /為何 0 檔/ })).not.toBeInTheDocument()
    }

    const zero = detailOf('超跌反彈')
    expect(within(zero).getByRole('button', { name: /為何 0 檔/ })).toHaveAttribute('aria-expanded', 'false')
    expect(api.screenerFunnel).not.toHaveBeenCalled()
  })

  it('自訂、AI 與組合策略即使 0 檔也沒有入口', async () => {
    renderPage()
    await screen.findByText('自訂突破')

    for (const name of ['自訂突破', 'AI 選股', '組合策略']) {
      const item = detailOf(name)
      expect(within(item).getByText('基準日沒有任何標的符合這支策略的條件')).toBeInTheDocument()
      expect(within(item).queryByRole('button', { name: /為何 0 檔/ })).not.toBeInTheDocument()
    }
  })
})
