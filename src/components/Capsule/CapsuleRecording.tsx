import { useLayoutEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { motion, useReducedMotion } from 'framer-motion'
import { X } from 'lucide-react'
import { abortRecording } from '../../lib/tauri'
import { Waveform } from './Waveform'
import { DurationTimer } from './DurationTimer'
import { TranslateTargetChip } from './TranslateTargetChip'
import { SceneChip } from './SceneChip'
import { useAppStore } from '../../stores/appStore'

export function CapsuleRecording() {
  const { t } = useTranslation()
  const reduced = useReducedMotion()
  const partialTranscript = useAppStore((s) => s.partialTranscript)
  const editingSelection = useAppStore((s) => s.editingSelection)
  const previewRef = useRef<HTMLParagraphElement>(null)

  // Keep the newest line in view before the webview paints a wrapped update.
  useLayoutEffect(() => {
    if (previewRef.current) previewRef.current.scrollTop = previewRef.current.scrollHeight
  }, [partialTranscript])

  const handleCancel = async (e: React.MouseEvent) => {
    e.stopPropagation()
    try {
      await abortRecording()
    } catch (err) {
      console.error('Failed to abort recording:', err)
    }
  }

  const stopPointerPropagation = (e: React.PointerEvent) => {
    e.stopPropagation()
  }

  return (
    <motion.div className="relative z-10 flex flex-col h-full px-3 pb-3">
      <div className="flex items-center gap-2 h-9 shrink-0">
        {/* White pulse dot — gentle opacity loop */}
        <motion.div
          className="w-2 h-2 rounded-full bg-white/80 flex-shrink-0"
          animate={reduced ? undefined : { opacity: [1, 0.5, 1] }}
          transition={{ repeat: Infinity, duration: 1.5, ease: 'easeInOut' }}
        />
        {editingSelection ? (
          <span className="text-xs">{t('capsule.editSelection')}</span>
        ) : (
          <Waveform />
        )}
        <TranslateTargetChip />
        <SceneChip />
        <div className="flex-1" />
        <DurationTimer />
        <button
          onPointerDown={stopPointerPropagation}
          onPointerUp={stopPointerPropagation}
          onClick={handleCancel}
          aria-label={t('capsule.cancelRecording')}
          className="flex-shrink-0 p-1 rounded-full text-white/70 hover:text-white hover:bg-white/15 transition-colors bg-transparent border-none cursor-pointer"
        >
          <X size={12} />
        </button>
      </div>
      <p
        ref={previewRef}
        data-testid="live-transcript"
        className="w-full min-h-0 flex-1 overflow-hidden whitespace-pre-wrap break-words text-left text-[12px] leading-5 text-white/90"
      >
        {partialTranscript || t('capsule.listeningPreview')}
      </p>
    </motion.div>
  )
}
