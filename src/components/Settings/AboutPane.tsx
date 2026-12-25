import { useTranslation } from 'react-i18next'
import { invoke } from '@tauri-apps/api/core'
import i18n from '../../i18n'
import notices from '../../../THIRD_PARTY_NOTICES.md?raw'
import projectLicense from '../../../LICENSE?raw'
import { useEffect, useState } from 'react'
import { ReadingDialog } from '../ReadingDialog'
import { UpdateSection } from './UpdateSection'
import { isMacPlatform } from '../../lib/accessibility'
import { useAppStore } from '../../stores/appStore'
import { APP_NAME, APP_VERSION, UI_LANGUAGES } from '../../lib/constants'

export function AboutPane() {
  const { t } = useTranslation()
  const [showNotices, setShowNotices] = useState(false)
  const [dependencyLicenses, setDependencyLicenses] = useState('')
  const [licenseLoadFailed, setLicenseLoadFailed] = useState(false)
  const config = useAppStore((s) => s.config)
  const updateConfig = useAppStore((s) => s.updateConfig)

  const [importMessage, setImportMessage] = useState('')
  useEffect(() => {
    void invoke<string | null>('get_data_import_result')
      .then((value) => setImportMessage(value ?? ''))
      .catch(() => {})
  }, [])
  const currentLang = config.ui_language || i18n.language || 'en'

  const handleSelectLanguage = (value: string) => {
    i18n.changeLanguage(value)
    localStorage.setItem('ui_language', value)
    updateConfig({ ui_language: value })
    invoke('refresh_tray_labels').catch(() => {})
  }

  return (
    <div className="space-y-5 text-[13px]">
      {/* Header */}
      <div className="text-center py-6">
        <h2 className="text-[22px] font-semibold text-text-primary">{APP_NAME}</h2>
        <p className="text-text-secondary mt-1 text-[13px]">{APP_VERSION}</p>
      </div>

      <p className="text-text-secondary leading-relaxed">{t('settings.aboutDescription')}</p>

      <button
        type="button"
        className="px-3 py-2 rounded-lg bg-bg-secondary text-accent"
        onClick={() => {
          useAppStore.getState().setOnboardingStep(0)
          useAppStore.getState().setOnboardingCompleted(false)
        }}
      >
        {currentLang.startsWith('zh') ? '重新打开首次使用引导' : 'Open setup guide again'}
      </button>
      {isMacPlatform() && (
        <div>
          <button
            type="button"
            className="px-3 py-2 rounded-lg bg-bg-secondary text-accent"
            onClick={() =>
              void invoke('import_previous_data').catch((e) => setImportMessage(String(e)))
            }
          >
            {currentLang.startsWith('zh')
              ? '从原数据目录导入并重新启动'
              : 'Import a previous data folder and restart'}
          </button>
          {importMessage && <p role="status">{importMessage}</p>}
        </div>
      )}
      {isMacPlatform() && (
        <SectionCard title={t('updates.section')}>
          <UpdateSection />
        </SectionCard>
      )}
      {/* Language */}
      <SectionCard title={t('settings.language')}>
        <div className="grid grid-cols-2 gap-3 p-3">
          {UI_LANGUAGES.filter((lang) => lang.value === 'zh' || lang.value === 'en').map((lang) => (
            <button
              key={lang.value}
              onClick={() => handleSelectLanguage(lang.value)}
              className={`px-4 py-3 rounded-[8px] text-[13px] border cursor-pointer transition-all ${
                currentLang === lang.value
                  ? 'bg-accent/10 border-accent text-accent font-medium'
                  : 'bg-bg-secondary border-border text-text-primary hover:border-text-tertiary'
              }`}
            >
              <div className="font-medium">{lang.label}</div>
            </button>
          ))}
        </div>
      </SectionCard>

      <button
        type="button"
        aria-haspopup="dialog"
        className="min-h-8 rounded-lg px-2 text-text-secondary hover:bg-bg-secondary hover:text-text-primary"
        onClick={(event) => {
          event.currentTarget.focus()
          setShowNotices(true)
          if (!dependencyLicenses) {
            setLicenseLoadFailed(false)
            void import('../../../licenses/DEPENDENCIES.txt?raw')
              .then((module) => setDependencyLicenses(module.default))
              .catch(() => setLicenseLoadFailed(true))
          }
        }}
      >
        {t('settings.thirdPartyNotices')}
      </button>
      {showNotices && (
        <ReadingDialog
          title={t('settings.thirdPartyNotices')}
          onDismiss={() => setShowNotices(false)}
        >
          <pre className="whitespace-pre-wrap break-words text-[11px] select-text" tabIndex={0}>
            {projectLicense + '\n\n' + notices + '\n\n' + dependencyLicenses}
          </pre>
          {!dependencyLicenses && (
            <p role="status" className="pt-2 text-xs text-text-secondary">
              {licenseLoadFailed
                ? currentLang.startsWith('zh')
                  ? '许可全文加载失败，可以关闭后重试。'
                  : 'Could not load the full licenses. Close and reopen to retry.'
                : currentLang.startsWith('zh')
                  ? '正在加载许可全文…'
                  : 'Loading full licenses…'}
            </p>
          )}
        </ReadingDialog>
      )}
    </div>
  )
}

function SectionCard({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="border border-border rounded-[10px] overflow-hidden">
      <div className="px-3 py-2.5 bg-bg-secondary/50 border-b border-border">
        <h3 className="text-[13px] font-medium text-text-primary">{title}</h3>
      </div>
      {children}
    </div>
  )
}
