import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { MoreHorizontal } from 'lucide-react'
import { useAppStore } from '../../stores/appStore'
import { getLatestMappingCandidate, listCustomAppMappings } from '../../lib/tauri'
import type { CustomAppMappingView, MappingCandidateView } from '../../lib/tauri'
import { AppLogo } from '../AppLogo'
import { Toggle } from './shared/Toggle'
import { AppStyleMappingDialog } from './AppStyleMappingDialog'
import { ManageAppMappingsDialog } from './ManageAppMappingsDialog'

/** Scene switch plus the per-app rules for the most recent dictation target. */
export function AppSceneRules({
  label,
  onToggle,
}: {
  label: string
  onToggle: (enabled: boolean) => void
}) {
  const { t } = useTranslation()
  const config = useAppStore((s) => s.config)
  const lastContext = useAppStore((s) => s.lastContext)
  const [mappingCandidate, setMappingCandidate] = useState<MappingCandidateView | null>(null)
  const [appMappings, setAppMappings] = useState<CustomAppMappingView[]>([])
  const [appStyleMenuOpen, setAppStyleMenuOpen] = useState(false)
  const [appStyleDialogOpen, setAppStyleDialogOpen] = useState(false)
  const [manageMappingsOpen, setManageMappingsOpen] = useState(false)
  const [editingMapping, setEditingMapping] = useState<CustomAppMappingView | null>(null)
  const appStyleMenuButtonRef = useRef<HTMLButtonElement>(null)
  const showBrowserAccessHint = Boolean(
    config.context_adaptation_enabled &&
    lastContext?.profileId === 'general.browser' &&
    lastContext.browserAccessStatus === 'needs_permission',
  )

  const refreshAppMappings = useCallback(async () => {
    const [candidate, mappings] = await Promise.all([
      getLatestMappingCandidate(),
      listCustomAppMappings(),
    ])
    setMappingCandidate(candidate)
    setAppMappings(mappings)
  }, [])

  useEffect(() => {
    if (!lastContext) {
      setMappingCandidate(null)
      setAppMappings([])
      return
    }
    let cancelled = false
    Promise.all([getLatestMappingCandidate(), listCustomAppMappings()])
      .then(([candidate, mappings]) => {
        if (cancelled) return
        setMappingCandidate(candidate)
        setAppMappings(mappings)
      })
      .catch(() => {
        if (cancelled) return
        setMappingCandidate(null)
        setAppMappings([])
      })
    return () => {
      cancelled = true
    }
  }, [lastContext])

  const closeAppStyleMenu = useCallback((restoreFocus = false) => {
    setAppStyleMenuOpen(false)
    if (restoreFocus) requestAnimationFrame(() => appStyleMenuButtonRef.current?.focus())
  }, [])

  useEffect(() => {
    if (!appStyleMenuOpen) return
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      closeAppStyleMenu(true)
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [appStyleMenuOpen, closeAppStyleMenu])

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
              {(mappingCandidate || appMappings.length > 0) && (
                <div className="relative ml-auto flex-none">
                  <button
                    ref={appStyleMenuButtonRef}
                    type="button"
                    aria-label={t('settings.appStyleMenu')}
                    title={t('settings.appStyleMenu')}
                    aria-expanded={appStyleMenuOpen}
                    onClick={() => setAppStyleMenuOpen((open) => !open)}
                    className="grid h-7 w-7 place-items-center rounded-[6px] border-none bg-transparent text-text-tertiary hover:bg-bg-hover hover:text-text-primary"
                  >
                    <MoreHorizontal size={15} />
                  </button>
                  {appStyleMenuOpen && (
                    <>
                      <div className="fixed inset-0 z-30" onClick={() => closeAppStyleMenu(true)} />
                      <div className="absolute right-0 top-8 z-40 min-w-[210px] rounded-[8px] border border-border bg-bg-primary py-1 shadow-float">
                        {mappingCandidate && (
                          <button
                            type="button"
                            onClick={() => {
                              closeAppStyleMenu()
                              setEditingMapping(null)
                              setAppStyleDialogOpen(true)
                            }}
                            className="block w-full px-3 py-2 text-left text-[12px] text-text-secondary hover:bg-bg-hover hover:text-text-primary"
                          >
                            {t('settings.useDifferentWritingStyle')}
                          </button>
                        )}
                        {appMappings.length > 0 && (
                          <button
                            type="button"
                            onClick={() => {
                              closeAppStyleMenu()
                              setManageMappingsOpen(true)
                            }}
                            className="block w-full px-3 py-2 text-left text-[12px] text-text-secondary hover:bg-bg-hover hover:text-text-primary"
                          >
                            {t('settings.manageAppMappings')}
                          </button>
                        )}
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
      {appStyleDialogOpen && lastContext && (
        <AppStyleMappingDialog
          candidate={editingMapping ? null : mappingCandidate}
          mapping={editingMapping}
          context={lastContext}
          config={config}
          onCancel={() => {
            setAppStyleDialogOpen(false)
            setEditingMapping(null)
          }}
          onSaved={async () => {
            await refreshAppMappings()
            setAppStyleDialogOpen(false)
            setEditingMapping(null)
          }}
        />
      )}

      {manageMappingsOpen && (
        <ManageAppMappingsDialog
          mappings={appMappings}
          onCancel={() => setManageMappingsOpen(false)}
          onChanged={refreshAppMappings}
          onEdit={(mapping) => {
            setManageMappingsOpen(false)
            setEditingMapping(mapping)
            setAppStyleDialogOpen(true)
          }}
        />
      )}
    </>
  )
}
