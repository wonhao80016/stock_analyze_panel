import type { TaiwanScreenerTranslation } from '@/lib/api'

type NumericUnit = { toUi: (backend: number) => number; toBackend: (ui: number) => number }

const SAME_UNIT: NumericUnit = { toUi: v => v, toBackend: v => v }
// UI percent, backend decimal (5 -> 0.05).
const PERCENT_UNIT: NumericUnit = { toUi: v => v * 100, toBackend: v => v / 100.0 }
// UI lots of 1,000 shares, backend shares.
const LOTS_UNIT: NumericUnit = { toUi: v => v / 1000, toBackend: v => v * 1000.0 }
// UI millions of TWD, backend TWD.
const MILLION_UNIT: NumericUnit = { toUi: v => v / 1_000_000, toBackend: v => v * 1_000_000.0 }

export const EMPTY_NUMERIC_INPUTS = {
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
export type NumericInputs = typeof EMPTY_NUMERIC_INPUTS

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

export const NUMERIC_FIELDS: ReadonlyArray<readonly [keyof NumericInputs, NumericRequestField, NumericUnit]> = [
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

export const BASIC_NUMERIC_KEYS: ReadonlyArray<keyof NumericInputs> = [
  'priceMin', 'priceMax', 'changePctMin', 'changePctMax',
  'volumeMinLots', 'volumeMaxLots', 'amountMinMln', 'amountMaxMln',
]

export function numericRequestFields(inputs: NumericInputs): Record<NumericRequestField, number | null> {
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

export function unappliedTranslationFields(request: TaiwanScreenerTranslation['request']): string[] {
  if (!request) return []
  return Object.entries(request)
    .filter(([field, value]) => value !== null && value !== undefined && !APPLIED_TRANSLATION_FIELDS.has(field))
    .map(([field]) => field)
}

export const NUMERIC_INPUT_DEBOUNCE_MS = 300

// Bounds of backend/app/taiwan/screener.py TaiwanScreenerRequest in UI units; outside them the API answers 422.
export const NUMERIC_INPUT_LIMITS: Partial<Record<keyof NumericInputs, { min?: number; max?: number }>> = {
  priceMin: { min: 0 }, priceMax: { min: 0 },
  changePctMin: { min: -100, max: 100 }, changePctMax: { min: -100, max: 100 },
  volumeMinLots: { min: 0 }, volumeMaxLots: { min: 0 },
  amountMinMln: { min: 0 }, amountMaxMln: { min: 0 },
  rsiMin: { min: 0, max: 100 }, rsiMax: { min: 0, max: 100 },
  volRatioMin: { min: 0 }, volRatioMax: { min: 0 },
  shortBalanceMinLots: { min: 0 }, shortBalanceMaxLots: { min: 0 },
  shortMarginRatioMin: { min: 0 }, shortMarginRatioMax: { min: 0 },
}

export function invalidInput(key: keyof NumericInputs, value: string): boolean {
  if (!value) return false
  const n = parseFloat(value)
  if (!Number.isFinite(n)) return true
  const limit = NUMERIC_INPUT_LIMITS[key]
  return (limit?.min !== undefined && n < limit.min) || (limit?.max !== undefined && n > limit.max)
}

export function limitText(key: keyof NumericInputs): string {
  const limit = NUMERIC_INPUT_LIMITS[key]
  if (limit?.min !== undefined && limit.max !== undefined) return `需介於 ${limit.min} 至 ${limit.max}`
  if (limit?.min !== undefined) return `需 ≥ ${limit.min}`
  return '需為數字'
}

export function sameInputs(a: NumericInputs, b: NumericInputs): boolean {
  return (Object.keys(a) as (keyof NumericInputs)[]).every(key => a[key] === b[key])
}
