import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, within } from '@testing-library/react'
import type { ScreenerCached } from '@/lib/api'
import { tallyConsensus } from '@/lib/strategyConsensus'
import { ConsensusMatrix } from './ConsensusMatrix'

const stock = (symbol: string, name: string, extra: Record<string, unknown> = {}) =>
  ({ symbol, name, close: 100, change_pct: 0.01, grade: 'watch', score: 1, ...extra })

const filler = (n: number) => Array.from({ length: n }, (_, i) => stock(`${9000 + i}.TWSE`, `填充${i}`))

const NAMES = new Map([
  ['a', '布林突破'],
  ['b', 'MA 金叉'],
  ['c', '趨勢突破'],
  ['weak', '弱勢策略'],
])

function results(): ScreenerCached['results'] {
  const tsmc = stock('2330.TWSE', '台積電', { grade: 'buy', score: 12.345 })
  const hon = stock('2317.TWSE', '鴻海', { change_pct: -0.02 })
  const otc = stock('6488.TPEX', '環球晶')
  return {
    a: { total: 2, as_of: '2026-09-22', rows: [tsmc, hon] },
    b: { total: 9, as_of: '2026-09-22', rows: [...filler(6), hon, tsmc, otc] },
    c: { total: 1, as_of: '2026-09-22', rows: [otc] },
    weak: { total: 1, as_of: '2026-09-22', rows: [tsmc] },
  } as unknown as ScreenerCached['results']
}

function renderMatrix({ includeWeak = false, onPreview = vi.fn() } = {}) {
  const data = results()
  const picks = tallyConsensus(data, includeWeak ? new Set() : new Set(['weak']))
    .filter(p => p.strategyIds.length >= 2)
  render(
    <ConsensusMatrix
      picks={picks}
      results={data}
      nameById={NAMES}
      notRecommended={new Set(['weak'])}
      topN={5}
      onPreview={onPreview}
    />,
  )
  return { onPreview, picks }
}

const columnHeaders = () =>
  screen.getAllByRole('columnheader').map(th => th.getAttribute('title') ?? th.textContent)

const rowOf = (name: string) => screen.getByRole('button', { name: `查看 ${name} 走勢` }).closest('tr')!

