import React from 'react'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Onboarding } from '../index'
import { loadLocalModels } from '../../../lib/localModels'
import { saveOnboardingConfig, saveOnboardingCompleted } from '../../../lib/tauri'

const mockStore = {
  onboardingStep: 1,
  setOnboardingStep: vi.fn(),
  setOnboardingCompleted: vi.fn(),
  sttTestStatus: 'idle',
  llmTestStatus: 'idle',
  onboardingMode: 'cloud',
  setOnboardingMode: vi.fn(),
  updateConfig: vi.fn(),
  setConfig: vi.fn(),
  setSavedConfig: vi.fn(),
  config: {},
}

vi.mock('framer-motion', () => ({
  AnimatePresence: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  motion: {
    div: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  },
}))

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en' } }),
}))

vi.mock('../OnboardingLayout', () => ({
  OnboardingLayout: ({
    children,
    onBack,
    onNext,
  }: {
    children: React.ReactNode
    onBack: () => void
    onNext: () => void
  }) => (
    <div>
      <button type="button" onClick={onBack}>
        Back
      </button>
      <button type="button" onClick={onNext}>
        Next
      </button>
      {children}
    </div>
  ),
}))

vi.mock('../ModelSetupStep', () => ({ ModelSetupStep: () => <div>Model setup</div> }))
vi.mock('../WelcomeStep', () => ({ WelcomeStep: () => <div>Welcome</div> }))
vi.mock('../AccountStep', () => ({ AccountStep: () => <div>Account</div> }))
vi.mock('../ModeSelectStep', () => ({ ModeSelectStep: () => <div>Mode</div> }))
vi.mock('../SttSetupStep', () => ({ SttSetupStep: () => <div>STT</div> }))
vi.mock('../LlmSetupStep', () => ({ LlmSetupStep: () => <div>LLM</div> }))
vi.mock('../PermissionsStep', () => ({ PermissionsStep: () => <div>Permissions</div> }))
vi.mock('../QuickTestStep', () => ({ QuickTestStep: () => <div>Quick Test</div> }))
vi.mock('../DoneStep', () => ({ DoneStep: () => <div>Done</div> }))

vi.mock('../../../stores/appStore', () => ({
  useAppStore: (selector: (state: typeof mockStore) => unknown) => selector(mockStore),
}))

vi.mock('../../../stores/authStore', () => ({
  useAuthStore: (selector: (state: { user: { id: string } }) => unknown) =>
    selector({ user: { id: 'test-user' } }),
}))

vi.mock('../../../lib/localModels', () => ({ loadLocalModels: vi.fn() }))

vi.mock('../../../lib/tauri', () => ({
  saveOnboardingConfig: vi.fn().mockResolvedValue({}),
  saveOnboardingCompleted: vi.fn().mockResolvedValue(undefined),
}))

beforeEach(() => {
  vi.clearAllMocks()
  mockStore.onboardingStep = 1
  mockStore.onboardingMode = 'cloud'
  mockStore.setOnboardingStep.mockReset()
})

afterEach(() => cleanup())

describe('Uttervia onboarding', () => {
  it('keeps onboarding open and reports a failed credential save', async () => {
    mockStore.onboardingStep = 3
    vi.mocked(saveOnboardingConfig).mockRejectedValueOnce(new Error('vault unavailable'))
    render(<Onboarding />)
    fireEvent.click(screen.getByRole('button', { name: 'Next' }))
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('vault unavailable'))
    expect(saveOnboardingCompleted).not.toHaveBeenCalled()
    expect(mockStore.setOnboardingCompleted).not.toHaveBeenCalled()
  })
  it('replaces the onboarding draft with sanitized settings before entering the app', async () => {
    mockStore.onboardingStep = 3
    const saved = { ...mockStore.config, stt_api_key: '', stt_custom_api_key: '', llm_api_key: '' }
    vi.mocked(saveOnboardingConfig).mockResolvedValueOnce(
      saved as Awaited<ReturnType<typeof saveOnboardingConfig>>,
    )
    render(<Onboarding />)
    fireEvent.click(screen.getByRole('button', { name: 'Next' }))
    await waitFor(() => expect(mockStore.setOnboardingCompleted).toHaveBeenCalledWith(true))
    expect(saveOnboardingCompleted).toHaveBeenCalled()
    expect(mockStore.setConfig).toHaveBeenCalledWith(saved)
    expect(mockStore.setSavedConfig).toHaveBeenCalledWith(saved)
  })
  it('returns from Permissions to Welcome without requiring an account', async () => {
    render(<Onboarding />)

    fireEvent.click(screen.getByRole('button', { name: 'Back' }))

    await waitFor(() => expect(mockStore.setOnboardingStep).toHaveBeenCalledWith(0))
  })

  it('returns from setup guidance to Permissions', async () => {
    mockStore.onboardingStep = 2
    render(<Onboarding />)

    fireEvent.click(screen.getByRole('button', { name: 'Back' }))

    await waitFor(() => expect(mockStore.setOnboardingStep).toHaveBeenCalledWith(1))
  })
  it('keeps setup incomplete when the downloaded models fail to load', async () => {
    mockStore.onboardingStep = 3
    vi.mocked(saveOnboardingConfig).mockResolvedValueOnce({
      stt_provider: 'local-model',
    } as Awaited<ReturnType<typeof saveOnboardingConfig>>)
    vi.mocked(loadLocalModels).mockRejectedValueOnce(new Error('model load failed'))
    render(<Onboarding />)
    fireEvent.click(screen.getByRole('button', { name: 'Next' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('model load failed')
    expect(saveOnboardingCompleted).not.toHaveBeenCalled()
    expect(mockStore.setOnboardingCompleted).not.toHaveBeenCalled()
  })
  it('finishes local setup with only speech recognition ready', async () => {
    mockStore.onboardingStep = 3
    vi.mocked(saveOnboardingConfig).mockResolvedValueOnce({
      stt_provider: 'local-model',
    } as Awaited<ReturnType<typeof saveOnboardingConfig>>)
    vi.mocked(loadLocalModels).mockResolvedValueOnce({
      asr: { state: 'ready', modelPath: '/qwen.gguf' },
      polish: { state: 'unloaded', modelPath: '' },
    })
    render(<Onboarding />)
    fireEvent.click(screen.getByRole('button', { name: 'Next' }))
    await waitFor(() => expect(mockStore.setOnboardingCompleted).toHaveBeenCalledWith(true))
    expect(loadLocalModels).toHaveBeenCalledWith('speech')
    expect(saveOnboardingCompleted).toHaveBeenCalled()
  })
})
