import { AlertTriangle, RefreshCw } from 'lucide-react'
import type { ReactNode } from 'react'
import type { TaiwanCurrentDataResponse, TaiwanDataSection, TaiwanUsageScope } from '@/lib/api'
import { Card } from '@/components/Card'

/** Figures other cards on the page already show; a covered figure is not repeated here. */
export type ReferenceCoverage = {
  /** Months the monthly revenue history lists with a revenue figure. */
  revenueMonths?: readonly string[]
  /** Quarter ends the quarterly table lists with cumulative figures. */
  quarterEnds?: readonly string[]
  /** The positioning card shows P/E, P/B and dividend yield. */
  valuation?: boolean
}

type Props = {
  response?: TaiwanCurrentDataResponse
  securityClass?: 'tdr' | null
  isLoading: boolean
  isError: boolean
  covered?: ReferenceCoverage
}

const STATUS_LABELS: Record<string, string> = {
  unsupported: '不適用',
  error: '暫時讀取失敗',
}

const USAGE_LABELS: Record<TaiwanUsageScope, string> = {
  current_reference: '目前參考',
  historical_reference: '歷史參考',
  pit_historical: '可按公開時間查詢',
  unsupported: '不適用',
}

function record(value: unknown): Record<string, unknown> {
  return value != null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {}
}

function present(value: unknown): value is string | number {
  return typeof value === 'number' || (typeof value === 'string' && value.trim() !== '')
}

// retrieved_at carries the Taipei offset, so its leading characters are Taipei wall-clock time.
function capitalSourceDetail(section?: TaiwanDataSection) {
  const retrievedAt = record(section?.data).retrieved_at
  if (!section || !present(retrievedAt)) return null
  const kind = section.source?.endsWith(':share_capital_store') ? '即時查詢失敗，改用盤後存檔' : '即時查詢'
  return `${kind} ${String(retrievedAt).slice(0, 16).replace('T', ' ')}`
}

export function provenanceText(section: TaiwanDataSection, sourceDetail?: string | null) {
  const usage = [USAGE_LABELS[section.usage_scope], section.historically_eligible ? null : '不供歷史回測']
    .filter(Boolean)
    .join('・')
  return [
    `來源：${section.provider || section.source || '--'}${sourceDetail ? `・${sourceDetail}` : ''}`,
    section.available_at ? `可用時間：${section.available_at}` : '未提供可驗證的首次公開時間',
    usage,
  ].join('\n')
}

function numberValue(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value)
    return Number.isFinite(parsed) ? parsed : null
  }
  return null
}

function text(value: unknown) {
  return present(value) ? String(value) : '--'
}

function number(value: unknown, digits = 2) {
  const parsed = numberValue(value)
  return parsed == null
    ? '--'
    : parsed.toLocaleString('zh-TW', { maximumFractionDigits: digits })
}

function money(value: unknown) {
  const parsed = numberValue(value)
  if (parsed == null) return '--'
  const absolute = Math.abs(parsed)
  if (absolute >= 100_000_000) return `${number(parsed / 100_000_000)} 億元`
  if (absolute >= 10_000) return `${number(parsed / 10_000)} 萬元`
  return `${number(parsed, 0)} 元`
}

function percent(value: unknown) {
  const parsed = numberValue(value)
  return parsed == null ? '--' : `${number(parsed)}%`
}

function ratioPercent(numerator: unknown, denominator: unknown): number | null {
  const top = numberValue(numerator)
  const bottom = numberValue(denominator)
  return top == null || bottom == null || bottom === 0 ? null : top / bottom * 100
}

// Statement amounts accumulate from the fiscal year start, so the period shows both ends.
function accumulationPeriod(data: Record<string, unknown>) {
  if (!present(data.period_end)) return '--'
  return present(data.period_start) ? `${data.period_start} ~ ${data.period_end}` : `截至 ${data.period_end}`
}

// Only an NTD par value is priced; a foreign-currency or unlabelled one keeps its official text.
function parValue(values: Record<string, unknown>) {
  return present(values.par_value_twd) ? `${number(values.par_value_twd)} 元` : text(values.par_value_raw)
}

function DataRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-start justify-between gap-3 border-b border-border/50 py-1.5 last:border-0">
      <span className="text-muted">{label}</span>
      <span className="text-right font-mono tabular-nums text-foreground">{value}</span>
    </div>
  )
}

