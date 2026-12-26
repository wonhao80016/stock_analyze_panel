import { describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import { BOARD_LOT_VOLUME_NOTE, type KlineRow } from '@/lib/api'
import type { ColumnConfig } from '@/lib/list-columns'
import { StockInfoBar } from './StockInfoBar'
import { changeBase, rawChangeBase } from './EChartsCandlestick'
import { toOHLC } from './StockDailyKChart'

vi.mock('@/components/ListColumnCustomizer', () => ({ ListColumnCustomizer: () => null }))

const VOLUME_FIELD: ColumnConfig = {
  id: 'builtin:volume',
  source: { type: 'builtin', key: 'volume' },
  label: '成交量',
  visible: true,
}

it('keeps a missing official base unknown in the chart and info bar after a halt', () => {
  const rows: KlineRow[] = [
    { date: '2026-09-04', open: 100, high: 100, low: 100, close: 100 },
    { date: '2026-09-08', open: 102, high: 106, low: 101, close: 105, ref_base_missing: true, prev_close: null, change_pct: null },
  ]
  const bars = toOHLC(rows)
  expect(changeBase(bars, 1)).toBeNull()
  expect(rawChangeBase(bars, 1)).toBeNull()
  const fields: ColumnConfig[] = [
    { id: 'builtin:amplitude', source: { type: 'builtin', key: 'amplitude' }, label: 'Amplitude', visible: true },
  ]
  const view = (data: KlineRow[]) => (
    <StockInfoBar symbol="2330.TWSE" rows={data} fields={fields} onFieldsChange={() => {}} />
  )
  const { rerender } = render(view(rows))
  expect(screen.getAllByText('—')).toHaveLength(2)
  expect(screen.queryByText(/Amplitude/)).not.toBeInTheDocument()
  const legacy = [rows[0], { ...rows[1], ref_base_missing: undefined }]
  rerender(view(legacy))
  expect(screen.getByText('+5.00%')).toBeInTheDocument()
  expect(changeBase(toOHLC(legacy), 1)).toBe(100)
})

function renderBar(boardLot: boolean) {
  const rows: KlineRow[] = [
    { date: '2026-10-07', open: 50, high: 50, low: 50, close: 50, volume: 100_000 },
    { date: '2026-10-08', open: 50, high: 51, low: 49, close: 50.5, volume: 625_000, ...(boardLot ? { board_lot_volume: true } : {}) },
  ]
  return render(<StockInfoBar symbol="2330.TWSE" rows={rows} fields={[VOLUME_FIELD]} onFieldsChange={() => {}} />)
}

describe('StockInfoBar volume convention', () => {
  it('labels an intraday candle volume as board lots only', () => {
    renderBar(true)
    expect(screen.getByText(new RegExp(BOARD_LOT_VOLUME_NOTE.replace(/[()（）]/g, '.')))).toBeInTheDocument()
  })

  it('leaves a published daily volume unlabelled', () => {
    renderBar(false)
    expect(screen.queryByText(new RegExp(BOARD_LOT_VOLUME_NOTE.replace(/[()（）]/g, '.')))).not.toBeInTheDocument()
  })
})
