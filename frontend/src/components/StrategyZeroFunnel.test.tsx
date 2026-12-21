import { afterEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { StrategyZeroFunnel } from './StrategyZeroFunnel'
import { api, ApiError, type StrategyFunnel } from '@/lib/api'

vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api')
  return { ...actual, api: { ...actual.api, screenerFunnel: vi.fn() } }
})

const AS_OF = '2026-12-18'

function funnel(overrides: Partial<StrategyFunnel> = {}): StrategyFunnel {
  return {
    strategy_id: 'bollinger_squeeze',
    strategy_name: '布林收斂突破',
    as_of: AS_OF,
    universe_count: 687,
    funnel_total: 0,
    cached_total: 0,
    limit: 500,
    consistent: true,
    conditions: [
      {
        label: '前一根帶寬收斂 (80 日 20% 分位內)', unit: 'number', value_label: '前一根帶寬',
        threshold_label: '分位門檻', alone: 26, remaining: 26, only_missing: 0, only_missing_stocks: [],
      },
      {
        label: '收盤 > 布林上軌', unit: 'price', value_label: '收盤', threshold_label: '上軌',
        alone: 30, remaining: 0, only_missing: 2,
        only_missing_stocks: [
          { symbol: '2221.TPEX', name: '大甲', close: 127.5, value: 127.5, threshold: 131.2 },
          { symbol: '2231.TWSE', name: '為升', close: 78.5, value: 78.5, threshold: 80.01 },
        ],
      },
      {
        label: '量比 ≥ 1.5', unit: 'ratio', value_label: '量比', threshold_label: '門檻',
        alone: 106, remaining: 0, only_missing: 0, only_missing_stocks: [],
      },
    ],
    disjoint_pairs: [[0, 1]],
    ...overrides,
  }
}

function funnelTree(qc: QueryClient, listTotal: number, listAsOf: string, cacheVersion: number | null) {
  return (
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <StrategyZeroFunnel
          strategyId="bollinger_squeeze" listTotal={listTotal} listAsOf={listAsOf} cacheVersion={cacheVersion}
        />
      </MemoryRouter>
    </QueryClientProvider>
  )
}

function renderFunnel(listTotal = 0, listAsOf = AS_OF, cacheVersion: number | null = 1000) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const view = render(funnelTree(qc, listTotal, listAsOf, cacheVersion))
  return { ...view, rerenderWith: (version: number | null) => view.rerender(funnelTree(qc, listTotal, listAsOf, version)) }
}

function expand() {
  fireEvent.click(screen.getByRole('button', { name: /為何 0 檔/ }))
}

afterEach(() => {
  vi.clearAllMocks()
})