function SectionTitle({ title, section, sourceDetail }: { title: string; section: TaiwanDataSection; sourceDetail?: string | null }) {
  const status = STATUS_LABELS[section.status]
  return (
    <span className="flex cursor-help items-center gap-2" title={provenanceText(section, sourceDetail)} data-testid={`reference-${section.dataset}`}>
      {title}
      {status && <span className="text-2xs font-normal text-muted">{status}</span>}
    </span>
  )
}

function SectionCard({
  title,
  section,
  sourceDetail,
  children,
}: {
  title: string
  section?: TaiwanDataSection
  sourceDetail?: string | null
  children: ReactNode
}) {
  if (!section) return null
  return (
    <Card title={<SectionTitle title={title} section={section} sourceDetail={sourceDetail} />}>
      {section.status === 'error' ? (
        <p className="text-xs text-muted">此項官方資料暫時無法讀取，其他區塊不受影響</p>
      ) : (
        <div className="text-xs">{children}</div>
      )}
    </Card>
  )
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-2xs text-muted">{label}</dt>
      <dd className="mt-0.5 break-words font-mono text-sm tabular-nums text-foreground">{value}</dd>
    </div>
  )
}

function CapitalCard({
  capital,
  statement,
  isTdr,
}: {
  capital?: TaiwanDataSection
  statement?: TaiwanDataSection
  isTdr: boolean
}) {
  if (!capital && !statement) return null
  const capitalData = record(capital?.data)
  const capitalValues = record(capitalData.values)
  const statementData = record(statement?.data)
  const statementValues = record(statementData.values)
  const capitalFailed = capital?.status === 'error'
  const statementFailed = statement?.status === 'error'
  return (
    <Card title="股本與權益" bodyClassName="space-y-2">
      <dl className="grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-3 lg:grid-cols-6">
        {capital && !capitalFailed && (
          <>
            <Fact label={isTdr ? 'TDR原股發行股數' : '已發行普通股數'} value={number(capitalValues.issued_shares, 0)} />
            <Fact label="實收資本額" value={money(capitalValues.capital_twd)} />
            <Fact label="每股面額" value={parValue(capitalValues)} />
            <Fact label="出表日期" value={text(capitalData.period_end)} />
          </>
        )}
        {statement && !statementFailed && (
          <>
            <Fact label="權益總計" value={money(statementValues.equity)} />
            <Fact label="財報期間" value={accumulationPeriod(statementData)} />
          </>
        )}
      </dl>
      {(capitalFailed || statementFailed) && (
        <p className="text-xs text-muted">
          {[capitalFailed && '股本', statementFailed && '財報'].filter(Boolean).join('與')}資料暫時無法讀取，其他區塊不受影響
        </p>
      )}
      <p className="flex flex-wrap gap-x-4 text-2xs text-muted">
        {capital && (
          <span className="cursor-help" title={provenanceText(capital, capitalSourceDetail(capital))} data-testid="reference-share_capital_record">
            股本來源{STATUS_LABELS[capital.status] ? `・${STATUS_LABELS[capital.status]}` : ''}
          </span>
        )}
        {statement && (
          <span className="cursor-help" title={provenanceText(statement)} data-testid="reference-financial_statement">
            財報來源{STATUS_LABELS[statement.status] ? `・${STATUS_LABELS[statement.status]}` : ''}
          </span>
        )}
      </p>
    </Card>
  )
}

