import { useTranslation } from 'react-i18next'
import { motion } from 'framer-motion'
import { Check } from 'lucide-react'
import { useEffect } from 'react'
import { isMacPlatform, useAppStore } from '../../stores/appStore'
import { spring } from '../../lib/animations'

export function CapsuleComplete() {
  const { t, i18n } = useTranslation()
  const result = useAppStore((s) => s.lastInsertResult)
  const copied =
    result?.status === 'copiedFallback' &&
    result.strategyUsed === 'clipboardCopyOnly' &&
    !result.warningCode
  const resetRecording = useAppStore((s) => s.resetRecording)
  const setPipelineState = useAppStore((s) => s.setPipelineState)

  useEffect(() => {
    const timer = setTimeout(() => {
      resetRecording()
      setPipelineState('idle')
    }, 1200)
    return () => clearTimeout(timer)
  }, [resetRecording, setPipelineState])

  return (
    <motion.div className="relative z-10 flex items-center gap-1.5 h-9 px-3">
      <motion.div
        initial={{ scale: 0, opacity: 0 }}
        animate={{ scale: 1, opacity: 1 }}
        transition={spring.smooth}
      >
        <Check size={14} className="text-white" />
      </motion.div>
      <span className="text-[11px] text-white font-medium">
        {copied
          ? i18n.language.startsWith('zh')
            ? '已复制，请手动粘贴'
            : `Copied · ${isMacPlatform() ? '⌘V' : 'Ctrl+V'}`
          : t('capsule.done')}
      </span>
    </motion.div>
  )
}
