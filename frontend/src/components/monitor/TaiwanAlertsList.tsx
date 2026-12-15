import { useMutation, useQueryClient } from '@tanstack/react-query'
import { motion } from 'framer-motion'
import { AlertTriangle, Bell, Flame, X, type LucideIcon } from 'lucide-react'
import { api, type AlertEvent } from '@/lib/api'
import { QK } from '@/lib/queryKeys'
import { useStockPreview } from '@/components/StockPreviewProvider'
import { MarketMark, symbolCode } from '@/components/stock-table/primitives'

import { cn } from '@/lib/cn'
import { fmtPct } from '@/lib/format'

interface TaiwanAlertsListProps {
  alerts: AlertEvent[]
}

const SEVERITY_CONFIG: Record<string, { bar: string; icon: LucideIcon; iconCls: string; label: string }> = {
  info: { bar: 'bg-accent/40', icon: Bell, iconCls: 'text-muted', label: '一般' },
  warn: { bar: 'bg-warning', icon: AlertTriangle, iconCls: 'text-warning', label: '提醒' },
  critical: { bar: 'bg-danger', icon: Flame, iconCls: 'text-danger', label: '緊急' },
}

const TAIPEI_ALERT_TIME = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Taipei',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
})

/** MM/DD HH:mm:ss in Asia/Taipei; the list spans seven days, so the date is always shown. */
function formatAlertTime(ts: number | string | undefined): string {
  if (!ts) return '--'
  const d = new Date(ts)
  if (isNaN(d.getTime())) return String(ts)
  const p = Object.fromEntries(TAIPEI_ALERT_TIME.formatToParts(d).map(part => [part.type, part.value]))
  return `${p.month}/${p.day} ${p.hour}:${p.minute}:${p.second}`
}

export function TaiwanAlertsList({ alerts }: TaiwanAlertsListProps) {
  const qc = useQueryClient()
  const { openPreview } = useStockPreview()
  const deleteMut = useMutation({
    mutationFn: (id: string) => api.alertDelete(id),
    onSuccess: () => qc.invalidateQueries({ queryKey: QK.alertsAll }),
  })

  if (!alerts || alerts.length === 0) {
    return <p className="text-xs text-muted">尚無觸發記錄，規則符合條件時會列在這裡</p>
  }

  return (
    <div className="divide-y divide-border">
      {alerts.map((alert, idx) => {
        const recordId = typeof alert.id === 'string' && alert.id ? alert.id : undefined
        const key = recordId ?? `${alert.rule_id || 'rule'}_${alert.ts ?? ''}_${idx}`
        const sev = (alert.severity || 'warn').toLowerCase()
        const sevCfg = SEVERITY_CONFIG[sev] || SEVERITY_CONFIG.warn
        const SevIcon = sevCfg.icon

        return (
          <motion.div
            key={key}
            initial={{ opacity: 0, y: -6 }}
            animate={{ opacity: 1, y: 0 }}
            className="group relative flex gap-2.5 py-2.5 text-xs first:pt-0 last:pb-0"
          >
            <div aria-hidden="true" className={cn('w-0.5 shrink-0 rounded-full', sevCfg.bar)} />

            <div className="flex min-w-0 flex-1 flex-col gap-1">
              <div className="flex flex-wrap items-center justify-between gap-1.5">
                <div className="flex min-w-0 items-center gap-2">
                  <span className="font-mono text-2xs tabular-nums text-muted" title="台灣時間 (Asia/Taipei)">
                    {formatAlertTime(alert.ts)}
                  </span>
                  {alert.symbol && (
                    <button
                      type="button"
                      onClick={() => openPreview(alert.symbol!, alert.name ?? undefined)}
                      aria-label={alert.name ? `${alert.symbol} ${alert.name}` : alert.symbol}
                      title={alert.symbol}
                      className="flex min-w-0 items-center gap-1 hover:text-accent"
                    >
                      <span className="font-mono tabular-nums text-foreground">{symbolCode(alert.symbol)}</span>
                      {alert.name && <span className="truncate text-secondary">{alert.name}</span>}
                    </button>
                  )}
                  {alert.symbol && <MarketMark symbol={alert.symbol} />}
                </div>

                <div className="flex items-center gap-2 text-3xs">
                  <span className={cn('inline-flex items-center gap-1', sevCfg.iconCls)}>
                    <SevIcon className="h-3 w-3" />
                    {sevCfg.label}
                  </span>
                  {alert.source && <span className="text-muted">{alert.source}</span>}
                  {recordId && (
                    <button
                      onClick={() => deleteMut.mutate(recordId)}
                      disabled={deleteMut.isPending}
                      title="刪除這筆記錄"
                      className="inline-flex h-5 w-5 items-center justify-center rounded text-muted opacity-0 transition-[color,opacity] hover:text-danger focus-visible:opacity-100 group-hover:opacity-100 disabled:cursor-not-allowed"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  )}
                </div>
              </div>

              <div className="leading-relaxed text-foreground">{alert.message}</div>

              {(alert.price != null || alert.change_pct != null) && (
                <div className="flex flex-wrap items-center gap-3 font-mono text-2xs tabular-nums text-muted">
                  {alert.price != null && (
                    <span>價格 <span className="text-foreground">{alert.price.toFixed(2)}</span></span>
                  )}
                  {alert.change_pct != null && (
                    <span className={alert.change_pct > 0 ? 'text-bull' : alert.change_pct < 0 ? 'text-bear' : 'text-secondary'}>
                      {fmtPct(alert.change_pct)}
                    </span>
                  )}
                </div>
              )}
            </div>
          </motion.div>
        )
      })}
    </div>
  )
}
