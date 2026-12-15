// Phase 8B-2 — Taiwan-first Navigation 回歸測試
// Phase 8C-D — Legacy Product Removal: 「中國 A 股（選配）」區塊、
// show_ashare_legacy_features 開關、A 股側邊欄指數卡片(SidebarIndexQuotes)
// 已隨產品介面正式移除, 不再有任何 legacy 開關可以「開啟」——CORE_NAV 是
// 主導覽唯一的清單。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { Layout } from './Layout'
import { usePreferences, useSettings, useQuoteStatus, useVersion } from '@/lib/useSharedQueries'
import { useToggleRealtimeQuotes } from '@/lib/useSharedMutations'
import { useQuoteStream, useQuoteStreamStatus } from '@/lib/useQuoteStream'
import { getFrontendExtensionNavigation } from '@/extensions/registry'
import { api } from '@/lib/api'

vi.mock('@/lib/api', () => ({
  api: {
    dataSources: vi.fn().mockResolvedValue({ builtin: [], plugins: [], custom: [] }),
    watchlistGroups: vi.fn().mockResolvedValue({ groups: [] }),
    watchlistList: vi.fn().mockResolvedValue({ items: [] }),
    watchlistEnriched: vi.fn().mockResolvedValue({ items: [] }),
    alertsList: vi.fn().mockResolvedValue({ items: [], total: 0 }),
    intradayRefresh: vi.fn().mockResolvedValue({}),
    authStatus: vi.fn().mockResolvedValue({ configured: true, authenticated: true }),
    authLogout: vi.fn().mockResolvedValue({ ok: true }),
    taiwanDataStatus: vi.fn(),
  },
}))

vi.mock('@/lib/useSharedQueries', () => ({
  useSettings: vi.fn(),
  usePreferences: vi.fn(),
  useQuoteStatus: vi.fn(),
  useVersion: vi.fn(),
}))

vi.mock('@/lib/useSharedMutations', () => ({
  useToggleRealtimeQuotes: vi.fn(),
}))

vi.mock('@/lib/useQuoteStream', () => ({
  useQuoteStream: vi.fn(),
  useQuoteStreamStatus: vi.fn(),
}))

vi.mock('@/extensions/registry', () => ({
  getFrontendExtensionNavigation: vi.fn(() => []),
}))

vi.mock('@/extensions/ExtensionSlot', () => ({
  ExtensionSlot: () => null,
}))

vi.mock('@/components/Toast', () => ({
  ToastContainer: () => null,
  toast: vi.fn(),
}))
vi.mock('@/components/AlertToast', () => ({ AlertToastContainer: () => null }))

const CURRENT_STATUS = {
  daily_as_of: '2026-12-14',
  institutional_as_of: '2026-12-14',
  margin_as_of: '2026-12-14',
  daily_status: 'current',
  institutional_status: 'current',
  margin_status: 'current',
}

function mockCommonHooks() {
  vi.mocked(useSettings).mockReturnValue({ data: undefined } as any)
  vi.mocked(useQuoteStatus).mockReturnValue({ data: undefined } as any)
  vi.mocked(useVersion).mockReturnValue({ data: undefined } as any)
  vi.mocked(useToggleRealtimeQuotes).mockReturnValue({ mutateAsync: vi.fn() } as any)
  vi.mocked(useQuoteStream).mockReturnValue(undefined as any)
  vi.mocked(useQuoteStreamStatus).mockReturnValue({ connected: false } as any)
  vi.mocked(getFrontendExtensionNavigation).mockReturnValue([])
  vi.mocked(api.taiwanDataStatus).mockResolvedValue(CURRENT_STATUS as any)
}

function renderLayout() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={['/']}>
        <Layout />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

beforeEach(() => {
  mockCommonHooks()
})

afterEach(() => {
  vi.clearAllMocks()
  localStorage.removeItem('tf-nav-collapsed')
})

function navLabels(groupName: string) {
  return within(screen.getByRole('group', { name: groupName }))
    .getAllByRole('link')
    .map(link => link.textContent)
}

