import { describe, expect, it } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import { TaiwanReferenceData } from './TaiwanReferenceData'

function statementResponse() {
  return {
    symbol: '2330.TWSE',
    exchange: 'TWSE',
    security_type: 'stock',
    identity: {},
    sections: {
      financial_statement: {
        dataset: 'financial_statement',
        status: 'data_insufficient',
        usage_scope: 'current_reference',
        historically_eligible: false,
        data: {
          period_start: '2026-01-01',
          period_end: '2026-06-30',
          values: { revenue: 1_773_000_000_000, gross_profit: 1_050_000_000_000, operating_income: 870_000_000_000, net_income: 740_000_000_000, cumulative_eps: 28.5, equity: 4_000_000_000_000 },
        },
      },
    },
  }
}

describe('TaiwanReferenceData financial statement', () => {
  it('shows the statement amounts as year-to-date figures over their accumulation period', () => {
    render(
      <TaiwanReferenceData response={statementResponse() as any} isLoading={false} isError={false} />,
    )

    expect(screen.getByText('2026-01-01 ~ 2026-06-30')).toBeInTheDocument()
    expect(screen.getByText('累計營業收入')).toBeInTheDocument()
    expect(screen.getByText('累計營業利益')).toBeInTheDocument()
    expect(screen.getByText('累計本期淨利')).toBeInTheDocument()
    expect(screen.queryByText('營業收入')).not.toBeInTheDocument()
  })

  it('shows the year-to-date gross profit and its margin over revenue', () => {
    render(
      <TaiwanReferenceData response={statementResponse() as any} isLoading={false} isError={false} />,
    )

    expect(screen.getByText('累計營業毛利').nextSibling).toHaveTextContent('10,500 億元')
    expect(screen.getByText('累計毛利率').nextSibling).toHaveTextContent('59.22%')
  })

  it.each([
    ['gross profit is missing', { revenue: 1_000, gross_profit: null }],
    ['revenue is zero', { revenue: 0, gross_profit: 500 }],
    ['revenue is missing', { gross_profit: 500 }],
  ])('shows no gross margin when %s', (_case, values) => {
    const response = statementResponse()
    response.sections.financial_statement.data.values = values as any
    render(
      <TaiwanReferenceData response={response as any} isLoading={false} isError={false} />,
    )

    expect(screen.getByText('累計毛利率').nextSibling).toHaveTextContent('--')
  })

  it('shows -- for a statement category without a gross profit line', () => {
    const response = statementResponse()
    response.sections.financial_statement.data.values = { revenue: 1_000_000 } as any
    render(
      <TaiwanReferenceData response={response as any} isLoading={false} isError={false} />,
    )

    expect(screen.getByText('累計營業毛利').nextSibling).toHaveTextContent('--')
  })

  it('falls back to the period end when no period start is given', () => {
    const response = statementResponse()
    delete (response.sections.financial_statement.data as Record<string, unknown>).period_start
    render(
      <TaiwanReferenceData response={response as any} isLoading={false} isError={false} />,
    )

    expect(screen.getByText('截至 2026-06-30')).toBeInTheDocument()
  })
})

describe('TaiwanReferenceData share capital', () => {
  it('has no public float row, since Taiwan publishes no public-float source', () => {
    const response = {
      ...statementResponse(),
      sections: {
        share_capital_record: {
          dataset: 'share_capital_record',
          status: 'ok',
          usage_scope: 'current_reference',
          historically_eligible: false,
          data: { period_end: '2026-09-30', values: { issued_shares: 25_930_380_458, capital_twd: 259_303_804_580 } },
        },
      },
    }
    render(
      <TaiwanReferenceData response={response as any} isLoading={false} isError={false} />,
    )

    expect(screen.getByText('已發行普通股數')).toBeInTheDocument()
    expect(screen.queryByText('流通股數')).not.toBeInTheDocument()
  })
})

