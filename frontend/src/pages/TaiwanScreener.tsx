import { useState, useMemo, useEffect, useRef } from 'react'
import { useQuery, useMutation, useQueryClient, keepPreviousData } from '@tanstack/react-query'
import { Link, useNavigate } from 'react-router-dom'
import {
  Filter,
  ArrowUp,
  ArrowDown,
  RotateCcw,
  ExternalLink,
  ChevronLeft,
  ChevronRight,
  AlertCircle,
  Database,
  Clock,
  CheckCircle2,
  AlertTriangle,
  Sparkles,
  Loader2,
  BarChart3,
  TrendingUp,
  TrendingDown,
  Layers,
  Zap,
  Star,
  Scale,
  RadioTower,
  ChevronDown,
  HelpCircle,
} from 'lucide-react'
import {
  api,
  industryLabel,
  UNCLASSIFIED_INDUSTRY,
  type TaiwanScreenerRunRequest,
  type ScreenerResultItem,
  type TaiwanScreenerTranslation,
} from '@/lib/api'
import { QK } from '@/lib/queryKeys'
import { WatchlistAddMenu } from '@/components/WatchlistAddMenu'
import { Modal } from '@/components/Modal'
import { RuleEditor } from '@/components/monitor/RuleEditor'
import { loadLastCompareSymbols } from '@/lib/taiwanCompareSymbols'
import { addToCompareList } from '@/lib/compareList'
import {
  ABNORMAL_SIGNAL_DEFINITIONS,
  BUILTIN_SIGNAL_DEFINITIONS,
  VOLUME_PATTERN_DEFINITIONS,
  abnormalSignalEvidence,
  abnormalSignalLabel,
} from '@/lib/signals'
import { breadthBasisNote } from '@/lib/marketBreadth'
import { dailyExchangesNote, missingChipExchangesNote, staleQuoteDate } from '@/lib/screenerDegraded'
import { useStockPreview } from '@/components/StockPreviewProvider'
import { Button } from '@/components/Button'
import { Card } from '@/components/Card'
import { PageHeader } from '@/components/PageHeader'

function DataQualityBadge({ status, provisionalText, incompleteText }: {
  status: 'complete' | 'provisional' | 'partial' | 'unavailable' | undefined
  provisionalText: string
  incompleteText: string
}) {
  if (!status || status === 'complete') return null
  return status === 'provisional' ? (
    <span className="px-1.5 py-0.5 rounded bg-elevated text-secondary font-medium text-[10px]">{provisionalText}</span>
  ) : (
    <span className="px-1.5 py-0.5 rounded bg-warning/10 text-warning font-medium text-[10px]">{incompleteText}</span>
  )
}

type NumericUnit = { toUi: (backend: number) => number; toBackend: (ui: number) => number }

const SAME_UNIT: NumericUnit = { toUi: v => v, toBackend: v => v }
// UI percent, backend decimal (5 -> 0.05).
const PERCENT_UNIT: NumericUnit = { toUi: v => v * 100, toBackend: v => v / 100.0 }
// UI lots (張), backend shares.
const LOTS_UNIT: NumericUnit = { toUi: v => v / 1000, toBackend: v => v * 1000.0 }
// UI millions of TWD, backend TWD.
const MILLION_UNIT: NumericUnit = { toUi: v => v / 1_000_000, toBackend: v => v * 1_000_000.0 }

const EMPTY_NUMERIC_INPUTS = {
  priceMin: '', priceMax: '', changePctMin: '', changePctMax: '',
  volumeMinLots: '', volumeMaxLots: '', amountMinMln: '', amountMaxMln: '',
  rsiMin: '', rsiMax: '', momentumMin: '', momentumMax: '', volRatioMin: '', volRatioMax: '',
  foreignNetMinLots: '', foreignNetMaxLots: '',
  investmentTrustNetMinLots: '', investmentTrustNetMaxLots: '',
  dealerNetMinLots: '', dealerNetMaxLots: '',
  marginBalanceChangeMinLots: '', marginBalanceChangeMaxLots: '',
  shortBalanceMinLots: '', shortBalanceMaxLots: '',
  shortMarginRatioMin: '', shortMarginRatioMax: '',
}
type NumericInputs = typeof EMPTY_NUMERIC_INPUTS

type NumericRequestField =
  | 'price_min' | 'price_max' | 'change_pct_min' | 'change_pct_max'
  | 'volume_min' | 'volume_max' | 'amount_min' | 'amount_max'
  | 'rsi_14_min' | 'rsi_14_max' | 'momentum_5d_min' | 'momentum_5d_max'
  | 'vol_ratio_5d_min' | 'vol_ratio_5d_max'
  | 'foreign_net_min' | 'foreign_net_max'
  | 'investment_trust_net_min' | 'investment_trust_net_max'
  | 'dealer_net_min' | 'dealer_net_max'
  | 'margin_balance_change_min' | 'margin_balance_change_max'
  | 'short_balance_min' | 'short_balance_max'
  | 'short_margin_ratio_min' | 'short_margin_ratio_max'

const NUMERIC_FIELDS: ReadonlyArray<readonly [keyof NumericInputs, NumericRequestField, NumericUnit]> = [
  ['priceMin', 'price_min', SAME_UNIT],
  ['priceMax', 'price_max', SAME_UNIT],
  ['changePctMin', 'change_pct_min', PERCENT_UNIT],
  ['changePctMax', 'change_pct_max', PERCENT_UNIT],
  ['volumeMinLots', 'volume_min', LOTS_UNIT],
  ['volumeMaxLots', 'volume_max', LOTS_UNIT],
  ['amountMinMln', 'amount_min', MILLION_UNIT],
  ['amountMaxMln', 'amount_max', MILLION_UNIT],
  ['rsiMin', 'rsi_14_min', SAME_UNIT],
  ['rsiMax', 'rsi_14_max', SAME_UNIT],
  ['momentumMin', 'momentum_5d_min', PERCENT_UNIT],
  ['momentumMax', 'momentum_5d_max', PERCENT_UNIT],
  ['volRatioMin', 'vol_ratio_5d_min', SAME_UNIT],
  ['volRatioMax', 'vol_ratio_5d_max', SAME_UNIT],
  ['foreignNetMinLots', 'foreign_net_min', LOTS_UNIT],
  ['foreignNetMaxLots', 'foreign_net_max', LOTS_UNIT],
  ['investmentTrustNetMinLots', 'investment_trust_net_min', LOTS_UNIT],
  ['investmentTrustNetMaxLots', 'investment_trust_net_max', LOTS_UNIT],
  ['dealerNetMinLots', 'dealer_net_min', LOTS_UNIT],
  ['dealerNetMaxLots', 'dealer_net_max', LOTS_UNIT],
  ['marginBalanceChangeMinLots', 'margin_balance_change_min', LOTS_UNIT],
  ['marginBalanceChangeMaxLots', 'margin_balance_change_max', LOTS_UNIT],
  ['shortBalanceMinLots', 'short_balance_min', LOTS_UNIT],
  ['shortBalanceMaxLots', 'short_balance_max', LOTS_UNIT],
  // The ratio is a percent value on both sides (10 = 10%).
  ['shortMarginRatioMin', 'short_margin_ratio_min', SAME_UNIT],
  ['shortMarginRatioMax', 'short_margin_ratio_max', SAME_UNIT],
]

function numericRequestFields(inputs: NumericInputs): Record<NumericRequestField, number | null> {
  const out = {} as Record<NumericRequestField, number | null>
  for (const [key, field, unit] of NUMERIC_FIELDS) {
    out[field] = inputs[key] ? unit.toBackend(parseFloat(inputs[key])) : null
  }
  return out
}

// Translated request fields the form carries; any other non-null field is reported as not applied.
const APPLIED_TRANSLATION_FIELDS = new Set<string>([
  ...NUMERIC_FIELDS.map(([, field]) => field),
  'exchange', 'instrument', 'industry', 'above_ma5', 'above_ma20',
  'near_upper_limit', 'near_lower_limit', 'signals', 'sort_by', 'sort_order', 'page', 'page_size',
])

function unappliedTranslationFields(request: TaiwanScreenerTranslation['request']): string[] {
  if (!request) return []
  return Object.entries(request)
    .filter(([field, value]) => value !== null && value !== undefined && !APPLIED_TRANSLATION_FIELDS.has(field))
    .map(([field]) => field)
}

const NUMERIC_INPUT_DEBOUNCE_MS = 300

// Bounds of backend/app/taiwan/screener.py TaiwanScreenerRequest in UI units; outside them the API answers 422.
const NUMERIC_INPUT_LIMITS: Partial<Record<keyof NumericInputs, { min?: number; max?: number }>> = {
  priceMin: { min: 0 }, priceMax: { min: 0 },
  changePctMin: { min: -100, max: 100 }, changePctMax: { min: -100, max: 100 },
  volumeMinLots: { min: 0 }, volumeMaxLots: { min: 0 },
  amountMinMln: { min: 0 }, amountMaxMln: { min: 0 },
  rsiMin: { min: 0, max: 100 }, rsiMax: { min: 0, max: 100 },
  volRatioMin: { min: 0 }, volRatioMax: { min: 0 },
  shortBalanceMinLots: { min: 0 }, shortBalanceMaxLots: { min: 0 },
  shortMarginRatioMin: { min: 0 }, shortMarginRatioMax: { min: 0 },
}

function invalidInput(key: keyof NumericInputs, value: string): boolean {
  if (!value) return false
  const n = parseFloat(value)
  if (!Number.isFinite(n)) return true
  const limit = NUMERIC_INPUT_LIMITS[key]
  return (limit?.min !== undefined && n < limit.min) || (limit?.max !== undefined && n > limit.max)
}

function limitText(key: keyof NumericInputs): string {
  const limit = NUMERIC_INPUT_LIMITS[key]
  if (limit?.min !== undefined && limit.max !== undefined) return `需介於 ${limit.min} 至 ${limit.max}`
  if (limit?.min !== undefined) return `需 ≥ ${limit.min}`
  return '需為數字'
}

function sameInputs(a: NumericInputs, b: NumericInputs): boolean {
  return (Object.keys(a) as (keyof NumericInputs)[]).every(key => a[key] === b[key])
}

