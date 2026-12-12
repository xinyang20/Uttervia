import { StrictMode } from 'react'
import { act, cleanup, render, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useTauriEvents } from '../useTauriEvents'
import { useAppStore } from '../../stores/appStore'
import { useCloudServiceStore } from '../../stores/cloudServiceStore'
import { usePipelineFailureStore } from '../../stores/pipelineFailureStore'
import { toast } from '../../components/toast-service'

const eventListeners = vi.hoisted(() => new Map<string, (event: { payload: unknown }) => void>())
const invalidateCloudSessionOnce = vi.hoisted(() => vi.fn().mockResolvedValue(undefined))
const refreshSubscription = vi.hoisted(() => vi.fn().mockResolvedValue(undefined))

vi.mock('@tauri-apps/api/event', () => ({
  listen: vi.fn((event: string, handler: (event: { payload: unknown }) => void) => {
    eventListeners.set(event, handler)
    return Promise.resolve(vi.fn())
  }),
}))

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}))

vi.mock('../../i18n', () => ({
  default: {
    language: 'en',
    changeLanguage: vi.fn(),
  },
}))

vi.mock('../../lib/tauri', () => ({
  getHistory: vi.fn().mockResolvedValue([]),
}))

vi.mock('../../components/toast-service', () => ({
  toast: vi.fn(),
}))

vi.mock('../../lib/cloud-session', () => ({
  invalidateCloudSessionOnce,
}))

vi.mock('../../stores/authStore', () => ({
  useAuthStore: {
    getState: () => ({
      user: { id: 'user-1' },
      refreshSubscription,
    }),
  },
}))

function HookHarness({ withHistory = true }: { withHistory?: boolean }) {
  useTauriEvents(withHistory)
  return null
}

