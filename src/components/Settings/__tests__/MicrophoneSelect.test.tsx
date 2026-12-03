import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { useAppStore } from '../../../stores/appStore'
import { getAudioInputDevices } from '../../../lib/audioDevices'
import { MicrophoneSelect } from '../MicrophoneSelect'
import { optionLabels, selectByValue } from '../../../test-utils/select'
import zh from '../../../i18n/locales/zh.json'

vi.mock('../../../lib/audioDevices', () => ({ getAudioInputDevices: vi.fn() }))
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, args?: { name: string }) => {
      const value = zh.microphone[key.replace('microphone.', '') as keyof typeof zh.microphone]
      return value?.replace('{{name}}', args?.name ?? '') ?? key
    },
  }),
}))

const builtIn = { id: 'coreaudio:built-in', name: 'Mac 麦克风' }
const usb1 = { id: 'coreaudio:usb-1', name: 'USB 麦克风' }
const usb2 = { id: 'coreaudio:usb-2', name: 'USB 麦克风' }
beforeEach(() => {
  vi.resetAllMocks()
  useAppStore.setState(useAppStore.getInitialState(), true)
  vi.mocked(getAudioInputDevices).mockResolvedValue({
    devices: [builtIn, usb1, usb2],
    defaultDevice: builtIn,
  })
})
afterEach(cleanup)

describe('independent microphone preference', () => {
  it('selects by device ID and changes only the input preference', async () => {
    const before = useAppStore.getState().config
    render(<MicrophoneSelect />)
    await screen.findByText('跟随系统（Mac 麦克风）')
    const select = screen.getByRole('combobox', { name: '麦克风' })
    expect(select).toHaveAttribute('data-value', '')
    selectByValue(select, usb2.id)
    expect(useAppStore.getState().config).toEqual({ ...before, audio_input_device: usb2 })
    selectByValue(select, '')
    expect(useAppStore.getState().config.audio_input_device).toBeNull()
  })

  it('preserves a disconnected fixed device and restores its option after refresh', async () => {
    useAppStore.getState().updateConfig({ audio_input_device: usb2 })
    vi.mocked(getAudioInputDevices).mockResolvedValueOnce({
      devices: [builtIn],
      defaultDevice: builtIn,
    })
    render(<MicrophoneSelect />)
    expect(await screen.findByRole('alert')).toHaveTextContent('固定的麦克风未连接')
    expect(screen.getByRole('combobox')).toHaveAttribute('data-value', usb2.id)
    expect(useAppStore.getState().config.audio_input_device).toEqual(usb2)
    fireEvent.click(screen.getByRole('button', { name: '刷新麦克风列表' }))
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument())
    expect(screen.getByRole('combobox')).toHaveAttribute('data-value', usb2.id)
  })

  it('keeps the fixed device when the system default changes', async () => {
    useAppStore.getState().updateConfig({ audio_input_device: usb2 })
    render(<MicrophoneSelect />)
    await waitFor(() =>
      expect(optionLabels(screen.getByRole('combobox'))).toContain('跟随系统（Mac 麦克风）'),
    )
    vi.mocked(getAudioInputDevices).mockResolvedValue({
      devices: [usb2, usb1, builtIn],
      defaultDevice: usb1,
    })
    fireEvent.focus(window)
    await waitFor(() =>
      expect(optionLabels(screen.getByRole('combobox'))).toContain('跟随系统（USB 麦克风）'),
    )
    expect(screen.getByRole('combobox')).toHaveAttribute('data-value', usb2.id)
  })

  it('reports discovery failure without discarding the saved microphone', async () => {
    useAppStore.getState().updateConfig({ audio_input_device: usb2 })
    vi.mocked(getAudioInputDevices).mockRejectedValue(new Error('unavailable'))
    render(<MicrophoneSelect />)
    expect(await screen.findByRole('alert')).toHaveTextContent('无法读取麦克风列表')
    expect(screen.getByRole('combobox')).toHaveAttribute('data-value', usb2.id)
    expect(useAppStore.getState().config.audio_input_device).toEqual(usb2)
  })
})