describe('Layout — Taiwan-first navigation (Phase 8B-2)', () => {
  it('shows Taiwan-first nav items by default (台股選股 / 多股比較 / 自選股)', async () => {
    vi.mocked(usePreferences).mockReturnValue({ data: {} } as any)
    renderLayout()

    expect(await screen.findByText('台股選股')).toBeInTheDocument()
    expect(screen.getByText('多股比較')).toBeInTheDocument()
    expect(screen.getByText('自選股')).toBeInTheDocument()
  })

  it('hides A-share legacy nav items by default', async () => {
    vi.mocked(usePreferences).mockReturnValue({ data: {} } as any)
    renderLayout()

    await screen.findByText('台股選股')
    expect(screen.queryByText('策略選股')).not.toBeInTheDocument()
    expect(screen.queryByText('中國 A 股（選配）')).not.toBeInTheDocument()
  })

  it('shows the Taiwan strategy backtest workspace in core navigation', async () => {
    vi.mocked(usePreferences).mockReturnValue({ data: {} } as any)
    renderLayout()

    await screen.findByText('台股選股')
    expect(screen.getByText('策略回測')).toBeInTheDocument()
  })
})

describe('Layout — Legacy A-share removal (Phase 8C-D)', () => {
  it('legacy section stays absent even if a stale show_ashare_legacy_features field is present in cached preferences', async () => {
    // 偏好型別已移除該欄位, 但既有使用者 localStorage/cache 可能仍殘留舊值 —
    // 確保 Layout 不再讀取它、也不會意外恢復 legacy 區塊。
    vi.mocked(usePreferences).mockReturnValue({ data: { show_ashare_legacy_features: true } as any } as any)
    renderLayout()

    await screen.findByText('台股選股')
    expect(screen.queryByText('中國 A 股（選配）')).not.toBeInTheDocument()
    expect(screen.queryByText('策略選股')).not.toBeInTheDocument()
    expect(screen.queryByText('A 股回測')).not.toBeInTheDocument()
    expect(screen.queryByText('因子挖掘')).not.toBeInTheDocument()
  })

  it('never fetches A-share sidebar index quotes (feature removed entirely, not just gated)', async () => {
    vi.mocked(usePreferences).mockReturnValue({ data: {} } as any)
    renderLayout()

    await waitFor(() => expect(api.dataSources).toHaveBeenCalled())
    expect((api as any).indexQuotes).toBeUndefined()
  })
})

describe('Layout — grouped navigation', () => {
  it('splits the nav into 每日 and 研究 groups in the default order', async () => {
    vi.mocked(usePreferences).mockReturnValue({ data: {} } as any)
    renderLayout()

    await screen.findByText('台股選股')
    expect(screen.getByText('每日')).toBeInTheDocument()
    expect(screen.getByText('研究')).toBeInTheDocument()
    expect(navLabels('每日')).toEqual(['看板', '自選股', '監控中心'])
    expect(navLabels('研究')).toEqual(['台股選股', '策略庫', '策略回測', '多股比較'])
  })

  it('keeps the saved order and hidden items inside each group and files extension pages under 研究', async () => {
    vi.mocked(getFrontendExtensionNavigation).mockReturnValue([
      { route: { path: '/ext' }, label: '擴充頁', icon: () => null },
    ] as any)
    vi.mocked(usePreferences).mockReturnValue({
      data: { nav_order: ['/monitor', '/'], nav_hidden: ['/backtest'] },
    } as any)
    renderLayout()

    await screen.findByText('台股選股')
    expect(navLabels('每日')).toEqual(['監控中心', '看板', '自選股'])
    expect(navLabels('研究')).toEqual(['台股選股', '策略庫', '多股比較', '擴充頁'])
  })

  it('drops the group labels in the collapsed sidebar but keeps every item', async () => {
    localStorage.setItem('tf-nav-collapsed', '1')
    vi.mocked(usePreferences).mockReturnValue({ data: {} } as any)
    renderLayout()

    await screen.findByTitle('台股選股')
    expect(screen.queryByText('每日')).not.toBeInTheDocument()
    expect(screen.queryByText('研究')).not.toBeInTheDocument()
    expect(within(screen.getByRole('group', { name: '每日' })).getAllByRole('link')).toHaveLength(3)
    expect(within(screen.getByRole('group', { name: '研究' })).getAllByRole('link')).toHaveLength(4)
  })
})

