import { useState, useEffect } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Plus, Loader2, Trash2 } from 'lucide-react'
import { api, type MonitorRule, type TaiwanRealtimeQuote } from '@/lib/api'
import { QK } from '@/lib/queryKeys'
import { markSeen, leaveMonitorPage } from '@/lib/monitorBadge'
import { TaiwanIndexBar } from '@/components/monitor/TaiwanIndexBar'
import { TaiwanQuotePanel } from '@/components/monitor/TaiwanQuotePanel'
import { TaiwanAlertsList } from '@/components/monitor/TaiwanAlertsList'
import { GenericRulesList } from '@/components/monitor/GenericRulesList'
import { RuleEditor } from '@/components/monitor/RuleEditor'
import { Modal } from '@/components/Modal'
import { Button } from '@/components/Button'
import { Card } from '@/components/Card'
import { PageHeader } from '@/components/PageHeader'

const MONITOR_ALERTS_PARAMS = { days: 7, limit: 500 }

// Zero flex-basis: a long list scrolls inside the card instead of stretching the row.
const LIST_BODY = 'min-h-[320px] flex-[1_1_0px] overflow-auto'

export function Monitor() {
  const qc = useQueryClient()
  const [editorOpen, setEditorOpen] = useState(false)
  const [editingRule, setEditingRule] = useState<MonitorRule | null>(null)
  const [rulePreset, setRulePreset] = useState<Partial<MonitorRule> | undefined>(undefined)

  const rulesQuery = useQuery({
    queryKey: QK.monitorRules,
    queryFn: () => api.monitorRulesList(),
  })
  const ruleCount = rulesQuery.data?.rules?.length ?? 0

  const openNewRule = (preset?: Partial<MonitorRule>) => {
    setEditingRule(null)
    setRulePreset(preset)
    setEditorOpen(true)
  }
  const openEditRule = (rule: MonitorRule) => {
    setEditingRule(rule)
    setRulePreset(undefined)
    setEditorOpen(true)
  }
  const closeEditor = () => {
    setEditorOpen(false)
    setEditingRule(null)
    setRulePreset(undefined)
  }

  // 台股觸發記錄 (與 strategy_alert SSE 共用同一份 alertsQuery/api.alertsList,
  // 只是 Monitor 頁面級的兜底輪詢 — 未讀徽標/即時刷新走既有 monitorBadge/SSE)
  const alertsQuery = useQuery({
    queryKey: QK.alerts(MONITOR_ALERTS_PARAMS),
    queryFn: () => api.alertsList(MONITOR_ALERTS_PARAMS),
    refetchInterval: 10000,
  })
  const total = alertsQuery.data?.total ?? null

  // Clearing only removes the stored alert history; rule cooldown and dedup state
  // live in the engine's memory and are intentionally left untouched.
  const clearAlertsMut = useMutation({
    mutationFn: () => api.alertsClear(),
    onSuccess: () => qc.invalidateQueries({ queryKey: QK.alertsAll }),
  })

  // Entering clears the unread badge; after leaving, new alerts count as unread again.
  useEffect(() => {
    markSeen()
    return () => leaveMonitorPage()
  }, [])

  const clearAlertsDisabled = total === 0 || alertsQuery.isPending || clearAlertsMut.isPending

  return (
    <div className="flex flex-col h-full">
      <PageHeader title="監控中心" />

      <div className="flex-1 min-h-0 overflow-auto px-6 py-4">
        <div className="flex min-h-full flex-col gap-4">
          <TaiwanIndexBar />

          <TaiwanQuotePanel
            className="flex-1"
            onAddRuleForSymbol={(q: TaiwanRealtimeQuote) => openNewRule({
              name: `${q.name} 監控`,
              type: 'price',
              scope: 'symbols',
              symbols: [q.symbol],
            })}
          >
            <div className="grid flex-1 gap-4 xl:grid-cols-2">
              <Card
                className="flex flex-col"
                title="觸發記錄"
                description={total == null ? undefined : <span className="tabular-nums">{total} 筆</span>}
                actions={
                  <Button
                    variant="ghost"
                    size="xs"
                    onClick={() => {
                      const scope = total == null ? '全部' : `全部 ${total} 筆`
                      if (window.confirm(`確定清空${scope}觸發記錄?\n\n此操作無法復原。規則本身與冷卻狀態不受影響。`)) {
                        clearAlertsMut.mutate()
                      }
                    }}
                    disabled={clearAlertsDisabled}
                    title={total === 0 ? '目前沒有觸發記錄' : '清空全部觸發記錄'}
                    className="hover:text-danger"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    清空
                  </Button>
                }
                bodyClassName={LIST_BODY}
              >
                {alertsQuery.isError && (
                  <div role="alert" className="mb-2 flex items-center justify-between gap-2 rounded border border-danger/30 bg-danger/10 px-3 py-2 text-xs text-danger">
                    <span>{alertsQuery.data ? '觸發記錄讀取失敗，以下為上次讀到的內容' : '觸發記錄讀取失敗，目前無法確認是否有新的觸發'}</span>
                    <Button variant="secondary" size="xs" onClick={() => alertsQuery.refetch()}>
                      重試
                    </Button>
                  </div>
                )}
                {alertsQuery.data ? (
                  <TaiwanAlertsList alerts={alertsQuery.data.alerts ?? []} />
                ) : alertsQuery.isPending && (
                  <div className="flex items-center gap-2 text-xs text-muted">
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    正在讀取觸發記錄…
                  </div>
                )}
              </Card>

              <Card
                className="flex flex-col"
                title="監控規則"
                description={<span className="tabular-nums">{ruleCount} 條</span>}
                actions={
                  <Button variant="ghost" size="xs" onClick={() => openNewRule()} title="新建監控規則">
                    <Plus className="h-3.5 w-3.5" />
                    新增
                  </Button>
                }
                bodyClassName={LIST_BODY}
              >
                <GenericRulesList onEdit={openEditRule} onCreate={() => openNewRule()} />
              </Card>
            </div>
          </TaiwanQuotePanel>
        </div>
      </div>

      {editorOpen && (
        <Modal
          onClose={closeEditor}
          ariaLabel={editingRule ? '編輯監控規則' : '新建監控規則'}
          panelClassName="w-[92vw] max-w-2xl max-h-[90vh] overflow-y-auto"
        >
          <RuleEditor
            rule={editingRule}
            preset={rulePreset}
            onClose={closeEditor}
            onSaved={closeEditor}
          />
        </Modal>
      )}
    </div>
  )
}
