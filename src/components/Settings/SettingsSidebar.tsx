import { Settings, Mic, Sparkles, BookOpen, Info, LayoutGrid, HardDrive } from 'lucide-react'
import { useTranslation } from 'react-i18next'

const PANES = [
  { id: 'general', labelKey: 'settings.general', icon: Settings },
  { id: 'stt', labelKey: 'settings.speechRecognition', icon: Mic },
  { id: 'llm', labelKey: 'settings.aiPolish', icon: Sparkles },
  { id: 'local-models', labelKey: 'settings.localModels', icon: HardDrive },
  { id: 'dictionary', labelKey: 'settings.dictionary', icon: BookOpen },
  { id: 'scenes', labelKey: 'settings.scenes', icon: LayoutGrid },
  { id: 'about', labelKey: 'settings.about', icon: Info },
] as const

export type PaneId = (typeof PANES)[number]['id']

export function SettingsSidebar({
  activePane,
  onSelect,
}: {
  activePane: PaneId
  onSelect: (id: PaneId) => void
}) {
  const { t } = useTranslation()
  return (
    <div className="w-[168px] h-full bg-bg-primary border-r border-border flex flex-col py-5 px-3 gap-1 shrink-0">
      <h2 className="text-[12px] font-medium text-text-tertiary px-3 pb-3">
        {t('settings.title')}
      </h2>
      {PANES.map(({ id, labelKey, icon: Icon }) => (
        <button
          key={id}
          type="button"
          onClick={() => onSelect(id)}
          aria-current={activePane === id ? 'page' : undefined}
          className={`flex items-center gap-2.5 w-full px-3 py-2.5 rounded-[8px] text-[13px] border-none cursor-pointer text-left ${activePane === id ? 'bg-bg-secondary text-text-primary font-medium' : 'bg-transparent text-text-secondary hover:bg-bg-secondary'}`}
        >
          <Icon size={15} />
          {t(labelKey)}
        </button>
      ))}
    </div>
  )
}
