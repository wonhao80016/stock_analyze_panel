import { useEffect, useMemo, useState } from 'react'
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { useSearchParams } from 'react-router-dom'
import { ChevronDown, RotateCcw, X } from 'lucide-react'
import {
  api,
  industryLabel,
  type TaiwanDataStatus,
  type TaiwanScreenerRunRequest,
  type TaiwanScreenerTranslation,
} from '@/lib/api'
import { QK } from '@/lib/queryKeys'
import { BUILTIN_SIGNAL_DEFINITIONS, VOLUME_PATTERN_DEFINITIONS } from '@/lib/signals'
import { cn } from '@/lib/cn'
import { Button } from '@/components/Button'
import { Card } from '@/components/Card'
import { PageHeader } from '@/components/PageHeader'
import { AbnormalDiagnosticsPanel } from '@/components/screener/AbnormalDiagnosticsPanel'
import { IndustryRotationPanel } from '@/components/screener/IndustryRotationPanel'
import { NaturalLanguageBar } from '@/components/screener/NaturalLanguageBar'
import { ScreenerResultsTable } from '@/components/screener/ScreenerResultsTable'
import {
  BASIC_NUMERIC_KEYS,
  EMPTY_NUMERIC_INPUTS,
  NUMERIC_FIELDS,
  NUMERIC_INPUT_DEBOUNCE_MS,
  NUMERIC_INPUT_LIMITS,
  invalidInput,
  limitText,
  numericRequestFields,
  sameInputs,
  type NumericInputs,
} from '@/components/screener/screenerNumeric'

const TABS = [
  { key: 'filter', label: '條件選股' },
  { key: 'industry', label: '產業輪動' },
  { key: 'abnormal', label: '異常異動' },
] as const
type TabKey = typeof TABS[number]['key']

function parseTab(value: string | null): TabKey {
  return TABS.find(t => t.key === value)?.key ?? 'filter'
}

const ADVANCED_NUMERIC_KEYS = (Object.keys(EMPTY_NUMERIC_INPUTS) as (keyof NumericInputs)[])
  .filter(key => !BASIC_NUMERIC_KEYS.includes(key))

const DATASETS = [
  ['日線', 'daily_status', 'daily_days_behind'],
  ['法人', 'institutional_status', 'institutional_days_behind'],
  ['資券', 'margin_status', 'margin_days_behind'],
] as const

function staleNote(status: TaiwanDataStatus | undefined): string | null {
  if (!status || status.is_fully_current) return null
  const parts = DATASETS.filter(([, key]) => status[key] !== 'current').map(([label, key, daysKey]) =>
    status[key] === 'stale'
      ? `${label}待更新${status[daysKey] > 0 ? ` ${status[daysKey]} 日` : ''}`
      : `${label}無資料`,
  )
  return parts.length ? `資料尚未完全更新：${parts.join('、')}` : '資料尚未完全更新'
}

function scheduleTitle(status: TaiwanDataStatus | undefined): string | undefined {
  if (!status) return undefined
  return `應有最新交易日 ${status.target_latest_trading_date}\n交易日 ${status.scheduled_update_time} 自動更新（${status.scheduled_timezone}）`
}

function chipClass(on: boolean) {
  return cn(
    'h-7 rounded-btn border px-2.5 text-xs transition-colors',
    on ? 'border-accent bg-accent text-accent-fg' : 'border-border bg-elevated text-secondary hover:bg-border/60',
  )
}

const INPUT_CLASS = 'h-7 w-full min-w-0 rounded-input border border-border bg-base px-2 text-xs tabular-nums text-foreground placeholder:text-muted focus:border-accent focus:outline-none'

