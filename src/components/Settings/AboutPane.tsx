import { useTranslation } from 'react-i18next'
import { invoke } from '@tauri-apps/api/core'
import i18n from '../../i18n'
import notices from '../../../THIRD_PARTY_NOTICES.md?raw'
import projectLicense from '../../../LICENSE?raw'
import { useState } from 'react'
import { ExternalLink } from 'lucide-react'
import { openUrl } from '@tauri-apps/plugin-opener'
import { useAppStore } from '../../stores/appStore'
import { APP_NAME, APP_VERSION, APP_REPO_URL, UI_LANGUAGES } from '../../lib/constants'

export function AboutPane() {
  const { t } = useTranslation()
  const [dependencyLicenses, setDependencyLicenses] = useState('')
  const config = useAppStore((s) => s.config)
  const updateConfig = useAppStore((s) => s.updateConfig)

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

      <details
        className="rounded-lg border border-border p-3"
        onToggle={(event) => {
          if (event.currentTarget.open && !dependencyLicenses)
            void import('../../../licenses/DEPENDENCIES.txt?raw')
              .then((module) => setDependencyLicenses(module.default))
              .catch(() =>
                setDependencyLicenses(
                  'License texts could not be loaded. See the licenses folder in the app resources.',
                ),
              )
        }}
      >
        <summary className="cursor-pointer">
          {currentLang.startsWith('zh') ? '第三方来源与许可证' : 'Third-party sources and licenses'}
        </summary>
        <pre className="mt-3 max-h-80 overflow-auto whitespace-pre-wrap break-words text-[11px] select-text">
          {projectLicense + '\n\n' + notices + '\n\n' + dependencyLicenses}
        </pre>
      </details>
      {/* Open Source */}
      <SectionCard title={t('settings.openSource')}>
        <InfoRow label={t('settings.license')} value={t('settings.mit')} />
        <LinkRow label={t('settings.github')} url={APP_REPO_URL} linkText={t('settings.view')} />
        <InfoRow label={t('settings.framework')} value={t('settings.tauriReact')} />
      </SectionCard>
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

function InfoRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between px-3 py-2.5 border-b border-border last:border-b-0">
      <span className="text-text-secondary">{label}</span>
      <span className="text-text-primary">{value}</span>
    </div>
  )
}

function LinkRow({ label, url, linkText }: { label: string; url: string; linkText: string }) {
  return (
    <button
      onClick={() => openUrl(url)}
      className="flex justify-between items-center w-full px-3 py-2.5 border-b border-border last:border-b-0 bg-transparent border-x-0 border-t-0 cursor-pointer text-[13px]"
    >
      <span className="text-text-secondary">{label}</span>
      <span className="text-accent flex items-center gap-1">
        {linkText} <ExternalLink size={12} />
      </span>
    </button>
  )
}
