import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { personalizationCopy } from '../../lib/personalization'
import type { HistoryEntry } from '../../stores/appStore'

interface Props {
  entry: HistoryEntry
  onCancel: () => void
  onSave: (correctedText: string) => Promise<void>
}

export function TeachDialog({ entry, onCancel, onSave }: Props) {
  const { i18n } = useTranslation()
  const copy = personalizationCopy(i18n.language)
  const [text, setText] = useState(entry.polished_text)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState(false)
  const input = useRef<HTMLTextAreaElement>(null)

  useEffect(() => {
    input.current?.focus()
  }, [])
  useEffect(() => {
    const escape = (event: KeyboardEvent) => {
      if (event.isComposing || event.keyCode === 229) return
      if (event.key === 'Escape' && !saving) onCancel()
    }
    window.addEventListener('keydown', escape)
    return () => window.removeEventListener('keydown', escape)
  }, [onCancel, saving])

  const save = async () => {
    setError(false)
    setSaving(true)
    try {
      await onSave(text.trim())
    } catch {
      setError(true)
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/25 p-5">
      <div className="fixed inset-0" onClick={saving ? undefined : onCancel} />
      <div
        role="dialog"
        aria-modal="true"
        aria-label={copy.teach}
        className="relative w-full max-w-lg space-y-4 rounded-[14px] border border-border bg-bg-primary p-5 shadow-float"
      >
        <h3 className="text-[15px] font-medium">{copy.teach}</h3>
        <p className="text-[12px] leading-relaxed text-text-secondary">{copy.teachHint}</p>
        <div>
          <p className="mb-1 text-[11px] text-text-tertiary">{copy.original}</p>
          <p className="max-h-24 overflow-y-auto whitespace-pre-wrap break-words rounded-[8px] bg-bg-secondary p-3 text-[13px] text-text-secondary">
            {entry.polished_text}
          </p>
        </div>
        <label className="block text-[12px]">
          {copy.corrected}
          <textarea
            ref={input}
            value={text}
            onChange={(event) => setText(event.target.value)}
            maxLength={10000}
            rows={6}
            disabled={saving}
            className="mt-2 w-full resize-y rounded-[10px] border border-border bg-bg-secondary p-3 text-[13px] leading-relaxed outline-none focus:border-border-focus"
          />
        </label>
        {error && (
          <p role="alert" className="text-[12px] text-error">
            {copy.saveError}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            disabled={saving}
            className="rounded-[8px] border border-border px-3 py-2 text-[12px] text-text-secondary disabled:opacity-40"
          >
            {copy.cancel}
          </button>
          <button
            type="button"
            onClick={() => void save()}
            disabled={saving || !text.trim() || text.trim() === entry.polished_text.trim()}
            className="rounded-[8px] bg-accent px-3 py-2 text-[12px] text-white hover:bg-accent-hover disabled:opacity-40"
          >
            {saving ? copy.saving : copy.teachSave}
          </button>
        </div>
      </div>
    </div>
  )
}
