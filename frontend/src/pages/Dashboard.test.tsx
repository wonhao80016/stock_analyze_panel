// Phase 8C-D — Legacy Product Removal: 中國 A 股 legacy 大盤看板整段已隨產品
// 介面移除, show_ashare_legacy_features 開關本身也已移除, Dashboard 全站僅
// 剩台股內容, 不再有任何 legacy 開關/查詢殘留。
//
// Phase 8C-B — Dashboard Market Clarity 回歸測試
// 涵蓋：市場強弱摘要、產業強弱 top/bottom、自選股快覽 (empty/populated)、
// 市場或產業查詢失敗時 Dashboard 仍可渲染不白屏。
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { Dashboard } from './Dashboard'
import { api } from '@/lib/api'
import { INVESTMENT_DISCLAIMER } from '@/lib/disclaimer'

function buildMarketIntelligence(overrides: Partial<Record<string, any>> = {}) {
  return {
    trade_date: '2026-09-05',
    generated_at: '2026-09-05T14:00:00Z',
    market_totals: {
      supported_count: 1000, snapshot_row_count: 950, traded_count: 950,
      advance_count: 600, decline_count: 300, flat_count: 50, uncompared_count: 0,
      upper_limit_count: 8, lower_limit_count: 2, turnover: 350_000_000_000,
    },
    by_exchange: { twse: {} as any, tpex: {} as any },
    by_instrument: { stock: {} as any, etf: {} as any },
    institutional: { trade_date: '2026-09-05', foreign_net_amount: 39_016_214_118, investment_trust_net_amount: 6_087_155_186, dealer_net_amount: 1_896_636_845, total_net_amount: 47_000_006_149, twse: null, tpex: null, status: 'current' },
    margin: { trade_date: '2026-09-05', row_count: 900, margin_balance: 0, margin_balance_change: 0, short_balance: 0, short_balance_change: 0, aggregate_short_margin_ratio: 5, status: 'current' },
    indexes: { taiex: null, tpex_index: null },
    data_quality: { target_trade_date: '2026-09-05', previous_trade_date: '2026-09-04', overall_status: 'complete', universe_supported_symbols: 1000, daily_snapshot_symbols: 950, missing_symbols_count: 0 },
    ...overrides,
  }
}

function buildIndustry(industry: string, avgChangePct: number) {
  return {
    industry, supported_symbol_count: 10, snapshot_symbol_count: 10, traded_symbol_count: 10,
    comparable_symbol_count: 10, turnover: 1_000_000, turnover_share: 0.05,
    advance_count: avgChangePct >= 0 ? 8 : 2, decline_count: avgChangePct >= 0 ? 2 : 8, flat_count: 0,
    uncompared_count: 0, advance_ratio: avgChangePct >= 0 ? 0.8 : 0.2, decline_ratio: avgChangePct >= 0 ? 0.2 : 0.8,
    average_change_pct: avgChangePct, median_change_pct: avgChangePct,
    foreign_net: null, investment_trust_net: null, dealer_net: null,
    margin_balance_change: null, short_balance_change: null,
    relative_strength_5d: null, relative_strength_20d: null,
    relative_strength_5d_comparable_count: 0, relative_strength_20d_comparable_count: 0,
    top_gainers: [], top_losers: [], top_turnover: [],
  }
}

function buildIndustryIntelligence(industries: ReturnType<typeof buildIndustry>[]) {
  return {
    trade_date: '2026-09-05',
    generated_at: '2026-09-05T14:00:00Z',
    market_reference: { trade_date: '2026-09-05', total_stock_turnover: 1, market_equal_weight_return_5d: null, market_equal_weight_return_20d: null, comparable_stocks_5d_count: 0, comparable_stocks_20d_count: 0 },
    industries,
    data_quality: {
      target_trade_date: '2026-09-05', previous_trade_date: '2026-09-04', base_date_5d: null, base_date_20d: null,
      supported_stock_count: industries.length, classified_stock_count: industries.length, unclassified_stock_count: 0,
      etfs_excluded_count: 0, industry_count: industries.length, classification_coverage_pct: 100,
      daily_status: 'current', institutional_status: 'current', margin_status: 'current', overall_status: 'complete',
    },
  }
}

function buildWatchlistEnriched(rows: any[]) {
  return { rows, as_of: '2026-09-05', elapsed_ms: 1 }
}

vi.mock('@/lib/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api')>()),
  api: {
    taiwanDataStatus: vi.fn().mockResolvedValue({
      daily_as_of: null,
      institutional_as_of: null,
      margin_as_of: null,
      target_latest_trading_date: '2026-09-01',
      is_fully_current: false,
      daily_status: 'unavailable',
      institutional_status: 'unavailable',
      margin_status: 'unavailable',
      daily_days_behind: 0,
      institutional_days_behind: 0,
      margin_days_behind: 0,
      scheduler_enabled: true,
      scheduled_update_time: '16:30',
      scheduled_timezone: 'Asia/Taipei',
    }),
    alertsList: vi.fn().mockResolvedValue({ alerts: [] }),
    taiwanMarketIntelligence: vi.fn().mockResolvedValue(null),
    taiwanIndustryIntelligence: vi.fn().mockResolvedValue(null),
    watchlistEnriched: vi.fn().mockResolvedValue({ rows: [], as_of: null, elapsed_ms: 0 }),
    screenerCached: vi.fn().mockResolvedValue({ as_of: null, results: {}, today_ever_matched: null, today_ever_rows: null, updated_at: null }),
    screenerCachedSummary: vi.fn().mockResolvedValue(null),
    screenerStrategies: vi.fn().mockResolvedValue({ presets: [], load_errors: [] }),
  },
}))

