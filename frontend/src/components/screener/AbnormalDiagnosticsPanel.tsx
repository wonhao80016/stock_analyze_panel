import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { AlertCircle, HelpCircle } from 'lucide-react'
import { api, industryLabel, UNCLASSIFIED_INDUSTRY } from '@/lib/api'
import { QK } from '@/lib/queryKeys'
import { ABNORMAL_SIGNAL_DEFINITIONS, abnormalSignalEvidence, abnormalSignalLabel } from '@/lib/signals'
import { useStockPreview } from '@/components/StockPreviewProvider'
import { Card } from '@/components/Card'
import { MarketMark } from '@/components/stock-table/primitives'
import { cn } from '@/lib/cn'
import { SnapshotStatusNote } from './SnapshotStatusNote'

const COLUMN_COUNT = 10

function signedClass(value: number): string {
  return value > 0 ? 'text-bull' : value < 0 ? 'text-bear' : 'text-secondary'
}

function signedLots(shares: number | null): React.ReactNode {
  if (shares === null) return '—'
  return (
    <span className={signedClass(shares)}>
      {shares > 0 ? '+' : ''}{(shares / 1000).toLocaleString()} 張
    </span>
  )
}

export function AbnormalDiagnosticsPanel() {
  const { openPreview } = useStockPreview()
  const [signalFilter, setSignalFilter] = useState<string>('ALL')
  const [showGuide, setShowGuide] = useState(false)
  const selectedSignal = ABNORMAL_SIGNAL_DEFINITIONS.find(s => s.id === signalFilter)
  const { data, isLoading, isError } = useQuery({
    queryKey: QK.taiwanAbnormalDiagnostics(signalFilter),
    queryFn: () => api.taiwanAbnormalDiagnostics({
      signal_type: signalFilter !== 'ALL' ? signalFilter : undefined,
    }),
    staleTime: 5 * 60 * 1000,
  })

  return (
    <Card
      title="異常異動"
      description={data ? <span className="tabular-nums">{data.diagnostic_count} 檔觸發訊號</span> : undefined}
      actions={
        <>
          <select
            value={signalFilter}
            onChange={e => setSignalFilter(e.target.value)}
            aria-label="訊號篩選"
            className="h-7 rounded-input border border-border bg-base px-2 text-xs text-foreground focus:border-accent focus:outline-none"
          >
            <option value="ALL">全部訊號</option>
            {/* Driven by the signal library so the two lists cannot drift apart. */}
            {ABNORMAL_SIGNAL_DEFINITIONS.map(sig => (
              <option key={sig.id} value={sig.id}>{sig.name}</option>
            ))}
          </select>
          <button
            type="button"
            onClick={() => setShowGuide(prev => !prev)}
            aria-expanded={showGuide}
            aria-controls="abnormal-signal-guide"
            title="訊號計算方式"
            className={cn(
              'inline-flex h-7 items-center gap-1 rounded-btn px-2 text-xs transition-colors',
              showGuide ? 'bg-accent/10 text-accent' : 'text-muted hover:bg-elevated hover:text-foreground',
            )}
          >
            <HelpCircle className="h-3.5 w-3.5" />
            計算方式
          </button>
        </>
      }
      bodyClassName="space-y-3 text-xs"
    >
      <SnapshotStatusNote
        status={data?.data_quality?.overall_status}
        provisionalText="異常偵測為盤後初值，晚間定稿"
        incompleteText="異常偵測資料尚未完整，以下結果僅供參考"
        className="block"
      />

      {!showGuide && selectedSignal && (
        <p className="text-2xs leading-5 text-muted">
          <span className="font-medium text-foreground">{selectedSignal.name}</span>
          <span className="mx-1.5 font-mono text-muted/60">{selectedSignal.id}</span>
          {selectedSignal.description}
          <span className="ml-1.5 font-mono text-secondary">{selectedSignal.formula}</span>
        </p>
      )}

      {showGuide && (
        <div id="abnormal-signal-guide" className="space-y-2 rounded-input border border-border bg-base p-3">
          <p className="text-2xs leading-5 text-muted">
            訊號於盤後由日線、三大法人與融資融券資料計算，屬規則判定，僅供參考。資料不足時該訊號不評估，不會以缺值當成未觸發。滑鼠停在表格中的訊號標籤上，可看該筆實際觀測值與基期
          </p>
          <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
            {ABNORMAL_SIGNAL_DEFINITIONS.map(sig => (
              <div
                key={sig.id}
                className={cn(
                  'space-y-1 rounded-input border p-2',
                  sig.id === signalFilter ? 'border-accent/50 bg-accent/10' : 'border-border bg-surface',
                )}
              >
                <div className="flex items-baseline justify-between gap-2">
                  <span className="text-xs font-medium text-foreground">{sig.name}</span>
                  <span className="shrink-0 text-3xs text-muted">{sig.category}</span>
                </div>
                <div className="font-mono text-3xs text-muted/60">{sig.id}</div>
                <p className="text-2xs leading-5 text-muted">{sig.description}</p>
                <p className="break-words font-mono text-2xs leading-5 text-secondary">{sig.formula}</p>
                {sig.dataRequirement && (
                  <p className="text-3xs leading-4 text-muted">資料條件：{sig.dataRequirement}</p>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="max-h-[640px] overflow-auto">
        <table className="w-full border-collapse text-left">
          <thead className="sticky top-0 border-b border-border bg-surface text-2xs text-muted whitespace-nowrap">
            <tr>
              <th className="px-2 py-1.5 font-medium">股票名稱</th>
              <th className="px-2 py-1.5 font-medium">所屬產業</th>
              <th className="px-2 py-1.5 text-right font-medium">收盤價</th>
              <th className="px-2 py-1.5 text-right font-medium">今日漲跌</th>
              <th className="px-2 py-1.5 text-right font-medium">成交金額</th>
              <th className="px-2 py-1.5 text-right font-medium">5D量比</th>
              <th className="px-2 py-1.5 text-right font-medium">外資買賣超</th>
              <th className="px-2 py-1.5 text-right font-medium">融資變化</th>
              <th className="px-2 py-1.5 text-right font-medium">訊號數</th>
              <th className="px-2 py-1.5 font-medium">訊號</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border/40 font-mono text-2xs tabular-nums whitespace-nowrap">
            {/* Cached rows win over a later background loading or error state. */}
            {data ? (
              data.items.length === 0 ? (
                <tr>
                  <td colSpan={COLUMN_COUNT} className="py-6 text-center text-muted">
                    目前沒有偵測到異常訊號
                  </td>
                </tr>
              ) : (
                data.items.slice(0, 50).map(item => (
                  <tr key={item.symbol} className="transition-colors hover:bg-elevated/60">
                    <td className="px-2 py-1.5 font-sans font-medium text-foreground">
                      <button
                        type="button"
                        onClick={() => openPreview(item.symbol, item.name)}
                        title={item.symbol}
                        className="inline-flex items-center gap-1 hover:text-accent hover:underline"
                      >
                        {item.name}
                        <span className="font-mono text-3xs text-muted">{item.code}</span>
                        <MarketMark symbol={item.symbol} />
                      </button>
                    </td>
                    <td className="px-2 py-1.5 font-sans text-muted">{item.industry || industryLabel(UNCLASSIFIED_INDUSTRY)}</td>
                    <td className="px-2 py-1.5 text-right text-foreground">{item.close ?? '—'}</td>
                    <td className="px-2 py-1.5 text-right">
                      {item.change_pct !== null ? (
                        <span className={signedClass(item.change_pct)}>
                          {item.change_pct > 0 ? '+' : ''}{(item.change_pct * 100).toFixed(2)}%
                        </span>
                      ) : '—'}
                    </td>
                    <td className="px-2 py-1.5 text-right text-foreground">
                      {item.amount !== null ? `${(item.amount / 100_000_000).toFixed(1)} 億` : '—'}
                    </td>
                    <td className="px-2 py-1.5 text-right text-secondary">
                      {item.volume_ratio_5d !== null ? `${item.volume_ratio_5d}x` : '—'}
                    </td>
                    <td className="px-2 py-1.5 text-right">{signedLots(item.foreign_net)}</td>
                    <td className="px-2 py-1.5 text-right">{signedLots(item.margin_balance_change)}</td>
                    <td className="px-2 py-1.5 text-right text-foreground">{item.signal_count}</td>
                    <td className="px-2 py-1.5 font-sans">
                      <div className="flex flex-wrap gap-1">
                        {item.signals.map((sig, idx) => (
                          <span
                            key={idx}
                            className="cursor-help rounded border border-border bg-elevated px-1.5 py-0.5 text-3xs text-secondary"
                            title={`${abnormalSignalEvidence(sig)}（${sig.formula}）`}
                          >
                            {abnormalSignalLabel(sig.type, sig.subtype)}
                          </span>
                        ))}
                      </div>
                    </td>
                  </tr>
                ))
              )
            ) : isLoading ? (
              <tr>
                <td colSpan={COLUMN_COUNT} className="py-6 text-center text-muted">
                  <div role="status" aria-live="polite" className="flex items-center justify-center gap-2">
                    <div className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-muted border-t-transparent" />
                    <span>正在載入異常診斷…</span>
                  </div>
                </td>
              </tr>
            ) : isError ? (
              <tr>
                <td colSpan={COLUMN_COUNT} className="py-6 text-center text-danger">
                  <div role="alert" className="flex items-center justify-center gap-1.5">
                    <AlertCircle className="h-4 w-4" />
                    <span>異常診斷載入失敗，請稍後再試</span>
                  </div>
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>
    </Card>
  )
}