describe('ConsensusMatrix', () => {
  it('lists the given stocks in the given order, one row each', () => {
    const { picks } = renderMatrix()
    const rowHeaders = screen.getAllByRole('rowheader').map(th => within(th).getByRole('button').getAttribute('aria-label'))
    expect(rowHeaders).toEqual(picks.map(p => `查看 ${p.row.name} 走勢`))
  })

  it('orders strategy columns by picks among the rows, then by name', () => {
    renderMatrix()
    expect(columnHeaders()).toEqual(['個股', '票數', 'MA 金叉', '布林突破', '趨勢突破'])
  })

  it('shows each strategy rank and leaves unpicked cells empty', () => {
    renderMatrix()
    const tsmc = rowOf('台積電')
    expect(within(tsmc).getByRole('cell', { name: '布林突破：第 1 名，買進，分數 12.35' })).toHaveTextContent('1')
    expect(within(tsmc).getByRole('cell', { name: 'MA 金叉：第 8 名，買進，分數 12.35' })).toHaveTextContent('8')
    const empty = within(tsmc).getByText('趨勢突破未選中').closest('td')!
    expect(empty).not.toHaveAttribute('tabindex')
    expect(empty.querySelector('[aria-hidden="true"]')).toBeNull()
  })

  it('shades the top five in amber and later ranks in neutral grey', () => {
    renderMatrix()
    const top = within(rowOf('台積電')).getByRole('cell', { name: /^布林突破：第 1 名/ })
    const rest = within(rowOf('台積電')).getByRole('cell', { name: /^MA 金叉：第 8 名/ })
    const second = within(rowOf('鴻海')).getByRole('cell', { name: /^布林突破：第 2 名/ })
    expect(top.firstElementChild).toHaveClass('bg-accent')
    expect(second.firstElementChild?.className).toMatch(/bg-accent\/\d+/)
    expect(rest.firstElementChild).toHaveClass('bg-border/70')
    expect(rest.firstElementChild?.className).not.toMatch(/bg-accent/)
  })

  function renderRanks(topN: number) {
    const data = {
      a: { total: 9, as_of: '2026-09-22', rows: filler(9) },
      b: { total: 9, as_of: '2026-09-22', rows: filler(9) },
    } as unknown as ScreenerCached['results']
    render(
      <ConsensusMatrix
        picks={tallyConsensus(data)}
        results={data}
        nameById={NAMES}
        notRecommended={new Set()}
        topN={topN}
        onPreview={vi.fn()}
      />,
    )
    return (rank: number) =>
      within(rowOf(`填充${rank - 1}`)).getByRole('cell', { name: new RegExp(`^布林突破：第 ${rank} 名`) }).firstElementChild!
  }

  it('switches from amber to neutral grey exactly after the top five', () => {
    const badge = renderRanks(5)
    expect(badge(5)).toHaveClass('bg-accent/20')
    expect(badge(6)).toHaveClass('bg-border/70')
    expect(badge(6).className).not.toMatch(/bg-accent/)
  })

  it('holds ranks past the fifth at the lightest amber when top_n is larger, then turns grey', () => {
    const badge = renderRanks(8)
    expect(badge(1)).toHaveClass('bg-accent')
    expect(badge(5)).toHaveClass('bg-accent/20')
    expect(badge(6)).toHaveClass('bg-accent/20')
    expect(badge(8)).toHaveClass('bg-accent/20')
    expect(badge(9)).toHaveClass('bg-border/70')
    expect(screen.getByText(/前 8 名/)).toBeInTheDocument()
  })

  it('shows strategy, rank, grade and score on hover and on focus', () => {
    renderMatrix()
    const cell = within(rowOf('鴻海')).getByRole('cell', { name: /^MA 金叉：第 7 名/ })
    fireEvent.mouseEnter(cell)
    expect(screen.getByText('第 7 名，觀察，分數 1')).toBeInTheDocument()
    fireEvent.mouseLeave(cell)
    expect(screen.queryByText('第 7 名，觀察，分數 1')).not.toBeInTheDocument()
    fireEvent.focus(cell)
    expect(screen.getByText('第 7 名，觀察，分數 1')).toBeInTheDocument()
    expect(cell).toHaveAttribute('tabindex', '0')
  })

  it('hides not-recommended columns and counts a single vote total by default', () => {
    renderMatrix()
    expect(columnHeaders()).not.toContain('弱勢策略')
    expect(within(rowOf('台積電')).getByRole('cell', { name: '2 票' })).toHaveTextContent(/^2$/)
    expect(screen.queryByText(/箭頭後是扣除不建議策略後的票數/)).not.toBeInTheDocument()
  })

  it('marks a not-recommended column and shows the vote total with and without it', () => {
    renderMatrix({ includeWeak: true })
    const header = screen.getAllByRole('columnheader').find(th => th.getAttribute('title') === '弱勢策略')!
    expect(within(header).getByText('不建議')).toBeInTheDocument()
    const tsmc = rowOf('台積電')
    const votes = within(tsmc).getByRole('cell', { name: '全部 3 票，扣除不建議後 2 票' })
    expect(votes).toHaveTextContent('3 → 2')
    expect(within(tsmc).getByRole('cell', { name: /^弱勢策略（不建議）：第 1 名/ })).toBeInTheDocument()
    expect(within(rowOf('鴻海')).getByRole('cell', { name: '2 票' })).toBeInTheDocument()
    expect(screen.getByText('不建議策略；箭頭後是扣除不建議策略後的票數')).toBeInTheDocument()
    expect(screen.queryByText(/不計票/)).not.toBeInTheDocument()
  })

  it('pins only the stock column, with the vote column right after it and scrolling under it', () => {
    renderMatrix({ includeWeak: true })
    const table = screen.getByRole('table')
    const pinned = (el: Element) => el.classList.contains('sticky') && el.classList.contains('left-0')
    const [corner, voteHeader] = screen.getAllByRole('columnheader')
    expect(corner).toHaveTextContent('個股')
    expect(pinned(corner)).toBe(true)
    expect(corner).toHaveClass('z-20', 'bg-surface')
    expect(voteHeader).toHaveTextContent('票數')
    expect(pinned(voteHeader)).toBe(false)
    expect(voteHeader).toHaveClass('z-10')

    for (const tr of within(table).getAllByRole('row').slice(1)) {
      const [first, second] = [...tr.children]
      expect(first).toHaveAttribute('scope', 'row')
      expect(pinned(first)).toBe(true)
      expect(first).toHaveClass('z-10', 'bg-surface')
      expect(second.getAttribute('aria-label')).toMatch(/票/)
    }
    expect([...table.querySelectorAll('.left-0')].every(el => el.matches('th:first-child'))).toBe(true)
  })

  it('keeps the pinned column narrow below sm, with price and change inside it', () => {
    renderMatrix()
    const header = screen.getByRole('button', { name: '查看 台積電 走勢' })
    expect(header).toHaveClass('w-24', 'sm:w-44')
    const scroller = screen.getByRole('table').parentElement!
    expect(scroller).toHaveClass('scroll-pl-24', 'sm:scroll-pl-44')
    expect(header).toHaveTextContent('100.00')
    expect(header).toHaveTextContent('+1.00%')
  })

  it('shows the market code and mark and opens the stock from the row header', () => {
    const { onPreview } = renderMatrix()
    const header = screen.getByRole('button', { name: '查看 環球晶 走勢' })
    expect(within(header).getByText('6488')).toBeInTheDocument()
    expect(within(header).getByTitle('上櫃')).toBeInTheDocument()
    expect(within(screen.getByRole('button', { name: '查看 鴻海 走勢' })).getByText('-2.00%')).toHaveClass('text-bear')
    fireEvent.click(header)
    expect(onPreview).toHaveBeenCalledWith({ symbol: '6488.TPEX', name: '環球晶' })
  })
})
