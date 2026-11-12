import { useTranslation } from 'react-i18next'
import { useGlassAppearance, useGlassTransparency } from '../../hooks/glassAppearance'

export function GlassSetting() {
  const { t } = useTranslation()
  const override = useGlassAppearance((s) => s.override)
  const setOverride = useGlassAppearance((s) => s.setOverride)
  const value = useGlassTransparency()
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label htmlFor="selector-transparency" className="text-[13px] font-medium">
          {t('glass.label')}
        </label>
        <button
          type="button"
          aria-pressed={override === null}
          onClick={() => setOverride(null)}
          className={
            'glass-control rounded-full px-3 py-1 text-xs ' +
            (override === null ? 'glass-selected' : '')
          }
        >
          {t('glass.system')}
        </button>
      </div>
      <div className="flex items-center gap-3">
        <input
          type="range"
          min={0}
          max={65}
          step={1}
          id="selector-transparency"
          value={value}
          aria-valuetext={value + '%'}
          onChange={(e) => setOverride(Number(e.target.value))}
          className="min-w-0 flex-1 accent-accent"
        />
        <output htmlFor="selector-transparency" className="w-10 text-right text-xs tabular-nums">
          {value}%
        </output>
      </div>
      <p className="text-xs text-text-secondary">{t('glass.session')}</p>
    </div>
  )
}
