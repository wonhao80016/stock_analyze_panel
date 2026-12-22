import { afterEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter, useSearchParams } from 'react-router-dom'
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
    },
  }
})

vi.mock('@/components/StockPreviewDialog', () => ({
  StockPreviewDialog: ({ symbol }: { symbol: string }) => <div>preview:{symbol}</div>,
}))

function SearchProbe() {
  const [params] = useSearchParams()
  return <output data-testid="search">{params.toString()}</output>
}

function renderPage(path = '/strategies') {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[path]}>
        <Strategies />
        <SearchProbe />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

const preset = (id: string, name: string, extra: Record<string, unknown> = {}) =>
  ({ id, name, description: '', tags: [], params: [], entry_signals: [], exit_signals: [], ...extra })

function mockPicks() {
  vi.mocked(api.screenerStrategies).mockResolvedValue({
    presets: [
      preset('a', '布林突破', { limit: 2 }),
      preset('b', 'MA 金叉'),
      preset('c', '趨勢突破'),
      preset('weak', '弱勢策略', { not_recommended: { reason: '落後大盤' } }),
    ],
    load_errors: [],
  } as any)
  const tsmc = { symbol: '2330.TWSE', name: '台積電', close: 1000, change_pct: 0.02, grade: 'buy', score: 3 }
  const hon = { symbol: '2317.TWSE', name: '鴻海', close: 200, change_pct: 0.01, grade: 'buy', score: 2 }
  const cement = { symbol: '1101.TWSE', name: '台泥', close: 40, change_pct: -0.01, grade: 'watch', score: 1 }
  vi.mocked(api.screenerCached).mockResolvedValue({
    as_of: '2026-09-22',
    results: {
      a: { total: 2, as_of: '2026-09-22', rows: [tsmc, hon] },
      b: { total: 3, as_of: '2026-09-22', rows: [hon, tsmc, cement] },
      c: { total: 1, as_of: '2026-09-22', rows: [tsmc] },
      weak: { total: 2, as_of: '2026-09-22', rows: [tsmc, cement] },
    },
    grading: { top_n: 5, market_filter: 'applied' },
    updated_at: null,
  } as any)
}

async function openPanel() {
  return (await screen.findByText('多策略共振')).closest('section')!
}

const rowNames = (panel: HTMLElement) =>
  within(panel).getAllByRole('button', { name: /^查看 .* 走勢$/ }).map(b => b.getAttribute('aria-label'))

afterEach(() => {
  vi.clearAllMocks()
})

describe('策略庫 — 共振矩陣', () => {
  it('預設是清單, 切到矩陣後網址記住, 切回清單後移除', async () => {
    mockPicks()
    renderPage()
    const panel = await openPanel()
    const listButton = within(panel).getByRole('button', { name: '清單' })
    const matrixButton = within(panel).getByRole('button', { name: '矩陣' })
    expect(listButton).toHaveAttribute('aria-pressed', 'true')
    expect(within(panel).queryByRole('table')).not.toBeInTheDocument()

    fireEvent.click(matrixButton)

    expect(matrixButton).toHaveAttribute('aria-pressed', 'true')
    expect(within(panel).getByRole('table')).toBeInTheDocument()
    expect(screen.getByTestId('search')).toHaveTextContent('consensus=matrix')

    fireEvent.click(listButton)

    expect(within(panel).queryByRole('table')).not.toBeInTheDocument()
    expect(screen.getByTestId('search')).not.toHaveTextContent('consensus')
  })

  it('網址帶 consensus=matrix 時直接顯示矩陣', async () => {
    mockPicks()
    renderPage('/strategies?consensus=matrix')
    const panel = await openPanel()
    expect(within(panel).getByRole('table')).toBeInTheDocument()
  })

  it('矩陣列出與清單相同的個股與順序, 並跟著門檻與必須命中變化', async () => {
    mockPicks()
    renderPage()
    const panel = await openPanel()
    const listed = rowNames(panel)

    fireEvent.click(within(panel).getByRole('button', { name: '矩陣' }))
    expect(rowNames(panel)).toEqual(listed)

    fireEvent.click(within(panel).getByRole('button', { name: /≥3 支/ }))
    expect(rowNames(panel)).toEqual(['查看 台積電 走勢'])

    fireEvent.click(within(panel).getByRole('button', { name: /≥2 支/ }))
    expect(rowNames(panel)).toEqual(listed)
    fireEvent.click(within(panel).getByRole('checkbox', { name: '趨勢突破' }))
    expect(rowNames(panel)).toEqual(['查看 台積電 走勢'])
  })

  it('包含不建議策略時才出現該欄, 票數顯示全部與扣除後', async () => {
    mockPicks()
    renderPage('/strategies?consensus=matrix')
    const panel = await openPanel()
    const table = within(panel).getByRole('table')
    expect(within(table).queryByTitle('弱勢策略')).not.toBeInTheDocument()
    const tsmcRow = () => within(panel).getByRole('button', { name: '查看 台積電 走勢' }).closest('tr')!
    expect(within(tsmcRow()).getByRole('cell', { name: '3 票' })).toBeInTheDocument()

    fireEvent.click(within(panel).getByRole('checkbox', { name: '包含不建議策略' }))

    expect(within(within(panel).getByRole('table')).getByTitle('弱勢策略')).toBeInTheDocument()
    expect(within(tsmcRow()).getByRole('cell', { name: '全部 4 票，扣除不建議後 3 票' })).toHaveTextContent('4 → 3')

    fireEvent.click(within(panel).getByRole('checkbox', { name: '包含不建議策略' }))

    expect(within(within(panel).getByRole('table')).queryByTitle('弱勢策略')).not.toBeInTheDocument()
  })

  it('包含不建議策略時, 矩陣與清單列出同一批個股, 含只靠不建議策略才達門檻的', async () => {
    mockPicks()
    renderPage()
    const panel = await openPanel()
    fireEvent.click(within(panel).getByRole('checkbox', { name: '包含不建議策略' }))
    const listed = rowNames(panel)
    expect(listed).toContain('查看 台泥 走勢')

    fireEvent.click(within(panel).getByRole('button', { name: '矩陣' }))

    expect(rowNames(panel)).toEqual(listed)
    const cementRow = within(panel).getByRole('button', { name: '查看 台泥 走勢' }).closest('tr')!
    expect(within(cementRow).getByRole('cell', { name: '全部 2 票，扣除不建議後 1 票' })).toHaveTextContent('2 → 1')
  })

  it('矩陣檢視仍看得到選股上限提示', async () => {
    mockPicks()
    renderPage('/strategies?consensus=matrix')
    const panel = await openPanel()
    expect(within(panel).getByRole('table')).toBeInTheDocument()
    expect(within(panel).getByText(/布林突破 已達各自的選股上限/)).toBeInTheDocument()
  })

  it('點矩陣的列頭開啟與清單相同的個股預覽', async () => {
    mockPicks()
    renderPage('/strategies?consensus=matrix')
    const panel = await openPanel()
    fireEvent.click(within(panel).getByRole('button', { name: '查看 鴻海 走勢' }))
    expect(screen.getByText('preview:2317.TWSE')).toBeInTheDocument()
  })
})
