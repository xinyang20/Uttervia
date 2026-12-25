import { useEffect } from 'react'
import { exit } from '@tauri-apps/plugin-process'
import { useTranslation } from 'react-i18next'
import { ReadingDialog } from './ReadingDialog'
import { toast } from './toast-service'
import {
  hasUpdate,
  markUpdatePrompted,
  openUpdatePage,
  useUpdateStore,
  type UpdateState,
} from '../stores/updateStore'

const primaryButton =
  'rounded-lg border-none bg-accent px-3.5 py-2 text-[13px] font-medium text-white cursor-pointer hover:bg-accent-hover disabled:opacity-60'
const plainButton =
  'rounded-lg border border-border bg-bg-secondary px-3.5 py-2 text-[13px] text-text-primary cursor-pointer hover:border-text-tertiary disabled:opacity-60'

function open(page: Parameters<typeof openUpdatePage>[0]) {
  void openUpdatePage(page).catch((error) => toast(String(error), 'error'))
}

function UpdateNotes({ state }: { state: UpdateState }) {
  const { t, i18n } = useTranslation()
  const order = i18n.language.startsWith('zh') ? ['zh-Hans', 'en'] : ['en', 'zh-Hans']
  return (
    <>
      <div className="max-h-[40vh] space-y-4 overflow-y-auto rounded-[10px] border border-border bg-bg-primary px-4 py-3">
        {state.notes.map(({ version, notes }) => (
          <section key={version} aria-label={version}>
            {state.notes.length > 1 && (
              <h3 className="mb-1.5 text-[12px] font-medium text-text-tertiary">{version}</h3>
            )}
            <ul className="list-disc space-y-1.5 pl-4 text-[13px] leading-relaxed text-text-primary marker:text-accent">
              {(order.map((language) => notes[language]).find((lines) => lines?.length) ?? []).map(
                (line) => (
                  <li key={line}>{line}</li>
                ),
              )}
            </ul>
          </section>
        ))}
      </div>
      <p className="mt-3 text-[12px] leading-relaxed text-text-secondary">
        {t('updates.instructions')}
      </p>
    </>
  )
}

/** Offered once per version. Afterwards it opens only from the entries that stay in the app. */
export function UpdatePrompt() {
  const { t } = useTranslation()
  const state = useUpdateStore((s) => s.state)
  const detailsOpen = useUpdateStore((s) => s.detailsOpen)
  const closeDetails = useUpdateStore((s) => s.closeDetails)
  const visible = detailsOpen && hasUpdate(state)
  const version = visible ? state.version : null

  useEffect(() => {
    if (!version) return
    // The main window can stay hidden for days. Count the offer only once it is on screen.
    const mark = () => {
      if (document.visibilityState !== 'visible') return
      document.removeEventListener('visibilitychange', mark)
      void markUpdatePrompted(version).catch(() => {})
    }
    document.addEventListener('visibilitychange', mark)
    mark()
    return () => document.removeEventListener('visibilitychange', mark)
  }, [version])

  if (!visible) return null
  const dismiss = () => {
    void markUpdatePrompted(state.version).catch(() => {})
    closeDetails()
  }
  return (
    <ReadingDialog
      title={t('updates.title', { version: state.version })}
      onDismiss={dismiss}
      footer={
        <>
          <button type="button" className={plainButton} onClick={() => open('releases')}>
            {t('updates.viewOnGitHub')}
          </button>
          <span className="flex-1" />
          <button type="button" className={plainButton} onClick={dismiss}>
            {t('common.close')}
          </button>
          <button
            type="button"
            className={primaryButton}
            onClick={() => {
              open('download')
              dismiss()
            }}
          >
            {t('updates.download')}
          </button>
        </>
      }
    >
      <p className="mb-3 text-[13px] leading-relaxed text-text-secondary">
        {t('updates.summary', { current: state.currentVersion })}
      </p>
      <UpdateNotes state={state} />
    </ReadingDialog>
  )
}

/** Replaces the whole app while the installed version is older than the oldest supported one. */
export function RequiredUpdate() {
  const { t } = useTranslation()
  const { state, checking, problem, check } = useUpdateStore()
  if (!hasUpdate(state)) return null
  return (
    <main className="flex h-screen w-full items-center justify-center overflow-y-auto bg-bg-primary p-8 text-text-primary">
      <div className="w-full max-w-lg">
        <h1 className="text-[20px] font-semibold">{t('updates.requiredTitle')}</h1>
        <p className="mb-4 mt-2 text-[13px] leading-relaxed text-text-secondary">
          {t('updates.requiredSummary', { current: state.currentVersion, version: state.version })}
        </p>
        <UpdateNotes state={state} />
        {problem && (
          <p role="alert" className="mt-3 text-[12px] text-error">
            {t(`updates.problems.${problem}`)}
          </p>
        )}
        <div className="mt-5 flex flex-wrap gap-2">
          <button type="button" className={primaryButton} onClick={() => open('download')}>
            {t('updates.download')}
          </button>
          <button
            type="button"
            className={plainButton}
            disabled={checking}
            onClick={() => void check()}
          >
            {checking ? t('updates.checking') : t('updates.checkAgain')}
          </button>
          <button type="button" className={plainButton} onClick={() => open('data')}>
            {t('updates.openData')}
          </button>
          <span className="flex-1" />
          <button type="button" className={plainButton} onClick={() => void exit(0)}>
            {t('updates.quit')}
          </button>
        </div>
      </div>
    </main>
  )
}
