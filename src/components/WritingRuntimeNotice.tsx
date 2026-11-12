import { useTranslation } from 'react-i18next'
import { useWritingRuntimeStatus } from '../hooks/useWritingRuntimeStatus'
import { prepareWritingRuntime } from '../lib/writingRuntime'

export function WritingRuntimeNotice({
  watch = false,
  showReady = false,
  showHint = false,
}: {
  watch?: boolean
  showReady?: boolean
  showHint?: boolean
}) {
  const { t } = useTranslation()
  const status = useWritingRuntimeStatus(watch)
  if (status.state === 'idle')
    return showHint ? (
      <p className="text-[12px] text-text-secondary">{t('writingSetup.hint')}</p>
    ) : null
  if (status.state === 'ready' && !showReady) return null
  if (status.state === 'error') {
    return (
      <div role="alert" className="space-y-1 text-[12px] text-error">
        <p>
          {t('writingSetup.failed')} {status.message}
        </p>
        <button
          type="button"
          onClick={() => void prepareWritingRuntime()}
          className="text-accent hover:underline"
        >
          {t('writingSetup.retry')}
        </button>
      </div>
    )
  }
  return (
    <div role="status" className="space-y-1 text-[12px] text-text-secondary">
      <p>
        {status.state === 'ready'
          ? t('writingSetup.ready')
          : status.message || t('writingSetup.preparing')}
        {status.percent !== undefined && ` · ${status.percent}%`}
      </p>
      {status.state === 'preparing' && (
        <progress
          className="w-full accent-accent"
          max={100}
          value={status.percent}
          aria-label={t('writingSetup.preparing')}
        />
      )}
    </div>
  )
}
