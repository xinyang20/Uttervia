import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PermissionsStep } from '../PermissionsStep'
import { RequiredPermissions } from '../../MainLayout/RequiredPermissions'
import {
  checkVoicePermissions,
  requestMicrophonePermission,
  type VoicePermissions,
} from '../../../lib/voicePermissions'
import { requestAccessibilityPermission } from '../../../lib/tauri'

vi.mock('react-i18next', () => ({ useTranslation: () => ({ i18n: { language: 'zh-CN' } }) }))
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn().mockResolvedValue(() => {}) }))
vi.mock('../../../lib/voicePermissions', () => ({
  checkVoicePermissions: vi.fn(),
  requestMicrophonePermission: vi.fn(),
}))
vi.mock('../../../lib/tauri', () => ({
  requestAccessibilityPermission: vi.fn().mockResolvedValue(false),
  resumeHotkey: vi.fn().mockResolvedValue(undefined),
}))
const denied: VoicePermissions = {
  required: true,
  microphone: 'denied',
  accessibility: false,
  allowed: false,
}
const allowed: VoicePermissions = {
  required: true,
  microphone: 'authorized',
  accessibility: true,
  allowed: true,
}
const platform = navigator.platform
beforeEach(() => {
  vi.clearAllMocks()
  Object.defineProperty(navigator, 'platform', { value: 'MacIntel', configurable: true })
  vi.mocked(checkVoicePermissions).mockResolvedValue(denied)
  vi.mocked(requestMicrophonePermission).mockResolvedValue(denied)
})
afterEach(() => {
  cleanup()
  Object.defineProperty(navigator, 'platform', { value: platform, configurable: true })
})
describe('required voice permissions', () => {
  it('waits for the first native check before reporting missing permissions', async () => {
    let complete!: (value: VoicePermissions) => void
    vi.mocked(checkVoicePermissions).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          complete = resolve
        }),
    )
    render(<PermissionsStep />)
    expect(screen.getByText('正在检查系统授权状态…')).toBeInTheDocument()
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.queryByRole('button', { name: '授权麦克风' })).toBeNull()
    complete(allowed)
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('权限已齐全'))
  })
  it('blocks onboarding until both actual permissions are granted, without auto-requesting', async () => {
    const ready = vi.fn()
    render(<PermissionsStep onReady={ready} />)
    await waitFor(() => expect(ready).toHaveBeenLastCalledWith(false))
    expect(screen.getByRole('alert')).toHaveTextContent('完成授权后即可开始听写')
    expect(screen.queryByRole('button', { name: '关闭' })).not.toBeInTheDocument()
    expect(requestMicrophonePermission).not.toHaveBeenCalled()
    expect(requestAccessibilityPermission).not.toHaveBeenCalled()
    vi.mocked(checkVoicePermissions).mockResolvedValue({
      ...allowed,
      accessibility: false,
      allowed: false,
    })
    fireEvent.focus(window)
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: '授权麦克风' })).not.toBeInTheDocument(),
    )
    expect(ready).toHaveBeenLastCalledWith(false)
    vi.mocked(checkVoicePermissions).mockResolvedValue(allowed)
    fireEvent.focus(window)
    await waitFor(() => expect(ready).toHaveBeenLastCalledWith(true))
    expect(screen.getByRole('status')).toHaveTextContent('权限已齐全')
  })
  it('requests permissions only from their explicit buttons and rechecks system state', async () => {
    render(<PermissionsStep />)
    await waitFor(() => expect(checkVoicePermissions).toHaveBeenCalled())
    fireEvent.click(screen.getByRole('button', { name: '授权麦克风' }))
    await waitFor(() => expect(requestMicrophonePermission).toHaveBeenCalledOnce())
    await waitFor(() =>
      expect(screen.getByRole('button', { name: '授权辅助功能' })).not.toBeDisabled(),
    )
    fireEvent.click(screen.getByRole('button', { name: '授权辅助功能' }))
    await waitFor(() => expect(requestAccessibilityPermission).toHaveBeenCalledOnce())
    // A request did not grant permission: the block remains.
    expect(screen.getByRole('alert')).toHaveTextContent('完成授权后即可开始听写')
  })
  it('fails closed when permission status cannot be read', async () => {
    vi.mocked(checkVoicePermissions).mockRejectedValue(new Error('native check failed'))
    const ready = vi.fn()
    render(<PermissionsStep onReady={ready} />)
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('无法确认系统权限'))
    expect(ready).toHaveBeenLastCalledWith(false)
  })
  it('hides the main notice when ready and restores it after revocation', async () => {
    vi.mocked(checkVoicePermissions).mockResolvedValue(allowed)
    render(<RequiredPermissions />)
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument())
    vi.mocked(checkVoicePermissions).mockResolvedValue(denied)
    fireEvent.focus(window)
    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent('完成授权后即可开始听写'),
    )
  })
})
