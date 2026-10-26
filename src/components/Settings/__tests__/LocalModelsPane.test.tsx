import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LocalModelsPane } from '../LocalModelsPane'
import { DEFAULT_LOCAL_MODELS, useAppStore } from '../../../stores/appStore'
import { getConfig } from '../../../lib/tauri'
import {
  getLocalModelStatus,
  loadLocalModels,
  scanLocalModels,
  unloadLocalModels,
  type LocalModelsStatus,
} from '../../../lib/localModels'

vi.mock('../../ModelDownload', () => ({ ModelDownload: () => null }))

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
    fireEvent.click(screen.getByRole('button', { name: 'Scan directory' }))
    await waitFor(() => expect(scanLocalModels).toHaveBeenCalledWith('/models'))
    await waitFor(() =>
      expect(screen.getByRole('combobox', { name: 'Speech recognition model' })).toHaveValue(
        '/models/qwen17.gguf',
      ),
    )
    expect(useAppStore.getState().config.local_models.asr_projector_path).toBe(
      '/models/projector17.gguf',
    )
    expect(screen.getByRole('button', { name: 'Load models' })).toBeDisabled()
    expect(loadLocalModels).not.toHaveBeenCalled()
    fireEvent.change(screen.getByRole('combobox', { name: 'Speech recognition model' }), {
      target: { value: '/models/fun.gguf' },
    })
    expect(useAppStore.getState().config.local_models.asr_engine).toBe('fun-asr-nano')
    expect(useAppStore.getState().config.local_models.asr_projector_path).toBe('')
  })

  it('shows actual load failures and refreshes the generated key without saving other drafts', async () => {
    const config = {
      ...useAppStore.getState().config,
      local_models: {
        ...DEFAULT_LOCAL_MODELS,
        asr_model_path: '/models/fun.gguf',
        asr_engine: 'fun-asr-nano' as const,
        polish_model_dir: '/other/gemma',
      },
    }
    useAppStore.setState({ config: { ...config, auto_start: true }, savedConfig: config })
    vi.mocked(loadLocalModels).mockResolvedValue({
      asr: {
        state: 'error',
        modelPath: '/models/fun.gguf',
        message: 'Fun-ASR-Nano is not supported by this runtime',
      },
      polish: { state: 'ready', modelPath: '/other/gemma' },
      api: { url: 'http://127.0.0.1:8765/v1', running: true },
    })
    vi.mocked(getConfig).mockResolvedValue({
      ...config,
      local_models: { ...config.local_models, api_key: 'generated-test-key' },
    })
    render(<LocalModelsPane />)
    fireEvent.click(screen.getByRole('button', { name: 'Load models' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Fun-ASR-Nano is not supported by this runtime',
    )
    await waitFor(() => expect(screen.getByLabelText('API key')).toHaveValue('generated-test-key'))
    expect(useAppStore.getState().config.auto_start).toBe(true)
    expect(useAppStore.getState().savedConfig?.auto_start).toBe(false)
    expect(useAppStore.getState().savedConfig?.local_models.api_key).toBe('generated-test-key')
    expect(screen.getByText('http://127.0.0.1:8765/v1')).toBeInTheDocument()
    expect(screen.getByLabelText('API key')).toHaveAttribute('type', 'password')
    fireEvent.click(screen.getByRole('button', { name: 'Show' }))
    expect(screen.getByLabelText('API key')).toHaveAttribute('type', 'text')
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
