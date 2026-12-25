import { useEffect, useId, useRef, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { X } from 'lucide-react'

export function ReadingDialog({
  title,
  onDismiss,
  footer,
  children,
}: {
  title: string
  onDismiss: () => void
  footer?: ReactNode
  children: ReactNode
}) {
  const { t } = useTranslation()
  const titleId = useId()
  const ref = useRef<HTMLDialogElement>(null)

  useEffect(() => {
    const dialog = ref.current
    if (!dialog) return
    const trigger = document.activeElement
    dialog.showModal()
    return () => {
      dialog.close()
      if (trigger instanceof HTMLElement && trigger.isConnected)
        trigger.focus({ preventScroll: true })
    }
  }, [])

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault()
        onDismiss()
      }}
      className="m-auto w-[calc(100%-2rem)] max-w-lg overflow-hidden rounded-2xl border border-border bg-bg-elevated p-0 text-text-primary shadow-float backdrop:bg-black/25"
    >
      <div className="flex max-h-[80vh] flex-col">
        <header className="flex items-center justify-between gap-3 border-b border-border px-4 py-2">
          <h2 id={titleId} className="text-[14px] font-medium">
            {title}
          </h2>
          <button
            type="button"
            aria-label={t('common.close')}
            onClick={onDismiss}
            className="grid size-8 shrink-0 place-items-center rounded-lg text-text-secondary hover:bg-bg-secondary hover:text-text-primary"
          >
            <X size={16} aria-hidden="true" />
          </button>
        </header>
        <div className="min-h-0 overflow-y-auto px-4 py-3">{children}</div>
        {footer && (
          <footer className="flex items-center gap-2 border-t border-border px-4 py-3">
            {footer}
          </footer>
        )}
      </div>
    </dialog>
  )
}
