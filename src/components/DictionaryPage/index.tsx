import { useTranslation } from 'react-i18next'
import { DictionaryPane } from '../Settings/DictionaryPane'

export function DictionaryPage() {
  const { t } = useTranslation()
  return (
    <div className="mx-auto max-w-3xl space-y-5 px-6 py-5 text-text-primary">
      <header>
        <h2 className="text-[18px] font-semibold">{t('nav.dictionary')}</h2>
        <p className="mt-1 text-[13px] leading-relaxed text-text-secondary">
          {t('dictionary.pageDescription')}
        </p>
      </header>
      <DictionaryPane />
    </div>
  )
}