function fullResponse() {
  return {
    ...statementResponse(),
    sections: {
      ...statementResponse().sections,
      monthly_revenue: {
        dataset: 'monthly_revenue',
        status: 'data_insufficient',
        usage_scope: 'current_reference',
        historically_eligible: false,
        data: { period_end: '2026-09', values: { revenue: 330_000_000_000, mom: 3.1, yoy: 30.2, cumulative: 2_700_000_000_000 } },
      },
      valuation: {
        dataset: 'valuation',
        status: 'data_insufficient',
        usage_scope: 'current_reference',
        historically_eligible: false,
        data: { period_end: '2026-10-28', values: { pe: 25.1, pb: 7.2, dividend_yield: 1.4 } },
      },
      share_capital_record: {
        dataset: 'share_capital_record',
        status: 'ok',
        usage_scope: 'current_reference',
        historically_eligible: false,
        data: { period_end: '2026-09-30', values: { issued_shares: 25_930_380_458, capital_twd: 259_303_804_580, par_value_twd: 10 } },
      },
    },
  }
}

describe('TaiwanReferenceData figures shown elsewhere on the page', () => {
  it('shows every official card while no other card lists the same period', () => {
    render(<TaiwanReferenceData response={fullResponse() as any} isLoading={false} isError={false} />)

    expect(screen.getByRole('heading', { name: '月營收' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: '財務報表' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: '估值參考' })).toBeInTheDocument()
    expect(screen.getByText('25.1')).toBeInTheDocument()
  })

  it('drops the monthly card once the revenue history lists that month', () => {
    render(
      <TaiwanReferenceData
        response={fullResponse() as any}
        isLoading={false}
        isError={false}
        covered={{ revenueMonths: ['2026-09', '2026-08'] }}
      />,
    )

    expect(screen.queryByRole('heading', { name: '月營收' })).not.toBeInTheDocument()
  })

  it('keeps the monthly card when the history only has older months', () => {
    render(
      <TaiwanReferenceData response={fullResponse() as any} isLoading={false} isError={false} covered={{ revenueMonths: ['2026-08'] }} />,
    )

    expect(screen.getByRole('heading', { name: '月營收' })).toBeInTheDocument()
  })

  it('keeps only the equity and the period once the quarterly table lists that quarter', () => {
    render(
      <TaiwanReferenceData response={fullResponse() as any} isLoading={false} isError={false} covered={{ quarterEnds: ['2026-06-30'] }} />,
    )

    expect(screen.queryByRole('heading', { name: '財務報表' })).not.toBeInTheDocument()
    expect(screen.queryByText('累計營業收入')).not.toBeInTheDocument()
    const capital = within(screen.getByRole('heading', { name: '股本與權益' }).closest('section') as HTMLElement)
    expect(capital.getByText('權益總計').nextSibling).toHaveTextContent('40,000 億元')
    expect(capital.getByText('財報期間').nextSibling).toHaveTextContent('2026-01-01 ~ 2026-06-30')
  })

  it('drops the valuation card once the positioning shows P/E, P/B and yield', () => {
    render(
      <TaiwanReferenceData response={fullResponse() as any} isLoading={false} isError={false} covered={{ valuation: true }} />,
    )

    expect(screen.queryByRole('heading', { name: '估值參考' })).not.toBeInTheDocument()
    expect(screen.queryByText('25.1')).not.toBeInTheDocument()
  })

  it('always keeps the share capital figures', () => {
    render(
      <TaiwanReferenceData
        response={fullResponse() as any}
        isLoading={false}
        isError={false}
        covered={{ revenueMonths: ['2026-09'], quarterEnds: ['2026-06-30'], valuation: true }}
      />,
    )

    expect(screen.getByText('已發行普通股數').nextSibling).toHaveTextContent('25,930,380,458')
    expect(screen.getByText('實收資本額').nextSibling).toHaveTextContent('2,593.04 億元')
    expect(screen.getByText('每股面額').nextSibling).toHaveTextContent('10 元')
  })
})

describe('TaiwanReferenceData loading and failure', () => {
  it('shows a loading line', () => {
    render(<TaiwanReferenceData isLoading isError={false} />)

    expect(screen.getByText('讀取官方參考資料中...')).toBeInTheDocument()
  })

  it('shows a failure that leaves the other sections alone', () => {
    render(<TaiwanReferenceData isLoading={false} isError />)

    expect(screen.getByText('官方基本面資料暫時讀取失敗')).toBeInTheDocument()
    expect(screen.getByText('其他區塊不受影響')).toBeInTheDocument()
  })
})