vi.mock('@/components/StockPreviewDialog', () => ({ StockPreviewDialog: () => null }))
vi.mock('@/components/monitor/TaiwanIndexBar', () => ({ TaiwanIndexBar: () => <div data-testid="index-bar" /> }))

function renderDashboard() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <Dashboard />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

afterEach(() => {
  vi.clearAllMocks()
})

describe('Dashboard — Legacy A-share removal (Phase 8C-D)', () => {
  it('renders Taiwan content only: no legacy A-share board, no legacy divider, no legacy API calls', async () => {
    renderDashboard()

    expect(await screen.findByRole('heading', { level: 1, name: '看板' })).toBeInTheDocument()
    expect(screen.queryByText('市场看板')).not.toBeInTheDocument()
    expect(screen.queryByText('中國 A 股（選配）')).not.toBeInTheDocument()
    expect(screen.queryByText('上证指数')).not.toBeInTheDocument()
    // 監控中心是市場中立功能, 不受 legacy 移除影響
    expect(await screen.findByText('最近警報')).toBeInTheDocument()
    // legacy A 股 API 不應存在於 api mock 上, 更不會被呼叫
    expect((api as any).overviewMarket).toBeUndefined()
  })
})

describe('Dashboard — page structure', () => {
  it('shows the trade date once, in the page header', async () => {
    vi.mocked(api.taiwanMarketIntelligence).mockResolvedValue(buildMarketIntelligence() as any)
    renderDashboard()

    const header = (await screen.findByRole('heading', { level: 1, name: '看板' })).closest('header') as HTMLElement
    expect(await within(header).findByText('交易日 2026-09-05')).toBeInTheDocument()
    expect(screen.getAllByText(/2026-09-05/)).toHaveLength(1)
  })

  it('puts the index bar in the market strip', async () => {
    renderDashboard()

    const region = await screen.findByRole('region', { name: '今日市場強弱' })
    expect(region.parentElement).toContainElement(screen.getByTestId('index-bar'))
  })

  it('has no data-status footer card or duplicated nav links', async () => {
    renderDashboard()

    expect(await screen.findByText('最近警報')).toBeInTheDocument()
    expect(screen.queryByText('台股資料狀態')).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: '台股選股' })).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: '多股比較' })).not.toBeInTheDocument()
  })

  it('links each section to the page that owns it', async () => {
    renderDashboard()

    expect(await screen.findByRole('link', { name: '前往自選股' })).toHaveAttribute('href', '/watchlist')
    expect(screen.getByRole('link', { name: '監控中心' })).toHaveAttribute('href', '/monitor')
    expect(screen.getByRole('link', { name: '查看全部策略' })).toHaveAttribute('href', '/strategies')
  })
})

