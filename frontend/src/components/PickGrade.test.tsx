import { describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import { MarketFilterNote, PickGradeBadge } from './PickGrade'
import { INVESTMENT_DISCLAIMER } from '@/lib/disclaimer'

describe('PickGradeBadge', () => {
  it('tags a limit-up-locked pick without changing its grade', () => {
    render(
      <PickGradeBadge
        row={{ symbol: '2330.TWSE', score: 0.82, grade: 'buy', grade_reason: null, limit_up_locked: true }}
        topN={5}
      />,
    )

    expect(screen.getByText('買進')).toBeInTheDocument()
    expect(screen.getByText('漲停鎖死')).toHaveAttribute('title', '價格已在漲停價，買單難以成交')
  })

  it('shows no limit-up tag on other picks', () => {
    render(
      <PickGradeBadge
        row={{ symbol: '2330.TWSE', score: 0.82, grade: 'watch', grade_reason: 'outside_top_n', limit_up_locked: false }}
        topN={5}
      />,
    )

    expect(screen.getByText('觀察')).toBeInTheDocument()
    expect(screen.queryByText('漲停鎖死')).not.toBeInTheDocument()
  })

  it('names the scoring fields an unscored pick lacks', () => {
    render(
      <PickGradeBadge
        row={{
          symbol: '0050.TWSE',
          score: null,
          grade: 'watch',
          grade_reason: 'score_unavailable',
          missing_scoring_fields: ['turnover_rate', 'distance_from_low_60d'],
        }}
      />,
    )

    expect(screen.getByText('觀察・資料不足')).toHaveAttribute('title', '評分欄位缺值：換手率、距60日低點')
  })

  it('names each composite child that could not score the pick', () => {
    render(
      <PickGradeBadge
        row={{
          symbol: '0050.TWSE',
          score: null,
          grade: 'watch',
          grade_reason: 'score_unavailable',
          missing_scoring_fields: ['turnover_rate', 'vol_ratio_5d'],
          missing_scoring_children: [
            { strategy_id: 'a', name: '多頭排列', fields: ['turnover_rate'] },
            { strategy_id: 'b', name: '低波動', fields: ['turnover_rate', 'vol_ratio_5d'] },
          ],
        }}
      />,
    )

    expect(screen.getByText('觀察・資料不足')).toHaveAttribute(
      'title',
      '評分欄位缺值：多頭排列（換手率）；低波動（換手率、5日量比）',
    )
  })

  it('keeps the generic text when the missing fields are unknown', () => {
    render(<PickGradeBadge row={{ symbol: '0050.TWSE', score: null, grade: 'watch', grade_reason: 'score_unavailable' }} />)

    expect(screen.getByText('觀察・資料不足')).toHaveAttribute('title', '評分資料不足（分數 —）')
  })

  it('explains a bull-only strategy downgraded below the MA60', () => {
    render(
      <PickGradeBadge
        row={{
          symbol: '2330.TWSE', score: 0.82, grade: 'watch',
          grade_reason: 'market_below_ma60', grade_reasons: ['market_below_ma60'],
        }}
      />,
    )

    expect(screen.getByText('觀察・大盤')).toHaveAttribute('title', '大盤在 MA60 之下，此策略預設只在多頭進場')
  })

  it('lists both market reasons when MA20 and MA60 downgrade the same pick', () => {
    const marketState = {
      as_of: '2026-09-30', index_symbol: 't00.TWSE', close: 21000, ma: 21500, window: 20,
      below_ma: true, status: 'ok' as const, reason: null,
    }
    render(
      <PickGradeBadge
        row={{
          symbol: '2330.TWSE', score: 0.82, grade: 'watch',
          grade_reason: 'market_below_ma20', grade_reasons: ['market_below_ma20', 'market_below_ma60'],
        }}
        marketState={marketState}
      />,
    )

    expect(screen.getByText('觀察・大盤')).toHaveAttribute(
      'title',
      '加權指數 2026-09-30 收盤 21000.00 低於 20 日均線 21500.00（價格指數，不含股利）\n'
        + '大盤在 MA60 之下，此策略預設只在多頭進場',
    )
  })
})

describe('MarketFilterNote MA60', () => {
  const grading = { top_n: 5, market_filter: 'passed' as const }
  const regime = {
    as_of: '2026-09-30', index_symbol: 't00.TWSE', close: 22000, ma: 21000, window: 60,
    above_ma: true, status: 'ok' as const, reason: null,
  }

  it('shows the MA60 state beside the MA20 filter', () => {
    render(<MarketFilterNote grading={grading} marketRegime={regime} />)

    const note = screen.getByText(/加權指數 MA60/)
    expect(note).toHaveTextContent('加權指數 MA60：站上（回測大盤濾網依此判斷）')
    expect(note).toHaveAttribute('title', '加權指數 2026-09-30 收盤 22000.00，60 日均線 21000.00（價格指數，不含股利）；收盤高於均線才算站上')
    expect(note.closest('p')).toHaveTextContent('大盤：未跌破 20 日均線')
  })

  it('reads a close at the average as below it', () => {
    render(<MarketFilterNote grading={grading} marketRegime={{ ...regime, close: 21000, above_ma: false }} />)

    expect(screen.getByText(/加權指數 MA60/)).toHaveTextContent('加權指數 MA60：跌破（回測大盤濾網依此判斷）')
  })

  it('says why the MA60 state is unknown', () => {
    render(
      <MarketFilterNote
        grading={grading}
        marketRegime={{ ...regime, close: null, ma: null, above_ma: null, status: 'unavailable', reason: 'insufficient_history' }}
      />,
    )

    const note = screen.getByText(/加權指數 MA60/)
    expect(note).toHaveTextContent('加權指數 MA60：無法判定（回測大盤濾網依此判斷）')
    expect(note).toHaveAttribute('title', '交易日不足 60 天')
  })

  it('omits the MA60 state for responses without it', () => {
    render(<MarketFilterNote grading={grading} />)

    expect(screen.queryByText(/MA60/)).not.toBeInTheDocument()
  })
})

describe('MarketFilterNote compact', () => {
  const regime = {
    as_of: '2026-09-30', index_symbol: 't00.TWSE', close: 20000, ma: 21000, window: 60,
    above_ma: false, status: 'ok' as const, reason: null,
  }

  it('tones only the state words and moves the disclaimer into the info tooltip', () => {
    render(<MarketFilterNote compact grading={{ top_n: 5, market_filter: 'applied' }} marketRegime={regime} />)

    const states = screen.getAllByText('跌破')
    expect(states).toHaveLength(2)
    states.forEach(state => expect(state).toHaveClass('text-warning'))
    expect(screen.getByText(/買進降為觀察/)).not.toHaveClass('text-warning')
    expect(screen.queryByText(INVESTMENT_DISCLAIMER)).not.toBeInTheDocument()
    const help = screen.getByRole('img')
    expect(help.title).toContain(INVESTMENT_DISCLAIMER)
    expect(help.title).toContain('大盤：跌破 20 日均線，買進已降為觀察')
    expect(help.title).toContain('加權指數 MA60：跌破（回測大盤濾網依此判斷）')
  })

  it('notes the bull-only downgrade beside an MA60 break when such a strategy picked something', () => {
    render(<MarketFilterNote compact grading={{ top_n: 5, market_filter: 'passed' }} marketRegime={regime} bullOnlyPicked />)

    const ma60 = screen.getByText('跌破').parentElement!
    expect(ma60).toHaveTextContent('MA60 跌破，多頭限定策略的買進降為觀察')
    expect(screen.getByText('未跌破').parentElement).toHaveTextContent(/^大盤未跌破 MA20$/)
  })

  it('leaves the MA60 note short without bull-only picks or above the MA60', () => {
    const { unmount } = render(<MarketFilterNote compact grading={{ top_n: 5, market_filter: 'passed' }} marketRegime={regime} />)
    expect(screen.queryByText(/多頭限定策略/)).not.toBeInTheDocument()
    unmount()

    render(
      <MarketFilterNote
        compact
        grading={{ top_n: 5, market_filter: 'passed' }}
        marketRegime={{ ...regime, close: 22000, above_ma: true }}
        bullOnlyPicked
      />,
    )
    expect(screen.queryByText(/多頭限定策略/)).not.toBeInTheDocument()
  })

  it('keeps passing states neutral', () => {
    render(<MarketFilterNote compact grading={{ top_n: 5, market_filter: 'passed' }} marketRegime={{ ...regime, close: 22000, above_ma: true }} />)

    expect(screen.getByText('未跌破')).not.toHaveClass('text-warning')
    expect(screen.getByText('站上')).not.toHaveClass('text-warning')
  })
})
