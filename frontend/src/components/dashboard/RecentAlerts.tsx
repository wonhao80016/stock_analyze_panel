import { Link, useNavigate } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { api, type AlertEvent } from '@/lib/api'
import { QK } from '@/lib/queryKeys'
import { fmtPct, fmtPrice, priceColorClass } from '@/lib/format'
import { cn } from '@/lib/cn'
import { cnSignal } from '@/lib/signals'
import { strategyEventMeta, strategyName } from '@/lib/strategyMonitorEvents'
import { Card } from '@/components/Card'
import { MarketMark, symbolCode } from '@/components/stock-table/primitives'
import { StatusLine, cardActionLink } from './StatusLine'

export const DASHBOARD_ALERTS_PARAMS = { days: 7, limit: 10 }

const SOURCE_LABEL: Record<string, string> = {
  strategy: '策略', signal: '訊號', price: '價格', market: '異動', sector: '板塊',
}

const SEVERITY_BAR: Record<string, string> = {
  info: 'bg-border', warn: 'bg-warning', critical: 'bg-danger',
}

function fmtTs(ts: number | undefined) {
  if (!ts) return ''
  return new Date(ts).toLocaleString('zh-TW', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false })
}

function AlertRow({ ev, onStockClick }: { ev: AlertEvent; onStockClick: (event: AlertEvent) => void }) {
  const navigate = useNavigate()
  const isStrategy = ev.source === 'strategy'
  const isSector = ev.source === 'sector'
  const sname = isStrategy ? strategyName(ev.message ?? '') : ''
  const eventMeta = strategyEventMeta(ev.type)
  const clickable = isSector || !!ev.symbol

  return (
    <li className="relative py-2 pl-3">
      <span aria-hidden className={cn('absolute bottom-2 left-0 top-2 w-0.5 rounded-full', SEVERITY_BAR[ev.severity ?? 'info'] ?? SEVERITY_BAR.info)} />
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => (isSector ? navigate('/monitor') : ev.symbol && onStockClick(ev))}
          title={isSector ? '在監控中心查看板塊告警' : ev.symbol ? `查看 ${ev.symbol} 日K` : undefined}
          className={cn(
            'flex min-w-0 items-baseline gap-2 text-left transition-colors hover:text-accent',
            clickable ? 'cursor-pointer' : 'cursor-default',
          )}
        >
          {ev.name && <span className="truncate text-xs text-foreground">{ev.name}</span>}
          {ev.symbol && <span className="shrink-0 text-2xs tabular-nums text-muted">{symbolCode(ev.symbol)}</span>}
          {ev.symbol && <MarketMark symbol={ev.symbol} />}
        </button>
        <span className="flex-1" />
        {ev.price != null && <span className="shrink-0 text-xs tabular-nums text-secondary">{fmtPrice(ev.price)}</span>}
        {ev.change_pct != null && (
          <span className={cn('w-14 shrink-0 text-right text-xs tabular-nums', priceColorClass(ev.change_pct))}>
            {fmtPct(ev.change_pct)}
          </span>
        )}
      </div>
      <div className="mt-0.5 flex min-w-0 items-center gap-2 text-2xs">
        {isStrategy ? (
          ev.symbol ? (
            <>
              <span className={cn('shrink-0', eventMeta.className)}>{eventMeta.action}</span>
              {sname
                ? <span className="truncate text-secondary">「{sname}」</span>
                : ev.message && <span className="truncate text-muted">{ev.message}</span>}
            </>
          ) : (
            <span className="truncate text-muted">{ev.message}</span>
          )
        ) : (
          <>
            <span className="shrink-0 text-secondary">{SOURCE_LABEL[ev.source] ?? ev.source}</span>
            {ev.message && <span className="truncate text-muted">{ev.message}</span>}
          </>
        )}
        <span className="flex-1" />
        <span className="shrink-0 tabular-nums text-muted">{fmtTs(ev.ts)}</span>
      </div>
      {ev.signals && ev.signals.length > 0 && (
        <div className="mt-1 flex flex-wrap gap-x-2 text-2xs text-secondary">
          {ev.signals.map((s, j) => <span key={`${s}-${j}`}>{cnSignal(s)}</span>)}
        </div>
      )}
    </li>
  )
}

export function RecentAlerts({ onStockClick }: { onStockClick: (event: AlertEvent) => void }) {
  const alerts = useQuery({
    queryKey: QK.alerts(DASHBOARD_ALERTS_PARAMS),
    queryFn: () => api.alertsList(DASHBOARD_ALERTS_PARAMS),
    refetchInterval: 10000,
  })
  const events: AlertEvent[] = alerts.data?.alerts ?? []

  return (
    <Card
      title="最近警報"
      description="近 7 日"
      actions={<Link to="/monitor" className={cardActionLink}>監控中心</Link>}
      bodyClassName="px-5 pb-3 pt-2"
    >
      {alerts.isLoading ? (
        <StatusLine loading className="py-1">正在讀取警報</StatusLine>
      ) : alerts.isError && events.length === 0 ? (
        <StatusLine className="py-1">警報暫時無法讀取</StatusLine>
      ) : events.length === 0 ? (
        <StatusLine className="py-1">暫無觸發記錄</StatusLine>
      ) : (
        <ul className="max-h-96 divide-y divide-border overflow-y-auto">
          {events.map((ev, i) => (
            <AlertRow key={ev.id ?? `${ev.ts}-${i}`} ev={ev} onStockClick={onStockClick} />
          ))}
        </ul>
      )}
    </Card>
  )
}
