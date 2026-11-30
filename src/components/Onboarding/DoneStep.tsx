import { useTranslation } from 'react-i18next'
import { motion } from 'framer-motion'
import { Check, Keyboard, GripHorizontal, MousePointer, LayoutGrid } from 'lucide-react'
import { useAppStore } from '../../stores/appStore'

export function DoneStep() {
  const { t } = useTranslation()
  const config = useAppStore((s) => s.config)
  const dictationAction =
    config.hotkey_mode === 'hold' ? t('onboarding.test.hold') : t('onboarding.test.press')

  return (
    <div className="flex flex-col items-center gap-5 py-2">
      {/* Success animation */}
      <motion.div
        className="w-16 h-16 rounded-full bg-success/10 flex items-center justify-center"
        initial={{ scale: 0 }}
        animate={{ scale: 1 }}
        transition={{ type: 'spring', stiffness: 500, damping: 20 }}
      >
        <motion.div
          initial={{ opacity: 0, scale: 0 }}
          animate={{ opacity: 1, scale: 1 }}
          transition={{ delay: 0.2, type: 'spring', stiffness: 500, damping: 20 }}
        >
          <Check size={28} className="text-success" />
        </motion.div>
      </motion.div>

      <div className="text-center">
        <h2 className="text-[17px] font-semibold text-text-primary">
          {t('onboarding.done.title')}
        </h2>
        <p className="text-[13px] text-text-secondary mt-1">
          {t('onboarding.done.capsuleAppearsWhenRecording')}
        </p>
      </div>

      <label className="w-full space-y-2 text-[13px]">
        <span>{t('settings.hotkey')}</span>
        <select
          aria-label="Dictation shortcut"
          className="w-full p-2 bg-bg-elevated border border-border rounded-lg"
          value={config.hotkey}
          onChange={(event) => useAppStore.getState().updateConfig({ hotkey: event.target.value })}
        >
          {[...new Set(['Ctrl+Shift+Space', 'Ctrl+Shift+;', config.hotkey])]
            .filter(Boolean)
            .map((hotkey) => (
              <option key={hotkey} value={hotkey}>
                {hotkey}
              </option>
            ))}
        </select>
      </label>
      <p className="text-[12px] text-text-secondary">{t('onboarding.done.firstTry')}</p>
      {/* Usage tips */}
      <div className="w-full space-y-2">
        <Tip
          icon={Keyboard}
          title={`${dictationAction} ${config.hotkey}`}
          desc={t('onboarding.done.holdPressSub')}
        />
        {config.ask_hotkey && (
          <Tip
            icon={Keyboard}
            title={t('settings.editShortcut') + ' · ' + config.ask_hotkey}
            desc={t('settings.spokenEditDesc')}
          />
        )}
        <Tip
          icon={GripHorizontal}
          title={t('onboarding.done.dragToReposition')}
          desc={t('onboarding.done.dragToRepositionSub')}
        />
        <Tip
          icon={MousePointer}
          title={t('onboarding.done.rightClickMenu')}
          desc={t('onboarding.done.rightClickMenuSub')}
        />
        <Tip
          icon={LayoutGrid}
          title={t('onboarding.done.appWritingModes')}
          desc={t('onboarding.done.appWritingModesSub')}
        />
      </div>
    </div>
  )
}

function Tip({
  icon: Icon,
  title,
  desc,
}: {
  icon: React.ComponentType<{ size?: number; className?: string }>
  title: string
  desc: string
}) {
  return (
    <div className="flex items-center gap-3 px-3 py-2.5 bg-bg-secondary rounded-[10px]">
      <div className="p-1.5 rounded-[8px] bg-bg-tertiary text-text-tertiary shrink-0">
        <Icon size={14} />
      </div>
      <div>
        <p className="text-[13px] font-medium text-text-primary">{title}</p>
        <p className="text-[11px] text-text-tertiary">{desc}</p>
      </div>
    </div>
  )
}