describe('Dashboard — Market Clarity (Phase 8C-B)', () => {
  it('renders market strength summary with breadth counts and label', async () => {
    vi.mocked(api.taiwanMarketIntelligence).mockResolvedValue(buildMarketIntelligence() as any)
    renderDashboard()

    const region = await screen.findByRole('region', { name: '今日市場強弱' })
    // 600 advance / (600+300+50) = 66.7% >= 55% -> 偏強
    expect(await within(region).findByText('偏強')).toBeInTheDocument()
    expect(within(region).getByText('600')).toBeInTheDocument()
    expect(within(region).getByText('300')).toBeInTheDocument()
    expect(within(region).getByRole('img', { name: '上漲 600 檔, 平盤 50 檔, 下跌 300 檔' })).toBeInTheDocument()
    expect(within(region).getByText('3500.00億')).toBeInTheDocument()
    expect(screen.getByText('最近警報')).toBeInTheDocument()
  })

  it('shows the market foreign net buy amount in 100-million TWD from the official summary', async () => {
    vi.mocked(api.taiwanMarketIntelligence).mockResolvedValue(buildMarketIntelligence() as any)
    renderDashboard()

    expect(await screen.findByText('+390.16 億元')).toBeInTheDocument()
  })

  it('shows a dash instead of a share count when the day has no official amount summary', async () => {
    vi.mocked(api.taiwanMarketIntelligence).mockResolvedValue(buildMarketIntelligence({
      institutional: { trade_date: null, foreign_net_amount: null, investment_trust_net_amount: null, dealer_net_amount: null, total_net_amount: null, twse: null, tpex: null, status: 'stale' },
    }) as any)
    renderDashboard()

    const label = await screen.findByText('外資買賣超')
    expect(within(label.parentElement as HTMLElement).getByText('—')).toBeInTheDocument()
  })

  it('renders industry top/bottom strongest and weakest', async () => {
    vi.mocked(api.taiwanIndustryIntelligence).mockResolvedValue(buildIndustryIntelligence([
      buildIndustry('半導體業', 0.05),
      buildIndustry('金融保險業', 0.03),
      buildIndustry('鋼鐵工業', -0.04),
      buildIndustry('航運業', -0.02),
    ]) as any)
    renderDashboard()

    expect(await screen.findByText('產業強弱')).toBeInTheDocument()
    expect(await screen.findByText('半導體業')).toBeInTheDocument()
    expect(screen.getByText('金融保險業')).toBeInTheDocument()
    expect(screen.getByText('鋼鐵工業')).toBeInTheDocument()
    expect(screen.getByText('航運業')).toBeInTheDocument()
  })

  it('labels the UNCLASSIFIED industry bucket as 未分類', async () => {
    vi.mocked(api.taiwanIndustryIntelligence).mockResolvedValue(buildIndustryIntelligence([
      buildIndustry('半導體業', 0.05),
      buildIndustry('UNCLASSIFIED', -0.03),
    ]) as any)
    renderDashboard()

    expect(await screen.findByText('未分類')).toBeInTheDocument()
    expect(screen.queryByText('UNCLASSIFIED')).not.toBeInTheDocument()
  })

  it('empty watchlist shows a compact empty state with CTA, not a large empty table', async () => {
    vi.mocked(api.watchlistEnriched).mockResolvedValue(buildWatchlistEnriched([]) as any)
    renderDashboard()

    expect(await screen.findByText('尚未加入任何自選股')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: '前往自選股' })).toHaveAttribute('href', '/watchlist')
  })

  it('populated watchlist shows quick-glance rows sorted by absolute change', async () => {
    vi.mocked(api.watchlistEnriched).mockResolvedValue(buildWatchlistEnriched([
      { symbol: '2330.TWSE', name: '台積電', close: 900, change_pct: 0.01 },
      { symbol: '2317.TWSE', name: '鴻海', close: 100, change_pct: -0.08 },
    ]) as any)
    renderDashboard()

    expect(await screen.findByText('台積電')).toBeInTheDocument()
    const card = screen.getByRole('heading', { name: '自選股動態' }).closest('section') as HTMLElement
    const rows = within(card).getAllByRole('button', { name: /^查看 .* 走勢$/ })
    expect(rows.map(r => r.getAttribute('aria-label'))).toEqual(['查看 鴻海 走勢', '查看 台積電 走勢'])
    expect(rows[0]).toHaveTextContent('2317')
    expect(rows[0]).not.toHaveTextContent('.TWSE')
    expect(within(rows[0]).getByTitle('2317.TWSE')).toBeInTheDocument()
    expect(rows[0]).toHaveTextContent('-8.00%')
    expect(screen.getByText('共 2 檔')).toBeInTheDocument()
  })

  it('watchlist shows at most 8 movers', async () => {
    vi.mocked(api.watchlistEnriched).mockResolvedValue(buildWatchlistEnriched(
      Array.from({ length: 10 }, (_, i) => ({ symbol: `${1100 + i}.TWSE`, name: `自選${i}`, close: 10, change_pct: i / 100 })),
    ) as any)
    renderDashboard()

    expect(await screen.findByText('自選9')).toBeInTheDocument()
    expect(screen.getByText('自選2')).toBeInTheDocument()
    expect(screen.queryByText('自選1')).not.toBeInTheDocument()
    expect(screen.queryByText('自選0')).not.toBeInTheDocument()
  })

  it('recent alerts list strategy and price events with their source and time', async () => {
    vi.mocked(api.alertsList).mockResolvedValue({
      alerts: [
        { ts: Date.UTC(2026, 8, 5, 5, 30), source: 'strategy', type: 'pool_entry', symbol: '2330.TWSE', name: '台積電', message: '策略「深跌止穩反彈」選中', price: 900, change_pct: 0.02, signals: ['signal_boll_breakout_upper'] },
        { ts: Date.UTC(2026, 8, 5, 5, 0), source: 'price', type: 'price_above', symbol: '2317.TWSE', name: '鴻海', message: '突破 100', price: 101, change_pct: -0.01 },
      ],
    } as any)
    renderDashboard()

    const card = (await screen.findByRole('heading', { name: '最近警報' })).closest('section') as HTMLElement
    expect(await within(card).findByText('台積電')).toBeInTheDocument()
    expect(within(card).getByText('進入選股結果')).toBeInTheDocument()
    expect(within(card).getByText('「深跌止穩反彈」')).toBeInTheDocument()
    expect(within(card).getByText(/突破布林上軌/)).toBeInTheDocument()
    expect(within(card).getByText('+2.00%')).toHaveClass('text-bull')
    expect(within(card).getByText('價格')).toBeInTheDocument()
    expect(within(card).getByText('突破 100')).toBeInTheDocument()
    expect(within(card).getByText('-1.00%')).toHaveClass('text-bear')
    expect(within(card).getByTitle('查看 2330.TWSE 日K')).toBeInTheDocument()
  })

  it('industry card collapses to one line when nothing is comparable', async () => {
    vi.mocked(api.taiwanIndustryIntelligence).mockResolvedValue(buildIndustryIntelligence([]) as any)
    renderDashboard()

    expect(await screen.findByText('尚無可比較的產業資料')).toBeInTheDocument()
    expect(screen.queryByText('最強')).not.toBeInTheDocument()
  })

  it('industry card shows the incomplete-data badge when overall_status is partial', async () => {
    const snapshot = buildIndustryIntelligence([buildIndustry('半導體業', 0.05), buildIndustry('航運業', -0.02)])
    vi.mocked(api.taiwanIndustryIntelligence).mockResolvedValue({
      ...snapshot,
      data_quality: { ...snapshot.data_quality, overall_status: 'partial' },
    } as any)
    renderDashboard()

    expect(await screen.findByText('半導體業')).toBeInTheDocument()
    expect(screen.getByText('產業資料尚未完整，僅供參考')).toBeInTheDocument()
  })

  it('industry card shows the provisional badge when overall_status is provisional', async () => {
    const snapshot = buildIndustryIntelligence([buildIndustry('半導體業', 0.05), buildIndustry('航運業', -0.02)])
    vi.mocked(api.taiwanIndustryIntelligence).mockResolvedValue({
      ...snapshot,
      data_quality: { ...snapshot.data_quality, overall_status: 'provisional' },
    } as any)
    renderDashboard()

    expect(await screen.findByText('半導體業')).toBeInTheDocument()
    expect(screen.getByText('產業統計為盤後初值，晚間定稿')).toBeInTheDocument()
    expect(screen.queryByText('產業資料尚未完整，僅供參考')).not.toBeInTheDocument()
  })

  it('industry card shows no badge when overall_status is complete', async () => {
    vi.mocked(api.taiwanIndustryIntelligence).mockResolvedValue(buildIndustryIntelligence([
      buildIndustry('半導體業', 0.05),
    ]) as any)
    renderDashboard()

    expect(await screen.findByText('半導體業')).toBeInTheDocument()
    expect(screen.queryByText('產業資料尚未完整，僅供參考')).not.toBeInTheDocument()
    expect(screen.queryByText('產業統計為盤後初值，晚間定稿')).not.toBeInTheDocument()
  })

  it('market/industry query failure does not crash the Dashboard', async () => {
    vi.mocked(api.taiwanMarketIntelligence).mockRejectedValue(new Error('network error'))
    vi.mocked(api.taiwanIndustryIntelligence).mockRejectedValue(new Error('network error'))
    renderDashboard()

    expect(await screen.findByText('市場強弱資料暫時無法讀取')).toBeInTheDocument()
    expect(await screen.findByText('產業強弱資料暫時無法讀取')).toBeInTheDocument()
    // 其餘區塊仍正常渲染, 未白屏
    expect(screen.getByText('最近警報')).toBeInTheDocument()
    expect(screen.getByText('自選股動態')).toBeInTheDocument()
  })
})