describe('useTauriEvents', () => {
  beforeEach(() => {
    eventListeners.clear()
    usePipelineFailureStore.getState().clearFailure()
    useAppStore.setState({
      hotkeyRegistrationError: null,
      lastContext: null,
      activeVoiceMode: null,
    })
    useCloudServiceStore.setState({ incident: null })
  })

  afterEach(() => {
    cleanup()
    vi.clearAllMocks()
  })

  it('updates a full history with one event and does not register history listeners in the capsule', async () => {
    const { getHistory } = await import('../../lib/tauri')
    const base = {
      id: 1,
      created_at: '2026-11-12T06:00:00Z',
      raw_text: 'test',
      polished_text: 'test',
    } as import('../../stores/appStore').HistoryEntry
    useAppStore.setState({
      history: Array.from({ length: 5000 }, (_, i) => ({ ...base, id: 5000 - i })),
    })
    const main = render(<HookHarness />)
    await waitFor(() => expect(eventListeners.has('history:added')).toBe(true))
    act(() =>
      eventListeners.get('history:added')?.({
        payload: { entry: { ...base, id: 5001 }, limit: 5000, days: 0 },
      }),
    )
    expect(useAppStore.getState().history).toHaveLength(5000)
    expect(useAppStore.getState().history[0].id).toBe(5001)
    expect(useAppStore.getState().history[4999].id).toBe(2)
    expect(getHistory).not.toHaveBeenCalled()
    main.unmount()
    eventListeners.clear()
    render(<HookHarness withHistory={false} />)
    await waitFor(() => expect(eventListeners.has('stt:partial')).toBe(true))
    expect(eventListeners.has('history:added')).toBe(false)
    useAppStore.setState({ history: [] })
  })

  it('clears hotkey registration errors when the backend reports recovery', async () => {
    render(<HookHarness />)

    await waitFor(() => {
      expect(eventListeners.has('hotkey:registration-failed')).toBe(true)
    })

    act(() => {
      eventListeners.get('hotkey:registration-failed')?.({ payload: 'Shortcut occupied' })
    })
    expect(useAppStore.getState().hotkeyRegistrationError).toBe('Shortcut occupied')

    await waitFor(() => {
      expect(eventListeners.has('hotkey:registration-recovered')).toBe(true)
    })

    act(() => {
      eventListeners.get('hotkey:registration-recovered')?.({ payload: undefined })
    })
    expect(useAppStore.getState().hotkeyRegistrationError).toBeNull()
  })

  it('keeps NSError details available in the main window after the short capsule error ends', async () => {
    render(<HookHarness />)
    await waitFor(() => expect(eventListeners.has('pipeline:error')).toBe(true))
    const details =
      'Apple Speech failed: NSError domain=kAFAssistantErrorDomain code=1101: recognition failed'
    act(() => {
      eventListeners.get('pipeline:error')?.({ payload: { code: 'stt_failed', details } })
    })
    expect(useAppStore.getState().pipelineError).toBe('capsule.errors.stt_failed')
    expect(usePipelineFailureStore.getState().failure).toEqual({
      message: 'capsule.errors.stt_failed',
      details,
    })
    expect(toast).toHaveBeenCalledWith(`capsule.errors.stt_failed\n${details}`, 'error')
    act(() => useAppStore.getState().setPipelineError(null))
    expect(usePipelineFailureStore.getState().failure?.details).toBe(details)
    act(() => eventListeners.get('pipeline:state')?.({ payload: 'outputting' }))
    expect(usePipelineFailureStore.getState().failure).toBeNull()
  })

  it('clears stale errors and text before a shortcut starts another recording', async () => {
    useAppStore.setState({
      pipelineError: 'Previous failure',
      partialTranscript: '上一段预览',
      finalTranscript: '上一段结果',
      polishedText: '上一次润色',
    })
    render(<HookHarness />)

    await waitFor(() => {
      expect(eventListeners.has('pipeline:state')).toBe(true)
    })

    act(() => {
      eventListeners.get('pipeline:state')?.({ payload: 'preparing' })
    })

    expect(useAppStore.getState()).toMatchObject({
      pipelineError: null,
      partialTranscript: '',
      finalTranscript: '',
      polishedText: '',
    })
    act(() => {
      eventListeners.get('pipeline:state')?.({ payload: 'recording' })
      eventListeners.get('stt:partial')?.({ payload: '本次预览' })
    })
    expect(useAppStore.getState().partialTranscript).toBe('本次预览')
  })

  it('forwards one Rust session-invalid event to the shared coordinator in Strict Mode', async () => {
    render(
      <StrictMode>
        <HookHarness />
      </StrictMode>,
    )

    await waitFor(() => {
      expect(eventListeners.has('auth:session-invalid')).toBe(true)
    })

    act(() => {
      eventListeners.get('auth:session-invalid')?.({ payload: undefined })
    })

    expect(invalidateCloudSessionOnce).toHaveBeenCalledTimes(1)
  })

  it('stores only the safe context summary emitted for the completed operation', async () => {
    render(<HookHarness />)

    await waitFor(() => {
      expect(eventListeners.has('pipeline:context')).toBe(true)
    })

    act(() => {
      eventListeners.get('pipeline:context')?.({
        payload: {
          profileId: 'chat.slack',
          family: 'work_chat',
          appLabel: 'Slack',
          iconKey: 'slack',
          overrideId: 'slack',
        },
      })
    })

    expect(useAppStore.getState().lastContext).toEqual({
      profileId: 'chat.slack',
      family: 'work_chat',
      appLabel: 'Slack',
      iconKey: 'slack',
      overrideId: 'slack',
    })
  })

  it('tracks the operation voice mode without inferring it from pipeline state', async () => {
    render(<HookHarness />)

    await waitFor(() => {
      expect(eventListeners.has('pipeline:voice_mode')).toBe(true)
    })

    act(() => {
      eventListeners.get('pipeline:voice_mode')?.({ payload: 'translate' })
    })
    expect(useAppStore.getState().activeVoiceMode).toBe('translate')

    act(() => {
      eventListeners.get('pipeline:voice_mode')?.({ payload: null })
    })
    expect(useAppStore.getState().activeVoiceMode).toBeNull()
  })

  it('shows a persistent incident only for a failing managed-cloud provider', async () => {
    useAppStore.setState((state) => ({
      config: { ...state.config, stt_provider: 'cloud', llm_provider: 'deepseek' },
    }))
    render(<HookHarness />)
    await waitFor(() => expect(eventListeners.has('pipeline:error')).toBe(true))

    act(() => {
      eventListeners.get('pipeline:error')?.({
        payload: { code: 'stt_failed', details: 'HTTP 503' },
      })
    })

    expect(useCloudServiceStore.getState().incident).toMatchObject({
      kind: 'stt',
      code: 'stt_failed',
    })
  })

  it('does not mislabel BYOK failures or quota errors as a cloud outage', async () => {
    useAppStore.setState((state) => ({
      config: { ...state.config, stt_provider: 'openai-whisper', llm_provider: 'deepseek' },
    }))
    render(<HookHarness />)
    await waitFor(() => expect(eventListeners.has('pipeline:error')).toBe(true))

    act(() => {
      eventListeners.get('pipeline:error')?.({ payload: { code: 'stt_failed' } })
    })
    expect(useCloudServiceStore.getState().incident).toBeNull()

    useAppStore.setState((state) => ({
      config: { ...state.config, stt_provider: 'cloud' },
    }))
    act(() => {
      eventListeners.get('pipeline:error')?.({ payload: { code: 'stt_quota_exceeded' } })
    })
    expect(useCloudServiceStore.getState().incident).toBeNull()
  })

  it('clears an old incident when the user starts a manual retry', async () => {
    useCloudServiceStore.setState({
      incident: { kind: 'llm', code: 'llm_failed', occurredAt: '2026-08-26T10:00:00.000Z' },
    })
    render(<HookHarness />)
    await waitFor(() => expect(eventListeners.has('pipeline:state')).toBe(true))

    act(() => {
      eventListeners.get('pipeline:state')?.({ payload: 'preparing' })
    })
    expect(useCloudServiceStore.getState().incident).toBeNull()
  })

  it('shows deadline warnings and explains an automatic graceful stop', async () => {
    render(<HookHarness />)

    await waitFor(() => {
      expect(eventListeners.has('recording:deadline-warning')).toBe(true)
      expect(eventListeners.has('recording:deadline-reached')).toBe(true)
    })

    const base = {
      sessionId: 7,
      recordingKind: 'dictation',
      effectiveMaxSeconds: 600,
      providerId: 'cloud',
      explanationKey: 'recordingLimits.reasons.managedCapability',
    }
    act(() => {
      eventListeners.get('recording:deadline-warning')?.({
        payload: { ...base, secondsRemaining: 10 },
      })
      eventListeners.get('recording:deadline-reached')?.({ payload: base })
    })

    expect(toast).toHaveBeenNthCalledWith(1, 'recordingLimits.deadlineWarning', 'info')
    expect(toast).toHaveBeenNthCalledWith(2, 'recordingLimits.deadlineReached', 'info')
  })

  it('refreshes managed usage after output without polling idle windows', async () => {
    useAppStore.setState({
      config: {
        ...useAppStore.getState().config,
        stt_provider: 'cloud',
      },
    })
    render(<HookHarness />)

    await waitFor(() => expect(eventListeners.has('pipeline:state')).toBe(true))
    act(() => {
      eventListeners.get('pipeline:state')?.({ payload: 'preparing' })
      eventListeners.get('pipeline:state')?.({ payload: 'recording' })
      eventListeners.get('pipeline:state')?.({ payload: 'idle' })
    })

    expect(refreshSubscription).toHaveBeenCalledTimes(1)

    act(() => {
      eventListeners.get('pipeline:state')?.({ payload: 'idle' })
    })
    expect(refreshSubscription).toHaveBeenCalledTimes(1)
  })
})
