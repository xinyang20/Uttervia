import { useTranslation } from 'react-i18next'
import { hasUpdate, openUpdatePage, useUpdateStore } from '../../stores/updateStore'
import { toast } from '../toast-service'
import { Toggle } from './shared/Toggle'

const buttonClass =
  'shrink-0 rounded-lg border border-border bg-bg-secondary px-3 py-1.5 text-[12px] text-text-primary cursor-pointer hover:border-text-tertiary disabled:opacity-60'

export function UpdateSection() {
  const { t, i18n } = useTranslation()
  const { state, checking, problem, check, setAutomatic, openDetails } = useUpdateStore()
  if (!state) return null

  const status = () => {
    if (checking) return t('updates.checking')
    if (problem) return t(`updates.problems.${problem}`)
    if (hasUpdate(state)) return t('updates.title', { version: state.version })
    if (state.status === 'unsupported') return t('updates.unsupported', { version: state.version })
    if (!state.checkedAt) return t('updates.neverChecked')
    const time = new Date(state.checkedAt * 1000).toLocaleString(i18n.language, {
      dateStyle: 'short',
      timeStyle: 'short',
    })
    return `${t('updates.upToDate')} · ${time}`
  }

  return (
    <div className="space-y-3 p-3">
      <div className="flex items-center gap-2">
        <div className="min-w-0 flex-1">
          <p>{t('updates.currentVersion', { version: state.currentVersion })}</p>
          <p
            role="status"
            className={`mt-0.5 text-[12px] ${problem ? 'text-error' : 'text-text-secondary'}`}
          >
            {status()}
          </p>
        </div>
        {problem && (
          <button
            type="button"
            className={buttonClass}
            onClick={() =>
              void openUpdatePage('releases').catch((error) => toast(String(error), 'error'))
            }
          >
            {t('updates.viewOnGitHub')}
          </button>
        )}
        {hasUpdate(state) && (
          <button type="button" className={buttonClass} onClick={openDetails}>
            {t('updates.view')}
          </button>
        )}
        <button
          type="button"
          className={buttonClass}
          disabled={checking}
          onClick={() => void check()}
        >
          {t('updates.check')}
        </button>
      </div>
      <Toggle
        checked={state.automatic}
        onChange={(enabled) =>
          void setAutomatic(enabled).catch((error) => toast(String(error), 'error'))
        }
        label={t('updates.automatic')}
      />
      <p className="text-[12px] text-text-secondary">{t('updates.automaticHint')}</p>
    </div>
  )
}
