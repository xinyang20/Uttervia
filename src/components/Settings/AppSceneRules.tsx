import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { MoreHorizontal } from 'lucide-react'
import { useAppStore } from '../../stores/appStore'
import { getLatestMappingCandidate } from '../../lib/tauri'
import type { MappingCandidateView } from '../../lib/tauri'
import { AppLogo } from '../AppLogo'
import { Toggle } from './shared/Toggle'
import { AppStyleMappingDialog } from './AppStyleMappingDialog'

/** Scene switch plus a shortcut to give the most recent dictation target its own rule. */
export function AppSceneRules({
  label,
  onToggle,
  onMappingsChanged,
}: {
  label: string
  onToggle: (enabled: boolean) => void
  onMappingsChanged?: () => void
}) {
  const { t } = useTranslation()
  const config = useAppStore((s) => s.config)
  const lastContext = useAppStore((s) => s.lastContext)
  const [mappingCandidate, setMappingCandidate] = useState<MappingCandidateView | null>(null)
  const [menuOpen, setMenuOpen] = useState(false)
  const [dialogOpen, setDialogOpen] = useState(false)
  const menuButtonRef = useRef<HTMLButtonElement>(null)
  const showBrowserAccessHint = Boolean(
    config.context_adaptation_enabled &&
    lastContext?.profileId === 'general.browser' &&
    lastContext.browserAccessStatus === 'needs_permission',
  )

  useEffect(() => {
    if (!lastContext) {
      setMappingCandidate(null)
      return
    }
    let cancelled = false
    getLatestMappingCandidate()
      .then((candidate) => !cancelled && setMappingCandidate(candidate))
      .catch(() => !cancelled && setMappingCandidate(null))
    return () => {
      cancelled = true
    }
  }, [lastContext])

  const closeMenu = useCallback((restoreFocus = false) => {
    setMenuOpen(false)
    if (restoreFocus) requestAnimationFrame(() => menuButtonRef.current?.focus())
  }, [])

  useEffect(() => {
    if (!menuOpen) return
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      closeMenu(true)
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [menuOpen, closeMenu])

  return (
    <>
      <div>
        <Toggle checked={config.context_adaptation_enabled} onChange={onToggle} label={label} />
        {lastContext && config.context_adaptation_enabled && (
          <div className="mt-2 ml-[52px] min-w-0">
            <p className="text-[11px] leading-relaxed text-text-tertiary">
              {t('settings.lastDictationContext')}
            </p>
            <div className="mt-1 flex min-w-0 items-center gap-1.5 text-[12px] text-text-secondary">
              <AppLogo iconKey={lastContext.iconKey} family={lastContext.family} />
              <span className="min-w-0 truncate">{lastContext.appLabel}</span>
              {mappingCandidate && (
                <div className="relative ml-auto flex-none">
                  <button
                    ref={menuButtonRef}
                    type="button"
                    aria-label={t('settings.appStyleMenu')}
                    title={t('settings.appStyleMenu')}
                    aria-expanded={menuOpen}
                    onClick={() => setMenuOpen((open) => !open)}
                    className="grid h-7 w-7 place-items-center rounded-[6px] border-none bg-transparent text-text-tertiary hover:bg-bg-hover hover:text-text-primary"
                  >
                    <MoreHorizontal size={15} />
                  </button>
                  {menuOpen && (
                    <>
                      <div className="fixed inset-0 z-30" onClick={() => closeMenu(true)} />
                      <div className="absolute right-0 top-8 z-40 min-w-[210px] rounded-[8px] border border-border bg-bg-primary py-1 shadow-float">
                        <button
                          type="button"
                          onClick={() => {
                            closeMenu()
                            setDialogOpen(true)
                          }}
                          className="block w-full px-3 py-2 text-left text-[12px] text-text-secondary hover:bg-bg-hover hover:text-text-primary"
                        >
                          {t('settings.useDifferentWritingStyle')}
                        </button>
                      </div>
                    </>
                  )}
                </div>
              )}
            </div>
            {showBrowserAccessHint && (
              <p className="mt-1 text-[11px] leading-relaxed text-amber-600">
                {t('settings.browserAccessHint')}
              </p>
            )}
          </div>
        )}
      </div>
      {dialogOpen && lastContext && mappingCandidate && (
        <AppStyleMappingDialog
          candidate={mappingCandidate}
          context={lastContext}
          config={config}
          onCancel={() => setDialogOpen(false)}
          onSaved={async () => {
            setDialogOpen(false)
            setMappingCandidate(await getLatestMappingCandidate().catch(() => null))
            onMappingsChanged?.()
          }}
        />
      )}
    </>
  )
}