describe('為何 0 檔的條件漏斗', () => {
  it('預設收合, 展開前不呼叫後端', () => {
    renderFunnel()

    expect(screen.getByRole('button', { name: /為何 0 檔/ })).toHaveAttribute('aria-expanded', 'false')
    expect(api.screenerFunnel).not.toHaveBeenCalled()
  })

  it('展開時顯示計算中, 算完列出門檻內股票數與逐條件累積剩下的檔數', async () => {
    let resolve!: (value: StrategyFunnel) => void
    vi.mocked(api.screenerFunnel).mockReturnValue(new Promise(r => { resolve = r }))
    renderFunnel()

    expand()
    expect(screen.getByText('正在逐條件計算…')).toBeInTheDocument()
    expect(api.screenerFunnel).toHaveBeenCalledWith('bollinger_squeeze')

    resolve(funnel())
    expect(await screen.findByText('通過基本門檻的股票')).toBeInTheDocument()
    expect(screen.getByText('687')).toBeInTheDocument()
    const row = screen.getByTitle('收盤 > 布林上軌').parentElement!
    expect(within(row).getByText('0')).toBeInTheDocument()
    expect(within(row).getByText('單獨 30')).toBeInTheDocument()
    expect(screen.getByText('基準日 2026-12-18')).toBeInTheDocument()
    expect(screen.queryByText(/與今日結果不一致/)).not.toBeInTheDocument()
  })

  it('計算失敗時顯示後端原因並可重試', async () => {
    vi.mocked(api.screenerFunnel)
      .mockRejectedValueOnce(new ApiError('條件拆解與這支策略的選股條件不一致，無法顯示漏斗', 409, undefined, '/api/screener/funnel/bollinger_squeeze'))
      .mockResolvedValueOnce(funnel())
    renderFunnel()

    expand()
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('條件漏斗無法計算：條件拆解與這支策略的選股條件不一致')

    fireEvent.click(within(alert).getByRole('button', { name: '重試' }))
    expect(await screen.findByText('通過基本門檻的股票')).toBeInTheDocument()
  })

  it('漏斗剩下的檔數與快取不符時標示與今日結果不一致', async () => {
    vi.mocked(api.screenerFunnel).mockResolvedValue(
      funnel({ funnel_total: 3, cached_total: 0, consistent: false }),
    )
    renderFunnel()

    expand()
    expect(await screen.findByRole('status')).toHaveTextContent(
      '與今日結果不一致：漏斗算出 3 檔，策略結果是 0 檔',
    )
  })

  it('清單與漏斗的基準日不同時說明是日期不同, 不比檔數', async () => {
    vi.mocked(api.screenerFunnel).mockResolvedValue(funnel())
    renderFunnel(0, '2026-12-21')

    expand()
    const status = await screen.findByRole('status')
    expect(status).toHaveTextContent('與今日結果不一致：漏斗以 2026-12-18 計算，策略結果為 2026-12-21')
    expect(status).not.toHaveTextContent('檔')
  })

  it('快取重寫後重新查詢漏斗', async () => {
    vi.mocked(api.screenerFunnel).mockResolvedValue(funnel())
    const view = renderFunnel()

    expand()
    await screen.findByText('通過基本門檻的股票')
    expect(api.screenerFunnel).toHaveBeenCalledTimes(1)

    view.rerenderWith(2000)
    await waitFor(() => expect(api.screenerFunnel).toHaveBeenCalledTimes(2))
  })

  it('後端拒絕 (4xx) 時不重試', async () => {
    vi.mocked(api.screenerFunnel).mockRejectedValue(
      new ApiError('這支策略沒有條件漏斗', 404, undefined, '/api/screener/funnel/bollinger_squeeze'),
    )
    renderFunnel()

    expand()
    expect(await screen.findByRole('alert')).toHaveTextContent('這支策略沒有條件漏斗')
    expect(api.screenerFunnel).toHaveBeenCalledTimes(1)
  })

  it('服務暫時無法計算 (503) 時只重試一次', async () => {
    vi.mocked(api.screenerFunnel).mockRejectedValue(
      new ApiError('歷史行情讀取失敗', 503, undefined, '/api/screener/funnel/bollinger_squeeze'),
    )
    renderFunnel()

    expand()
    expect(await screen.findByRole('alert', {}, { timeout: 4000 })).toHaveTextContent('歷史行情讀取失敗')
    expect(api.screenerFunnel).toHaveBeenCalledTimes(2)
  })

  it('「差這一條」展開只差該條件的股票, 點擊連到個股頁', async () => {
    vi.mocked(api.screenerFunnel).mockResolvedValue(funnel())
    renderFunnel()

    expand()
    const chip = await screen.findByRole('button', { name: /差這一條：2 檔/ })
    expect(screen.queryByText('大甲')).not.toBeInTheDocument()

    fireEvent.click(chip)

    expect(screen.getByText('只差「收盤 > 布林上軌」的 2 檔')).toBeInTheDocument()
    const link = screen.getByRole('link', { name: /大甲/ })
    expect(link).toHaveAttribute('href', '/stocks/2221.TPEX')
    expect(within(link).getByText('2221')).toBeInTheDocument()
    expect(within(link).getByTitle('上櫃')).toBeInTheDocument()
    expect(within(link).getByText('收盤 127.50，上軌 131.20')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /為升/ })).toHaveAttribute('href', '/stocks/2231.TWSE')
  })

  it('條件比的就是收盤時, 股票列的收盤只出現一次', async () => {
    vi.mocked(api.screenerFunnel).mockResolvedValue(funnel({
      conditions: [
        funnel().conditions[1],
        {
          label: '量比 ≥ 1.5', unit: 'ratio', value_label: '量比', threshold_label: '門檻',
          alone: 106, remaining: 0, only_missing: 1,
          only_missing_stocks: [{ symbol: '2330.TWSE', name: '台積電', close: 1045, value: 1.2, threshold: 1.5 }],
        },
      ],
      disjoint_pairs: [],
    }))
    renderFunnel()

    expand()
    fireEvent.click(await screen.findByRole('button', { name: /差這一條：2 檔/ }))
    const closeRow = screen.getByRole('link', { name: /大甲/ })
    expect(closeRow.textContent?.match(/收盤/g)).toHaveLength(1)
    expect(within(closeRow).getByText('收盤 127.50，上軌 131.20')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /差這一條：1 檔/ }))
    const otherRow = screen.getByRole('link', { name: /台積電/ })
    expect(within(otherRow).getByText('量比 1.20 倍，門檻 1.50 倍')).toBeInTheDocument()
    expect(within(otherRow).getByText('收盤 1045.00')).toBeInTheDocument()
  })

  it('兩條件各有股票但沒有交集時用文字點出來', async () => {
    vi.mocked(api.screenerFunnel).mockResolvedValue(funnel())
    renderFunnel()

    expand()
    expect(await screen.findByText(
      '「前一根帶寬收斂 (80 日 20% 分位內)」26 檔、「收盤 > 布林上軌」30 檔，兩者沒有交集，所以第 2 條就歸零。',
    )).toBeInTheDocument()
  })

  it('沒有無交集的條件時不顯示交集說明', async () => {
    vi.mocked(api.screenerFunnel).mockResolvedValue(funnel({ disjoint_pairs: [] }))
    renderFunnel()

    expand()
    await screen.findByText('通過基本門檻的股票')
    expect(screen.queryByText(/沒有交集/)).not.toBeInTheDocument()
  })
})