export function TaiwanScreener() {
  const navigate = useNavigate()
  const qc = useQueryClient()

  // Phase 8C-A: 結果 row 直接操作 (自選/比較/監控) — 與 StockPreviewDialog /
  // TaiwanStockDetail 相同的 query/mutation 慣例, 不新增 backend endpoint。
  const watchlist = useQuery({
    queryKey: QK.watchlist,
    queryFn: api.watchlistList,
  })
  const watchlistSymbols = useMemo(
    () => new Set((watchlist.data?.symbols ?? []).map(s => s.symbol)),
    [watchlist.data],
  )
  const toggleWatchlist = useMutation({
    mutationFn: ({ symbol, action, groupId }: { symbol: string; action: 'add' | 'remove'; groupId?: string | null }) =>
      action === 'remove' ? api.watchlistRemove(symbol) : api.watchlistAdd(symbol, '', groupId),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: QK.watchlist })
      qc.invalidateQueries({ queryKey: ['watchlist-enriched'] })
    },
  })
  const handleAddToCompare = (symbol: string) => {
    const merged = addToCompareList(loadLastCompareSymbols(), symbol)
    if (!merged) return
    navigate(`/stocks/compare?symbols=${encodeURIComponent(merged.join(','))}`)
  }
  const [monitorSymbol, setMonitorSymbol] = useState<string | null>(null)

  // Filter states
  const [exchange, setExchange] = useState<'ALL' | 'TWSE' | 'TPEX'>('ALL')
  const [instrument, setInstrument] = useState<'ALL' | 'stock' | 'etf'>('ALL')
  const [industry, setIndustry] = useState<string>('ALL')
  const [inputs, setInputs] = useState<NumericInputs>(EMPTY_NUMERIC_INPUTS)
  const [settledInputs, setSettledInputs] = useState<NumericInputs>(EMPTY_NUMERIC_INPUTS)
  const { openPreview } = useStockPreview()
  const [selectedSignals, setSelectedSignals] = useState<string[]>([])
  const [selectedVolumePatterns, setSelectedVolumePatterns] = useState<string[]>([])
  const [aboveMa5, setAboveMa5] = useState<boolean | null>(null)
  const [aboveMa20, setAboveMa20] = useState<boolean | null>(null)
  const [nearUpperLimit, setNearUpperLimit] = useState<boolean>(false)
  const [nearLowerLimit, setNearLowerLimit] = useState<boolean>(false)

  const hasInvalidInput = (Object.keys(inputs) as (keyof NumericInputs)[]).some(key => invalidInput(key, inputs[key]))
  useEffect(() => {
    if (hasInvalidInput || sameInputs(inputs, settledInputs)) return
    const timer = setTimeout(() => {
      setSettledInputs(inputs)
      setPage(1)
    }, NUMERIC_INPUT_DEBOUNCE_MS)
    return () => clearTimeout(timer)
  }, [inputs, settledInputs, hasInvalidInput])

  const setInput = (key: keyof NumericInputs, value: string) => {
    setInputs(prev => ({ ...prev, [key]: value }))
  }
  // Programmatic changes skip the debounce so the scan never mixes them with stale typed values.
  const setInputsNow = (patch: Partial<NumericInputs>) => {
    setInputs(prev => ({ ...prev, ...patch }))
    setSettledInputs(prev => ({ ...prev, ...patch }))
  }

  // Phase 8C-C: 進階條件預設收合, 只在使用者展開後才顯示技術面/法人/籌碼與融資券
  const [showAdvanced, setShowAdvanced] = useState(false)
  // Phase 8C-C: 結果表格預設只顯示常用欄位, 其餘技術/法人細項欄位收進「更多欄位」
  const [showMoreColumns, setShowMoreColumns] = useState(false)

  // Sorting & Pagination
  const [sortBy, setSortBy] = useState<string>('symbol')
  const [sortOrder, setSortOrder] = useState<'asc' | 'desc'>('asc')
  const [page, setPage] = useState<number>(1)
  const pageSize = 50

  // Natural-Language Translation State (Phase 6D)
  const [nlQuery, setNlQuery] = useState<string>('')
  const [nlTranslating, setNlTranslating] = useState<boolean>(false)
  const [nlTranslation, setNlTranslation] = useState<TaiwanScreenerTranslation | null>(null)
  const [nlError, setNlError] = useState<string | null>(null)
  const nlRequestSeq = useRef(0)

  const handleTranslate = async () => {
    if (nlTranslating || !nlQuery.trim()) return
    const seq = ++nlRequestSeq.current
    setNlTranslating(true)
    setNlError(null)
    try {
      const res = await api.taiwanScreenerTranslate(nlQuery.trim())
      if (seq === nlRequestSeq.current) setNlTranslation(res)
    } catch (e: any) {
      if (seq === nlRequestSeq.current) setNlError(e?.message || '翻譯解析失敗，請確認 AI 模組設定')
    } finally {
      if (seq === nlRequestSeq.current) setNlTranslating(false)
    }
  }

  const handleApplyTranslation = () => {
    if (!nlTranslation || !nlTranslation.request) return
    const req = nlTranslation.request
    if (req.exchange) setExchange(req.exchange)
    if (req.instrument) setInstrument(req.instrument)
    if (req.industry !== undefined) setIndustry(req.industry || 'ALL')
    const patch: Partial<NumericInputs> = {}
    for (const [key, field, unit] of NUMERIC_FIELDS) {
      const value = req[field]
      if (value !== undefined) patch[key] = value !== null ? String(unit.toUi(value)) : ''
    }
    setInputsNow(patch)
    if (req.above_ma5 !== undefined) setAboveMa5(req.above_ma5)
    if (req.above_ma20 !== undefined) setAboveMa20(req.above_ma20)
    if (req.near_upper_limit !== undefined) setNearUpperLimit(Boolean(req.near_upper_limit))
    if (req.near_lower_limit !== undefined) setNearLowerLimit(Boolean(req.near_lower_limit))
    if (req.signals !== undefined) setSelectedSignals(req.signals ?? [])
    setSelectedVolumePatterns([])
    if (req.sort_by) setSortBy(req.sort_by)
    if (req.sort_order) setSortOrder(req.sort_order)
    setPage(1)
    setNlTranslation(null)
  }

  const handleReset = () => {
    setExchange('ALL')
    setInstrument('ALL')
    setIndustry('ALL')
    setInputsNow(EMPTY_NUMERIC_INPUTS)
    setAboveMa5(null)
    setAboveMa20(null)
    setNearUpperLimit(false)
    setNearLowerLimit(false)
    setSelectedSignals([])
    setSelectedVolumePatterns([])
    setSortBy('symbol')
    setSortOrder('asc')
    setPage(1)
  }

  // Request payload construction
  const payload = useMemo<TaiwanScreenerRunRequest>(() => {
    const p: TaiwanScreenerRunRequest = {
      exchange,
      instrument,
      industry: industry !== 'ALL' ? industry : null,
      ...numericRequestFields(settledInputs),
      above_ma5: aboveMa5,
      above_ma20: aboveMa20,
      near_upper_limit: nearUpperLimit || null,
      near_lower_limit: nearLowerLimit || null,
      signals: selectedSignals.length ? selectedSignals : null,
      volume_patterns: selectedVolumePatterns.length ? selectedVolumePatterns : null,
      sort_by: sortBy,
      sort_order: sortOrder,
      page,
      page_size: pageSize,
    }
    return p
  }, [
    exchange, instrument, industry, settledInputs,
    aboveMa5, aboveMa20, nearUpperLimit, nearLowerLimit,
    selectedSignals, selectedVolumePatterns,
    sortBy, sortOrder, page,
  ])

  // Screener query
  const { data, isLoading, isError, error, isPlaceholderData } = useQuery({
    queryKey: QK.taiwanScreener(payload),
    queryFn: ({ signal }) => api.taiwanScreenerRun(payload, signal),
    staleTime: 10_000,
    placeholderData: keepPreviousData,
  })

  // Taiwan Data Freshness & Automation Status query (5-minute staleTime, no rapid polling)
  const {
    data: statusData,
    isLoading: isStatusLoading,
    isError: isStatusError,
  } = useQuery({
    queryKey: QK.taiwanDataStatus,
    queryFn: () => api.taiwanDataStatus(),
    staleTime: 5 * 60 * 1000,
  })

  // Taiwan Market Intelligence Snapshot query (Phase 7A)
  const { data: intelData } = useQuery({
    queryKey: QK.taiwanMarketIntelligence,
    queryFn: () => api.taiwanMarketIntelligence(),
    staleTime: 5 * 60 * 1000,
  })

  // Taiwan Industry Intelligence Snapshot query (Phase 7B)
  const [indSortBy, setIndSortBy] = useState<string>('turnover')
  const [indOrder, setIndOrder] = useState<'desc' | 'asc'>('desc')
  // Phase 8C-C: 34 檔預設收合只顯示前 10 檔, 避免一次全部展開
  const [showAllIndustries, setShowAllIndustries] = useState(false)
  const { data: indData } = useQuery({
    queryKey: QK.taiwanIndustryIntelligence(indSortBy, indOrder),
    queryFn: () => api.taiwanIndustryIntelligence({ sort_by: indSortBy, order: indOrder }),
    staleTime: 5 * 60 * 1000,
  })

  // Taiwan Abnormal Diagnostics query (Phase 7D)
  const [abnormalFilter, setAbnormalFilter] = useState<string>('ALL')
  const [showAbnormalGuide, setShowAbnormalGuide] = useState(false)
  const selectedAbnormalSignal = ABNORMAL_SIGNAL_DEFINITIONS.find(s => s.id === abnormalFilter)
  const { data: abnormalData, isLoading: isAbnormalLoading, isError: isAbnormalError } = useQuery({
    queryKey: QK.taiwanAbnormalDiagnostics(abnormalFilter),
    queryFn: () => api.taiwanAbnormalDiagnostics({
      signal_type: abnormalFilter !== 'ALL' ? abnormalFilter : undefined,
    }),
    staleTime: 5 * 60 * 1000,
  })

  const totalPages = data ? Math.ceil(data.total / data.page_size) : 1
  // Data columns plus the actions column (9+1 default, 18+1 expanded); must match the header.
  const resultColSpan = showMoreColumns ? 19 : 10

  const handleSort = (col: string) => {
    if (sortBy === col) {
      setSortOrder(prev => (prev === 'asc' ? 'desc' : 'asc'))
    } else {
      setSortBy(col)
      setSortOrder('desc')
    }
    setPage(1)
  }

  // Formatters (Taiwan standard: Up is Red, Down is Green)
  const formatChangePct = (val?: number | null) => {
    if (val === null || val === undefined) return '-'
    const pct = val * 100
    const text = `${pct > 0 ? '+' : ''}${pct.toFixed(2)}%`
    const color = pct > 0 ? 'text-bull font-medium' : pct < 0 ? 'text-bear font-medium' : 'text-muted'
    return <span className={color}>{text}</span>
  }

  const formatPrice = (val?: number | null) => {
    if (val === null || val === undefined) return '-'
    return val >= 1000 ? val.toFixed(0) : val.toFixed(2)
  }

  const renderVolumePatterns = (ids?: string[]) => {
    const matched = VOLUME_PATTERN_DEFINITIONS.filter(vp => ids?.includes(vp.id))
    if (matched.length === 0) return <span className="text-muted/60">—</span>
    return (
      <div className="flex gap-1">
        {matched.map(vp => (
          <span
            key={vp.id}
            title={vp.formula}
            className="text-[10px] bg-elevated text-secondary px-1.5 py-0.5 rounded border border-border"
          >
            {vp.name}
          </span>
        ))}
      </div>
    )
  }

  const formatVolumeLots = (shares?: number | null) => {
    if (shares === null || shares === undefined) return '-'
    const lots = shares / 1000
    return `${lots.toLocaleString(undefined, { maximumFractionDigits: 0 })} 張`
  }

  const formatAmount = (amt?: number | null) => {
    if (amt === null || amt === undefined) return '-'
    if (amt >= 100_000_000) {
      return `${(amt / 100_000_000).toFixed(2)} 億`
    }
    return `${(amt / 10_000).toFixed(0)} 萬`
  }

  // Institutional / Margin signed flow formatter (Taiwan color: >0 Red, <0 Green, null '—')
  const formatSignedSharesLots = (shares?: number | null) => {
    if (shares === null || shares === undefined) return <span className="text-muted">—</span>
    const lots = Math.round(shares / 1000)
    const formatted = lots.toLocaleString(undefined)
    if (lots > 0) {
      return <span className="text-bull font-medium">+{formatted} 張</span>
    } else if (lots < 0) {
      return <span className="text-bear font-medium">{formatted} 張</span>
    }
    return <span className="text-muted">0 張</span>
  }

  // Short balance formatter (neutral, null '—')
  const formatShortBalanceLots = (shares?: number | null) => {
    if (shares === null || shares === undefined) return <span className="text-muted">—</span>
    const lots = Math.round(shares / 1000)
    return <span className="text-secondary font-mono">{lots.toLocaleString(undefined)} 張</span>
  }

  // Short margin ratio formatter (10.0 = 10%, null '—')
  const formatShortMarginRatio = (ratio?: number | null) => {
    if (ratio === null || ratio === undefined) return <span className="text-muted">—</span>
    return <span className="text-secondary font-mono">{ratio.toFixed(2)}%</span>
  }

  const rangeField = (label: string, name: string, unit: string, minKey: keyof NumericInputs, maxKey: keyof NumericInputs) => (
    <div>
      <label className="text-xs font-semibold text-muted block mb-1.5">{label}</label>
      <div className="flex items-center gap-2">
        <input
          type="number"
          placeholder={unit ? `最小 (${unit})` : '最小'}
          aria-label={unit ? `${name}下限 (${unit})` : `${name}下限`}
          value={inputs[minKey]}
          min={NUMERIC_INPUT_LIMITS[minKey]?.min}
          max={NUMERIC_INPUT_LIMITS[minKey]?.max}
          aria-invalid={invalidInput(minKey, inputs[minKey])}
          onChange={e => setInput(minKey, e.target.value)}
          className="w-full bg-elevated border border-border rounded-md px-2.5 py-1.5 text-xs text-foreground placeholder:text-muted focus:outline-none focus:border-accent"
        />
        <span className="text-muted">~</span>
        <input
          type="number"
          placeholder={unit ? `最大 (${unit})` : '最大'}
          aria-label={unit ? `${name}上限 (${unit})` : `${name}上限`}
          value={inputs[maxKey]}
          min={NUMERIC_INPUT_LIMITS[maxKey]?.min}
          max={NUMERIC_INPUT_LIMITS[maxKey]?.max}
          aria-invalid={invalidInput(maxKey, inputs[maxKey])}
          onChange={e => setInput(maxKey, e.target.value)}
          className="w-full bg-elevated border border-border rounded-md px-2.5 py-1.5 text-xs text-foreground placeholder:text-muted focus:outline-none focus:border-accent"
        />
      </div>
      {(invalidInput(minKey, inputs[minKey]) || invalidInput(maxKey, inputs[maxKey])) && (
        <p role="alert" className="mt-1 text-[10px] text-danger">
          {name}{limitText(invalidInput(minKey, inputs[minKey]) ? minKey : maxKey)}，此條件尚未送出
        </p>
      )}
    </div>
  )

  const unappliedFields = unappliedTranslationFields(nlTranslation?.request ?? null)

  // Phase 8C-C: 常用意圖快速篩選 — 只組合現有 filter capability, 不建立第二套
  // screener 邏輯。每個 preset 的 active 狀態直接由現有 filter state 推導(而非
  // 額外存一個 activePreset flag), 使用者手動調整任一相關欄位時會自然「退出」
  // 該 preset 的 active 外觀, 不會與手動狀態打架。再次點擊已 active 的 preset
  // 會清除該 preset 設定的欄位(視為局部 reset)。
  const quickPresets = [
    {
      id: 'strong',
      label: '強勢股',
      active: aboveMa20 === true && inputs.momentumMin === '2',
      apply: () => { setAboveMa20(true); setInputsNow({ momentumMin: '2' }); setPage(1) },
      clear: () => { setAboveMa20(null); setInputsNow({ momentumMin: '' }); setPage(1) },
    },
    {
      id: 'volume',
      label: '放量股',
      active: inputs.volRatioMin === '2',
      apply: () => { setInputsNow({ volRatioMin: '2' }); setPage(1) },
      clear: () => { setInputsNow({ volRatioMin: '' }); setPage(1) },
    },
    {
      id: 'institutional',
      label: '法人買超',
      active: inputs.foreignNetMinLots === '1000',
      apply: () => { setInputsNow({ foreignNetMinLots: '1000' }); setPage(1) },
      clear: () => { setInputsNow({ foreignNetMinLots: '' }); setPage(1) },
    },
    {
      id: 'breakout',
      label: '突破轉強',
      active: aboveMa5 === true && aboveMa20 === true && inputs.changePctMin === '0',
      apply: () => { setAboveMa5(true); setAboveMa20(true); setInputsNow({ changePctMin: '0' }); setPage(1) },
      clear: () => { setAboveMa5(null); setAboveMa20(null); setInputsNow({ changePctMin: '' }); setPage(1) },
    },
    {
      id: 'hot',
      label: '熱門股',
      active: inputs.amountMinMln === '500',
      apply: () => { setInputsNow({ amountMinMln: '500' }); setPage(1) },
      clear: () => { setInputsNow({ amountMinMln: '' }); setPage(1) },
    },
  ]

  return (
    <div className="flex-1 flex flex-col max-w-7xl mx-auto w-full">
      <PageHeader
        title="台股選股器"
        subtitle="從全市場台股中，依價格、成交、技術面與法人條件快速篩選標的"
        className="flex-wrap gap-y-2"
        right={data && (
          <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
            <span>
              日線: <strong className="font-mono tabular-nums font-medium text-foreground">{data.data_dates.daily_as_of || '—'}</strong>
              {(data.data_dates.daily_unlisted_count ?? 0) > 0 && (
                <span className="ml-1 text-warning">（{data.data_dates.daily_unlisted_count} 檔無日線資料）</span>
              )}
            </span>
            <span className="text-muted/60">|</span>
            <span>法人: <strong className="font-mono tabular-nums font-medium text-foreground">{data.data_dates.institutional_as_of || '—'}</strong></span>
            <span className="text-muted/60">|</span>
            <span>資券: <strong className="font-mono tabular-nums font-medium text-foreground">{data.data_dates.margin_as_of || '—'}</strong></span>
            <span className="text-muted/60">|</span>
            <span>符合: <strong className="font-mono tabular-nums text-accent">{data.total}</strong> 檔</span>
          </div>
        )}
      />

      <div className="flex-1 flex flex-col px-5 py-6 space-y-6">
      {/* Data Operations Visibility Panel (Phase 6C) */}
      <Card bodyClassName="px-5 py-3 text-xs">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          {/* Left: Overall Freshness & Datasets */}
          <div className="flex flex-wrap items-center gap-4">
            <div className="flex items-center gap-2 pr-2 border-r border-border">
              <Database className="w-4 h-4 text-muted" />
              <span className="font-semibold text-foreground">資料更新狀態</span>
              {isStatusLoading ? (
                <span className="text-muted flex items-center gap-1">
                  <Clock className="w-3.5 h-3.5 animate-spin" /> 載入中...
                </span>
              ) : isStatusError ? (
                <span className="text-warning flex items-center gap-1">
                  <AlertTriangle className="w-3.5 h-3.5" /> 資料狀態暫時無法取得
                </span>
              ) : statusData ? (
                statusData.is_fully_current ? (
                  <span className="inline-flex items-center gap-1 text-[11px] text-muted">
                    <CheckCircle2 className="w-3 h-3" /> 資料已是最新
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-btn text-[11px] font-medium bg-warning/10 text-warning border border-warning/30">
                    <AlertCircle className="w-3 h-3" /> 資料尚未完全更新
                  </span>
                )
              ) : null}
            </div>

            {/* Individual Datasets Status */}
            {statusData && (
              <div className="flex flex-wrap items-center gap-3">
                {/* Daily OHLCV */}
                <div className="flex items-center gap-1.5">
                  <span className="text-muted">日線:</span>
                  <span className="font-mono tabular-nums text-foreground">{statusData.daily_as_of || '—'}</span>
                  {statusData.daily_status === 'current' ? (
                    <span className="text-muted text-[10px]">最新</span>
                  ) : statusData.daily_status === 'stale' ? (
                    <span className="px-1.5 py-0.5 rounded bg-warning/10 text-warning font-medium text-[10px]">
                      待更新{statusData.daily_days_behind > 0 ? ` (${statusData.daily_days_behind}日)` : ''}
                    </span>
                  ) : (
                    <span className="px-1.5 py-0.5 rounded bg-elevated text-muted text-[10px]">無資料</span>
                  )}
                </div>

                <span className="text-muted/60">•</span>

                {/* Institutional */}
                <div className="flex items-center gap-1.5">
                  <span className="text-muted">法人:</span>
                  <span className="font-mono tabular-nums text-foreground">{statusData.institutional_as_of || '—'}</span>
                  {statusData.institutional_status === 'current' ? (
                    <span className="text-muted text-[10px]">最新</span>
                  ) : statusData.institutional_status === 'stale' ? (
                    <span className="px-1.5 py-0.5 rounded bg-warning/10 text-warning font-medium text-[10px]">
                      待更新{statusData.institutional_days_behind > 0 ? ` (${statusData.institutional_days_behind}日)` : ''}
                    </span>
                  ) : (
                    <span className="px-1.5 py-0.5 rounded bg-elevated text-muted text-[10px]">無資料</span>
                  )}
                </div>

                <span className="text-muted/60">•</span>

                {/* Margin */}
                <div className="flex items-center gap-1.5">
                  <span className="text-muted">資券:</span>
                  <span className="font-mono tabular-nums text-foreground">{statusData.margin_as_of || '—'}</span>
                  {statusData.margin_status === 'current' ? (
                    <span className="text-muted text-[10px]">最新</span>
                  ) : statusData.margin_status === 'stale' ? (
                    <span className="px-1.5 py-0.5 rounded bg-warning/10 text-warning font-medium text-[10px]">
                      待更新{statusData.margin_days_behind > 0 ? ` (${statusData.margin_days_behind}日)` : ''}
                    </span>
                  ) : (
                    <span className="px-1.5 py-0.5 rounded bg-elevated text-muted text-[10px]">無資料</span>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Right: Target Date & Schedule Info */}
          {statusData && (
            <div className="flex items-center gap-3 text-muted shrink-0 text-[11px]">
              <div>
                應有最新交易日: <strong className="text-foreground font-mono tabular-nums">{statusData.target_latest_trading_date}</strong>
              </div>
              <span className="text-muted/60">|</span>
              <div className="flex items-center gap-1">
                <Clock className="w-3 h-3" />
                <span>自動更新: <strong className="text-secondary">交易日 {statusData.scheduled_update_time}</strong> ({statusData.scheduled_timezone})</span>
              </div>
            </div>
          )}
        </div>
      </Card>

      {/* Market Intelligence Snapshot Panel (Phase 7A) */}
      {intelData && (
        <Card
          title="台股全市場量化統計快照"
          icon={BarChart3}
          description={<span className="font-mono tabular-nums">交易日: {intelData.trade_date}</span>}
          actions={
            <div className="text-[11px] text-muted">
              全市場成交額: <strong className="text-foreground font-mono tabular-nums">{(intelData.market_totals.turnover / 100_000_000).toFixed(1)}</strong> 億元
              <span className="text-muted/60 mx-2">|</span>
              有效撮合標的: <strong className="text-foreground font-mono tabular-nums">{intelData.market_totals.traded_count}</strong> / {intelData.market_totals.supported_count} 檔
            </div>
          }
          bodyClassName="space-y-3 text-xs"
        >
          {/* trade_date is the expected latest session, not the stored data date. Badge follows overall_status:
              provisional is the after-close value, finalized by the evening run; other non-complete states mean stats may not reflect that session. */}
          <DataQualityBadge
            status={intelData.data_quality?.overall_status ?? 'unavailable'}
            provisionalText="盤後初值，晚間定稿"
            incompleteText="尚無完整市場資料，以下統計非今日實際行情"
          />

          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 2xl:grid-cols-7 gap-3">
            {/* Advance / Decline / Flat (Taiwan colors: Up=Red, Down=Green) */}
            <div className="bg-base border border-border rounded-lg p-2.5 flex flex-col justify-between">
              <span className="text-muted text-[11px]">全市場漲跌家數</span>
              <div className="flex items-center gap-2 mt-1 font-mono font-medium">
                <span className="text-bull flex items-center gap-0.5">
                  <TrendingUp className="w-3 h-3" /> {intelData.market_totals.advance_count}
                </span>
                <span className="text-muted/60">/</span>
                <span className="text-bear flex items-center gap-0.5">
                  <TrendingDown className="w-3 h-3" /> {intelData.market_totals.decline_count}
                </span>
                <span className="text-muted/60">/</span>
                <span className="text-muted">{intelData.market_totals.flat_count}</span>
              </div>
              <span className="text-[10px] text-muted mt-1" title={breadthBasisNote(intelData.market_totals)}>上漲 / 下跌 / 平盤（{breadthBasisNote(intelData.market_totals)}）</span>
            </div>

            {/* Limit Up / Limit Down */}
            <div className="bg-base border border-border rounded-lg p-2.5 flex flex-col justify-between">
              <span className="text-muted text-[11px]">漲跌停家數</span>
              <div className="flex items-center gap-2 mt-1 font-mono font-medium">
                <span className="text-bull font-bold">{intelData.market_totals.upper_limit_count} 漲停</span>
                <span className="text-muted/60">|</span>
                <span className="text-bear font-bold">{intelData.market_totals.lower_limit_count} 跌停</span>
              </div>
              <span className="text-[10px] text-muted mt-1">法定價格限制 (排除無限制)</span>
            </div>

            {/* Exchange Breakdown (TWSE vs TPEx) */}
            <div className="bg-base border border-border rounded-lg p-2.5 flex flex-col justify-between">
              <span className="text-muted text-[11px]">交易所成交額</span>
              <div className="space-y-0.5 font-mono text-[11px] mt-1">
                <div className="flex justify-between">
                  <span className="text-muted">上市:</span>
                  <span className="text-foreground">{(intelData.by_exchange.twse.turnover / 100_000_000).toFixed(0)} 億</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted">上櫃:</span>
                  <span className="text-foreground">{(intelData.by_exchange.tpex.turnover / 100_000_000).toFixed(0)} 億</span>
                </div>
              </div>
              <span className="text-[10px] text-muted mt-1">TWSE vs TPEx</span>
            </div>

            {([
              ['外資買賣超', intelData.institutional.foreign_net_amount],
              ['投信買賣超', intelData.institutional.investment_trust_net_amount],
              ['自營商買賣超', intelData.institutional.dealer_net_amount],
            ] as const).map(([label, amount]) => (
              <div key={label} className="bg-base border border-border rounded-lg p-2.5 flex flex-col justify-between">
                <span className="text-muted text-[11px]">{label}</span>
                <div className="font-mono text-sm font-semibold mt-1">
                  {amount != null ? (
                    <span className={amount > 0 ? 'text-bull' : amount < 0 ? 'text-bear' : 'text-secondary'}>
                      {amount > 0 ? '+' : ''}{(amount / 100_000_000).toFixed(2)} 億元
                    </span>
                  ) : <span className="text-muted">—</span>}
                </div>
                <span className="text-[10px] text-muted mt-1">上市+上櫃 (官方金額)</span>
              </div>
            ))}

            {/* Margin Change & Ratio (信用交易) */}
            <div className="bg-base border border-border rounded-lg p-2.5 flex flex-col justify-between">
              <span className="text-muted text-[11px]">融資餘額增減</span>
              <div className="font-mono text-sm font-semibold mt-1">
                {intelData.margin.margin_balance_change !== null ? (
                  <span className={intelData.margin.margin_balance_change > 0 ? 'text-bull' : intelData.margin.margin_balance_change < 0 ? 'text-bear' : 'text-secondary'}>
                    {intelData.margin.margin_balance_change > 0 ? '+' : ''}{(intelData.margin.margin_balance_change / 1000).toLocaleString()} 張
                  </span>
                ) : <span className="text-muted">—</span>}
              </div>
              <span className="text-[10px] text-muted mt-1">
                全市場券資比: {intelData.margin.aggregate_short_margin_ratio ? `${intelData.margin.aggregate_short_margin_ratio.toFixed(2)}%` : '—'}
              </span>
            </div>
          </div>
        </Card>
      )}

      {/* Taiwan Industry / Sector Intelligence Panel (Phase 7B) */}
      {indData && (
        <Card
          title="台股產業類股輪動"
          icon={Layers}
          description={`${indData.industries.length} 大類股統計 (點擊產業名稱可套用篩選)`}
          actions={
            <div className="flex items-center gap-2 text-[11px] text-muted">
              <span>排序:</span>
              <select
                value={indSortBy}
                onChange={e => setIndSortBy(e.target.value)}
                className="bg-base border border-border rounded px-2 py-0.5 text-foreground focus:outline-none focus:border-accent"
              >
                <option value="turnover">成交金額</option>
                <option value="relative_strength_5d">5日相對強弱 (RS 5D)</option>
                <option value="relative_strength_20d">20日相對強弱 (RS 20D)</option>
                <option value="median_change_pct">今日漲跌中位數</option>
                <option value="advance_ratio">上漲家數比例</option>
                <option value="foreign_net">外資買賣超</option>
                <option value="investment_trust_net">投信買賣超</option>
              </select>
              <button
                onClick={() => setIndOrder(prev => prev === 'desc' ? 'asc' : 'desc')}
                className="px-2 py-0.5 bg-elevated hover:bg-border/60 text-secondary rounded transition-colors"
              >
                {indOrder === 'desc' ? '降序 ↓' : '升序 ↑'}
              </button>
            </div>
          }
          bodyClassName="space-y-3 text-xs"
        >
          <DataQualityBadge
            status={indData.data_quality?.overall_status}
            provisionalText="產業統計為盤後初值，晚間定稿"
            incompleteText="產業資料尚未完整，以下結果僅供參考"
          />

          <div id="industry-intelligence-table" className={`overflow-x-auto ${showAllIndustries ? 'max-h-96 overflow-y-auto' : ''}`}>
            <table className="w-full text-left border-collapse">
              <thead className="sticky top-0 bg-base text-muted text-[11px] border-b border-border">
                <tr>
                  <th className="py-1.5 px-2">產業名稱</th>
                  <th className="py-1.5 px-2 text-right">標的數</th>
                  <th className="py-1.5 px-2 text-right">漲 / 跌 / 平</th>
                  <th className="py-1.5 px-2 text-right">上漲比</th>
                  <th className="py-1.5 px-2 text-right">中位漲跌</th>
                  <th className="py-1.5 px-2 text-right">成交金額</th>
                  <th className="py-1.5 px-2 text-right">成交佔比</th>
                  <th className="py-1.5 px-2 text-right">5D 相對強弱</th>
                  <th className="py-1.5 px-2 text-right">20D 相對強弱</th>
                  <th className="py-1.5 px-2 text-right">外資買賣超</th>
                  <th className="py-1.5 px-2 text-right">投信買賣超</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/40 text-[11px] font-mono">
                {(showAllIndustries ? indData.industries : indData.industries.slice(0, 10)).map(ind => (
                  <tr key={ind.industry} className="hover:bg-elevated/60 transition-colors">
                    <td className="py-1.5 px-2 font-sans font-medium text-foreground">
                      <button
                        onClick={() => {
                          setIndustry(ind.industry)
                          setPage(1)
                        }}
                        className="hover:text-accent hover:underline text-left cursor-pointer"
                        title="點擊套用此產業至選股篩選"
                      >
                        {industryLabel(ind.industry)}
                      </button>
                    </td>
                    <td className="py-1.5 px-2 text-right text-muted">{ind.supported_symbol_count}</td>
                    <td className="py-1.5 px-2 text-right">
                      <span className="text-bull">{ind.advance_count}</span>
                      <span className="text-muted/60 mx-0.5">/</span>
                      <span className="text-bear">{ind.decline_count}</span>
                      <span className="text-muted/60 mx-0.5">/</span>
                      <span className="text-muted">{ind.flat_count}</span>
                    </td>
                    <td className="py-1.5 px-2 text-right text-secondary">
                      {ind.advance_ratio !== null ? `${(ind.advance_ratio * 100).toFixed(0)}%` : '—'}
                    </td>
                    <td className="py-1.5 px-2 text-right">
                      {ind.median_change_pct !== null ? (
                        <span className={ind.median_change_pct > 0 ? 'text-bull font-semibold' : ind.median_change_pct < 0 ? 'text-bear font-semibold' : 'text-secondary'}>
                          {ind.median_change_pct > 0 ? '+' : ''}{(ind.median_change_pct * 100).toFixed(2)}%
                        </span>
                      ) : <span className="text-muted">—</span>}
                    </td>
                    <td className="py-1.5 px-2 text-right text-foreground font-semibold">
                      {(ind.turnover / 100_000_000).toFixed(1)} 億
                    </td>
                    <td className="py-1.5 px-2 text-right text-muted">
                      {(ind.turnover_share * 100).toFixed(1)}%
                    </td>
                    <td className="py-1.5 px-2 text-right">
                      {ind.relative_strength_5d !== null ? (
                        <span className={ind.relative_strength_5d > 0 ? 'text-bull font-semibold' : ind.relative_strength_5d < 0 ? 'text-bear font-semibold' : 'text-secondary'}>
                          {ind.relative_strength_5d > 0 ? '+' : ''}{(ind.relative_strength_5d * 100).toFixed(2)}%
                        </span>
                      ) : <span className="text-muted">—</span>}
                    </td>
                    <td className="py-1.5 px-2 text-right">
                      {ind.relative_strength_20d !== null ? (
                        <span className={ind.relative_strength_20d > 0 ? 'text-bull font-semibold' : ind.relative_strength_20d < 0 ? 'text-bear font-semibold' : 'text-secondary'}>
                          {ind.relative_strength_20d > 0 ? '+' : ''}{(ind.relative_strength_20d * 100).toFixed(2)}%
                        </span>
                      ) : <span className="text-muted">—</span>}
                    </td>
                    <td className="py-1.5 px-2 text-right">
                      {ind.foreign_net !== null ? (
                        <span className={ind.foreign_net > 0 ? 'text-bull' : ind.foreign_net < 0 ? 'text-bear' : 'text-secondary'}>
                          {ind.foreign_net > 0 ? '+' : ''}{(ind.foreign_net / 1000).toLocaleString()} 張
                        </span>
                      ) : <span className="text-muted">—</span>}
                    </td>
                    <td className="py-1.5 px-2 text-right">
                      {ind.investment_trust_net !== null ? (
                        <span className={ind.investment_trust_net > 0 ? 'text-bull' : ind.investment_trust_net < 0 ? 'text-bear' : 'text-secondary'}>
                          {ind.investment_trust_net > 0 ? '+' : ''}{(ind.investment_trust_net / 1000).toLocaleString()} 張
                        </span>
                      ) : <span className="text-muted">—</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Phase 8C-C: 34 檔預設只顯示前 10 檔, 避免一次展開完整分析表格
              (Dashboard 已有 Top/Bottom 摘要, 這裡保留完整分析能力供進階使用者展開)。 */}
          {indData.industries.length > 10 && (
            <button
              type="button"
              onClick={() => setShowAllIndustries(prev => !prev)}
              aria-expanded={showAllIndustries}
              aria-controls="industry-intelligence-table"
              className="w-full py-1.5 rounded-md bg-elevated hover:bg-border/60 text-muted hover:text-foreground text-[11px] font-medium transition-colors"
            >
              {showAllIndustries ? '收合 ▴' : `顯示全部 ${indData.industries.length} 檔 ▾`}
            </button>
          )}
        </Card>
      )}

      {/* Taiwan Abnormal Diagnostics Panel (Phase 7D) */}
      <Card
        title="台股市場異常異動與資金流向診斷"
        icon={Zap}
        description={abnormalData ? `全市場偵測到 ${abnormalData.diagnostic_count} 檔標的觸發客觀異常訊號 (規則判定)` : undefined}
        actions={
          <div className="flex items-center gap-2 text-[11px] text-muted">
            <span>訊號篩選:</span>
            <select
              value={abnormalFilter}
              onChange={e => setAbnormalFilter(e.target.value)}
              className="bg-base border border-border rounded px-2 py-0.5 text-foreground focus:outline-none focus:border-accent"
            >
              <option value="ALL">全部異常訊號</option>
              {/* Driven by the signal library so the two lists cannot drift apart. */}
              {ABNORMAL_SIGNAL_DEFINITIONS.map(sig => (
                <option key={sig.id} value={sig.id}>{sig.name}</option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => setShowAbnormalGuide(prev => !prev)}
              aria-expanded={showAbnormalGuide}
              aria-controls="abnormal-signal-guide"
              title="訊號計算方式"
              className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 border transition-colors cursor-pointer ${
                showAbnormalGuide
                  ? 'border-accent/50 bg-accent/10 text-accent'
                  : 'border-border text-muted hover:text-foreground hover:bg-elevated'
              }`}
            >
              <HelpCircle className="w-3 h-3" />
              計算方式
            </button>
          </div>
        }
        bodyClassName="space-y-3 text-xs"
      >
          <DataQualityBadge
            status={abnormalData?.data_quality?.overall_status}
            provisionalText="異常偵測為盤後初值，晚間定稿"
            incompleteText="異常偵測資料尚未完整，以下結果僅供參考"
          />

          {/* The selected signal's rule, so the filter is never an unexplained code. */}
          {!showAbnormalGuide && selectedAbnormalSignal && (
            <p className="text-[11px] text-muted leading-5">
              <span className="text-foreground font-semibold">{selectedAbnormalSignal.name}</span>
              <span className="text-muted/60 font-mono mx-1.5">{selectedAbnormalSignal.id}</span>
              {selectedAbnormalSignal.description}
              <span className="text-secondary font-mono ml-1.5">{selectedAbnormalSignal.formula}</span>
            </p>
          )}

          {showAbnormalGuide && (
            <div id="abnormal-signal-guide" className="rounded-lg border border-border bg-base/60 p-3 space-y-2">
              <p className="text-[11px] text-muted leading-5">
                以下訊號於盤後由日線、三大法人與融資融券資料計算，屬規則判定，僅供參考。
                資料不足時該訊號不評估，不會以缺值當成未觸發。
              </p>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                {ABNORMAL_SIGNAL_DEFINITIONS.map(sig => (
                  <div
                    key={sig.id}
                    className={`rounded-md border p-2 space-y-1 ${
                      sig.id === abnormalFilter ? 'border-accent/50 bg-accent/10' : 'border-border bg-surface'
                    }`}
                  >
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="text-foreground font-semibold text-[12px]">{sig.name}</span>
                      <span className="shrink-0 rounded border border-border px-1 text-[10px] text-muted">{sig.category}</span>
                    </div>
                    <div className="text-muted/60 font-mono text-[10px]">{sig.id}</div>
                    <p className="text-[11px] text-muted leading-5">{sig.description}</p>
                    <p className="text-[11px] text-secondary font-mono leading-5 break-words">{sig.formula}</p>
                    {sig.dataRequirement && (
                      <p className="text-[10px] text-muted leading-4">資料條件：{sig.dataRequirement}</p>
                    )}
                  </div>
                ))}
              </div>
              <p className="text-[10px] text-muted">
                表格中每個特徵標籤可滑鼠停留，顯示該筆實際的觀測值與基期。
              </p>
            </div>
          )}

          <div className="overflow-x-auto max-h-72 overflow-y-auto">
            <table className="w-full text-left border-collapse">
              <thead className="sticky top-0 bg-base text-muted text-[11px] border-b border-border">
                <tr>
                  <th className="py-1.5 px-2">股票名稱</th>
                  <th className="py-1.5 px-2">所屬產業</th>
                  <th className="py-1.5 px-2 text-right">收盤價</th>
                  <th className="py-1.5 px-2 text-right">今日漲跌</th>
                  <th className="py-1.5 px-2 text-right">成交金額</th>
                  <th className="py-1.5 px-2 text-right">5D量比</th>
                  <th className="py-1.5 px-2 text-right">外資買賣超</th>
                  <th className="py-1.5 px-2 text-right">融資變化</th>
                  <th className="py-1.5 px-2 text-right">訊號數</th>
                  <th className="py-1.5 px-2">異常訊號特徵標籤</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/40 text-[11px] font-mono">
                {/* Data-first branching: cached/populated abnormalData always wins over a
                    concurrent/subsequent background loading or error state (Phase 7L §3) */}
                {abnormalData ? (
                  abnormalData.items.length === 0 ? (
                    <tr>
                      <td colSpan={10} className="py-6 text-center text-muted">
                        目前沒有偵測到異常訊號
                      </td>
                    </tr>
                  ) : (
                    abnormalData.items.slice(0, 50).map(item => (
                  <tr key={item.symbol} className="hover:bg-elevated/60 transition-colors">
                    <td className="py-1.5 px-2 font-sans font-medium text-foreground">
                      <button
                        type="button"
                        onClick={() => openPreview(item.symbol, item.name)}
                        className="hover:text-accent hover:underline inline-flex items-center gap-1 cursor-pointer"
                      >
                        {item.name}
                        <span className="text-muted font-mono text-[10px]">({item.code})</span>
                      </button>
                    </td>
                    <td className="py-1.5 px-2 font-sans text-muted">{item.industry || industryLabel(UNCLASSIFIED_INDUSTRY)}</td>
                    <td className="py-1.5 px-2 text-right text-foreground">{item.close ?? '—'}</td>
                    <td className="py-1.5 px-2 text-right">
                      {item.change_pct !== null ? (
                        <span className={item.change_pct > 0 ? 'text-bull font-semibold' : item.change_pct < 0 ? 'text-bear font-semibold' : 'text-secondary'}>
                          {item.change_pct > 0 ? '+' : ''}{(item.change_pct * 100).toFixed(2)}%
                        </span>
                      ) : '—'}
                    </td>
                    <td className="py-1.5 px-2 text-right text-foreground">
                      {item.amount !== null ? `${(item.amount / 100_000_000).toFixed(1)} 億` : '—'}
                    </td>
                    <td className="py-1.5 px-2 text-right text-secondary">
                      {item.volume_ratio_5d !== null ? `${item.volume_ratio_5d}x` : '—'}
                    </td>
                    <td className="py-1.5 px-2 text-right">
                      {item.foreign_net !== null ? (
                        <span className={item.foreign_net > 0 ? 'text-bull' : item.foreign_net < 0 ? 'text-bear' : 'text-secondary'}>
                          {item.foreign_net > 0 ? '+' : ''}{(item.foreign_net / 1000).toLocaleString()} 張
                        </span>
                      ) : '—'}
                    </td>
                    <td className="py-1.5 px-2 text-right">
                      {item.margin_balance_change !== null ? (
                        <span className={item.margin_balance_change > 0 ? 'text-bull' : item.margin_balance_change < 0 ? 'text-bear' : 'text-secondary'}>
                          {item.margin_balance_change > 0 ? '+' : ''}{(item.margin_balance_change / 1000).toLocaleString()} 張
                        </span>
                      ) : '—'}
                    </td>
                    <td className="py-1.5 px-2 text-right font-bold text-foreground">
                      {item.signal_count}
                    </td>
                    <td className="py-1.5 px-2 font-sans">
                      <div className="flex flex-wrap gap-1">
                        {item.signals.map((sig, idx) => (
                          <span
                            key={idx}
                            className="px-1.5 py-0.5 rounded text-[10px] bg-elevated border border-border text-secondary"
                            title={`${abnormalSignalEvidence(sig)}（${sig.formula}）`}
                          >
                            {abnormalSignalLabel(sig.type, sig.subtype)}
                          </span>
                        ))}
                      </div>
                    </td>
                  </tr>
                    ))
                  )
                ) : isAbnormalLoading ? (
                  <tr>
                    <td colSpan={10} className="py-6 text-center text-muted">
                      <div role="status" aria-live="polite" className="flex items-center justify-center gap-2">
                        <div className="w-3.5 h-3.5 border-2 border-muted border-t-transparent rounded-full animate-spin" />
                        <span>正在載入異常診斷…</span>
                      </div>
                    </td>
                  </tr>
                ) : isAbnormalError ? (
                  <tr>
                    <td colSpan={10} className="py-6 text-center text-danger">
                      <div role="alert" className="flex items-center justify-center gap-1.5">
                        <AlertCircle className="w-4 h-4 text-danger" />
                        <span>異常診斷載入失敗，請稍後再試</span>
                      </div>
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>
      </Card>

      {/* Natural Language Translation Panel (Phase 6D) */}
      <Card
        title="AI 自然語言條件解析 (選股條件轉換層)"
        icon={Sparkles}
        description="純翻譯層：解析結果將映射至下方篩選表單，不直接出股"
        bodyClassName="space-y-3"
      >
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
          <input
            type="text"
            value={nlQuery}
            onChange={e => setNlQuery(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter') handleTranslate() }}
            placeholder="例如：找外資買超 1000 張以上、券資比低於 5% 的股票，或是 100 元以下的 ETF"
            className="flex-1 bg-base border border-border focus:border-accent rounded-input px-3 py-1.5 text-xs text-foreground placeholder:text-muted focus:outline-none transition-colors"
          />
          <Button
            variant="primary"
            size="sm"
            onClick={handleTranslate}
            disabled={nlTranslating || !nlQuery.trim()}
          >
            {nlTranslating ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                解析中...
              </>
            ) : (
              <>
                <Sparkles className="w-3.5 h-3.5" />
                解析條件
              </>
            )}
          </Button>
        </div>

        {/* Translation Error */}
        {nlError && (
          <div className="text-xs text-warning bg-warning/10 border border-warning/30 rounded-lg p-2.5 flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <div>
              <span className="font-medium">解析未成功：</span> {nlError}
            </div>
          </div>
        )}

        {/* Translation Preview Box */}
        {nlTranslation && (
          <div className="bg-base border border-border rounded-lg p-3 space-y-2.5 text-xs">
            <div className="flex items-center justify-between border-b border-border/80 pb-2">
              <span className="font-semibold text-foreground">條件解析預覽 (確認後填入表單)</span>
              <div className="flex items-center gap-2">
                <Button variant="ghost" size="sm" onClick={() => setNlTranslation(null)}>
                  取消
                </Button>
                {nlTranslation.request && (
                  <Button variant="primary" size="sm" onClick={handleApplyTranslation}>
                    套用條件至表單
                  </Button>
                )}
              </div>
            </div>

            {/* Recognized Conditions */}
            {nlTranslation.recognized_conditions.length > 0 && (
              <div>
                <span className="text-muted block mb-1">已成功解析條件：</span>
                <div className="flex flex-wrap gap-1.5">
                  {nlTranslation.recognized_conditions.map((cond, idx) => (
                    <span
                      key={idx}
                      className="px-2 py-0.5 rounded bg-elevated border border-border text-foreground text-[11px] font-mono"
                    >
                      ✓ {cond}
                    </span>
                  ))}
                </div>
              </div>
            )}

            {/* Unsupported Conditions */}
            {nlTranslation.unsupported_conditions.length > 0 && (
              <div>
                <span className="text-warning block mb-1">未支援或無法量化條件：</span>
                <div className="flex flex-wrap gap-1.5">
                  {nlTranslation.unsupported_conditions.map((cond, idx) => (
                    <span
                      key={idx}
                      className="px-2 py-0.5 rounded bg-warning/10 border border-warning/30 text-warning text-[11px]"
                    >
                      ⚠ {cond}
                    </span>
                  ))}
                </div>
              </div>
            )}

            {unappliedFields.length > 0 && (
              <div className="text-warning bg-warning/10 rounded p-2 text-[11px] border border-warning/30">
                以下條件無法套用至表單，套用後不會生效：<span className="font-mono">{unappliedFields.join('、')}</span>
              </div>
            )}

            {/* Clarification Message */}
            {nlTranslation.clarification_message && (
              <div className="text-muted bg-surface rounded p-2 text-[11px] border border-border">
                <span className="text-secondary font-medium">提示說明：</span> {nlTranslation.clarification_message}
              </div>
            )}
          </div>
        )}
      </Card>

      {/* Quick Presets — Phase 8C-C: 少量真正有語意的常用篩選, 只組合現有 filter
          capability, 點擊直接更新既有 filter state (非第二套 screener 邏輯);
          再次點擊已套用的 preset 會清除該 preset 設定的欄位。 */}
      <Card title="常用篩選" icon={Filter}>
        <div className="flex flex-wrap gap-2" role="group" aria-label="常用篩選">
          {quickPresets.map(preset => (
            <button
              key={preset.id}
              type="button"
              onClick={() => (preset.active ? preset.clear() : preset.apply())}
              aria-pressed={preset.active}
              className={`px-3 py-1.5 text-xs font-medium rounded-btn border transition-colors ${
                preset.active
                  ? 'bg-accent border-accent text-accent-fg'
                  : 'bg-elevated border-border text-secondary hover:bg-border/60'
              }`}
            >
              {preset.active ? `✓ ${preset.label}` : preset.label}
            </button>
          ))}
        </div>
      </Card>

      {/* Filter Control Panel */}
      <Card bodyClassName="space-y-4">
        {/* Basic Filters — 一般使用者最常用的條件, 預設就看得到 */}
        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-4">
          <div>
            <label className="text-xs font-semibold text-muted block mb-1.5">市場交易所</label>
            <div className="flex rounded-lg bg-elevated p-1">
              {(['ALL', 'TWSE', 'TPEX'] as const).map(ex => (
                <button
                  key={ex}
                  onClick={() => { setExchange(ex); setPage(1) }}
                  className={`flex-1 py-1.5 text-xs font-medium rounded-md transition-colors ${
                    exchange === ex ? 'bg-accent text-accent-fg' : 'text-muted hover:text-foreground'
                  }`}
                >
                  {ex === 'ALL' ? '全部' : ex === 'TWSE' ? '上市 (TWSE)' : '上櫃 (TPEx)'}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="text-xs font-semibold text-muted block mb-1.5">標的型態</label>
            <div className="flex rounded-lg bg-elevated p-1">
              {(['ALL', 'stock', 'etf'] as const).map(inst => (
                <button
                  key={inst}
                  onClick={() => { setInstrument(inst); setPage(1) }}
                  className={`flex-1 py-1.5 text-xs font-medium rounded-md transition-colors ${
                    instrument === inst ? 'bg-accent text-accent-fg' : 'text-muted hover:text-foreground'
                  }`}
                >
                  {inst === 'ALL' ? '全部' : inst === 'stock' ? '一般個股' : 'ETF'}
                </button>
              ))}
            </div>
          </div>

          {rangeField('漲跌幅區間 (%)', '漲跌幅', '%', 'changePctMin', 'changePctMax')}

          {rangeField('價格區間 (TWD)', '價格', '元', 'priceMin', 'priceMax')}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          {rangeField('成交量區間 (張)', '成交量', '張', 'volumeMinLots', 'volumeMaxLots')}
          {rangeField('成交金額區間 (百萬 TWD)', '成交金額', '百萬', 'amountMinMln', 'amountMaxMln')}
        </div>

        {industry !== 'ALL' && (
          <div className="flex items-center gap-2 text-xs">
            <span className="text-muted">已套用：</span>
            <span className="inline-flex items-center gap-1 rounded-btn border border-accent/40 bg-accent/10 pl-2.5 pr-1 py-0.5 text-foreground">
              <span>產業：{industryLabel(industry)}</span>
              <button
                type="button"
                onClick={() => { setIndustry('ALL'); setPage(1) }}
                aria-label="清除產業篩選"
                title="清除產業篩選"
                className="rounded px-1 text-accent hover:bg-accent/20 hover:text-foreground transition-colors"
              >
                ✕
              </button>
            </span>
          </div>
        )}

        {/* Advanced Filters Toggle — Phase 8C-C: 進階條件預設收合, 一般使用者
            不需要一開始就看到 17 個技術/籌碼欄位。 */}
        <div className="pt-2 border-t border-border/60">
          <button
            type="button"
            onClick={() => setShowAdvanced(prev => !prev)}
            aria-expanded={showAdvanced}
            aria-controls="screener-advanced-filters"
            className="flex items-center gap-1.5 text-xs font-medium text-accent hover:text-accent/80 transition-colors"
          >
            <ChevronDown className={`w-3.5 h-3.5 transition-transform ${showAdvanced ? 'rotate-180' : ''}`} />
            進階條件{showAdvanced ? '（收合）' : '（技術面・法人・籌碼與融資券）'}
          </button>
        </div>

        {showAdvanced && (
          <div id="screener-advanced-filters" className="space-y-4">
            {/* 技術面 */}
            <div>
              <h3 className="text-[11px] font-semibold text-muted uppercase tracking-wide mb-2">技術面</h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-4">
                {rangeField('RSI (14) 區間', 'RSI', '', 'rsiMin', 'rsiMax')}

                {rangeField('5日動量區間 (%)', '5日動量', '%', 'momentumMin', 'momentumMax')}
                {rangeField('5日量比區間 (倍)', '5日量比', '倍', 'volRatioMin', 'volRatioMax')}

                <div className="sm:col-span-2 md:col-span-4">
                  <div className="flex items-center justify-between mb-1.5">
                    <span className="text-[11px] text-muted">訊號篩選（多選為且）</span>
                    {selectedSignals.length > 0 && (
                      <button
                        onClick={() => { setSelectedSignals([]); setPage(1) }}
                        className="text-[11px] text-muted hover:text-foreground transition-colors"
                      >
                        清除
                      </button>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {BUILTIN_SIGNAL_DEFINITIONS.map(sig => {
                      const on = selectedSignals.includes(sig.id)
                      return (
                        <button
                          key={sig.id}
                          title={sig.description}
                          onClick={() => {
                            setSelectedSignals(prev => on ? prev.filter(s => s !== sig.id) : [...prev, sig.id])
                            setPage(1)
                          }}
                          className={`px-2 py-1 text-[11px] font-medium rounded-md border transition-colors ${
                            on
                              ? 'bg-accent border-accent text-accent-fg'
                              : 'bg-elevated border-border text-secondary hover:bg-border/60'
                          }`}
                        >
                          {sig.name}
                        </button>
                      )
                    })}
                  </div>
                </div>

                <div className="sm:col-span-2 md:col-span-4">
                  <div className="flex items-center justify-between mb-1.5">
                    <span className="text-[11px] text-muted">量價型態（多選為且）</span>
                    {selectedVolumePatterns.length > 0 && (
                      <button
                        onClick={() => { setSelectedVolumePatterns([]); setPage(1) }}
                        aria-label="清除量價型態"
                        className="text-[11px] text-muted hover:text-foreground transition-colors"
                      >
                        清除
                      </button>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {VOLUME_PATTERN_DEFINITIONS.map(vp => {
                      const on = selectedVolumePatterns.includes(vp.id)
                      return (
                        <button
                          key={vp.id}
                          type="button"
                          title={vp.formula}
                          aria-pressed={on}
                          onClick={() => {
                            setSelectedVolumePatterns(prev => on ? prev.filter(id => id !== vp.id) : [...prev, vp.id])
                            setPage(1)
                          }}
                          className={`px-2 py-1 text-[11px] font-medium rounded-md border transition-colors ${
                            on
                              ? 'bg-accent border-accent text-accent-fg'
                              : 'bg-elevated border-border text-secondary hover:bg-border/60'
                          }`}
                        >
                          {vp.name}
                        </button>
                      )
                    })}
                  </div>
                </div>

                <div className="sm:col-span-2 md:col-span-2 flex flex-wrap items-end gap-2">
                  <button
                    onClick={() => { setAboveMa5(prev => (prev === true ? null : true)); setPage(1) }}
                    className={`px-3 py-1.5 text-xs font-medium rounded-md border transition-colors ${
                      aboveMa5 === true
                        ? 'bg-accent border-accent text-accent-fg'
                        : 'bg-elevated border-border text-secondary hover:bg-border/60'
                    }`}
                  >
                    站上 MA5
                  </button>

                  <button
                    onClick={() => { setAboveMa20(prev => (prev === true ? null : true)); setPage(1) }}
                    className={`px-3 py-1.5 text-xs font-medium rounded-md border transition-colors ${
                      aboveMa20 === true
                        ? 'bg-accent border-accent text-accent-fg'
                        : 'bg-elevated border-border text-secondary hover:bg-border/60'
                    }`}
                  >
                    站上 MA20 (月線)
                  </button>

                  <button
                    onClick={() => { setNearUpperLimit(prev => !prev); setPage(1) }}
                    className={`px-3 py-1.5 text-xs font-medium rounded-md border transition-colors ${
                      nearUpperLimit
                        ? 'bg-bull/15 border-bull/50 text-bull'
                        : 'bg-elevated border-border text-secondary hover:bg-border/60'
                    }`}
                  >
                    逼近漲停 (&le; 3%)
                  </button>

                  <button
                    onClick={() => { setNearLowerLimit(prev => !prev); setPage(1) }}
                    className={`px-3 py-1.5 text-xs font-medium rounded-md border transition-colors ${
                      nearLowerLimit
                        ? 'bg-bear/15 border-bear/50 text-bear'
                        : 'bg-elevated border-border text-secondary hover:bg-border/60'
                    }`}
                  >
                    逼近跌停 (&le; 3%)
                  </button>
                </div>
              </div>
            </div>

            {/* 法人 */}
            <div>
              <h3 className="text-[11px] font-semibold text-muted uppercase tracking-wide mb-2">法人</h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-4">
                {rangeField('外資買賣超區間 (張)', '外資買賣超', '張', 'foreignNetMinLots', 'foreignNetMaxLots')}

                {rangeField('投信買賣超區間 (張)', '投信買賣超', '張', 'investmentTrustNetMinLots', 'investmentTrustNetMaxLots')}
                {rangeField('自營商買賣超區間 (張)', '自營商買賣超', '張', 'dealerNetMinLots', 'dealerNetMaxLots')}
              </div>
            </div>

            {/* 籌碼與融資券 */}
            <div>
              <h3 className="text-[11px] font-semibold text-muted uppercase tracking-wide mb-2">籌碼與融資券</h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-4">
                {rangeField('融資餘額增減區間 (張)', '融資餘額增減', '張', 'marginBalanceChangeMinLots', 'marginBalanceChangeMaxLots')}
                {rangeField('融券餘額區間 (張)', '融券餘額', '張', 'shortBalanceMinLots', 'shortBalanceMaxLots')}
                {rangeField('券資比區間 (%)', '券資比', '%', 'shortMarginRatioMin', 'shortMarginRatioMax')}
              </div>
            </div>
          </div>
        )}

        <div className="flex items-center justify-end pt-2 border-t border-border/60">
          <Button variant="ghost" size="sm" onClick={handleReset}>
            <RotateCcw className="w-3.5 h-3.5" />
            重置所有篩選
          </Button>
        </div>
      </Card>

      {/* Results Table Section */}
      <Card className="flex flex-1 flex-col overflow-hidden" bodyClassName="flex flex-1 flex-col p-0">
        {/* Phase 8C-C: 預設只顯示常用欄位, 技術/法人細項欄位收進「更多欄位」,
            避免預設就是 quant export CSV 般的密集表格。 */}
        <div className="flex items-center justify-end px-4 py-2 border-b border-border/80">
          <button
            type="button"
            onClick={() => setShowMoreColumns(prev => !prev)}
            aria-expanded={showMoreColumns}
            aria-controls="screener-results-table"
            className="flex items-center gap-1.5 text-[11px] font-medium text-muted hover:text-foreground transition-colors"
          >
            <ChevronDown className={`w-3 h-3 transition-transform ${showMoreColumns ? 'rotate-180' : ''}`} />
            {showMoreColumns ? '收起欄位' : '更多欄位（投信・自營商・融資券・技術指標）'}
          </button>
        </div>
        {data?.degraded_sections?.includes('indicators') && (
          <div role="status" className="px-4 py-2 text-[11px] text-warning bg-warning/10 border-b border-border">
            技術指標更新中，暫以空值顯示
          </div>
        )}
        {data?.degraded_sections?.includes('volume_patterns') && (
          <div role="status" className="px-4 py-2 text-[11px] text-warning bg-warning/10 border-b border-border">
            量價型態尚未發佈
          </div>
        )}
        {data?.degraded_sections?.includes('price_limits') && (
          <div role="status" className="px-4 py-2 text-[11px] text-warning bg-warning/10 border-b border-border">
            當日缺少漲跌停參考價，「逼近漲停／跌停」暫無法判斷
          </div>
        )}
        {dailyExchangesNote(data?.degraded_sections) && (
          <div role="status" className="px-4 py-2 text-[11px] text-warning bg-warning/10 border-b border-border">
            {dailyExchangesNote(data?.degraded_sections)}
          </div>
        )}
        {missingChipExchangesNote(data?.degraded_sections) && (
          <div role="status" className="px-4 py-2 text-[11px] text-warning bg-warning/10 border-b border-border">
            {missingChipExchangesNote(data?.degraded_sections)}
          </div>
        )}
        {isPlaceholderData && (
          <div role="status" className="px-4 py-2 text-[11px] text-secondary bg-elevated/60 border-b border-border flex items-center gap-1.5">
            <Loader2 className="w-3 h-3 animate-spin" />
            更新中…以下為上一個條件的結果
          </div>
        )}
        {/* Table View */}
        <div
          id="screener-results-table"
          aria-busy={isPlaceholderData}
          className={`overflow-x-auto transition-opacity ${isPlaceholderData ? 'opacity-50' : ''}`}
        >
          <table className="w-full text-left text-xs text-secondary">
            <thead className="bg-elevated text-muted border-b border-border sticky top-0">
              <tr>
                <th className="py-3 px-4 font-semibold cursor-pointer hover:text-foreground" onClick={() => handleSort('symbol')}>
                  <div className="flex items-center gap-1">
                    標的代碼
                    {sortBy === 'symbol' && (sortOrder === 'asc' ? <ArrowUp className="w-3 h-3 text-accent" /> : <ArrowDown className="w-3 h-3 text-accent" />)}
                  </div>
                </th>
                <th className="py-3 px-3 font-semibold">名稱</th>
                <th className="py-3 px-3 font-semibold">市場 / 型態</th>
                <th className="py-3 px-3 font-semibold cursor-pointer hover:text-foreground text-right" onClick={() => handleSort('close')}>
                  <div className="flex items-center justify-end gap-1">
                    收盤價 (TWD)
                    {sortBy === 'close' && (sortOrder === 'asc' ? <ArrowUp className="w-3 h-3 text-accent" /> : <ArrowDown className="w-3 h-3 text-accent" />)}
                  </div>
                </th>
                <th className="py-3 px-3 font-semibold cursor-pointer hover:text-foreground text-right" onClick={() => handleSort('change_pct')}>
                  <div className="flex items-center justify-end gap-1">
                    漲跌幅
                    {sortBy === 'change_pct' && (sortOrder === 'asc' ? <ArrowUp className="w-3 h-3 text-accent" /> : <ArrowDown className="w-3 h-3 text-accent" />)}
                  </div>
                </th>
                <th className="py-3 px-3 font-semibold cursor-pointer hover:text-foreground text-right" onClick={() => handleSort('volume')}>
                  <div className="flex items-center justify-end gap-1">
                    成交量 (張)
                    {sortBy === 'volume' && (sortOrder === 'asc' ? <ArrowUp className="w-3 h-3 text-accent" /> : <ArrowDown className="w-3 h-3 text-accent" />)}
                  </div>
                </th>
                <th className="py-3 px-3 font-semibold">量價型態</th>
                <th className="py-3 px-3 font-semibold cursor-pointer hover:text-foreground text-right" onClick={() => handleSort('amount')}>
                  <div className="flex items-center justify-end gap-1">
                    成交金額
                    {sortBy === 'amount' && (sortOrder === 'asc' ? <ArrowUp className="w-3 h-3 text-accent" /> : <ArrowDown className="w-3 h-3 text-accent" />)}
                  </div>
                </th>
                <th className="py-3 px-3 font-semibold cursor-pointer hover:text-foreground text-right" onClick={() => handleSort('foreign_net')}>
                  <div className="flex items-center justify-end gap-1">
                    外資買賣超
                    {sortBy === 'foreign_net' && (sortOrder === 'asc' ? <ArrowUp className="w-3 h-3 text-accent" /> : <ArrowDown className="w-3 h-3 text-accent" />)}
                  </div>
                </th>
                {showMoreColumns && (
                <>
                <th className="py-3 px-3 font-semibold cursor-pointer hover:text-foreground text-right" onClick={() => handleSort('investment_trust_net')}>
                  <div className="flex items-center justify-end gap-1">
                    投信買賣超
                    {sortBy === 'investment_trust_net' && (sortOrder === 'asc' ? <ArrowUp className="w-3 h-3 text-accent" /> : <ArrowDown className="w-3 h-3 text-accent" />)}
                  </div>
                </th>
                <th className="py-3 px-3 font-semibold cursor-pointer hover:text-foreground text-right" onClick={() => handleSort('dealer_net')}>
                  <div className="flex items-center justify-end gap-1">
                    自營商
                    {sortBy === 'dealer_net' && (sortOrder === 'asc' ? <ArrowUp className="w-3 h-3 text-accent" /> : <ArrowDown className="w-3 h-3 text-accent" />)}
                  </div>
                </th>
                <th className="py-3 px-3 font-semibold cursor-pointer hover:text-foreground text-right" onClick={() => handleSort('margin_balance_change')}>
                  <div className="flex items-center justify-end gap-1">
                    融資變化
                    {sortBy === 'margin_balance_change' && (sortOrder === 'asc' ? <ArrowUp className="w-3 h-3 text-accent" /> : <ArrowDown className="w-3 h-3 text-accent" />)}
                  </div>
                </th>
                <th className="py-3 px-3 font-semibold cursor-pointer hover:text-foreground text-right" onClick={() => handleSort('short_balance')}>
                  <div className="flex items-center justify-end gap-1">
                    融券餘額
                    {sortBy === 'short_balance' && (sortOrder === 'asc' ? <ArrowUp className="w-3 h-3 text-accent" /> : <ArrowDown className="w-3 h-3 text-accent" />)}
                  </div>
                </th>
                <th className="py-3 px-3 font-semibold cursor-pointer hover:text-foreground text-right" onClick={() => handleSort('short_margin_ratio')}>
                  <div className="flex items-center justify-end gap-1">
                    券資比
                    {sortBy === 'short_margin_ratio' && (sortOrder === 'asc' ? <ArrowUp className="w-3 h-3 text-accent" /> : <ArrowDown className="w-3 h-3 text-accent" />)}
                  </div>
                </th>
                <th className="py-3 px-3 font-semibold text-right">漲跌停幅度</th>
                <th className="py-3 px-3 font-semibold text-right">MA5 / MA20</th>
                <th className="py-3 px-3 font-semibold cursor-pointer hover:text-foreground text-right" onClick={() => handleSort('rsi_14')}>
                  <div className="flex items-center justify-end gap-1">
                    RSI (14)
                    {sortBy === 'rsi_14' && (sortOrder === 'asc' ? <ArrowUp className="w-3 h-3 text-accent" /> : <ArrowDown className="w-3 h-3 text-accent" />)}
                  </div>
                </th>
                <th className="py-3 px-3 font-semibold cursor-pointer hover:text-foreground text-right" onClick={() => handleSort('momentum_5d')}>
                  <div className="flex items-center justify-end gap-1">
                    5日動量
                    {sortBy === 'momentum_5d' && (sortOrder === 'asc' ? <ArrowUp className="w-3 h-3 text-accent" /> : <ArrowDown className="w-3 h-3 text-accent" />)}
                  </div>
                </th>
                </>
                )}
                <th className="py-3 px-4 font-semibold text-center">操作</th>
              </tr>
            </thead>

            <tbody className="divide-y divide-border/60">
              {isLoading ? (
                <tr>
                  <td colSpan={resultColSpan} className="py-12 text-center text-muted">
                    <div className="flex items-center justify-center gap-2">
                      <div className="w-4 h-4 border-2 border-muted border-t-transparent rounded-full animate-spin" />
                      <span>正在批次掃描篩選台股市場...</span>
                    </div>
                  </td>
                </tr>
              ) : isError ? (
                <tr>
                  <td colSpan={resultColSpan} className="py-12 text-center text-danger">
                    <AlertCircle className="w-6 h-6 mx-auto mb-2 text-danger" />
                    <span>選股執行失敗: {String(error)}</span>
                  </td>
                </tr>
              ) : !data || data.items.length === 0 ? (
                <tr>
                  <td colSpan={resultColSpan} className="py-12 text-center text-muted">
                    <span>{isPlaceholderData ? '正在依新條件掃描…' : '沒有符合當前條件的台股標的'}</span>
                  </td>
                </tr>
              ) : (
                data.items.map((item: ScreenerResultItem) => (
                  <tr key={item.symbol} className="hover:bg-elevated/60 transition-colors">
                    {/* Symbol */}
                    <td className="py-3 px-4 font-mono font-medium text-foreground">
                      <button
                        type="button"
                        onClick={() => openPreview(item.symbol, item.name)}
                        className="text-foreground hover:text-accent hover:underline cursor-pointer transition-colors"
                      >
                        {item.symbol}
                      </button>
                    </td>

                    {/* Name */}
                    <td className="py-3 px-3 text-foreground font-medium whitespace-nowrap">{item.name}</td>

                    {/* Exchange & Instrument */}
                    <td className="py-3 px-3 whitespace-nowrap">
                      <span className="text-[10px] bg-elevated text-muted px-1.5 py-0.5 rounded border border-border mr-1.5">
                        {item.exchange}
                      </span>
                      <span className="text-[10px] bg-elevated/60 text-secondary px-1.5 py-0.5 rounded border border-border">
                        {item.instrument_type === 'etf' ? 'ETF' : '股票'}
                      </span>
                    </td>

                    {/* Price */}
                    <td className="py-3 px-3 text-right font-mono text-foreground font-semibold whitespace-nowrap">
                      {formatPrice(item.close)}
                      {staleQuoteDate(item.quote_date, data.data_dates.daily_as_of) && (
                        <span className="block text-[10px] font-normal text-warning" title="此列為較早交易日的日線">
                          {staleQuoteDate(item.quote_date, data.data_dates.daily_as_of)}
                        </span>
                      )}
                    </td>

                    {/* Change Pct */}
                    <td className="py-3 px-3 text-right font-mono whitespace-nowrap">
                      {formatChangePct(item.change_pct)}
                    </td>

                    {/* Volume (Lots) */}
                    <td className="py-3 px-3 text-right font-mono text-secondary whitespace-nowrap">
                      {formatVolumeLots(item.volume)}
                    </td>

                    <td className="py-3 px-3 whitespace-nowrap">
                      {renderVolumePatterns(item.volume_patterns)}
                    </td>

                    {/* Amount */}
                    <td className="py-3 px-3 text-right font-mono text-muted whitespace-nowrap">
                      {formatAmount(item.amount)}
                    </td>

                    {/* Foreign Net (Lots) */}
                    <td className="py-3 px-3 text-right font-mono whitespace-nowrap">
                      {formatSignedSharesLots(item.foreign_net)}
                    </td>

                    {showMoreColumns && (
                    <>
                    {/* Investment Trust Net (Lots) */}
                    <td className="py-3 px-3 text-right font-mono whitespace-nowrap">
                      {formatSignedSharesLots(item.investment_trust_net)}
                    </td>

                    {/* Dealer Net (Lots) */}
                    <td className="py-3 px-3 text-right font-mono whitespace-nowrap">
                      {formatSignedSharesLots(item.dealer_net)}
                    </td>

                    {/* Margin Balance Change (Lots) */}
                    <td className="py-3 px-3 text-right font-mono whitespace-nowrap">
                      {formatSignedSharesLots(item.margin_balance_change)}
                    </td>

                    {/* Short Balance (Lots) */}
                    <td className="py-3 px-3 text-right font-mono whitespace-nowrap">
                      {formatShortBalanceLots(item.short_balance)}
                    </td>

                    {/* Short Margin Ratio */}
                    <td className="py-3 px-3 text-right font-mono whitespace-nowrap">
                      {formatShortMarginRatio(item.short_margin_ratio)}
                    </td>

                    {/* Price Limit */}
                    <td className="py-3 px-3 text-right font-mono whitespace-nowrap">
                      {item.is_no_limit ? (
                        <span className="text-muted text-[10px]">無限制</span>
                      ) : item.price_limit_pct ? (
                        <span className="text-muted text-xs">&plusmn;{(item.price_limit_pct * 100).toFixed(0)}%</span>
                      ) : (
                        '-'
                      )}
                    </td>

                    {/* MA5 / MA20 */}
                    <td className="py-3 px-3 text-right font-mono text-muted whitespace-nowrap">
                      <span>{item.ma5 ? item.ma5.toFixed(1) : '-'}</span>
                      <span className="text-muted/60 mx-1">/</span>
                      <span>{item.ma20 ? item.ma20.toFixed(1) : '-'}</span>
                    </td>

                    {/* RSI 14 */}
                    <td className="py-3 px-3 text-right font-mono text-secondary whitespace-nowrap">
                      {item.rsi_14 != null ? (
                        <span className={item.rsi_14 >= 70 ? 'text-bull' : item.rsi_14 <= 30 ? 'text-bear' : ''}>
                          {item.rsi_14.toFixed(1)}
                        </span>
                      ) : (
                        '-'
                      )}
                    </td>

                    {/* 5d Momentum */}
                    <td className="py-3 px-3 text-right font-mono whitespace-nowrap">
                      {formatChangePct(item.momentum_5d)}
                    </td>
                    </>
                    )}

                    {/* Phase 8C-A: 結果 row 直接操作 — 自選/比較/監控/研究, 不強迫先跳頁 */}
                    <td className="py-3 px-4 text-center whitespace-nowrap">
                      <div className="inline-flex items-center gap-1">
                        {watchlistSymbols.has(item.symbol) ? (
                          <button
                            type="button"
                            onClick={() => toggleWatchlist.mutate({ symbol: item.symbol, action: 'remove' })}
                            disabled={toggleWatchlist.isPending}
                            title="移出自選"
                            aria-label={`將 ${item.symbol} 移出自選`}
                            className="inline-flex items-center justify-center w-6 h-6 rounded text-accent hover:bg-elevated transition-colors disabled:opacity-50"
                          >
                            <Star className="w-3.5 h-3.5 fill-current" />
                          </button>
                        ) : (
                          <span className="inline-flex items-center">
                            <button
                              type="button"
                              onClick={() => toggleWatchlist.mutate({ symbol: item.symbol, action: 'add' })}
                              disabled={toggleWatchlist.isPending}
                              title="加入自選"
                              aria-label={`將 ${item.symbol} 加入自選`}
                              className="inline-flex items-center justify-center w-6 h-6 rounded text-muted hover:bg-elevated hover:text-accent transition-colors disabled:opacity-50"
                            >
                              <Star className="w-3.5 h-3.5" />
                            </button>
                            <WatchlistAddMenu
                              onSelect={groupId => toggleWatchlist.mutate({ symbol: item.symbol, action: 'add', groupId })}
                              disabled={toggleWatchlist.isPending}
                              title="選擇分組加入自選"
                              ariaLabel={`選擇分組將 ${item.symbol} 加入自選`}
                              triggerClassName="inline-flex items-center justify-center w-4 h-6 rounded text-muted hover:bg-elevated hover:text-accent transition-colors disabled:opacity-50"
                            >
                              <ChevronDown className="w-2.5 h-2.5" />
                            </WatchlistAddMenu>
                          </span>
                        )}
                        <button
                          type="button"
                          onClick={() => handleAddToCompare(item.symbol)}
                          title="加入比較"
                          aria-label={`將 ${item.symbol} 加入比較`}
                          className="inline-flex items-center justify-center w-6 h-6 rounded text-muted hover:bg-elevated hover:text-foreground transition-colors"
                        >
                          <Scale className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setMonitorSymbol(item.symbol)}
                          title="新增監控"
                          aria-label={`為 ${item.symbol} 新增監控`}
                          className="inline-flex items-center justify-center w-6 h-6 rounded text-muted hover:bg-elevated hover:text-foreground transition-colors"
                        >
                          <RadioTower className="w-3.5 h-3.5" />
                        </button>
                        <Link
                          to={`/backtest?${new URLSearchParams({
                            symbol: item.symbol,
                            asset_type: item.instrument_type === 'etf' ? 'etf' : 'stock',
                          })}`}
                          title="開啟回測"
                          aria-label={`使用 ${item.symbol} 回測`}
                          className="inline-flex items-center justify-center w-6 h-6 rounded text-muted hover:bg-elevated hover:text-foreground transition-colors"
                        >
                          <BarChart3 className="w-3.5 h-3.5" />
                        </Link>
                        <button
                          type="button"
                          onClick={() => openPreview(item.symbol, item.name)}
                          title="開啟個股視窗"
                          aria-label={`開啟 ${item.symbol} 個股視窗`}
                          className="inline-flex items-center justify-center w-6 h-6 rounded text-muted hover:bg-elevated hover:text-foreground transition-colors cursor-pointer"
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination Footer */}
        {data && data.total > 0 && (
          <div className="flex items-center justify-between px-4 py-3 border-t border-border text-xs text-muted">
            <div>
              顯示第 {(page - 1) * pageSize + 1} 至 {Math.min(page * pageSize, data.total)} 筆，共 {data.total} 筆
            </div>

            <div className="flex items-center gap-2">
              <Button
                variant="secondary"
                size="sm"
                onClick={() => setPage(p => Math.max(p - 1, 1))}
                disabled={page <= 1}
                aria-label="上一頁"
                className="w-7 px-0"
              >
                <ChevronLeft className="w-4 h-4" />
              </Button>

              <span className="px-2 font-mono tabular-nums">
                {page} / {totalPages}
              </span>

              <Button
                variant="secondary"
                size="sm"
                onClick={() => setPage(p => Math.min(p + 1, totalPages))}
                disabled={page >= totalPages}
                aria-label="下一頁"
                className="w-7 px-0"
              >
                <ChevronRight className="w-4 h-4" />
              </Button>
            </div>
          </div>
        )}
      </Card>
      </div>

      {/* 結果 row「監控」— 與其他個股情境入口共用同一個 RuleEditor(simple 模式)。 */}
      {monitorSymbol != null && (
        <Modal
          onClose={() => setMonitorSymbol(null)}
          ariaLabel="加入監控"
          panelClassName="w-[92vw] max-w-lg max-h-[90vh] overflow-y-auto"
        >
          <RuleEditor
            rule={null}
            simple
            preset={{ scope: 'symbols', symbols: [monitorSymbol], type: 'signal', logic: 'or' }}
            onClose={() => setMonitorSymbol(null)}
            onSaved={() => setMonitorSymbol(null)}
          />
        </Modal>
      )}
    </div>
  )
}