function StockSections({ sections, isTdr, covered }: { sections: Record<string, TaiwanDataSection>; isTdr: boolean; covered?: ReferenceCoverage }) {
  const revenue = sections.monthly_revenue
  const revenueData = record(revenue?.data)
  const revenueValues = record(revenueData.values)
  const statement = sections.financial_statement
  const statementData = record(statement?.data)
  const statementValues = record(statementData.values)
  const valuation = sections.valuation
  const valuationData = record(valuation?.data)
  const valuationValues = record(valuationData.values)
  const capital = sections.share_capital_record

  const revenueCovered = present(revenueData.period_end)
    && (covered?.revenueMonths ?? []).includes(String(revenueData.period_end))
  const statementCovered = present(statementData.period_end)
    && (covered?.quarterEnds ?? []).includes(String(statementData.period_end))
  const valuationCovered = covered?.valuation === true

  const showRevenue = revenue && !revenueCovered
  const showStatement = statement && !statementCovered
  const showValuation = valuation && !valuationCovered

  return (
    <div className="space-y-4">
      {(showRevenue || showStatement || showValuation) && (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
          {showValuation && (
            <SectionCard title="估值參考" section={valuation}>
              <DataRow label="交易日期" value={text(valuationData.period_end)} />
              <DataRow label="本益比（P/E）" value={number(valuationValues.pe)} />
              <DataRow label="股價淨值比（P/B）" value={number(valuationValues.pb)} />
              <DataRow label="殖利率" value={percent(valuationValues.dividend_yield)} />
            </SectionCard>
          )}
          {showRevenue && (
            <SectionCard title="月營收" section={revenue}>
              <DataRow label="資料月份" value={text(revenueData.period_end)} />
              <DataRow label="當月營收" value={money(revenueValues.revenue)} />
              <DataRow label="月增率" value={percent(revenueValues.mom)} />
              <DataRow label="年增率" value={percent(revenueValues.yoy)} />
              <DataRow label="累計營收" value={money(revenueValues.cumulative)} />
            </SectionCard>
          )}
          {showStatement && (
            <SectionCard title="財務報表" section={statement}>
              <DataRow label="累計期間" value={accumulationPeriod(statementData)} />
              <DataRow label="累計營業收入" value={money(statementValues.revenue)} />
              <DataRow label="累計營業毛利" value={money(statementValues.gross_profit)} />
              <DataRow label="累計毛利率" value={percent(ratioPercent(statementValues.gross_profit, statementValues.revenue))} />
              <DataRow label="累計營業利益" value={money(statementValues.operating_income)} />
              <DataRow label="累計本期淨利" value={money(statementValues.net_income)} />
              <DataRow label="累計 EPS" value={number(statementValues.cumulative_eps)} />
              <DataRow label="權益總計" value={money(statementValues.equity)} />
            </SectionCard>
          )}
        </div>
      )}
      <CapitalCard capital={capital} statement={statementCovered ? statement : undefined} isTdr={isTdr} />
    </div>
  )
}

function EtfSections({ sections }: { sections: Record<string, TaiwanDataSection> }) {
  const profile = sections.profile
  const profileData = record(profile?.data)
  const snapshot = sections.snapshot
  const snapshotData = record(snapshot?.data)
  return (
    <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
      <SectionCard title="ETF 基本資料" section={profile}>
        <DataRow label="基金名稱" value={text(profileData.name)} />
        <DataRow label="追蹤指數" value={text(profileData.benchmark)} />
        <DataRow label="基金類型" value={text(profileData.etf_type)} />
        <DataRow label="成立日期" value={text(profileData.inception_date)} />
        <DataRow label="上市日期" value={text(profileData.listing_date)} />
        <DataRow label="計價幣別" value={text(profileData.currency)} />
      </SectionCard>
      <SectionCard title="ETF 目前快照" section={snapshot}>
        <DataRow label="資料日期" value={text(snapshotData.as_of_date)} />
        <DataRow label="發行單位數" value={number(snapshotData.issued_units, 0)} />
        <DataRow label="流通單位數" value={number(snapshotData.outstanding_units, 0)} />
        <DataRow label="資產淨值（NAV）" value={number(snapshotData.nav)} />
        <DataRow label="資產規模（AUM）" value={money(snapshotData.aum)} />
        <p className="mt-2 text-2xs text-muted">歷史 NAV、規模與配息尚未納入；缺值不代表為 0</p>
      </SectionCard>
    </div>
  )
}

export function TaiwanReferenceData({ response, securityClass, isLoading, isError, covered }: Props) {
  if (isLoading) {
    return (
      <div className="flex min-h-20 items-center justify-center rounded-card border border-border bg-surface text-xs text-muted">
        <RefreshCw className="mr-2 h-4 w-4 animate-spin text-accent" />
        讀取官方參考資料中...
      </div>
    )
  }
  if (isError) {
    return (
      <div className="rounded-card border border-border bg-surface p-5 text-xs text-muted">
        <div className="flex items-center gap-2 text-danger">
          <AlertTriangle className="h-4 w-4" />
          官方基本面資料暫時讀取失敗
        </div>
        <p className="mt-1">其他區塊不受影響</p>
      </div>
    )
  }
  if (!response) return null
  return response.security_type === 'etf'
    ? <EtfSections sections={response.sections} />
    : <StockSections sections={response.sections} isTdr={securityClass === 'tdr'} covered={covered} />
}