// Incomplete market data never reads as the official result: zeros collapse to one notice,
// partial counts keep the notice and carry no strength label.
describe('Dashboard — Market data honesty (DAILY_USE_CORE_UX_FIXES P1-1)', () => {
  it('A. complete data renders normally, without the incomplete-data notice', async () => {
    vi.mocked(api.taiwanMarketIntelligence).mockResolvedValue(buildMarketIntelligence() as any)
    renderDashboard()

    await screen.findByRole('region', { name: '今日市場強弱' })
    expect(await screen.findByText('600')).toBeInTheDocument()
    expect(screen.queryByText(/今日市場資料尚未完整/)).not.toBeInTheDocument()
  })

  it('B. partial data shows a clear incomplete-data notice', async () => {
    vi.mocked(api.taiwanMarketIntelligence).mockResolvedValue(buildMarketIntelligence({
      data_quality: { target_trade_date: '2026-09-09', previous_trade_date: '2026-09-03', overall_status: 'partial', universe_supported_symbols: 2375, daily_snapshot_symbols: 0, missing_symbols_count: 2375 },
    }) as any)
    renderDashboard()

    expect(await screen.findByText('今日市場資料尚未完整，前一交易日 2026-09-03')).toBeInTheDocument()
    expect(screen.queryByText(/已知最新資料|最新資料日期|非今日實際行情/)).not.toBeInTheDocument()
  })

  it('C. partial data with all-zero totals shows only the notice, no zero tiles or empty bar', async () => {
    vi.mocked(api.taiwanMarketIntelligence).mockResolvedValue(buildMarketIntelligence({
      market_totals: {
        supported_count: 2375, snapshot_row_count: 0, traded_count: 0,
        advance_count: 0, decline_count: 0, flat_count: 0, uncompared_count: 0,
        upper_limit_count: 0, lower_limit_count: 0, turnover: 0,
      },
      data_quality: { target_trade_date: '2026-09-09', previous_trade_date: '2026-09-03', overall_status: 'partial', universe_supported_symbols: 2375, daily_snapshot_symbols: 0, missing_symbols_count: 2375 },
    }) as any)
    renderDashboard()

    const region = await screen.findByRole('region', { name: '今日市場強弱' })
    expect(await within(region).findByText(/今日市場資料尚未完整/)).toBeInTheDocument()
    expect(within(region).queryByText('0')).not.toBeInTheDocument()
    expect(within(region).queryByText('漲停 / 跌停')).not.toBeInTheDocument()
    expect(within(region).queryByText('成交額')).not.toBeInTheDocument()
    expect(within(region).queryByRole('img')).not.toBeInTheDocument()
  })

  it('D. partial data with counts shows them beside the notice, without a strength label (偏強/偏弱/中性)', async () => {
    // advance 600 / (600+300+50) ≈ 66.7% -> 若資料完整會判為偏強, 但這裡
    // overall_status = partial, 不應顯示任何 deterministic 強弱結論。
    vi.mocked(api.taiwanMarketIntelligence).mockResolvedValue(buildMarketIntelligence({
      data_quality: { target_trade_date: '2026-09-09', previous_trade_date: '2026-09-03', overall_status: 'partial', universe_supported_symbols: 2375, daily_snapshot_symbols: 950, missing_symbols_count: 1425 },
    }) as any)
    renderDashboard()

    const region = await screen.findByRole('region', { name: '今日市場強弱' })
    expect(await within(region).findByText('今日市場資料尚未完整，前一交易日 2026-09-03')).toBeInTheDocument()
    expect(within(region).getByText('600')).toBeInTheDocument()
    expect(within(region).getByText('漲停 / 跌停')).toBeInTheDocument()
    expect(within(region).getByRole('img')).toBeInTheDocument()
    expect(screen.queryByText('偏強')).not.toBeInTheDocument()
    expect(screen.queryByText('偏弱')).not.toBeInTheDocument()
    expect(screen.queryByText('中性')).not.toBeInTheDocument()
  })

  it('E. provisional data shows the after-close initial-value notice instead of the incomplete-data notice', async () => {
    vi.mocked(api.taiwanMarketIntelligence).mockResolvedValue(buildMarketIntelligence({
      data_quality: { target_trade_date: '2026-09-09', previous_trade_date: '2026-09-08', overall_status: 'provisional', universe_supported_symbols: 2375, daily_snapshot_symbols: 2375, missing_symbols_count: 0 },
    }) as any)
    renderDashboard()

    expect(await screen.findByText('市場統計為盤後初值，晚間定稿')).toBeInTheDocument()
    expect(screen.getByText('600')).toBeInTheDocument()
    expect(screen.queryByText('偏強')).not.toBeInTheDocument()
    expect(screen.queryByText(/今日市場資料尚未完整/)).not.toBeInTheDocument()
    expect(screen.queryByText(/前一交易日/)).not.toBeInTheDocument()
  })

  it('F. unavailable data keeps the incomplete-data notice', async () => {
    vi.mocked(api.taiwanMarketIntelligence).mockResolvedValue(buildMarketIntelligence({
      data_quality: { target_trade_date: '2026-09-09', previous_trade_date: '2026-09-08', overall_status: 'unavailable', universe_supported_symbols: 2375, daily_snapshot_symbols: 0, missing_symbols_count: 2375 },
    }) as any)
    renderDashboard()

    expect(await screen.findByText(/今日市場資料尚未完整/)).toBeInTheDocument()
    expect(screen.queryByText('市場統計為盤後初值，晚間定稿')).not.toBeInTheDocument()
  })

  it('G. complete data with no counted stocks shows one line instead of zero tiles', async () => {
    vi.mocked(api.taiwanMarketIntelligence).mockResolvedValue(buildMarketIntelligence({
      market_totals: {
        supported_count: 2375, snapshot_row_count: 0, traded_count: 0,
        advance_count: 0, decline_count: 0, flat_count: 0, uncompared_count: 0,
        upper_limit_count: 0, lower_limit_count: 0, turnover: 0,
      },
    }) as any)
    renderDashboard()

    const region = await screen.findByRole('region', { name: '今日市場強弱' })
    expect(await within(region).findByText('今日尚無漲跌統計')).toBeInTheDocument()
    expect(within(region).queryByText('0')).not.toBeInTheDocument()
    expect(within(region).queryByRole('img')).not.toBeInTheDocument()
  })
})

