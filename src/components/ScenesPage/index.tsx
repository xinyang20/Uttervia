import { useTranslation } from 'react-i18next'
import { useSceneCopy } from '../../lib/scenes/sceneOptions'
import { ScenesPane } from '../Settings/ScenesPane'

export function ScenesPage() {
  const { t } = useTranslation()
  const copy = useSceneCopy()
  return (
    <div className="mx-auto max-w-3xl space-y-5 px-6 py-5 text-text-primary">
      <header>
        <h2 className="text-[18px] font-semibold">{t('nav.scenes')}</h2>
        <p className="mt-1 text-[13px] leading-relaxed text-text-secondary">
          {copy.pageDescription}
        </p>
      </header>
      <ScenesPane />
    </div>
  )
}
