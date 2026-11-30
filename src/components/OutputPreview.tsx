import { useEffect, useState } from 'react'
import { listen } from '@tauri-apps/api/event'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { Check, Copy, X } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { takeOutputPreview, type OutputPreview as Preview } from '../lib/tauri'

export function OutputPreview() {
  const { t } = useTranslation()
  const [preview, setPreview] = useState<Preview | null>(null)
  const [copied, setCopied] = useState(false)
  useEffect(() => {
    let active = true
    const read = async () => {
      const next = await takeOutputPreview()
      if (active && next) {
        setPreview(next)
        setCopied(false)
      }
    }
    const subscription = listen('output:preview', () => {
      void read().catch(console.error)
    })
    void subscription
      .then(() => {
        if (active) return read()
      })
      .catch(console.error)
    const close = (e: KeyboardEvent) => {
      if (e.key === 'Escape') void getCurrentWindow().hide()
    }
    window.addEventListener('keydown', close)
    return () => {
      active = false
      window.removeEventListener('keydown', close)
      void subscription.then((off) => off()).catch(console.error)
    }
  }, [])
  return (
    <section className="m-3 flex max-h-[calc(100vh-24px)] flex-col rounded-[16px] border border-border bg-bg-primary p-3 text-text-primary">
      <header data-tauri-drag-region className="flex items-center justify-between gap-2">
        <strong data-tauri-drag-region className="text-[13px]">
          Uttervia
        </strong>
        <div className="flex gap-2">
          {preview?.kind === 'text' && (
            <button
              aria-label={t('preview.copy')}
              onClick={() =>
                void navigator.clipboard
                  .writeText(preview.text)
                  .then(() => setCopied(true))
                  .catch(console.error)
              }
            >
              {copied ? <Check size={15} /> : <Copy size={15} />}
            </button>
          )}
          <button
            aria-label={t('onboarding.layout.close')}
            onClick={() => void getCurrentWindow().hide()}
          >
            <X size={15} />
          </button>
        </div>
      </header>
      {preview && (
        <p
          role={preview.kind === 'error' ? 'alert' : 'status'}
          className="mt-2 overflow-y-auto select-text whitespace-pre-wrap break-words text-[13px]"
        >
          {preview.text}
        </p>
      )}
    </section>
  )
}