// The consensus card reads /api/screener/cached, written by the after-close run_all.
// An empty cache must render an empty state, never a blank page or fake rows.
describe('Dashboard — 多策略共同選中', () => {
  it('快取為空時顯示 empty state 而非假資料', async () => {
    vi.mocked(api.taiwanMarketIntelligence).mockResolvedValue(null as any)
    vi.mocked(api.taiwanIndustryIntelligence).mockResolvedValue(null as any)
    renderDashboard()

    expect(await screen.findByText('今日尚無策略選股結果')).toBeInTheDocument()
    expect(screen.getByText('盤後排程執行後會自動更新')).toBeInTheDocument()
  })

  it('有選股結果時列出策略名稱與個股', async () => {
    vi.mocked(api.taiwanMarketIntelligence).mockResolvedValue(null as any)
    vi.mocked(api.taiwanIndustryIntelligence).mockResolvedValue(null as any)
    vi.mocked(api.screenerStrategies).mockResolvedValue({
      presets: [{ id: 'bottom_reversal', name: '深跌止穩反彈' }] as any,
      load_errors: [],
    } as any)
    vi.mocked(api.screenerCached).mockResolvedValue({
      as_of: '2026-09-17',
      results: {
        bottom_reversal: {
          total: 2,
          as_of: '2026-09-17',
          rows: [
            { symbol: '2377.TWSE', name: '微星', close: 210.5, change_pct: 0.031 },
            { symbol: '3231.TWSE', name: '緯創', close: 118.0, change_pct: -0.012 },
          ],
        },
      },
      today_ever_matched: null,
      today_ever_rows: null,
      updated_at: null,
    } as any)
    renderDashboard()

    const row = await screen.findByRole('button', { name: '查看 微星 走勢' })
    expect(row).toHaveTextContent('深跌止穩反彈')
    expect(row).toHaveTextContent('2377')
    expect(row).not.toHaveTextContent('.TWSE')
    expect(row).toHaveTextContent('+3.10%')
    expect(screen.getByRole('button', { name: '查看 緯創 走勢' })).toHaveTextContent('深跌止穩反彈')
  })

  it('讀取失敗時不影響其他區塊', async () => {
    vi.mocked(api.taiwanMarketIntelligence).mockResolvedValue(null as any)
    vi.mocked(api.taiwanIndustryIntelligence).mockResolvedValue(null as any)
    vi.mocked(api.screenerCached).mockRejectedValue(new Error('network error'))
    renderDashboard()

    expect(await screen.findByText('策略選股結果暫時無法讀取')).toBeInTheDocument()
    expect(screen.getByText('自選股動態')).toBeInTheDocument()
  })
})

