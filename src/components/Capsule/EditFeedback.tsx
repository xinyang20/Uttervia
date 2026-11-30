import { useState } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { useTranslation } from 'react-i18next'
import { X } from 'lucide-react'
import { useAppStore, type EditNotice } from '../../stores/appStore'

export function EditFeedback({ notice }: { notice: EditNotice }) {
  const { t } = useTranslation()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function act(action: 'remember' | 'undo' | 'dismiss') {
    if (busy) return
    setBusy(true)
    try {
      const next = await invoke<EditNotice | null>('edit_action', { id: notice.id, action })
      if (useAppStore.getState().editNotice?.id === notice.id)
        useAppStore.setState({ editNotice: next })
      setError('')
    } catch (e) {
      setError(String(e))
    } finally {
      setBusy(false)
    }
  }
  const buttonClass =
    'rounded-md px-2 py-1 bg-white/15 text-white text-xs hover:bg-white/25 disabled:opacity-50'
  return (
    <div className="flex h-full select-none items-center gap-1.5 px-4 cursor-grab active:cursor-grabbing">
      <span
        role="status"
        title={error || notice.word || undefined}
        className="min-w-0 flex-1 text-xs leading-tight line-clamp-3"
      >
        {error ||
          [t(notice.remembered ? 'capsule.rememberedEdit' : 'capsule.edited'), notice.word]
            .filter(Boolean)
            .join(' · ')}
      </span>
      <div
        className="flex items-center gap-1.5 cursor-default"
        onPointerDown={(e) => e.stopPropagation()}
        onPointerUp={(e) => e.stopPropagation()}
      >
        {!notice.remembered && (
          <button className={buttonClass} disabled={busy} onClick={() => void act('remember')}>
            {t(notice.word ? 'capsule.rememberWord' : 'capsule.rememberCase')}
          </button>
        )}
        <button className={buttonClass} disabled={busy} onClick={() => void act('undo')}>
          {t('capsule.undoEdit')}
        </button>
        <button
          className={buttonClass}
          disabled={busy}
          aria-label={t('capsule.closeEdit')}
          onClick={() => void act('dismiss')}
        >
          <X size={12} />
        </button>
      </div>
    </div>
  )
}
