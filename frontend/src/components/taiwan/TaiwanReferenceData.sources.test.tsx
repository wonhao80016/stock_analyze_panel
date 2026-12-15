import { describe, expect, it } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import { TaiwanReferenceData } from './TaiwanReferenceData'
import type { TaiwanDataSection } from '@/lib/api'

function renderSections(sections: Record<string, TaiwanDataSection>) {
  const response = { symbol: '2454.TWSE', exchange: 'TWSE', security_type: 'stock', identity: {}, sections }
  render(<TaiwanReferenceData response={response as any} isLoading={false} isError={false} />)
}

function capitalCard() {
  return within(screen.getByRole('heading', { name: '股本與權益' }).closest('section') as HTMLElement)
}

function capital(overrides: Partial<TaiwanDataSection> = {}): TaiwanDataSection {
  return {
    dataset: 'share_capital_record',
    status: 'data_insufficient',
    usage_scope: 'current_reference',
    historically_eligible: false,
    provider: 'TWSE',
    source: 'twse:share_capital_store',
    data: {
      period_end: '2026-10-28',
      retrieved_at: '2026-10-28T21:56:03+08:00',
      values: {
        issued_shares: 1_600_000_000, capital_twd: null, par_value_twd: null, par_value_raw: null,
        live_error: 'ValueError: official opendata/t187ap03_L: upstream returned non-JSON response (text/html)',
      },
    },
    ...overrides,
  }
}

describe('TaiwanReferenceData provenance', () => {
  it('keeps the usage scope in the source tooltip instead of per-card badges', () => {
    renderSections({ share_capital_record: capital() })

    const source = screen.getByTestId('reference-share_capital_record')
    expect(source.getAttribute('title')).toContain('目前參考・不供歷史回測')
    expect(source.getAttribute('title')).toContain('未提供可驗證的首次公開時間')
    expect(screen.queryByText('目前參考')).not.toBeInTheDocument()
    expect(screen.queryByText('官方資料')).not.toBeInTheDocument()
    expect(screen.queryByText('不供歷史回測')).not.toBeInTheDocument()
  })

  it('names the first public time when the section has one', () => {
    renderSections({ share_capital_record: capital({ available_at: '2026-10-28T18:00:00+08:00', historically_eligible: true }) })

    const title = screen.getByTestId('reference-share_capital_record').getAttribute('title')
    expect(title).toContain('可用時間：2026-10-28T18:00:00+08:00')
    expect(title).not.toContain('不供歷史回測')
  })

  it('marks an unsupported section next to its source', () => {
    renderSections({ share_capital_record: capital({ status: 'unsupported', data: null }) })

    expect(screen.getByTestId('reference-share_capital_record')).toHaveTextContent('股本來源・不適用')
  })

  it('says a failed section could not be read and leaves the rest alone', () => {
    renderSections({ share_capital_record: capital({ status: 'error', data: null }) })

    expect(capitalCard().getByText('股本資料暫時無法讀取，其他區塊不受影響')).toBeInTheDocument()
    expect(screen.getByTestId('reference-share_capital_record')).toHaveTextContent('股本來源・暫時讀取失敗')
    expect(capitalCard().queryByText('已發行普通股數')).not.toBeInTheDocument()
  })
})

describe('TaiwanReferenceData share capital source', () => {
  it('says the live fetch failed and names the after-close archive and its refresh time', () => {
    renderSections({ share_capital_record: capital() })

    expect(screen.getByTestId('reference-share_capital_record').getAttribute('title'))
      .toContain('來源：TWSE・即時查詢失敗，改用盤後存檔 2026-10-28 21:56')
    expect(capitalCard().getByText('出表日期').nextSibling).toHaveTextContent('2026-10-28')
    expect(capitalCard().getByText('實收資本額').nextSibling).toHaveTextContent('--')
    expect(capitalCard().getByText('每股面額').nextSibling).toHaveTextContent('--')
  })

  it('names a live fetch and its retrieval time', () => {
    renderSections({
      share_capital_record: capital({
        source: 'twse:share_capital_record',
        data: { period_end: '2026-10-28', retrieved_at: '2026-10-29T00:47:10+08:00', values: { issued_shares: 1 } },
      }),
    })

    expect(screen.getByTestId('reference-share_capital_record').getAttribute('title'))
      .toContain('來源：TWSE・即時查詢 2026-10-29 00:47')
  })

  it('keeps the plain source when the capital section failed', () => {
    renderSections({ share_capital_record: capital({ status: 'error', provider: null, source: null, data: null }) })

    expect(screen.getByTestId('reference-share_capital_record').getAttribute('title')).toContain('來源：--')
  })
})