export function TaiwanScreener() {
  const [searchParams, setSearchParams] = useSearchParams()
  const tab = parseTab(searchParams.get('tab'))
  const selectTab = (next: TabKey) => {
    setSearchParams(prev => {
      const params = new URLSearchParams(prev)
      if (next === 'filter') params.delete('tab')
      else params.set('tab', next)
      return params
    }, { replace: true })
  }

  const [exchange, setExchange] = useState<'ALL' | 'TWSE' | 'TPEX'>('ALL')
  const [instrument, setInstrument] = useState<'ALL' | 'stock' | 'etf'>('ALL')
  const [industry, setIndustry] = useState<string>('ALL')
  const [inputs, setInputs] = useState<NumericInputs>(EMPTY_NUMERIC_INPUTS)
  const [settledInputs, setSettledInputs] = useState<NumericInputs>(EMPTY_NUMERIC_INPUTS)
  const [selectedSignals, setSelectedSignals] = useState<string[]>([])
  const [selectedVolumePatterns, setSelectedVolumePatterns] = useState<string[]>([])
  const [aboveMa5, setAboveMa5] = useState<boolean | null>(null)
  const [aboveMa20, setAboveMa20] = useState<boolean | null>(null)
  const [nearUpperLimit, setNearUpperLimit] = useState<boolean>(false)
  const [nearLowerLimit, setNearLowerLimit] = useState<boolean>(false)
  const [showAdvanced, setShowAdvanced] = useState(false)

  const [sortBy, setSortBy] = useState<string>('symbol')
  const [sortOrder, setSortOrder] = useState<'asc' | 'desc'>('asc')
  const [page, setPage] = useState<number>(1)
  const pageSize = 50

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

  const handleApplyTranslation = (req: NonNullable<TaiwanScreenerTranslation['request']>) => {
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

  const handleApplyIndustry = (next: string) => {
    setIndustry(next)
    setPage(1)
    selectTab('filter')
  }

  const payload = useMemo<TaiwanScreenerRunRequest>(() => ({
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
  }), [
    exchange, instrument, industry, settledInputs,
    aboveMa5, aboveMa20, nearUpperLimit, nearLowerLimit,
    selectedSignals, selectedVolumePatterns,
    sortBy, sortOrder, page,
  ])

  const { data, isLoading, isError, error, isPlaceholderData } = useQuery({
    queryKey: QK.taiwanScreener(payload),
    queryFn: ({ signal }) => api.taiwanScreenerRun(payload, signal),
    staleTime: 10_000,
    placeholderData: keepPreviousData,
  })

  const { data: statusData } = useQuery({
    queryKey: QK.taiwanDataStatus,
    queryFn: () => api.taiwanDataStatus(),
    staleTime: 5 * 60 * 1000,
  })

  const { data: industryOptionsData } = useQuery({
    queryKey: QK.taiwanIndustryIntelligence('turnover', 'desc'),
    queryFn: () => api.taiwanIndustryIntelligence({ sort_by: 'turnover', order: 'desc' }),
    staleTime: 5 * 60 * 1000,
  })
  const industryOptions = useMemo(() => {
    const names = (industryOptionsData?.industries ?? []).map(i => i.industry)
    return industry !== 'ALL' && !names.includes(industry) ? [industry, ...names] : names
  }, [industryOptionsData, industry])

  const handleSort = (col: string) => {
    if (sortBy === col) {
      setSortOrder(prev => (prev === 'asc' ? 'desc' : 'asc'))
    } else {
      setSortBy(col)
      setSortOrder('desc')
    }
    setPage(1)
  }

  const rangeField = (label: string, name: string, unit: string, minKey: keyof NumericInputs, maxKey: keyof NumericInputs) => {
    const invalidKey = invalidInput(minKey, inputs[minKey]) ? minKey : invalidInput(maxKey, inputs[maxKey]) ? maxKey : null
    const labelId = `screener-range-${minKey}`
    return (
      <div role="group" aria-labelledby={labelId}>
        <span id={labelId} className="mb-1 block text-2xs text-muted">{label}</span>
        <div className="flex items-center gap-1.5">
          <input
            type="number"
            placeholder="最小"
            aria-label={unit ? `${name}下限 (${unit})` : `${name}下限`}
            value={inputs[minKey]}
            min={NUMERIC_INPUT_LIMITS[minKey]?.min}
            max={NUMERIC_INPUT_LIMITS[minKey]?.max}
            aria-invalid={invalidInput(minKey, inputs[minKey])}
            onChange={e => setInput(minKey, e.target.value)}
            className={INPUT_CLASS}
          />
          <span className="text-muted">~</span>
          <input
            type="number"
            placeholder="最大"
            aria-label={unit ? `${name}上限 (${unit})` : `${name}上限`}
            value={inputs[maxKey]}
            min={NUMERIC_INPUT_LIMITS[maxKey]?.min}
            max={NUMERIC_INPUT_LIMITS[maxKey]?.max}
            aria-invalid={invalidInput(maxKey, inputs[maxKey])}
            onChange={e => setInput(maxKey, e.target.value)}
            className={INPUT_CLASS}
          />
        </div>
        {invalidKey && (
          <p role="alert" className="mt-1 text-3xs text-danger">
            {name}{limitText(invalidKey)}，此條件尚未送出
          </p>
        )}
      </div>
    )
  }

  const segmented = <T extends string>(label: string, value: T, options: ReadonlyArray<readonly [T, string]>, onChange: (next: T) => void) => (
    <div>
      <span className="mb-1 block text-2xs text-muted">{label}</span>
      <div role="group" aria-label={label} className="flex h-7 rounded-btn bg-elevated p-0.5">
        {options.map(([key, text]) => (
          <button
            key={key}
            type="button"
            aria-pressed={value === key}
            onClick={() => { onChange(key); setPage(1) }}
            className={cn(
              'flex-1 whitespace-nowrap rounded-[6px] px-1.5 text-xs transition-colors',
              value === key ? 'bg-accent text-accent-fg' : 'text-muted hover:text-foreground',
            )}
          >
            {text}
          </button>
        ))}
      </div>
    </div>
  )

  // Each preset's active state is derived from the filter state, so editing a field it set drops the highlight.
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

  const advancedActiveCount =
    ADVANCED_NUMERIC_KEYS.filter(key => inputs[key]).length
    + selectedSignals.length
    + selectedVolumePatterns.length
    + [aboveMa5 === true, aboveMa20 === true, nearUpperLimit, nearLowerLimit].filter(Boolean).length

  const dates = data?.data_dates
  const stale = staleNote(statusData)

  return (
    <div className="flex w-full flex-1 flex-col">
      <PageHeader
        title="台股選股"
        right={dates && (
          <span className="flex flex-wrap items-center justify-end gap-x-1.5 text-2xs text-muted" title={scheduleTitle(statusData)}>
            <span>日線 <span className="font-mono tabular-nums text-secondary">{dates.daily_as_of || '—'}</span></span>
            {(dates.daily_unlisted_count ?? 0) > 0 && (
              <span className="text-warning">（{dates.daily_unlisted_count} 檔無日線資料）</span>
            )}
            <span className="text-muted/60">·</span>
            <span>法人 <span className="font-mono tabular-nums text-secondary">{dates.institutional_as_of || '—'}</span></span>
            <span className="text-muted/60">·</span>
            <span>資券 <span className="font-mono tabular-nums text-secondary">{dates.margin_as_of || '—'}</span></span>
          </span>
        )}
      />

      <div role="tablist" aria-label="選股分頁" className="flex gap-1 border-b border-border px-6">
        {TABS.map(t => (
          <button
            key={t.key}
            id={`screener-tab-${t.key}`}
            type="button"
            role="tab"
            aria-selected={tab === t.key}
            aria-controls={`screener-panel-${t.key}`}
            onClick={() => selectTab(t.key)}
            className={cn(
              '-mb-px border-b-2 px-3 py-2 text-xs transition-colors',
              tab === t.key ? 'border-accent text-foreground' : 'border-transparent text-muted hover:text-foreground',
            )}
          >
            {t.label}
          </button>
        ))}
      </div>

      <div className="flex flex-1 flex-col px-6 py-4">
        {/* Kept mounted while hidden so typed filters, the parse preview and column toggles survive tab switches. */}
        <div
          id="screener-panel-filter"
          role="tabpanel"
          aria-labelledby="screener-tab-filter"
          hidden={tab !== 'filter'}
          className="space-y-4"
        >
          <Card bodyClassName="space-y-3 p-4">
            <NaturalLanguageBar onApply={handleApplyTranslation} />

            <div role="group" aria-label="常用篩選" className="flex flex-wrap items-center gap-1.5">
              <span className="mr-1 text-2xs text-muted">常用</span>
              {quickPresets.map(preset => (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => (preset.active ? preset.clear() : preset.apply())}
                  aria-pressed={preset.active}
                  className={chipClass(preset.active)}
                >
                  {preset.label}
                </button>
              ))}
            </div>

            <div className="grid grid-cols-1 gap-x-4 gap-y-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
              {segmented('市場', exchange, [['ALL', '全部'], ['TWSE', '上市 (TWSE)'], ['TPEX', '上櫃 (TPEx)']] as const, setExchange)}
              {segmented('類型', instrument, [['ALL', '全部'], ['stock', '個股'], ['etf', 'ETF']] as const, setInstrument)}
              <div>
                <label htmlFor="screener-industry" className="mb-1 block text-2xs text-muted">產業</label>
                <div className="flex items-center gap-1">
                  <select
                    id="screener-industry"
                    value={industry}
                    onChange={e => { setIndustry(e.target.value); setPage(1) }}
                    className={cn(INPUT_CLASS, industry !== 'ALL' && 'border-accent/60')}
                  >
                    <option value="ALL">全部產業</option>
                    {industryOptions.map(name => (
                      <option key={name} value={name}>{industryLabel(name)}</option>
                    ))}
                  </select>
                  {industry !== 'ALL' && (
                    <button
                      type="button"
                      onClick={() => { setIndustry('ALL'); setPage(1) }}
                      aria-label="清除產業篩選"
                      title="清除產業篩選"
                      className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-btn text-muted transition-colors hover:bg-elevated hover:text-foreground"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </div>
              {rangeField('漲跌幅 (%)', '漲跌幅', '%', 'changePctMin', 'changePctMax')}
              {rangeField('價格 (元)', '價格', '元', 'priceMin', 'priceMax')}
              {rangeField('成交量 (張)', '成交量', '張', 'volumeMinLots', 'volumeMaxLots')}
              {rangeField('成交金額 (百萬元)', '成交金額', '百萬', 'amountMinMln', 'amountMaxMln')}
              <div className="flex items-end justify-between gap-2 sm:col-span-2 xl:col-span-1">
                <button
                  type="button"
                  onClick={() => setShowAdvanced(prev => !prev)}
                  aria-expanded={showAdvanced}
                  aria-controls="screener-advanced-filters"
                  className="flex h-7 items-center gap-1 text-xs text-accent transition-colors hover:text-accent/80"
                >
                  <ChevronDown className={cn('h-3.5 w-3.5 transition-transform', showAdvanced && 'rotate-180')} />
                  進階條件
                  {advancedActiveCount > 0 && (
                    <span className="font-mono tabular-nums text-2xs text-secondary">已設 {advancedActiveCount}</span>
                  )}
                </button>
                <Button variant="ghost" size="sm" onClick={handleReset}>
                  <RotateCcw className="h-3.5 w-3.5" />
                  重置
                </Button>
              </div>
            </div>

            {showAdvanced && (
              <div id="screener-advanced-filters" className="space-y-4 border-t border-border/60 pt-3">
                <div>
                  <h3 className="mb-2 text-2xs font-medium text-secondary">技術面</h3>
                  <div className="grid grid-cols-1 gap-x-4 gap-y-3 sm:grid-cols-2 lg:grid-cols-4">
                    {rangeField('RSI', 'RSI', '', 'rsiMin', 'rsiMax')}
                    {rangeField('5日動量 (%)', '5日動量', '%', 'momentumMin', 'momentumMax')}
                    {rangeField('5日量比 (倍)', '5日量比', '倍', 'volRatioMin', 'volRatioMax')}
                    <div className="flex flex-wrap items-end gap-1.5">
                      <button
                        type="button"
                        aria-pressed={aboveMa5 === true}
                        onClick={() => { setAboveMa5(prev => (prev === true ? null : true)); setPage(1) }}
                        className={chipClass(aboveMa5 === true)}
                      >
                        站上 MA5
                      </button>
                      <button
                        type="button"
                        aria-pressed={aboveMa20 === true}
                        onClick={() => { setAboveMa20(prev => (prev === true ? null : true)); setPage(1) }}
                        className={chipClass(aboveMa20 === true)}
                      >
                        站上 MA20 (月線)
                      </button>
                      <button
                        type="button"
                        aria-pressed={nearUpperLimit}
                        onClick={() => { setNearUpperLimit(prev => !prev); setPage(1) }}
                        className={chipClass(nearUpperLimit)}
                      >
                        逼近漲停 (&le; 3%)
                      </button>
                      <button
                        type="button"
                        aria-pressed={nearLowerLimit}
                        onClick={() => { setNearLowerLimit(prev => !prev); setPage(1) }}
                        className={chipClass(nearLowerLimit)}
                      >
                        逼近跌停 (&le; 3%)
                      </button>
                    </div>
                  </div>

                  <div className="mt-3">
                    <div className="mb-1 flex items-center justify-between">
                      <span className="text-2xs text-muted">訊號篩選（多選為且）</span>
                      {selectedSignals.length > 0 && (
                        <button
                          type="button"
                          onClick={() => { setSelectedSignals([]); setPage(1) }}
                          className="text-2xs text-muted transition-colors hover:text-foreground"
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
                            type="button"
                            title={sig.description}
                            aria-pressed={on}
                            onClick={() => {
                              setSelectedSignals(prev => on ? prev.filter(s => s !== sig.id) : [...prev, sig.id])
                              setPage(1)
                            }}
                            className={chipClass(on)}
                          >
                            {sig.name}
                          </button>
                        )
                      })}
                    </div>
                  </div>

                  <div className="mt-3">
                    <div className="mb-1 flex items-center justify-between">
                      <span className="text-2xs text-muted">量價型態（多選為且）</span>
                      {selectedVolumePatterns.length > 0 && (
                        <button
                          type="button"
                          onClick={() => { setSelectedVolumePatterns([]); setPage(1) }}
                          aria-label="清除量價型態"
                          className="text-2xs text-muted transition-colors hover:text-foreground"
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
                            className={chipClass(on)}
                          >
                            {vp.name}
                          </button>
                        )
                      })}
                    </div>
                  </div>
                </div>

                <div>
                  <h3 className="mb-2 text-2xs font-medium text-secondary">法人</h3>
                  <div className="grid grid-cols-1 gap-x-4 gap-y-3 sm:grid-cols-2 lg:grid-cols-4">
                    {rangeField('外資買賣超 (張)', '外資買賣超', '張', 'foreignNetMinLots', 'foreignNetMaxLots')}
                    {rangeField('投信買賣超 (張)', '投信買賣超', '張', 'investmentTrustNetMinLots', 'investmentTrustNetMaxLots')}
                    {rangeField('自營商買賣超 (張)', '自營商買賣超', '張', 'dealerNetMinLots', 'dealerNetMaxLots')}
                  </div>
                </div>

                <div>
                  <h3 className="mb-2 text-2xs font-medium text-secondary">籌碼與融資券</h3>
                  <div className="grid grid-cols-1 gap-x-4 gap-y-3 sm:grid-cols-2 lg:grid-cols-4">
                    {rangeField('融資餘額增減 (張)', '融資餘額增減', '張', 'marginBalanceChangeMinLots', 'marginBalanceChangeMaxLots')}
                    {rangeField('融券餘額 (張)', '融券餘額', '張', 'shortBalanceMinLots', 'shortBalanceMaxLots')}
                    {rangeField('券資比 (%)', '券資比', '%', 'shortMarginRatioMin', 'shortMarginRatioMax')}
                  </div>
                </div>
              </div>
            )}
          </Card>

          <ScreenerResultsTable
            data={data}
            isLoading={isLoading}
            isError={isError}
            error={error}
            isPlaceholderData={isPlaceholderData}
            sortBy={sortBy}
            sortOrder={sortOrder}
            onSort={handleSort}
            page={page}
            pageSize={pageSize}
            onPageChange={setPage}
            notice={stale && (
              <span className="text-2xs text-warning" title={scheduleTitle(statusData)}>{stale}</span>
            )}
          />
        </div>

        {tab === 'industry' && (
          <div id="screener-panel-industry" role="tabpanel" aria-labelledby="screener-tab-industry">
            <IndustryRotationPanel activeIndustry={industry} onApplyIndustry={handleApplyIndustry} />
          </div>
        )}

        {tab === 'abnormal' && (
          <div id="screener-panel-abnormal" role="tabpanel" aria-labelledby="screener-tab-abnormal">
            <AbnormalDiagnosticsPanel />
          </div>
        )}
      </div>
    </div>
  )
}
