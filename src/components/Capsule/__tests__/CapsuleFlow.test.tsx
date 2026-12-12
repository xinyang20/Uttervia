import React from 'react'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { invoke } from '@tauri-apps/api/core'
import { useAppStore } from '../../../stores/appStore'
import {
  rememberSessionScene,
  setActiveTranslationTarget,
  setSessionScene,
} from '../../../lib/tauri'
import { Capsule } from '../index'
import { CapsuleRecording } from '../CapsuleRecording'

const { startDragging } = vi.hoisted(() => ({
  startDragging: vi.fn().mockResolvedValue(undefined),
}))
vi.mock('@tauri-apps/api/window', () => ({ getCurrentWindow: () => ({ startDragging }) }))

vi.mock('framer-motion', () => ({
  AnimatePresence: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  motion: new Proxy(
    {},
    {
      get:
        (_target, tag: string) =>
        ({ children, ...props }: React.HTMLAttributes<HTMLElement>) =>
          React.createElement(tag, props, children),
    },
  ),
  useReducedMotion: () => true,
}))

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string) => key,
  }),
}))

vi.mock('../../../hooks/useCapsuleResize', () => ({
  useCapsuleResize: () => ({ width: 200, height: 36 }),
}))

vi.mock('../../../lib/tauri', () => ({
  abortAskDictation: vi.fn().mockResolvedValue(undefined),
  abortRecording: vi.fn().mockResolvedValue(undefined),
  setActiveTranslationTarget: vi.fn().mockResolvedValue({
    targets: ['en', 'ja'],
    active_target: 'ja',
  }),
  setCapsuleAutoHide: vi.fn().mockResolvedValue(undefined),
  setSessionScene: vi.fn(),
  rememberSessionScene: vi.fn().mockResolvedValue(undefined),
  stopAskFlow: vi.fn().mockResolvedValue(undefined),
}))

vi.mock('@tauri-apps/api/core', () => ({
  invoke: vi.fn().mockResolvedValue(undefined),
}))

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
  useAppStore.setState(useAppStore.getInitialState())
})

