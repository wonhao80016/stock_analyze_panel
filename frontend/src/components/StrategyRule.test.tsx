import { describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import type { StrategyDetail } from '@/lib/api'
import { StrategyRule, strategyRuleParts, strategyRuleText } from './StrategyRule'

function detail(overrides: Partial<StrategyDetail>): StrategyDetail {
  return {
    id: 'bullish_alignment',
    name: '均線多頭',
    description: 'MA5>MA10>MA20>MA60多頭排列 + 短期動量為正',
    tags: [],
    params: [],
    params_defaults: {},
    entry_signals: [],
    exit_signals: [],
    stop_loss: null,
    take_profit: null,
    trailing_stop: null,
    max_hold_days: null,
    ...overrides,
  } as StrategyDetail
}

describe('StrategyRule — strategy-specific entry signals', () => {
  it.each([
    ['bullish_alignment', 'signal_bullish_alignment_entry', '均線多頭排列'],
    ['pullback_ma20_bounce', 'signal_pullback_ma20_bounce_entry', '回踩MA20反彈'],
    ['pullback_to_support', 'signal_pullback_to_support_entry', '縮量回踩MA20'],
  ])('%s shows its own entry condition, not a MA5/MA20 golden cross', (id, signal, label) => {
    const d = detail({ id, entry_signals: [signal], exit_signals: ['signal_ma20_breakdown'] })

    expect(strategyRuleParts(d).entry).toEqual([label])
    expect(strategyRuleText(d)).toContain(`進場訊號：${label}`)
    expect(strategyRuleText(d)).not.toContain('MA5上穿MA20')

    render(<StrategyRule detail={d} />)
    expect(screen.getByText(content => content.includes(label))).toBeInTheDocument()
    expect(screen.queryByText(content => content.includes('MA5上穿MA20'))).toBeNull()
  })

  it('labels the shared strategy exit id instead of showing the raw id', () => {
    const d = detail({ id: 'pullback_resume', exit_signals: ['signal_ma20_break'] })
    expect(strategyRuleParts(d).exit).toEqual(['收盤低於MA20'])
  })
})

describe('StrategyRule — backtest regime default and not-recommended mark', () => {
  it('lists the regime filter with the other risk levels', () => {
    const d = detail({ stop_loss: -0.12, max_hold_days: 40, default_regime_filter: { states: ['bull'] } })

    expect(strategyRuleParts(d).risk).toEqual([
      '停損 -12.0%',
      '最多持有 40 天',
      '回測預設大盤濾網（加權指數站上 MA60 才進場）',
    ])
    render(<StrategyRule detail={d} />)
    expect(screen.getByText(content => content.includes('回測預設大盤濾網（加權指數站上 MA60 才進場）'))).toBeInTheDocument()
  })

  it('omits the regime filter when the strategy has none', () => {
    expect(strategyRuleParts(detail({ default_regime_filter: null })).risk).toEqual([])
  })

  it('warns about a not-recommended strategy in the panel and the tooltip', () => {
    const d = detail({ not_recommended: { reason: '訊號後報酬落後同期等權平均。' } })

    expect(strategyRuleText(d)).toContain('不建議使用：訊號後報酬落後同期等權平均。')
    render(<StrategyRule detail={d} />)
    expect(screen.getByRole('note')).toHaveTextContent('不建議使用：訊號後報酬落後同期等權平均。')
  })

  it('shows no warning for a recommended strategy', () => {
    render(<StrategyRule detail={detail({ not_recommended: null })} />)
    expect(screen.queryByRole('note')).toBeNull()
  })
})

describe('StrategyRule — ATR stop', () => {
  it('shows an ATR-only stop as locked at entry', () => {
    const d = detail({ stop_loss_atr_mult: 3 })
    expect(strategyRuleParts(d).risk).toEqual(['停損 3×ATR(14)（進場鎖定）'])
  })

  it('lists the pct and ATR stops together as the tighter of both', () => {
    const d = detail({ stop_loss: -0.12, stop_loss_atr_mult: 2.5 })
    expect(strategyRuleParts(d).risk).toEqual(['停損 -12.0% 或 2.5×ATR(14)（進場鎖定），取較緊者'])
    expect(strategyRuleText(d)).toContain('風控：停損 -12.0% 或 2.5×ATR(14)（進場鎖定），取較緊者')
  })

  it('keeps the pct stop alone when no ATR multiple is set', () => {
    expect(strategyRuleParts(detail({ stop_loss: -0.12, stop_loss_atr_mult: null })).risk).toEqual(['停損 -12.0%'])
  })
})