// /api/strategies already carries description, params and entry_signals; the dashboard
// shows them as a tooltip on the strategy name and leaves the full text to /strategies.
describe('Dashboard — 策略計算方式', () => {
  const preset = {
    id: 'bollinger_squeeze',
    name: '布林收斂突破',
    description: '布林帶寬壓縮至近80日低分位後, 首根帶量突破上軌',
    tags: ['布林', '突破'],
    params: [{ id: 'squeeze_lookback', label: '帶寬分位回看天數', default: 80 }],
    params_defaults: { squeeze_lookback: 80 },
    entry_signals: ['signal_boll_breakout_upper'],
    exit_signals: [],
    stop_loss: 0.08,
  }

  function mockPicks(presetOverrides: Record<string, unknown> = {}) {
    vi.mocked(api.taiwanMarketIntelligence).mockResolvedValue(null as any)
    vi.mocked(api.taiwanIndustryIntelligence).mockResolvedValue(null as any)
    vi.mocked(api.screenerStrategies).mockResolvedValue({ presets: [{ ...preset, ...presetOverrides }], load_errors: [] } as any)
    vi.mocked(api.screenerCached).mockResolvedValue({
      as_of: '2026-09-21',
      results: {
        bollinger_squeeze: {
          total: 1,
          as_of: '2026-09-21',
          rows: [{ symbol: '3467.TPEX', name: '台灣類比', close: 73.5, change_pct: 0.0381 }],
        },
      },
      today_ever_matched: null,
      today_ever_rows: null,
      updated_at: null,
    } as any)
  }

  it('策略名稱的提示帶出說明、進場訊號、風控與參數', async () => {
    mockPicks()
    renderDashboard()

    const name = await screen.findByText('布林收斂突破')
    const title = name.getAttribute('title') ?? ''
    expect(title).toContain(preset.description)
    // 訊號 id 必須翻成中文, 不可把 signal_* 原樣丟給使用者
    expect(title).toMatch(/突破布林上軌/)
    expect(title).not.toMatch(/signal_/)
    expect(title).toMatch(/停損 8\.0%/)
    expect(title).toMatch(/帶寬分位回看天數: 80/)
    expect(screen.queryByText(preset.description)).not.toBeInTheDocument()
  })

  it('個股以名稱呈現, 代號只作為次要資訊', async () => {
    mockPicks()
    renderDashboard()

    expect(await screen.findByText('台灣類比')).toBeInTheDocument()
    const code = screen.getByTitle('3467.TPEX')
    expect(code).toHaveTextContent('3467')
    expect(code).not.toHaveTextContent('.TPEX')
    expect(within(code).getByTitle('上櫃')).toHaveTextContent('櫃')
    expect(screen.getByRole('button', { name: '查看 台灣類比 走勢' })).toBeInTheDocument()
  })

  it('只有不建議的策略選出個股時不列入, 並說明原因', async () => {
    mockPicks({ not_recommended: { reason: '回測期望值為負' } })
    renderDashboard()

    expect(await screen.findByText('今日只有不建議的策略選出個股')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '查看 台灣類比 走勢' })).not.toBeInTheDocument()
    expect(screen.queryByText('今日尚無策略選股結果')).not.toBeInTheDocument()
  })
})

