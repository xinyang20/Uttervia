import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { setCapsuleAutoHide } from '../../../lib/tauri'
import { useAppStore } from '../../../stores/appStore'
import { CapsuleContextMenu } from '../CapsuleContextMenu'

const windowMocks = vi.hoisted(() => ({
  show: vi.fn().mockResolvedValue(undefined),
  setFocus: vi.fn().mockResolvedValue(undefined),
  emitTo: vi.fn().mockResolvedValue(undefined),
}))

vi.mock('@tauri-apps/api/webviewWindow', () => ({
  WebviewWindow: {
    getByLabel: vi.fn().mockResolvedValue(windowMocks),
  },
}))

vi.mock('@tauri-apps/api/event', () => ({ emitTo: windowMocks.emitTo }))

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string) =>
      (
        ({
          'capsule.menu.hideWhenIdle': 'Hide capsule when idle',
          'capsule.menu.keepVisible': 'Keep capsule visible',
          'capsule.menu.openMainWindow': 'Open Main Window',
          'capsule.menu.settings': 'Settings',
          'capsule.menu.history': 'History',
          'capsule.menu.account': 'Account',
          'capsule.menu.upgrade': 'Upgrade',
          'nav.personalization': 'Personal style',
          'capsule.menu.exit': 'Exit',
        }) as Record<string, string>
      )[key] ?? key,
  }),
}))

vi.mock('../../../lib/tauri', () => ({
  setCapsuleAutoHide: vi.fn().mockResolvedValue(undefined),
}))

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
  useAppStore.setState(useAppStore.getInitialState())
})

describe('CapsuleContextMenu', () => {
  it('opens personal style and does not expose upstream account or upgrade routes', async () => {
    const onClose = vi.fn()
    render(<CapsuleContextMenu onClose={onClose} />)

    expect(screen.queryByRole('menuitem', { name: 'Account' })).not.toBeInTheDocument()
    expect(screen.queryByRole('menuitem', { name: 'Upgrade' })).not.toBeInTheDocument()
    expect(screen.getByRole('menuitem', { name: 'Settings' })).toBeInTheDocument()
    expect(screen.getByRole('menuitem', { name: 'History' })).toBeInTheDocument()
    expect(screen.getByRole('menuitem', { name: 'Exit' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('menuitem', { name: 'Personal style' }))

    await waitFor(() => {
      expect(windowMocks.emitTo).toHaveBeenCalledWith('main', 'navigate', '#/personalization')
    })
    expect(windowMocks.show).toHaveBeenCalled()
    expect(windowMocks.setFocus).toHaveBeenCalled()
    expect(onClose).toHaveBeenCalled()
  })

  it('shows hide action when auto-hide is disabled', () => {
    useAppStore.getState().updateConfig({ capsule_auto_hide: false })

    render(<CapsuleContextMenu onClose={vi.fn()} />)

    expect(screen.getByRole('menuitem', { name: /hide capsule when idle/i })).toBeInTheDocument()
  })

  it('calls partial capsule visibility command', async () => {
    useAppStore.getState().updateConfig({ capsule_auto_hide: false })

    const onClose = vi.fn()
    render(<CapsuleContextMenu onClose={onClose} />)

    fireEvent.click(screen.getByRole('menuitem', { name: /hide capsule when idle/i }))

    await waitFor(() => expect(setCapsuleAutoHide).toHaveBeenCalledWith(true))
    expect(onClose).toHaveBeenCalled()
  })

  it('shows keep visible action when auto-hide is enabled', () => {
    useAppStore.getState().updateConfig({ capsule_auto_hide: true })

    render(<CapsuleContextMenu onClose={vi.fn()} />)

    expect(screen.getByRole('menuitem', { name: /keep capsule visible/i })).toBeInTheDocument()
  })
})
