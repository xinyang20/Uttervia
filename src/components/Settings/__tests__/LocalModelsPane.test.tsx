import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LocalModelsPane } from '../LocalModelsPane'
import { DEFAULT_LOCAL_MODELS, useAppStore } from '../../../stores/appStore'
import { getConfig } from '../../../lib/tauri'
import { selectByValue } from '../../../test-utils/select'
import {
  getLocalModelStatus,
  loadLocalModels,
  scanLocalModels,
  unloadLocalModels,
  type LocalModelsStatus,
} from '../../../lib/localModels'

vi.mock('../../ModelDownload', () => ({
  ModelDownload: ({ writing }: { writing: boolean }) => (
    <span>{writing ? 'writing download' : 'speech download'}</span>
  ),
}))
vi.mock('../../WritingRuntimeNotice', () => ({ WritingRuntimeNotice: () => null }))

vi.mock('react-i18next', () => ({ useTranslation: () => ({ i18n: { language: 'en' } }) }))
vi.mock('../../../lib/tauri', () => ({ getConfig: vi.fn() }))
vi.mock('../../../lib/localModels', () => ({
  getLocalModelStatus: vi.fn(),
  loadLocalModels: vi.fn(),
  scanLocalModels: vi.fn(),
  unloadLocalModels: vi.fn(),
}))
const unloaded: LocalModelsStatus = {
  asr: { state: 'unloaded', modelPath: '' },
  polish: { state: 'unloaded', modelPath: '' },
}

beforeEach(() => {
  vi.clearAllMocks()
  useAppStore.setState(useAppStore.getInitialState())
  const config = {
    ...useAppStore.getState().config,
    local_models: { ...DEFAULT_LOCAL_MODELS, root_dir: '/models' },
  }
  useAppStore.setState({ config, savedConfig: config })
  vi.mocked(getLocalModelStatus).mockResolvedValue(unloaded)
  vi.mocked(unloadLocalModels).mockResolvedValue(undefined)
})

afterEach(() => cleanup())

describe('LocalModelsPane', () => {
  it('allows an Apple Speech user to prepare only the writing model', () => {
    useAppStore
      .getState()
      .updateConfig({ stt_provider: 'apple-speech', local_models: { ...DEFAULT_LOCAL_MODELS } })
    render(<LocalModelsPane />)
    expect(screen.getByText('speech download')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('radio', { name: 'Writing and selection editing' }))
    expect(screen.getByText('writing download')).toBeInTheDocument()
  })
  it('scans the configured directory, prefers Qwen 1.7B, and requires saving before loading', async () => {
    vi.mocked(scanLocalModels).mockResolvedValue([
      {
        name: 'Qwen3-ASR-0.6B-Q4.gguf',
        kind: 'qwen3-asr',
        path: '/models/qwen06.gguf',
        projectorPath: '/models/projector06.gguf',
      },
      { name: 'Fun-ASR-Nano.gguf', kind: 'fun-asr-nano', path: '/models/fun.gguf' },
      {
        name: 'Qwen3-ASR-1.7B-Q4.gguf',
        kind: 'qwen3-asr',
        path: '/models/qwen17.gguf',
        projectorPath: '/models/projector17.gguf',
      },
      { name: 'Gemma4 E2B', kind: 'gemma', path: '/models/gemma' },
    ])
    render(<LocalModelsPane />)
    expect(screen.queryByRole('button', { name: 'Scan directory' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Existing models and paths' }))
    expect(screen.getByLabelText('Custom speech engine (optional)')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Scan directory' }))
    await waitFor(() => expect(scanLocalModels).toHaveBeenCalledWith('/models'))
    await waitFor(() =>
      expect(screen.getByRole('combobox', { name: 'Speech recognition model' })).toHaveAttribute(
        'data-value',
        '/models/qwen17.gguf',
      ),
    )
    expect(useAppStore.getState().config.local_models.asr_projector_path).toBe(
      '/models/projector17.gguf',
    )
    expect(screen.getByRole('button', { name: 'Load models' })).toBeDisabled()
    expect(loadLocalModels).not.toHaveBeenCalled()
    selectByValue(
      screen.getByRole('combobox', { name: 'Speech recognition model' }),
      '/models/fun.gguf',
    )
    expect(useAppStore.getState().config.local_models.asr_engine).toBe('fun-asr-nano')
    expect(useAppStore.getState().config.local_models.asr_projector_path).toBe('')
  })

  it('loads the models without exposing a service address or keys', async () => {
    const config = {
      ...useAppStore.getState().config,
      local_models: { ...DEFAULT_LOCAL_MODELS, asr_model_path: '/speech' },
    }
    useAppStore.setState({ config, savedConfig: config })
    vi.mocked(loadLocalModels).mockResolvedValue({
      asr: { state: 'ready', modelPath: '/speech' },
      polish: { state: 'unloaded', modelPath: '' },
    })
    render(<LocalModelsPane />)
    fireEvent.click(screen.getByRole('button', { name: 'Load models' }))
    await waitFor(() => expect(loadLocalModels).toHaveBeenCalledWith('speech'))
    expect(screen.queryByLabelText('API key')).not.toBeInTheDocument()
    expect(screen.queryByText('Use from other apps')).not.toBeInTheDocument()
  })

  it('allows writing preparation with no downloaded models and keeps speech separate', async () => {
    vi.mocked(loadLocalModels).mockResolvedValue(unloaded)
    render(<LocalModelsPane />)
    expect(screen.getByRole('button', { name: 'Load models' })).toBeDisabled()
    fireEvent.click(screen.getByRole('radio', { name: 'Writing and selection editing' }))
    fireEvent.click(screen.getByRole('button', { name: 'Load models' }))
    await waitFor(() => expect(loadLocalModels).toHaveBeenCalledWith('writing'))
  })

  it('does not report an unloaded runtime as ready when the command rejects', async () => {
    const config = {
      ...useAppStore.getState().config,
      local_models: { ...DEFAULT_LOCAL_MODELS, asr_model_path: '/models/qwen17.gguf' },
    }
    useAppStore.setState({ config, savedConfig: config })
    vi.mocked(loadLocalModels).mockRejectedValue(new Error('llama-server was not found'))
    render(<LocalModelsPane />)
    fireEvent.click(screen.getByRole('button', { name: 'Load models' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('llama-server was not found')
    expect(screen.queryByText(/· Ready/)).not.toBeInTheDocument()
    expect(getConfig).not.toHaveBeenCalled()
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Unload models' }))
    })
    expect(unloadLocalModels).toHaveBeenCalled()
  })
})
