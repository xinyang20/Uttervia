import { afterEach, describe, expect, it, vi } from 'vitest'

const originalPlatform = window.navigator.platform

async function loadConfigForPlatform(platform: string) {
  vi.resetModules()
  Object.defineProperty(window.navigator, 'platform', {
    configurable: true,
    value: platform,
  })

  const { useAppStore } = await import('../appStore')
  return useAppStore.getInitialState().config
}

afterEach(() => {
  Object.defineProperty(window.navigator, 'platform', {
    configurable: true,
    value: originalPlatform,
  })
  vi.resetModules()
})

describe('appStore platform default shortcuts', () => {
  it('avoids Fn in all macOS default shortcuts', async () => {
    const config = await loadConfigForPlatform('MacIntel')

    expect(config.stt_provider).toBe('local-model')
    expect(config.llm_provider).toBe('local-model')
    expect(config.llm_model).toBe('gemma4-e2b')
    expect(config.polish_enabled).toBe(false)

    expect(config.hotkey).toBe('Ctrl+Shift+Space')
    expect(config.ask_hotkey).toBe('Ctrl+Shift+.')
    expect(config.hotkey_mode).toBe('toggle')
    expect(config.hotkeys.dictation).toEqual({ primary: 'Space', modifiers: ['Ctrl', 'Shift'] })
    expect(config.hotkeys.ask).toEqual({ primary: '.', modifiers: ['Ctrl', 'Shift'] })
    expect(config.hotkeys.translate).toEqual({ primary: '/', modifiers: ['Ctrl', 'Shift'] })
  })

  it('uses conservative Ctrl shortcuts on Windows', async () => {
    const config = await loadConfigForPlatform('Win32')

    expect(config.hotkey).toBe('Ctrl+/')
    expect(config.ask_hotkey).toBe('Ctrl+.')
    expect(config.hotkey_mode).toBe('hold')
    expect(config.hotkeys.dictation).toEqual({ primary: '/', modifiers: ['Ctrl'] })
    expect(config.hotkeys.ask).toEqual({ primary: '.', modifiers: ['Ctrl'] })
    expect(config.hotkeys.translate).toEqual({ primary: '/', modifiers: ['Ctrl', 'Shift'] })
  })

  it('keeps conservative Ctrl shortcuts on Linux', async () => {
    const config = await loadConfigForPlatform('Linux x86_64')

    expect(config.hotkey).toBe('Ctrl+/')
    expect(config.ask_hotkey).toBe('Ctrl+.')
    expect(config.hotkey_mode).toBe('hold')
    expect(config.hotkeys.dictation).toEqual({ primary: '/', modifiers: ['Ctrl'] })
    expect(config.hotkeys.ask).toEqual({ primary: '.', modifiers: ['Ctrl'] })
    expect(config.hotkeys.translate).toEqual({ primary: '/', modifiers: ['Ctrl', 'Shift'] })
  })
})