describe('Layout — settings attention and data stamp', () => {
  it('no longer spends sidebar rows on data source and AI status', async () => {
    vi.mocked(usePreferences).mockReturnValue({ data: {} } as any)
    vi.mocked(useSettings).mockReturnValue({ data: { ai_configured: false, has_ai_key: false, ai_model: '' } } as any)
    renderLayout()

    await screen.findByText('台股選股')
    expect(screen.queryByText('官方公開')).not.toBeInTheDocument()
    expect(screen.queryByText('AI 設定')).not.toBeInTheDocument()
  })

  it('marks 設定 when the AI model is not configured', async () => {
    vi.mocked(usePreferences).mockReturnValue({ data: {} } as any)
    vi.mocked(useSettings).mockReturnValue({ data: { ai_configured: false, has_ai_key: false, ai_model: '' } } as any)
    renderLayout()

    const settingsLink = (await screen.findByText('設定')).closest('a')!
    expect(settingsLink).toHaveAttribute('href', '/settings')
    expect(settingsLink.getAttribute('title')).toContain('AI 模型未設定')
    expect(within(settingsLink).getByTestId('settings-attention')).toBeInTheDocument()
  })

  it('shows the configured AI model in the 設定 tooltip without an attention dot', async () => {
    vi.mocked(usePreferences).mockReturnValue({ data: {} } as any)
    vi.mocked(useSettings).mockReturnValue({ data: { ai_configured: true, has_ai_key: true, ai_model: 'gpt-5' } } as any)
    renderLayout()

    const settingsLink = (await screen.findByText('設定')).closest('a')!
    expect(settingsLink.getAttribute('title')).toContain('AI 模型 · gpt-5')
    expect(screen.queryByTestId('settings-attention')).not.toBeInTheDocument()
  })

  it('marks 設定 when the selected daily data source no longer exists', async () => {
    vi.mocked(api.dataSources).mockResolvedValueOnce({ builtin: [], plugins: [], custom: [] } as any)
    vi.mocked(usePreferences).mockReturnValue({ data: { daily_data_provider: 'my-source' } } as any)
    renderLayout()

    await waitFor(() => expect(screen.getByTestId('settings-attention')).toBeInTheDocument())
    const settingsLink = screen.getByText('設定').closest('a')!
    expect(settingsLink.getAttribute('title')).toContain('資料來源未設定 · my-source')
  })

  it('renders one data stamp with the latest daily date linking to data source settings', async () => {
    vi.mocked(usePreferences).mockReturnValue({ data: {} } as any)
    renderLayout()

    expect(await screen.findByText('12-14')).toBeInTheDocument()
    const stamp = screen.getByRole('link', { name: '台股資料狀態' })
    expect(stamp).toHaveAttribute('href', '/settings?tab=data-sources')
    const title = stamp.getAttribute('title')!
    expect(title).toContain('日K 2026-12-14 最新')
    expect(title).toContain('三大法人 2026-12-14 最新')
    expect(title).toContain('融資融券 2026-12-14 最新')
    expect(title).toContain('資料來源 台灣官方資料源')
    expect(stamp.className).not.toContain('text-warning')
  })

  it('turns the data stamp to warning when any dataset is stale', async () => {
    vi.mocked(api.taiwanDataStatus).mockResolvedValue({
      ...CURRENT_STATUS,
      margin_as_of: '2026-12-11',
      margin_status: 'stale',
    } as any)
    vi.mocked(usePreferences).mockReturnValue({ data: {} } as any)
    renderLayout()

    await screen.findByText('12-14')
    const stamp = screen.getByRole('link', { name: '台股資料狀態' })
    expect(stamp.className).toContain('text-warning')
    expect(stamp.getAttribute('title')).toContain('融資融券 2026-12-11 過期')
  })

  it('reduces the data stamp to a dot with the same tooltip in the collapsed sidebar', async () => {
    localStorage.setItem('tf-nav-collapsed', '1')
    vi.mocked(usePreferences).mockReturnValue({ data: {} } as any)
    renderLayout()

    const stamp = await screen.findByRole('link', { name: '台股資料狀態' })
    await waitFor(() => expect(stamp.getAttribute('title')).toContain('日K 2026-12-14 最新'))
    expect(stamp).toHaveAttribute('href', '/settings?tab=data-sources')
    expect(screen.queryByText('12-14')).not.toBeInTheDocument()
  })
})