describe('Capsule flow states', () => {
  beforeEach(() => {
    useAppStore.setState({
      pipelineState: 'idle',
      pipelineError: null,
      contextMenuOpen: false,
      contextMenuReady: false,
      translationTargetMenuOpen: false,
      activeVoiceMode: null,
      partialTranscript: '',
    })
  })

  it('renders preparing state', () => {
    useAppStore.setState({ pipelineState: 'preparing' })

    render(<Capsule />)

    expect(screen.getByText('capsule.preparing')).toBeInTheDocument()
  })

  it('renders transcribing state with partial transcript when available', () => {
    useAppStore.setState({
      pipelineState: 'transcribing',
      partialTranscript: 'hello world',
    })

    render(<Capsule />)

    expect(screen.getByText(/hello world/)).toBeInTheDocument()
  })

  it('shows partial Chinese and English text while recording instead of waiting for stop', () => {
    useAppStore.setState({
      pipelineState: 'recording',
      partialTranscript: '明天 review Uttervia 的设置',
    })
    render(<Capsule />)
    expect(screen.getByTestId('live-transcript')).toHaveTextContent('明天 review Uttervia 的设置')
  })

  it('scrolls a wrapped preview to the newest line before paint', () => {
    const positions: number[] = []
    function RecordingWithLayoutCheck() {
      const text = useAppStore((s) => s.partialTranscript)
      React.useLayoutEffect(() => {
        positions.push(screen.getByTestId('live-transcript').scrollTop)
      }, [text])
      return <CapsuleRecording />
    }
    const height = vi.spyOn(Element.prototype, 'scrollHeight', 'get').mockReturnValue(40)
    try {
      render(<RecordingWithLayoutCheck />)
      height.mockReturnValue(60)
      act(() => useAppStore.getState().setPartialTranscript('第一行\n第二行\n刚说的短句'))
      expect(positions).toEqual([40, 60])
    } finally {
      height.mockRestore()
    }
  })

  it('renders thinking state during polishing', () => {
    useAppStore.setState({ pipelineState: 'polishing' })

    render(<Capsule />)

    expect(screen.getByText('capsule.thinking')).toBeInTheDocument()
  })

  it('does not start dictation when the idle capsule is clicked', () => {
    const { container } = render(<Capsule />)
    const shell = container.querySelector('.jelly-capsule')
    expect(shell).toBeTruthy()

    const pointerUp = new Event('pointerup', { bubbles: true })
    Object.defineProperty(pointerUp, 'button', { value: 0 })
    fireEvent(shell as Element, pointerUp)

    expect(invoke).not.toHaveBeenCalledWith('start_recording')
  })

  it('labels a dedicated edit recording', () => {
    useAppStore.setState({ pipelineState: 'recording', editingSelection: true })
    render(<Capsule />)
    expect(screen.getByText('capsule.editSelection')).toBeInTheDocument()
  })

  it('only drags the edit notice from its background or text', async () => {
    const notice = { id: 'edited', word: '王立', remembered: false }
    useAppStore.setState({ editNotice: notice })
    render(<Capsule />)
    const status = screen.getByRole('status')
    const button = screen.getByRole('button', { name: 'capsule.rememberWord' })
    function pointer(target: Element, type: string, clientX: number) {
      fireEvent(target, new MouseEvent(type, { bubbles: true, button: 0, clientX }))
    }

    pointer(status, 'pointerdown', 20)
    pointer(status, 'pointermove', 22)
    pointer(status, 'pointerup', 22)
    fireEvent.click(status)
    expect(useAppStore.getState().editNotice).toEqual(notice)
    expect(invoke).not.toHaveBeenCalled()
    expect(startDragging).not.toHaveBeenCalled()

    pointer(button, 'pointerdown', 20)
    pointer(status, 'pointermove', 40)
    pointer(status, 'pointerup', 40)
    pointer(status, 'pointerdown', 20)
    pointer(status, 'pointermove', 40)
    await waitFor(() => expect(startDragging).toHaveBeenCalledTimes(1))
    pointer(status, 'pointerup', 40)
    expect(invoke).not.toHaveBeenCalled()
  })

  it('shows the language chip only while Translate is recording', () => {
    useAppStore.setState({
      pipelineState: 'recording',
      activeVoiceMode: 'dictate',
      config: {
        ...useAppStore.getState().config,
        translation: { targets: ['en', 'ja'], active_target: 'en' },
      },
    })
    const { rerender } = render(<Capsule />)

    expect(screen.queryByRole('button', { name: 'capsule.translationTarget en' })).toBeNull()

    useAppStore.setState({ activeVoiceMode: 'translate' })
    rerender(<Capsule />)
    expect(screen.getByRole('button', { name: 'capsule.translationTarget en' })).toBeInTheDocument()

    useAppStore.setState({ pipelineState: 'transcribing' })
    rerender(<Capsule />)
    expect(screen.queryByRole('button', { name: 'capsule.translationTarget en' })).toBeNull()
  })

  it('switches the active target without restarting or stopping recording', async () => {
    useAppStore.setState({
      pipelineState: 'recording',
      activeVoiceMode: 'translate',
      config: {
        ...useAppStore.getState().config,
        translation: { targets: ['en', 'ja'], active_target: 'en' },
      },
    })
    render(<Capsule />)

    fireEvent.pointerDown(screen.getByRole('button', { name: 'capsule.translationTarget en' }))
    fireEvent.click(screen.getByRole('button', { name: 'capsule.translationTarget en' }))
    fireEvent.click(screen.getByRole('menuitemradio', { name: '日本語' }))

    await waitFor(() => expect(setActiveTranslationTarget).toHaveBeenCalledWith('ja'))
    expect(invoke).not.toHaveBeenCalledWith('stop_recording')
    expect(invoke).not.toHaveBeenCalledWith('start_recording')
    expect(useAppStore.getState().config.translation.active_target).toBe('ja')
  })

  it('switches the scene for this dictation and can remember it for the app', async () => {
    const session = {
      enabled: true,
      choice: 'auto',
      sceneId: 'preset_chat',
      sceneName: 'Chat messages',
      origin: 'family' as const,
      autoSceneName: 'Chat messages',
      appLabel: 'Slack',
      canRemember: true,
    }
    vi.mocked(setSessionScene).mockResolvedValue({
      ...session,
      choice: 'preset_email',
      sceneId: 'preset_email',
      sceneName: 'Email',
      origin: 'session',
    })
    useAppStore.setState({
      pipelineState: 'recording',
      activeVoiceMode: 'dictate',
      sessionScene: session,
      config: {
        ...useAppStore.getState().config,
        custom_scenes: [
          {
            id: 'preset_chat',
            name: 'Chat messages',
            description: '',
            prompt_template: '',
            created_at: '',
            updated_at: '',
          },
          {
            id: 'preset_email',
            name: 'Email',
            description: '',
            prompt_template: '',
            created_at: '',
            updated_at: '',
          },
        ],
      },
    })
    render(<Capsule />)

    fireEvent.click(screen.getByRole('button', { name: 'Scene for this dictation Chat messages' }))
    expect(
      screen.getByRole('menuitemradio', { name: 'Automatic (Chat messages)' }),
    ).toHaveAttribute('aria-checked', 'true')
    fireEvent.click(screen.getByLabelText('Always use this choice in Slack'))
    fireEvent.click(screen.getByRole('menuitemradio', { name: 'Email' }))

    await waitFor(() => expect(rememberSessionScene).toHaveBeenCalledTimes(1))
    expect(setSessionScene).toHaveBeenCalledWith('preset_email')
    expect(invoke).not.toHaveBeenCalledWith('stop_recording')
    expect(useAppStore.getState().sessionScene?.sceneName).toBe('Email')
    expect(screen.queryByRole('menu')).toBeNull()
    expect(
      screen.getByRole('button', { name: 'Scene for this dictation Email' }),
    ).toBeInTheDocument()
  })

  it('hides the scene chip when scene adaptation is off or while translating', () => {
    useAppStore.setState({
      pipelineState: 'recording',
      activeVoiceMode: 'translate',
      sessionScene: {
        enabled: true,
        choice: 'auto',
        sceneId: null,
        sceneName: null,
        origin: null,
        autoSceneName: null,
        appLabel: 'Notes',
        canRemember: false,
      },
    })
    render(<Capsule />)
    expect(screen.queryByRole('button', { name: /Scene for this dictation/ })).toBeNull()
  })

  it('keeps the recording preview visible and closes the target menu on Escape', async () => {
    useAppStore.setState({
      pipelineState: 'recording',
      activeVoiceMode: 'translate',
      config: {
        ...useAppStore.getState().config,
        translation: { targets: ['en', 'ja'], active_target: 'en' },
      },
    })
    const { container } = render(<Capsule />)
    const chip = screen.getByRole('button', { name: 'capsule.translationTarget en' })

    fireEvent.click(chip)
    expect(screen.getByRole('menu', { name: 'capsule.translationTargets' })).toBeInTheDocument()

    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.queryByRole('menu', { name: 'capsule.translationTargets' })).toBeNull()
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'capsule.translationTarget en' })).toHaveFocus(),
    )

    const shell = container.querySelector('.jelly-capsule-active') as HTMLElement
    expect(shell.style.width).toBe('340px')
    expect(shell.style.height).toBe('88px')
  })
})
