import { useRef, useState } from 'react'
import { Info, Loader2 } from 'lucide-react'
import { api, type TaiwanScreenerTranslation } from '@/lib/api'
import { Button } from '@/components/Button'
import { unappliedTranslationFields } from './screenerNumeric'

type TranslatedRequest = NonNullable<TaiwanScreenerTranslation['request']>

const PARSE_HINT = '解析結果會先列出，確認後才填入下方條件，不會直接選股'

export function NaturalLanguageBar({ onApply }: { onApply: (request: TranslatedRequest) => void }) {
  const [query, setQuery] = useState('')
  const [translating, setTranslating] = useState(false)
  const [translation, setTranslation] = useState<TaiwanScreenerTranslation | null>(null)
  const [error, setError] = useState<string | null>(null)
  const requestSeq = useRef(0)

  const handleTranslate = async () => {
    if (translating || !query.trim()) return
    const seq = ++requestSeq.current
    setTranslating(true)
    setError(null)
    try {
      const res = await api.taiwanScreenerTranslate(query.trim())
      if (seq === requestSeq.current) setTranslation(res)
    } catch (e: any) {
      if (seq === requestSeq.current) setError(e?.message || '解析失敗，請確認 AI 模組設定')
    } finally {
      if (seq === requestSeq.current) setTranslating(false)
    }
  }

  const handleApply = () => {
    if (!translation?.request) return
    onApply(translation.request)
    setTranslation(null)
  }

  const unappliedFields = unappliedTranslationFields(translation?.request ?? null)

  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2">
        <input
          type="text"
          value={query}
          onChange={e => setQuery(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter') handleTranslate() }}
          aria-label="用一句話描述條件"
          placeholder="用一句話描述條件，例如：外資買超 1000 張以上"
          className="h-7 min-w-0 flex-1 rounded-input border border-border bg-base px-2.5 text-xs text-foreground placeholder:text-muted focus:border-accent focus:outline-none"
        />
        <Button variant="secondary" size="sm" onClick={handleTranslate} disabled={translating || !query.trim()}>
          {translating ? (
            <>
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              解析中
            </>
          ) : '解析'}
        </Button>
        <span title={PARSE_HINT} aria-label={PARSE_HINT} role="img" className="inline-flex cursor-help text-muted">
          <Info className="h-3.5 w-3.5" />
        </span>
      </div>

      {error && (
        <p className="text-2xs text-warning">解析未成功：{error}</p>
      )}

      {translation && (
        <div className="space-y-2 rounded-input border border-border bg-base p-3 text-xs">
          <div className="flex items-center justify-between gap-2">
            <span className="text-secondary">解析結果</span>
            <div className="flex items-center gap-1">
              <Button variant="ghost" size="xs" onClick={() => setTranslation(null)}>取消</Button>
              {translation.request && (
                <Button variant="primary" size="xs" onClick={handleApply}>套用條件至表單</Button>
              )}
            </div>
          </div>

          {translation.recognized_conditions.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-2xs text-muted">已解析</span>
              {translation.recognized_conditions.map((cond, idx) => (
                <span key={idx} className="rounded border border-border bg-elevated px-1.5 py-0.5 text-2xs text-foreground">
                  {cond}
                </span>
              ))}
            </div>
          )}

          {translation.unsupported_conditions.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-2xs text-warning">無法量化</span>
              {translation.unsupported_conditions.map((cond, idx) => (
                <span key={idx} className="rounded border border-warning/30 px-1.5 py-0.5 text-2xs text-warning">
                  {cond}
                </span>
              ))}
            </div>
          )}

          {unappliedFields.length > 0 && (
            <p className="text-2xs text-warning">
              以下條件無法套用至表單，套用後不會生效：<span className="font-mono">{unappliedFields.join('、')}</span>
            </p>
          )}

          {translation.clarification_message && (
            <p className="text-2xs text-muted">提示：{translation.clarification_message}</p>
          )}
        </div>
      )}
    </div>
  )
}
