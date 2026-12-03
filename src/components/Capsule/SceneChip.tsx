import { Check } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { rememberSessionScene, setSessionScene } from '../../lib/tauri'
import { useSceneCopy } from '../../lib/scenes/sceneOptions'
import { useAppStore } from '../../stores/appStore'

const CHIP_ID = 'scene-chip'

function restoreChipFocus() {
  window.setTimeout(() => document.getElementById(CHIP_ID)?.focus(), 0)
}

/** Shows which scene this dictation will use; clicking opens the per-dictation scene menu. */
export function SceneChip() {
  const copy = useSceneCopy().capsule
  const pipelineState = useAppStore((state) => state.pipelineState)
  const activeVoiceMode = useAppStore((state) => state.activeVoiceMode)
  const editingSelection = useAppStore((state) => state.editingSelection)
  const session = useAppStore((state) => state.sessionScene)
  const menuOpen = useAppStore((state) => state.sceneMenuOpen)
  const setMenuOpen = useAppStore((state) => state.setSceneMenuOpen)
  const setContextMenuOpen = useAppStore((state) => state.setContextMenuOpen)
  const setTranslationMenuOpen = useAppStore((state) => state.setTranslationTargetMenuOpen)

  if (
    pipelineState !== 'recording' ||
    activeVoiceMode !== 'dictate' ||
    editingSelection ||
    !session?.enabled
  ) {
    return null
  }
  const label = session.sceneName ?? copy.off

  return (
    <button
      id={CHIP_ID}
      type="button"
      aria-haspopup="menu"
      aria-expanded={menuOpen}
      aria-label={`${copy.chip} ${label}`}
      title={label}
      onPointerDown={(event) => event.stopPropagation()}
      onPointerUp={(event) => event.stopPropagation()}
      onClick={(event) => {
        event.stopPropagation()
        setContextMenuOpen(false)
        setTranslationMenuOpen(false)
        setMenuOpen(!menuOpen)
      }}
      className={`flex h-[22px] max-w-[96px] flex-shrink-0 items-center rounded-[6px] border px-1.5 text-[10px] font-medium transition-colors hover:bg-white/18 hover:text-white ${
        session.origin === 'session'
          ? 'border-white/45 bg-white/20 text-white'
          : 'border-white/20 bg-white/10 text-white/85'
      }`}
    >
      <span className="truncate">{label}</span>
    </button>
  )
}

export function SceneMenu() {
  const copy = useSceneCopy().capsule
  const scenes = useAppStore((state) => state.config.custom_scenes)
  const session = useAppStore((state) => state.sessionScene)
  const menuOpen = useAppStore((state) => state.sceneMenuOpen)
  const setMenuOpen = useAppStore((state) => state.setSceneMenuOpen)
  const [remember, setRemember] = useState(false)
  const [pending, setPending] = useState(false)
  const [status, setStatus] = useState<string | null>(null)

  const close = useCallback(() => {
    setMenuOpen(false)
    restoreChipFocus()
  }, [setMenuOpen])

  useEffect(() => {
    if (!menuOpen) {
      setRemember(false)
      setStatus(null)
      return
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      close()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [close, menuOpen])

  if (!menuOpen || !session) return null

  const choose = async (choice: string, rememberChoice: boolean) => {
    setPending(true)
    setStatus(null)
    try {
      const view = await setSessionScene(choice)
      useAppStore.setState({ sessionScene: view })
      if (rememberChoice && choice !== 'auto') await rememberSessionScene()
      close()
    } catch (error) {
      console.error('Failed to switch scene:', error)
      setStatus(copy.failed)
    } finally {
      setPending(false)
    }
  }

  const options = [
    { value: 'auto', label: copy.auto(session.autoSceneName) },
    ...scenes.map((scene) => ({ value: scene.id, label: scene.name })),
    { value: 'none', label: copy.off },
  ]

  return (
    <>
      <div className="fixed inset-0 z-40" onClick={close} />
      <div
        role="menu"
        aria-label={copy.menu}
        className="absolute left-[132px] top-1/2 z-50 w-[220px] -translate-y-1/2 rounded-[14px] py-1 jelly-card shadow-float"
      >
        <p className="px-3 pb-1 pt-1.5 text-[11px] text-text-tertiary">{copy.menu}</p>
        <div className="max-h-[168px] overflow-y-auto">
          {options.map((option) => (
            <button
              key={option.value}
              type="button"
              role="menuitemradio"
              aria-checked={session.choice === option.value}
              disabled={pending}
              onClick={() => void choose(option.value, remember)}
              className="flex h-8 w-full items-center gap-2 bg-transparent px-3 text-left text-[12px] text-text-primary transition-colors hover:bg-bg-tertiary disabled:opacity-60"
            >
              <span className="flex h-4 w-4 flex-none items-center justify-center">
                {session.choice === option.value && <Check size={13} />}
              </span>
              <span className="min-w-0 flex-1 truncate">{option.label}</span>
            </button>
          ))}
        </div>
        <label
          className={`flex items-start gap-2 border-t border-border px-3 py-2 text-[11px] leading-snug ${
            session.canRemember ? 'text-text-secondary' : 'text-text-tertiary opacity-60'
          }`}
        >
          <input
            type="checkbox"
            className="mt-0.5"
            checked={remember}
            disabled={!session.canRemember || pending}
            onChange={(event) => setRemember(event.target.checked)}
          />
          <span>
            {session.canRemember ? copy.remember(session.appLabel) : copy.rememberUnavailable}
          </span>
        </label>
        {status && <p className="px-3 pb-1.5 text-[11px] text-error">{status}</p>}
      </div>
    </>
  )
}