describe('Dashboard — 多策略去重與排序', () => {
  function pick(symbol: string, name: string, change_pct: number, extra: Record<string, unknown> = {}) {
    return { symbol, name, close: 100, change_pct, ...extra }
  }

  function mockResults(results: Record<string, any[]>, presets: { id: string; name: string }[]) {
    vi.mocked(api.taiwanMarketIntelligence).mockResolvedValue(null as any)
    vi.mocked(api.taiwanIndustryIntelligence).mockResolvedValue(null as any)
    vi.mocked(api.screenerStrategies).mockResolvedValue({ presets, load_errors: [] } as any)
    vi.mocked(api.screenerCached).mockResolvedValue({
      as_of: '2026-09-21',
      results: Object.fromEntries(Object.entries(results).map(([sid, rows]) => [sid, { total: rows.length, as_of: '2026-09-21', rows }])),
      updated_at: null,
    } as any)
  }

  it('同一檔只列一次, 依選中策略數再依漲跌幅排序, 並列出所有選中策略', async () => {
    mockResults({
      a: [pick('1001.TWSE', '甲', 0.01), pick('1002.TWSE', '乙', 0.05), pick('1003.TWSE', '丙', 0.02)],
      b: [pick('1001.TWSE', '甲', 0.01), pick('1003.TWSE', '丙', 0.02)],
      c: [pick('1001.TWSE', '甲', 0.01)],
    }, [{ id: 'a', name: '策略A' }, { id: 'b', name: '策略B' }, { id: 'c', name: '策略C' }])
    renderDashboard()

    await screen.findByRole('button', { name: '查看 甲 走勢' })
    const card = screen.getByRole('heading', { name: '多策略共同選中' }).closest('section') as HTMLElement
    const rows = within(card).getAllByRole('button', { name: /^查看 .* 走勢$/ })
    expect(rows.map(r => r.getAttribute('aria-label'))).toEqual(['查看 甲 走勢', '查看 丙 走勢', '查看 乙 走勢'])
    expect(rows[0]).toHaveTextContent('策略A、策略B、策略C')
    expect(within(rows[0]).getByTitle('3 支策略選中')).toHaveTextContent('3')
    expect(rows[2]).toHaveTextContent('策略A')
    expect(rows[2]).not.toHaveTextContent('策略B')
  })

  it('最多列 8 檔', async () => {
    mockResults({
      a: Array.from({ length: 10 }, (_, i) => pick(`${2000 + i}.TWSE`, `標的${i}`, i / 100)),
    }, [{ id: 'a', name: '策略A' }])
    renderDashboard()

    expect(await screen.findByText('標的9')).toBeInTheDocument()
    expect(screen.getByText('標的2')).toBeInTheDocument()
    expect(screen.queryByText('標的1')).not.toBeInTheDocument()
    expect(screen.queryByText('標的0')).not.toBeInTheDocument()
    expect(screen.getByText('2026-09-21 · 0 檔被 2 支以上策略選中')).toBeInTheDocument()
  })

  it('不建議策略的票不計入, 標頭只算被 2 支以上策略選中的檔數', async () => {
    mockResults({
      a: [pick('1001.TWSE', '甲', 0.01), pick('1002.TWSE', '乙', 0.05)],
      b: [pick('1001.TWSE', '甲', 0.01)],
      weak: [pick('1002.TWSE', '乙', 0.05), pick('1003.TWSE', '丙', 0.09)],
    }, [
      { id: 'a', name: '策略A' },
      { id: 'b', name: '策略B' },
      { id: 'weak', name: '弱勢策略', not_recommended: { reason: '落後大盤' } } as any,
    ])
    renderDashboard()

    expect(await screen.findByText('2026-09-21 · 1 檔被 2 支以上策略選中')).toBeInTheDocument()
    const card = screen.getByRole('heading', { name: '多策略共同選中' }).closest('section') as HTMLElement
    const rows = within(card).getAllByRole('button', { name: /^查看 .* 走勢$/ })
    expect(rows.map(r => r.getAttribute('aria-label'))).toEqual(['查看 甲 走勢', '查看 乙 走勢'])
    expect(within(rows[1]).getByTitle('1 支策略選中')).toHaveTextContent('1')
    expect(within(card).queryByText('弱勢策略')).not.toBeInTheDocument()
    expect(within(card).queryByText('不建議')).not.toBeInTheDocument()
  })

  const weakResults = {
    a: [pick('1001.TWSE', '甲', 0.01)],
    weak: [pick('1001.TWSE', '甲', 0.01), pick('1002.TWSE', '乙', 0.05)],
  }
  const weakPresets = [
    { id: 'a', name: '策略A' },
    { id: 'weak', name: '弱勢策略', not_recommended: { reason: '落後大盤' } } as any,
  ]

  it('策略清單載入前不顯示共同選中的數字與名單', async () => {
    mockResults(weakResults, weakPresets)
    vi.mocked(api.screenerStrategies).mockReturnValue(new Promise(() => {}))
    renderDashboard()

    const card = screen.getByRole('heading', { name: '多策略共同選中' }).closest('section') as HTMLElement
    expect(await within(card).findByText('正在讀取策略選股結果')).toBeInTheDocument()
    await waitFor(() => expect(api.screenerCached).toHaveBeenCalled())
    await act(() => new Promise(resolve => setTimeout(resolve, 20)))
    expect(within(card).getByText('正在讀取策略選股結果')).toBeInTheDocument()
    expect(within(card).queryByText(/檔被 2 支以上策略選中/)).not.toBeInTheDocument()
    expect(within(card).queryByRole('button', { name: /^查看 .* 走勢$/ })).not.toBeInTheDocument()
  })

  it('策略清單讀取失敗時不計票, 說明無法排除不建議策略', async () => {
    mockResults(weakResults, weakPresets)
    vi.mocked(api.screenerStrategies).mockRejectedValue(new Error('boom'))
    renderDashboard()

    const card = screen.getByRole('heading', { name: '多策略共同選中' }).closest('section') as HTMLElement
    expect(await within(card).findByText('策略清單暫時無法讀取，無法排除不建議策略')).toBeInTheDocument()
    expect(within(card).queryByText(/檔被 2 支以上策略選中/)).not.toBeInTheDocument()
    expect(within(card).queryByRole('button', { name: /^查看 .* 走勢$/ })).not.toBeInTheDocument()
  })

  it('不同策略給的分級不同時, 列出較強的分級', async () => {
    mockResults({
      a: [pick('1001.TWSE', '甲', 0.01, { grade: 'watch', grade_reason: 'outside_top_n' })],
      b: [pick('1001.TWSE', '甲', 0.01, { grade: 'buy', grade_reason: null })],
    }, [{ id: 'a', name: '策略A' }, { id: 'b', name: '策略B' }])
    renderDashboard()

    const row = await screen.findByRole('button', { name: '查看 甲 走勢' })
    expect(within(row).getByText('買進')).toBeInTheDocument()
    expect(within(row).queryByText('觀察')).not.toBeInTheDocument()
  })
})

