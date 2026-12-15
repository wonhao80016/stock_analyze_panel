import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { motion } from 'framer-motion'
import { Edit2, Power, Trash2 } from 'lucide-react'

import { api, type MonitorRule } from '@/lib/api'
import { QK } from '@/lib/queryKeys'
import { cn } from '@/lib/cn'
import { cnSignal } from '@/lib/signals'
import { symbolCode } from '@/components/stock-table/primitives'

const RULE_TYPE_LABELS: Record<string, string> = {
  strategy: '策略',
  signal: '訊號',
  price: '價格',
  market: '大盤',
  sector: '板塊',
}

const SCOPE_LABELS: Record<string, string> = {
  symbols: '指定標的',
  all: '全市場',
  sector: '板塊',
  watchlist_group: '自選分組',
}

// change_pct / distance_to_* 一律以小數制儲存(0.01 = 1%), 摘要顯示時換算回百分比,
// 否則使用者看到的會是 0.01 這種難以判讀的原始值。
const PERCENT_DECIMAL_FIELDS = new Set(['change_pct', 'distance_to_upper_limit', 'distance_to_lower_limit'])

function formatConditionValue(field: string, value: number | null | undefined): string {
  if (value == null) return ''
  if (PERCENT_DECIMAL_FIELDS.has(field)) {
    const pct = value * 100
    return `${Number(pct.toFixed(2))}%`
  }
  if (field === 'volume') {
    return value >= 1000 ? `${(value / 1000).toLocaleString()}張` : `${value.toLocaleString()}股`
  }
  return String(value)
}

export function conditionSummary(rule: { conditions?: MonitorRule['conditions']; logic?: MonitorRule['logic'] }): string {
  const parts = (rule.conditions || []).map(c => {
    const field = cnSignal(c.field)
    if (c.op === 'truth') return field
    return `${field} ${c.op} ${formatConditionValue(c.field, c.value)}`.trim()
  })
  if (!parts.length) return '無條件'
  return parts.join(rule.logic === 'or' ? ' 或 ' : ' 且 ')
}

interface GenericRulesListProps {
  onEdit: (rule: MonitorRule) => void
  onCreate?: () => void
}

export function GenericRulesList({ onEdit, onCreate }: GenericRulesListProps) {
  const qc = useQueryClient()
  const rulesQuery = useQuery({ queryKey: QK.monitorRules, queryFn: api.monitorRulesList })

  const toggleMut = useMutation({
    mutationFn: (rule: MonitorRule) => api.monitorRuleSetEnabled(rule.id, !rule.enabled),
    onSuccess: () => qc.invalidateQueries({ queryKey: QK.monitorRules }),
  })

  const deleteMut = useMutation({
    mutationFn: (id: string) => api.monitorRuleDelete(id),
    onSuccess: () => qc.invalidateQueries({ queryKey: QK.monitorRules }),
  })

  const rules = rulesQuery.data?.rules ?? []

  if (rulesQuery.isLoading) {
    return <div className="text-xs text-muted">載入中…</div>
  }

  if (!rules.length) {
    return (
      <div className="flex items-center gap-2 text-xs text-muted">
        <span title="也可從個股預覽視窗的「加監控」建立">尚無監控規則</span>
        {onCreate && (
          <button type="button" onClick={onCreate} className="text-accent hover:underline">
            新增規則
          </button>
        )}
      </div>
    )
  }

  return (
    <div>
      {toggleMut.error && (
        <div className="mb-2 rounded border border-danger/30 bg-danger/5 px-2 py-1 text-2xs text-danger">
          {String((toggleMut.error as Error).message ?? toggleMut.error)}
        </div>
      )}
      <div className="divide-y divide-border">
        {rules.map(r => (
          <motion.div
            key={r.id}
            initial={{ opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            className={cn(
              'group relative flex flex-col py-2.5 text-xs first:pt-0 last:pb-0',
              !r.enabled && 'opacity-60',
            )}
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-2">
                <span className="truncate font-medium text-foreground">{r.name || r.id}</span>
                <span className="shrink-0 text-3xs text-muted">
                  {RULE_TYPE_LABELS[r.type] || r.type}
                </span>
              </div>
              <div className="flex shrink-0 items-center gap-1">
                <button
                  onClick={() => toggleMut.mutate(r)}
                  title={r.enabled ? '點擊停用' : '點擊啟用'}
                  className={cn(
                    'relative rounded p-1 transition-colors hover:bg-elevated',
                    r.enabled ? 'text-foreground' : 'text-muted',
                  )}
                >
                  <Power className="h-3 w-3" />
                  {r.enabled && <span className="absolute -right-0.5 -top-0.5 h-1.5 w-1.5 rounded-full bg-accent" />}
                </button>
                <button
                  onClick={() => onEdit(r)}
                  title="編輯規則"
                  className="rounded p-1 text-muted transition-colors hover:bg-elevated hover:text-accent"
                >
                  <Edit2 className="h-3 w-3" />
                </button>
                <button
                  onClick={() => deleteMut.mutate(r.id)}
                  title="刪除規則"
                  className="rounded p-1 text-muted transition-colors hover:bg-elevated hover:text-danger"
                >
                  <Trash2 className="h-3 w-3" />
                </button>
              </div>
            </div>

            <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-2xs">
              <span className="text-secondary">
                {SCOPE_LABELS[r.scope] || r.scope}
              </span>
              {r.scope === 'symbols' && r.symbols?.length > 0 && (
                <span title={r.symbols.join(', ')} className="font-mono tabular-nums text-secondary">{r.symbols.slice(0, 4).map(symbolCode).join(', ')}{r.symbols.length > 4 ? ` +${r.symbols.length - 4}` : ''}</span>
              )}
              <span className="text-muted">{conditionSummary(r)}</span>
              {r.cooldown_seconds > 0 && (
                <span className="text-3xs text-muted">
                  冷卻 {r.cooldown_seconds}s
                </span>
              )}
              {r.trigger_mode === 'level' && (
                <span className="text-3xs text-muted">
                  持續觸發
                </span>
              )}
              {r.conditions?.some(c => c.rearm_value != null) && (
                <span className="text-3xs text-muted">
                  含遲滯重置
                </span>
              )}
            </div>
            {r.runtime_warning && (
              <div className="mt-1.5 rounded border border-warning/30 bg-warning/10 px-2 py-1 text-2xs text-warning">
                {r.runtime_warning}
              </div>
            )}
          </motion.div>
        ))}
      </div>
    </div>
  )
}
