import { useEffect, useMemo, useState, Suspense } from 'react'
import { NavLink, Outlet, useNavigate, useLocation } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { motion } from 'framer-motion'
import { useQuoteStream, useQuoteStreamStatus } from '@/lib/useQuoteStream'
import { ToastContainer, toast } from '@/components/Toast'
import { StockPreviewProvider } from '@/components/StockPreviewProvider'
import { AlertToastContainer } from '@/components/AlertToast'
import {
  useSettings,
  usePreferences,
  useQuoteStatus,
  useVersion,
} from '@/lib/useSharedQueries'
import {
  useToggleRealtimeQuotes,
} from '@/lib/useSharedMutations'
import { QK } from '@/lib/queryKeys'
import {
  Settings,
  Loader2,
  ChevronRight,
  ChevronDown,
  Sun,
  Moon,
  WifiOff,
  PanelLeftClose,
  PanelLeftOpen,
  LogOut,
} from 'lucide-react'
import { Logo } from './Logo'
import { api } from '@/lib/api'
import { cn } from '@/lib/cn'
import { resolveWatchlistGroupColor } from '@/lib/watchlist-group-colors'
import { computeGroupPcts, groupPctColor, groupPctTitle } from '@/lib/watchlistGroupStats'
import { fmtPct } from '@/lib/format'
import { toggleTheme, useTheme } from '@/lib/theme'
import { RECENT_ALERT_LIMIT, setRecentAlertTimestamps, useUnreadAlerts } from '@/lib/monitorBadge'
import { installAudioUnlock } from '@/lib/notificationSound'
import { ExtensionSlot } from '@/extensions/ExtensionSlot'
import { getFrontendExtensionNavigation } from '@/extensions/registry'
import { CORE_NAV as nav } from '@/lib/navigation'
import type { LucideIcon } from 'lucide-react'
import { DataStamp } from './shell/DataStamp'

// Routes outside this set, including extension pages, fall into the research group.
const DAILY_ROUTES = new Set(['/', '/watchlist', '/monitor'])

const FOOTER_ICON_BUTTON =
  'flex h-8 w-8 shrink-0 items-center justify-center rounded-btn text-foreground/80 transition-colors duration-150 ease-smooth hover:bg-elevated hover:text-foreground cursor-pointer'

/** 亮/暗主題切換 — 狀態存 localStorage, 生效見 lib/theme.ts */
function ThemeToggle() {
  const theme = useTheme()
  const dark = theme === 'dark'
  return (
    <button
      onClick={() => toggleTheme()}
      className={FOOTER_ICON_BUTTON}
      title={dark ? '切換到亮色模式' : '切換到暗色模式'}
    >
      {dark ? <Sun className="h-4 w-4 shrink-0" /> : <Moon className="h-4 w-4 shrink-0" />}
    </button>
  )
}

/** 監控中心未讀徽標 — 僅在非監控頁且有未讀時顯示。 */
function MonitorBadge({ active }: { active: boolean }) {
  const unread = useUnreadAlerts()
  // 尊重用戶設置: 可在菜單設置裡關閉數字提示
  const badgeEnabled = (() => {
    try { return localStorage.getItem('monitor_badge_enabled') !== '0' } catch { return true }
  })()
  if (active || unread <= 0 || !badgeEnabled) return null
  return (
    <span className="inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-danger px-1 font-mono text-3xs font-medium tabular-nums text-white">
      {unread > 99 ? '99+' : unread}
    </span>
  )
}