describe('Dashboard — 策略分級與大盤濾鏡', () => {
  const marketBelow = {
    as_of: '2026-09-30', index_symbol: 't00.TWSE', close: 21000.5, ma: 21500.25, window: 20,
    below_ma: true, status: 'ok', reason: null,
  }

  function mockGraded(overrides: Record<string, any> = {}, rows?: any[], resultAsOf = '2026-09-30') {
    vi.mocked(api.taiwanMarketIntelligence).mockResolvedValue(null as any)
    vi.mocked(api.taiwanIndustryIntelligence).mockResolvedValue(null as any)
    vi.mocked(api.screenerStrategies).mockResolvedValue({
      presets: [{ id: 'bottom_reversal', name: '深跌止穩反彈' }] as any,
      load_errors: [],
    } as any)
    vi.mocked(api.screenerCached).mockResolvedValue({
      as_of: '2026-09-30',
      results: {
        bottom_reversal: {
          total: 2,
          as_of: resultAsOf,
          rows: rows ?? [
            { symbol: '2377.TWSE', name: '微星', close: 210.5, change_pct: 0.031, grade: 'buy', grade_reason: null },
            { symbol: '3231.TWSE', name: '緯創', close: 118.0, change_pct: -0.012, score: null, grade: 'watch', grade_reason: 'score_unavailable' },
          ],
        },
      },
      today_ever_matched: null,
      today_ever_rows: null,
      updated_at: null,
      market_state: { ...marketBelow, below_ma: false, close: 22000 },
      grading: { top_n: 5, market_filter: 'passed' },
      ...overrides,
    } as any)
  }

  function helpIcon() {
    return screen.getByTitle(new RegExp(INVESTMENT_DISCLAIMER))
  }

  function statusLine() {
    return helpIcon().closest('p') as HTMLElement
  }

  it('買進與觀察各自顯示徽章, 觀察的滑鼠提示說明原因', async () => {
    mockGraded()
    renderDashboard()

    const buy = await screen.findByText('買進')
    expect(buy.closest('button')).toHaveTextContent('微星')
    const watch = screen.getByText('觀察・資料不足')
    expect(watch.closest('button')).toHaveTextContent('緯創')
    expect(watch).toHaveAttribute('title', '評分資料不足（分數 —）')
  })

  it('漲停鎖死的選股另加標籤, 分級不變', async () => {
    mockGraded({}, [
      { symbol: '2377.TWSE', name: '微星', close: 210.5, change_pct: 0.099, grade: 'buy', grade_reason: null, limit_up_locked: true },
    ])
    renderDashboard()

    const buy = await screen.findByText('買進')
    const tag = screen.getByText('漲停鎖死')
    expect(tag.closest('button')).toBe(buy.closest('button'))
    expect(tag.closest('button')).toHaveTextContent('微星')
  })

  it('跌破 20 日均線時徽章標出大盤降級, 並寫出指數收盤與均線', async () => {
    mockGraded({ market_state: marketBelow, grading: { top_n: 5, market_filter: 'applied' } }, [
      { symbol: '2377.TWSE', name: '微星', close: 210.5, change_pct: 0.031, grade: 'watch', grade_reason: 'market_below_ma20' },
    ])
    renderDashboard()

    const badge = await screen.findByText('觀察・大盤')
    expect(badge).toHaveAttribute(
      'title',
      '加權指數 2026-09-30 收盤 21000.50 低於 20 日均線 21500.25（價格指數，不含股利）',
    )
    expect(screen.queryByText('買進')).not.toBeInTheDocument()
    expect(statusLine()).toHaveTextContent('大盤跌破 MA20，買進降為觀察')
    expect(helpIcon().title).toContain('大盤：跌破 20 日均線，買進已降為觀察')
  })

  it('未跌破時顯示對應文字並附投資風險提示', async () => {
    mockGraded()
    renderDashboard()

    await screen.findByText('買進')
    expect(statusLine()).toHaveTextContent('大盤未跌破 MA20')
    expect(helpIcon().title).toContain('大盤：未跌破 20 日均線')
    expect(screen.queryByText(INVESTMENT_DISCLAIMER)).not.toBeInTheDocument()
  })

  it('大盤狀態無法判定時說明濾鏡未套用', async () => {
    mockGraded({
      market_state: { ...marketBelow, close: null, ma: null, below_ma: null, status: 'unavailable', reason: 'index_gap' },
      grading: { top_n: 5, market_filter: 'unavailable' },
    })
    renderDashboard()

    await screen.findByText('買進')
    expect(statusLine()).toHaveTextContent('大盤狀態無法判定，濾鏡未套用')
    expect(screen.getByText('大盤狀態無法判定，濾鏡未套用')).toHaveAttribute('title', '加權指數近 20 個交易日有缺漏')
    expect(statusLine()).not.toHaveTextContent('收盤')
    expect(helpIcon().title).not.toContain('大盤狀態依')
  })

  it('MA20 未跌破而 MA60 跌破時並列 MA60 狀態, 分級不變', async () => {
    mockGraded({
      market_regime: {
        as_of: '2026-09-30', index_symbol: 't00.TWSE', close: 22000, ma: 22500, window: 60,
        above_ma: false, status: 'ok', reason: null,
      },
    })
    renderDashboard()

    expect((await screen.findByText('買進')).closest('button')).toHaveTextContent('微星')
    expect(statusLine()).toHaveTextContent('大盤未跌破 MA20')
    expect(statusLine()).toHaveTextContent('MA60 跌破')
    expect(helpIcon().title).toContain('加權指數 MA60：跌破（回測大盤濾網依此判斷）')
  })

  it('盤中覆蓋的結果註明大盤狀態依哪一天收盤', async () => {
    mockGraded({}, undefined, '2026-10-01')
    renderDashboard()

    await screen.findByText('買進')
    expect(statusLine()).toHaveTextContent('依 2026-09-30 收盤')
    expect(helpIcon().title).toContain('大盤狀態依 2026-09-30 收盤')
  })

  it('快取為空時仍顯示大盤狀態列', async () => {
    vi.mocked(api.taiwanMarketIntelligence).mockResolvedValue(null as any)
    vi.mocked(api.taiwanIndustryIntelligence).mockResolvedValue(null as any)
    vi.mocked(api.screenerCached).mockResolvedValue({
      as_of: null, results: {}, updated_at: null, market_state: null,
      grading: { top_n: 5, market_filter: 'unavailable' },
    } as any)
    renderDashboard()

    expect(await screen.findByText('今日尚無策略選股結果')).toBeInTheDocument()
    expect(statusLine()).toHaveTextContent('大盤狀態無法判定，濾鏡未套用')
  })

  it('舊版回應沒有分級欄位時不顯示徽章與大盤狀態列', async () => {
    mockGraded({ market_state: undefined, grading: undefined }, [
      { symbol: '2377.TWSE', name: '微星', close: 210.5, change_pct: 0.031 },
    ])
    renderDashboard()

    expect(await screen.findByText('微星')).toBeInTheDocument()
    expect(screen.queryByText('買進')).not.toBeInTheDocument()
    expect(screen.queryByTitle(new RegExp(INVESTMENT_DISCLAIMER))).not.toBeInTheDocument()
  })
})