export function Layout() {
  // ===== 共享 hooks (替代內聯 useQuery) =====
  const { data: settingsState } = useSettings()
  const { data: versionData } = useVersion()
  const { data: prefs } = usePreferences()
  // 數據源列表 (用於實時行情狀態顯示當前數據源名稱)
  const { data: dataSources } = useQuery({
    queryKey: QK.dataSources,
    queryFn: api.dataSources,
    staleTime: 60_000,
  })
  // poll=true: 全局唯一開啟條件輪詢 (非交易時段 60s 兜底, 交易時段靠 SSE)
  const { data: quoteStatus } = useQuoteStatus({ poll: true })

  // 自選分組 — 僅當用戶開啟「顯示在側邊欄」時拉取
  const groupsInNav = prefs?.watchlist_groups_in_nav ?? false
  const location = useLocation()
  const { data: watchlistGroupsData } = useQuery({
    queryKey: QK.watchlistGroups,
    queryFn: api.watchlistGroups,
    enabled: groupsInNav,
    staleTime: 60_000,
  })
  const watchlistGroups = watchlistGroupsData?.groups ?? []
  // 自選二級菜單展開狀態 — 默認當前在自選頁時展開
  const [watchlistNavExpanded, setWatchlistNavExpanded] = useState(location.pathname === '/watchlist')

  // 側邊欄收起狀態 — 持久化到 localStorage
  const [navCollapsed, setNavCollapsed] = useState(() => {
    if (typeof window !== 'undefined' && window.matchMedia('(max-width: 767px)').matches) return true
    try { return localStorage.getItem('tf-nav-collapsed') === '1' } catch { return false }
  })

  // 分組等權平均漲跌幅 — 複用 watchlist/enriched 查詢緩存(與自選頁同 key,
  // 盤中隨 SSE 刷新)。可見性門控: 子菜單實際可見(側欄展開 + 二級菜單展開)
  // 時才拉取, 收起狀態下不為隱藏 UI 發請求。
  const navGroupPctVisible = groupsInNav && !navCollapsed && watchlistNavExpanded
  const { data: navWatchlist } = useQuery({
    queryKey: QK.watchlist,
    queryFn: api.watchlistList,
    enabled: navGroupPctVisible,
    staleTime: 60_000,
  })
  // The watchlist page keys its default columns as '', so the sidebar reuses that entry.
  const { data: navEnriched } = useQuery({
    queryKey: QK.watchlistEnriched(''),
    queryFn: () => api.watchlistEnriched(),
    enabled: navGroupPctVisible,
    staleTime: 60_000,
  })
  const navGroupPcts = useMemo(
    () => computeGroupPcts(
      navWatchlist?.symbols ?? [],
      new Map((navEnriched?.rows ?? []).map((r: any) => [r.symbol as string, r])),
    ),
    [navWatchlist, navEnriched],
  )

  const qc = useQueryClient()
  const navigate = useNavigate()
  const version = versionData?.version
  const { data: authStatus } = useQuery({
    queryKey: QK.authStatus,
    queryFn: api.authStatus,
    staleTime: 60_000,
  })
  const passwordConfigured = authStatus?.configured === true
  const handleLogout = async () => {
    await api.authLogout().catch(() => {})
    qc.clear()
    window.location.href = '/login'
  }
  const realtimeEnabled = prefs?.realtime_quotes_enabled ?? false
  useEffect(() => {
    const compact = window.matchMedia('(max-width: 767px)')
    const syncSidebarWithViewport = (event: MediaQueryListEvent | MediaQueryList) => {
      if (event.matches) {
        setNavCollapsed(true)
        return
      }
      try { setNavCollapsed(localStorage.getItem('tf-nav-collapsed') === '1') } catch {}
    }
    syncSidebarWithViewport(compact)
    compact.addEventListener('change', syncSidebarWithViewport)
    return () => compact.removeEventListener('change', syncSidebarWithViewport)
  }, [])
  const toggleNavCollapsed = () => {
    setNavCollapsed(prev => {
      const next = !prev
      try { localStorage.setItem('tf-nav-collapsed', next ? '1' : '0') } catch {}
      return next
    })
  }
  // SSE: 行情更新時自動刷新相關 queries + 告警通知
  useQuoteStream(realtimeEnabled, prefs?.sse_refresh_pages)
  // 實時 SSE 連接狀態 — 斷開時底部顯示提示, 提示可能漏策略告警
  const streamStatus = useQuoteStreamStatus()

  const toggleQuote = useToggleRealtimeQuotes()
  const isRunning = quoteStatus?.running ?? false
  const isTrading = quoteStatus?.is_trading_hours ?? false
  // 管道/數據修正運行期間實時行情被臨時暫停 — 此時禁止開啟
  const isPaused = quoteStatus?.paused ?? false
  // quote_status alone decides availability, whatever the data source; mode none means unavailable.
  const realtimeUnavailable = (quoteStatus?.mode ?? 'none') === 'none'
  const realtimeModeLabel = '全市場'
  // Only a custom realtime source is named; the built-in 'taiwan' source shows the mode instead.
  const realtimeProvider = prefs?.realtime_data_provider
  const realtimeProviderName = realtimeProvider && realtimeProvider !== 'taiwan'
    ? (dataSources?.custom?.find(s => s.name === realtimeProvider)?.display_name || realtimeProvider)
    : null
  const realtimeToggleDisabled = toggleQuote.isPending || isPaused
  const realtimeActive = realtimeEnabled && isRunning && isTrading
  const realtimeStatusLabel = toggleQuote.isPending
    ? '正在更新'
    : isPaused
      ? '同步期間暫停'
      : realtimeActive
        ? '執行中'
        : realtimeEnabled
          ? (isTrading ? '正在連線' : '等待交易時段')
          : '已關閉'
  const realtimeStatusClass = realtimeActive
    ? 'text-accent'
    : realtimeEnabled || isPaused
      ? 'text-warning/80'
      : 'text-muted'
  const realtimeIndicatorClass = realtimeActive
    ? 'bg-accent animate-pulse'
    : realtimeEnabled || isPaused
      ? 'bg-warning/70'
      : 'bg-muted'
  const realtimeToggleTitle = isPaused
    ? '資料同步進行中,即時行情已暫時暫停'
    : toggleQuote.isPending
      ? '正在更新即時行情設定'
      : realtimeEnabled
        ? '關閉即時行情'
        : '開啟即時行情'

  // 當前主數據源 (用於側邊欄數據源狀態卡)
  const activeProvider = prefs?.daily_data_provider || 'taiwan'
  const activeProviderName = activeProvider === 'taiwan'
    ? '台灣官方資料源'
    : (dataSources?.custom?.find(s => s.name === activeProvider)?.display_name || activeProvider)
  const dataSourceNeedsAttention = (() => {
    if (activeProvider === 'taiwan' || !dataSources) return false
    const plugin = dataSources.plugins?.find(p => p.name === activeProvider)
    if (plugin) return !plugin.available
    return ![...(dataSources.builtin ?? []), ...(dataSources.custom ?? [])].some(s => s.name === activeProvider)
  })()
  const aiConfigured = settingsState
    ? (settingsState.ai_configured ?? settingsState.has_ai_key)
    : undefined
  const settingsAttention = [
    dataSourceNeedsAttention ? `資料來源未設定 · ${activeProviderName}` : null,
    aiConfigured === false ? 'AI 模型未設定' : null,
  ].filter((line): line is string => line !== null)
  const settingsTitle = [
    '設定',
    ...settingsAttention,
    aiConfigured && settingsState?.ai_model ? `AI 模型 · ${settingsState.ai_model}` : null,
  ].filter(Boolean).join('\n')

  // Background tabs skip this poll; the SSE alert event invalidates the key instead.
  const recentAlertsQuery = useQuery({
    queryKey: ['alerts-total'],
    queryFn: () => api.alertsList({ days: 7, limit: RECENT_ALERT_LIMIT }),
    refetchInterval: 15000,
  })
  const recentAlerts = recentAlertsQuery.data?.alerts
  useEffect(() => {
    if (recentAlerts) setRecentAlertTimestamps(recentAlerts.map(alert => alert.ts))
  }, [recentAlerts])

  useEffect(() => installAudioUnlock(), [])

  // 合併內置頁面 + 擴展導航
  type NavItem = { to: string; label: string; icon: LucideIcon; badge?: string }
  const extensionNav: NavItem[] = getFrontendExtensionNavigation().map(item => ({
    to: item.route.path,
    label: item.label,
    icon: item.icon,
    badge: item.badge,
  }))

  const allNav: NavItem[] = [...nav, ...extensionNav]
  const savedOrder = prefs?.nav_order ?? []

  const navItems = savedOrder.length > 0
    ? (() => {
        const byTo = new Map(allNav.map(n => [n.to, n]))
        const ordered = (savedOrder
          .map(id => byTo.get(id))
          .filter(Boolean)) as typeof allNav
        const seen = new Set(ordered.map(n => n.to))
        const merged = [...ordered]
        for (const item of allNav) {
          if (seen.has(item.to)) continue
          // 未保存過排序的新條目: 內置頁插回默認位置(排在已保存的默認前驅之後),
          // 分析/擴展菜單仍追加到末尾
          const defaultIndex = nav.findIndex(n => n.to === item.to)
          let anchor = -1
          if (defaultIndex > 0) {
            for (let i = defaultIndex - 1; i >= 0 && anchor < 0; i -= 1) {
              anchor = merged.findIndex(n => n.to === nav[i].to)
            }
          }
          if (anchor >= 0) merged.splice(anchor + 1, 0, item)
          else if (defaultIndex >= 0) merged.unshift(item)
          else merged.push(item)
        }
        return merged
      })()
    : allNav

  const hiddenIds = new Set(prefs?.nav_hidden ?? [])
  const visibleNavItems = navItems.filter(n => !hiddenIds.has(n.to))
  const navGroups = [
    { id: 'daily', label: '每日', items: visibleNavItems.filter(n => DAILY_ROUTES.has(n.to)) },
    { id: 'research', label: '研究', items: visibleNavItems.filter(n => !DAILY_ROUTES.has(n.to)) },
  ].filter(group => group.items.length > 0)

  const handleToggle = async (enabled: boolean) => {
    // 開啟時重新校驗實時權限 (以 quote_status 的數據源無關判定為準)
    if (enabled) {
      const fresh = await qc.fetchQuery({
        queryKey: QK.quoteStatus,
        queryFn: api.quoteStatus,
      })
      if (!fresh.realtime_allowed) {
        toast('目前資料來源無即時行情能力,請先設定資料來源', 'error')
        return
      }
    }
    await toggleQuote.mutateAsync(enabled)
    // 僅在交易時段立即獲取一次行情
    if (enabled && isTrading) {
      api.intradayRefresh().catch(() => {})
    }
  }

  const renderNavItem = ({ to, label, icon: Icon, badge }: NavItem) => {
    // 「自選」項 — 開啟分組側欄且未整體收起時, 渲染為可展開父項 + 二級分組
    const isWatchlistExpandable = to === '/watchlist' && groupsInNav && !navCollapsed && watchlistGroups.length > 0
    return (
      <div key={to}>
        {isWatchlistExpandable ? (
          <button
            onClick={() => setWatchlistNavExpanded(v => !v)}
            className={cn(
              'group relative flex h-9 w-full items-center gap-3 rounded-btn px-3 text-sm transition-colors duration-150 ease-smooth',
              location.pathname === '/watchlist'
                ? 'bg-elevated text-foreground font-medium'
                : 'text-foreground/75 hover:bg-elevated/70 hover:text-foreground',
            )}
          >
            <span
              className={cn(
                'pointer-events-none absolute left-0 top-1/2 h-4 w-0.5 -translate-y-1/2 rounded-full bg-accent transition-opacity duration-150',
                location.pathname === '/watchlist' ? 'opacity-100' : 'opacity-0',
              )}
            />
            <Icon className={cn('h-4 w-4 shrink-0 transition-colors', location.pathname === '/watchlist' ? 'text-accent' : 'text-foreground/60 group-hover:text-foreground/85')} />
            <span className="flex-1 text-left">{label}</span>
            {watchlistNavExpanded
              ? <ChevronDown className="h-3.5 w-3.5 shrink-0 text-muted" />
              : <ChevronRight className="h-3.5 w-3.5 shrink-0 text-muted" />
            }
          </button>
        ) : (
          <NavLink
            to={to}
            title={navCollapsed ? label : undefined}
            className={({ isActive }) =>
              cn(
                'group relative flex h-9 items-center rounded-btn text-sm transition-colors duration-150 ease-smooth',
                navCollapsed ? 'justify-center px-0' : 'gap-3 px-3',
                isActive
                  ? 'bg-elevated text-foreground font-medium'
                  : 'text-foreground/75 hover:bg-elevated/70 hover:text-foreground',
              )
            }
          >
            {({ isActive }) => (
              <>
                <span
                  className={cn(
                    'pointer-events-none absolute left-0 top-1/2 h-4 w-0.5 -translate-y-1/2 rounded-full bg-accent transition-opacity duration-150',
                    isActive ? 'opacity-100' : 'opacity-0',
                  )}
                />
                <Icon className={cn('h-4 w-4 shrink-0 transition-colors', isActive ? 'text-accent' : 'text-foreground/60 group-hover:text-foreground/85')} />
                {!navCollapsed && <span className="flex-1">{label}</span>}
                {!navCollapsed && badge && (
                  <span className="ml-auto shrink-0 text-2xs text-muted">
                    {badge}
                  </span>
                )}
                {to === '/monitor' && !navCollapsed && <MonitorBadge active={isActive} />}
              </>
            )}
          </NavLink>
        )}

        {isWatchlistExpandable && watchlistNavExpanded && (
          <div className="mt-0.5 space-y-0.5">
            <NavLink
              to="/watchlist"
              className={({ isActive }) => cn(
                'flex items-center gap-2 rounded-btn py-1.5 pl-9 pr-3 text-xs transition-colors duration-150 ease-smooth',
                isActive && !location.search
                  ? 'text-accent font-medium'
                  : 'text-foreground/60 hover:text-foreground hover:bg-elevated/50',
              )}
            >
              <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-muted" />
              <span>全部</span>
              {(() => {
                const info = navGroupPcts['all']
                return info && info.pct != null ? (
                  <span className={`ml-auto font-mono text-3xs tabular-nums ${groupPctColor(info.pct)}`} title={groupPctTitle(info)}>
                    {fmtPct(info.pct)}
                  </span>
                ) : null
              })()}
            </NavLink>
            {watchlistGroups.map(group => {
              const color = resolveWatchlistGroupColor(group.color)
              const groupPath = `/watchlist?group=${group.id}`
              const isGroupActive = location.pathname === '/watchlist' && location.search === `?group=${group.id}`
              const pctInfo = navGroupPcts[group.id]
              return (
                <NavLink
                  key={group.id}
                  to={groupPath}
                  className={cn(
                    'flex items-center gap-2 rounded-btn py-1.5 pl-9 pr-3 text-xs transition-colors duration-150 ease-smooth',
                    isGroupActive
                      ? 'text-accent font-medium'
                      : 'text-foreground/60 hover:text-foreground hover:bg-elevated/50',
                  )}
                >
                  <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${color.dot}`} />
                  <span className="truncate">{group.name}</span>
                  {pctInfo && pctInfo.pct != null && (
                    <span className={`ml-auto font-mono text-3xs tabular-nums ${groupPctColor(pctInfo.pct)}`} title={groupPctTitle(pctInfo)}>
                      {fmtPct(pctInfo.pct)}
                    </span>
                  )}
                </NavLink>
              )
            })}
          </div>
        )}
      </div>
    )
  }

  return (
    <StockPreviewProvider>
    <div
      className="h-screen grid bg-base text-foreground overflow-hidden transition-[grid-template-columns] duration-200 ease-smooth"
      style={{ gridTemplateColumns: navCollapsed ? '3.5rem 1fr' : '15rem 1fr' }}
    >
      <aside className="border-r border-border bg-surface flex flex-col h-full min-h-0 overflow-hidden">
        <div
          className={cn(
            'border-b border-border shrink-0 flex h-14',
            navCollapsed ? 'flex-col items-center justify-center gap-1 px-2' : 'items-center gap-2 px-4',
          )}
        >
          <Logo size={22} className="shrink-0 text-accent" />
          {!navCollapsed && (
            <div className="whitespace-nowrap text-sm font-medium text-foreground">
              Itoy<span className="font-normal text-muted"> 的台股監控看板</span>
            </div>
          )}
          <button
            onClick={toggleNavCollapsed}
            className={cn(
              'flex items-center rounded-btn text-muted hover:text-foreground hover:bg-elevated/60 transition-colors duration-150 ease-smooth',
              navCollapsed ? 'justify-center p-1.5' : 'ml-auto p-1.5',
            )}
            title={navCollapsed ? '展開選單' : '收起選單'}
          >
            {navCollapsed
              ? <PanelLeftOpen className="h-3.5 w-3.5 shrink-0" />
              : <PanelLeftClose className="h-3.5 w-3.5 shrink-0" />
            }
          </button>
        </div>

        <nav className={cn('flex-1 min-h-0 overflow-y-auto px-2 pb-3', navCollapsed && 'pt-3')}>
          {navGroups.map((group, groupIndex) => (
            <div key={group.id} role="group" aria-label={group.label}>
              {navCollapsed
                ? groupIndex > 0 && <div className="mx-3 my-2 h-px bg-border" />
                : (
                  <div className={cn('px-3 pb-2 text-2xs text-muted', groupIndex === 0 ? 'pt-4' : 'pt-6')}>
                    {group.label}
                  </div>
                )}
              <div className="space-y-0.5">
                {group.items.map(renderNavItem)}
              </div>
            </div>
          ))}
          <ExtensionSlot
            name="layout.navigation.extra"
            context={{ collapsed: navCollapsed, pathname: location.pathname }}
            compact
          />
        </nav>

        <div
          className={cn(
            'border-t border-border shrink-0 px-2 py-2',
            navCollapsed ? 'flex flex-col items-center gap-1' : 'space-y-1',
          )}
        >
          <DataStamp collapsed={navCollapsed} sourceName={activeProviderName} />
          {navCollapsed ? (
            <button
              onClick={() => handleToggle(!realtimeEnabled)}
              disabled={realtimeToggleDisabled}
              aria-label={realtimeToggleTitle}
              aria-busy={toggleQuote.isPending}
              title={realtimeToggleTitle}
              className="flex h-8 w-8 items-center justify-center rounded-btn transition-colors hover:bg-elevated/70 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <span className={`inline-block h-2 w-2 rounded-full ${realtimeIndicatorClass}`} />
            </button>
          ) : realtimeUnavailable && !realtimeProviderName ? (
            <div className="px-3 py-1">
              <div className="flex items-center gap-3">
                <span className="flex w-4 shrink-0 justify-center">
                  <span className="inline-block h-2 w-2 rounded-full bg-muted" />
                </span>
                <span className="text-xs text-secondary">即時行情</span>
                <span className="ml-auto text-3xs text-muted">不可用</span>
              </div>
              <div className="mt-1 pl-7 text-3xs leading-snug text-muted">
                目前資料來源無即時行情權限,
                <button
                  type="button"
                  onClick={() => navigate('/settings?tab=data-sources')}
                  className="mx-0.5 text-accent/80 hover:text-accent hover:underline"
                >
                  前往設定資料來源
                </button>
              </div>
            </div>
          ) : (
            <div className="flex items-center gap-3 pl-3">
              <span className="flex w-4 shrink-0 justify-center">
                <span className={`inline-block h-2 w-2 rounded-full ${realtimeIndicatorClass}`} />
              </span>
              <div className="min-w-0 flex-1">
                <div className="text-xs font-medium leading-none text-foreground">即時行情</div>
                <div className="mt-1 flex min-w-0 items-center gap-1 text-3xs leading-none">
                  <span className="truncate text-muted">{realtimeProviderName || realtimeModeLabel}</span>
                  <span className="shrink-0 text-border" aria-hidden="true">·</span>
                  <span className={`shrink-0 ${realtimeStatusClass}`}>{realtimeStatusLabel}</span>
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-1">
                <button
                  onClick={() => navigate('/settings?tab=monitoring')}
                  aria-label="開啟即時監控設定"
                  className="flex h-7 w-7 items-center justify-center rounded-btn text-muted transition-colors hover:bg-elevated hover:text-foreground"
                  title="即時監控設定"
                >
                  <Settings className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  role="switch"
                  aria-checked={realtimeEnabled}
                  aria-label={realtimeToggleTitle}
                  aria-busy={toggleQuote.isPending}
                  onClick={() => handleToggle(!realtimeEnabled)}
                  disabled={realtimeToggleDisabled}
                  title={realtimeToggleTitle}
                  className={cn(
                    'relative inline-flex h-5 w-9 items-center rounded-full border transition-colors duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/40 focus-visible:ring-offset-1 focus-visible:ring-offset-surface',
                    realtimeEnabled
                      ? 'border-accent/50 bg-accent'
                      : 'border-border bg-elevated hover:border-muted',
                    realtimeToggleDisabled ? 'cursor-not-allowed opacity-50' : 'cursor-pointer',
                  )}
                >
                  <span className={cn(
                    'inline-block h-3.5 w-3.5 rounded-full border border-black/5 bg-white shadow-sm transition-transform duration-200',
                    realtimeEnabled ? 'translate-x-[18px]' : 'translate-x-0.5',
                  )} />
                </button>
              </div>
            </div>
          )}
        </div>

        <div
          className={cn(
            'border-t border-border shrink-0 px-2 py-2',
            navCollapsed ? 'flex flex-col items-center gap-1' : 'flex items-center gap-1',
          )}
        >
          <NavLink
            to="/settings"
            title={settingsTitle}
            className={({ isActive }) =>
              cn(
                'group relative flex h-8 items-center rounded-btn text-sm transition-colors duration-150 ease-smooth',
                navCollapsed ? 'w-8 justify-center' : 'min-w-0 flex-1 gap-3 px-3',
                isActive
                  ? 'bg-elevated text-foreground font-medium'
                  : 'text-foreground/75 hover:bg-elevated/70 hover:text-foreground',
              )
            }
          >
            {({ isActive }) => (
              <>
                <span
                  className={cn(
                    'pointer-events-none absolute left-0 top-1/2 h-4 w-0.5 -translate-y-1/2 rounded-full bg-accent transition-opacity duration-150',
                    isActive ? 'opacity-100' : 'opacity-0',
                  )}
                />
                <Settings className={cn('h-4 w-4 shrink-0 transition-colors', isActive ? 'text-accent' : 'text-foreground/60 group-hover:text-foreground/85')} />
                {!navCollapsed && <span>設定</span>}
                {settingsAttention.length > 0 && (
                  <span
                    data-testid="settings-attention"
                    aria-label={settingsAttention.join(', ')}
                    className={cn(
                      'h-1.5 w-1.5 shrink-0 rounded-full bg-warning',
                      navCollapsed && 'absolute right-1.5 top-1.5',
                    )}
                  />
                )}
                {!navCollapsed && version && (
                  <span className="ml-auto font-mono text-3xs text-muted/50 select-none shrink-0">
                    {version}
                  </span>
                )}
              </>
            )}
          </NavLink>
          <ThemeToggle />
          {/* With no panel password there is no session to end, and /login would trap the user on the setup form. */}
          {passwordConfigured && (
            <button
              onClick={handleLogout}
              className={FOOTER_ICON_BUTTON}
              title="登出"
            >
              <LogOut className="h-4 w-4 shrink-0" />
            </button>
          )}
        </div>
      </aside>

      <motion.main
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.25, ease: [0.16, 1, 0.3, 1] }}
        className="h-full overflow-auto scrollbar-gutter-stable"
      >
        {streamStatus === 'reconnecting' && (
          <div
            role="status"
            aria-live="polite"
            className="fixed bottom-4 left-1/2 z-[9998] flex -translate-x-1/2 items-center gap-1.5 rounded-full border border-warning/30 bg-surface px-2.5 py-1 text-2xs font-medium text-warning shadow-lg"
          >
            <WifiOff className="h-3 w-3 shrink-0" />
            與服務連線已中斷 · 正在重連
          </div>
        )}
        <Suspense
          fallback={
            <div className="flex items-center justify-center py-24">
              <Loader2 className="h-5 w-5 animate-spin text-muted" />
            </div>
          }
        >
          <Outlet />
        </Suspense>
      </motion.main>
      <ToastContainer />
      <AlertToastContainer />
    </div>
    </StockPreviewProvider>
  )
}
