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

import i18n from '../../../i18n'
import {
  getModelDownloadInfo,
  getModelDownloadSize,
  getModelDownloadStatus,
  startModelDownload,
} from '../../../lib/modelDownloads'

vi.mock('../../../lib/modelDownloads', () => ({
  getModelDownloadInfo: vi.fn(),
  getModelDownloadSize: vi.fn(),
  getModelDownloadStatus: vi.fn(),
  startModelDownload: vi.fn(),
  cancelModelDownload: vi.fn(),
}))
vi.mock('../../WritingRuntimeNotice', () => ({ WritingRuntimeNotice: () => null }))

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

const baseInfo = { directory: '/models', engineReady: true, runtimeReady: true }
const speech = {
  name: 'Qwen',
  kind: 'qwen3-asr' as const,
  path: '/speech',
  projectorPath: '/projector',
}
const installed = { ...baseInfo, speech, writing: '/gemma' }
function configureBoth() {
  const config = {
    ...useAppStore.getState().config,
    local_models: {
      ...DEFAULT_LOCAL_MODELS,
      root_dir: '/models',
      asr_model_path: speech.path,
      asr_projector_path: speech.projectorPath,
      polish_model_dir: installed.writing,
    },
  }
  useAppStore.setState({ config, savedConfig: config })
  vi.mocked(getModelDownloadInfo).mockResolvedValue(installed)
}
const button = (name: string) => screen.getByRole('button', { name })
const toggle = (name: string) => fireEvent.click(screen.getByRole('checkbox', { name }))

beforeEach(async () => {
  vi.resetAllMocks()
  await i18n.changeLanguage('en')
  vi.mocked(getModelDownloadStatus).mockResolvedValue([])
  vi.mocked(getModelDownloadInfo).mockResolvedValue(baseInfo)
  vi.mocked(getModelDownloadSize).mockResolvedValue(1e9)
  vi.mocked(startModelDownload).mockResolvedValue([])
  vi.mocked(loadLocalModels).mockResolvedValue(unloaded)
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
  it('allows an Apple Speech user to prepare only the writing model', async () => {
    useAppStore.getState().updateConfig({ stt_provider: 'apple-speech' })
    render(<LocalModelsPane />)
    await screen.findByText(/2.00 GB/)
    toggle('Speech model')
    fireEvent.click(button('Download selected'))
    await waitFor(() =>
      expect(startModelDownload).toHaveBeenCalledWith('/models', 'hugging-face', false, true),
    )
    expect(screen.queryByRole('radio')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Load speech model' })).toBeNull()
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
    fireEvent.click(screen.getByRole('button', { name: 'Advanced settings' }))
    expect(button('Load selected')).toBeDisabled()
    expect(loadLocalModels).not.toHaveBeenCalled()
    selectByValue(
      screen.getByRole('combobox', { name: 'Speech recognition model' }),
      '/models/fun.gguf',
    )
    expect(useAppStore.getState().config.local_models.asr_engine).toBe('fun-asr-nano')
    expect(useAppStore.getState().config.local_models.asr_projector_path).toBe('')
  })

  it.each([
    ['all', null],
    ['writing', 'Speech model'],
    ['speech', 'Writing model'],
  ] as const)('loads and unloads the checked models only (%s)', async (target, excluded) => {
    configureBoth()
    render(<LocalModelsPane />)
    await screen.findByText('Qwen')
    expect(screen.getAllByRole('checkbox')).toHaveLength(2)
    for (const input of screen.getAllByRole('checkbox')) expect(input).toBeChecked()
    if (excluded) toggle(excluded)
    await act(async () => {
      fireEvent.click(button('Load selected'))
    })
    expect(loadLocalModels).toHaveBeenCalledWith(target)
    await act(async () => {
      fireEvent.click(button('Unload selected'))
    })
    expect(unloadLocalModels).toHaveBeenCalledWith(target)
    expect(getModelDownloadSize).not.toHaveBeenCalled()
    expect(startModelDownload).not.toHaveBeenCalled()
    expect(screen.queryByLabelText('API key')).not.toBeInTheDocument()
  })

  it('disables actions with no selection and keeps the unchecked model unchanged on rescan', async () => {
    configureBoth()
    vi.mocked(scanLocalModels).mockResolvedValue([
      { ...speech, path: '/another' },
      { name: 'New Gemma', kind: 'gemma', path: '/new-gemma' },
    ])
    render(<LocalModelsPane />)
    await screen.findByText('Qwen')
    toggle('Speech model')
    toggle('Writing model')
    expect(button('Load selected')).toBeDisabled()
    expect(button('Unload selected')).toBeDisabled()
    fireEvent.click(button('Existing models and paths'))
    expect(button('Scan directory')).toBeDisabled()
    toggle('Writing model')
    await act(async () => {
      fireEvent.click(button('Scan directory'))
    })
    expect(useAppStore.getState().config.local_models).toMatchObject({
      asr_model_path: '/speech',
      asr_projector_path: '/projector',
      polish_model_dir: '/new-gemma',
    })
    expect(screen.queryByLabelText('Speech recognition model')).toBeNull()
    expect(button('Change models')).toBeDisabled()
  })

  it('downloads only the missing part and loads only the installed part', async () => {
    configureBoth()
    vi.mocked(getModelDownloadInfo).mockResolvedValue({ ...baseInfo, speech })
    render(<LocalModelsPane />)
    await screen.findByText(/To download 1/)
    await act(async () => {
      fireEvent.click(button('Load installed selection'))
    })
    expect(loadLocalModels).toHaveBeenCalledWith('speech')
    await act(async () => {
      fireEvent.click(button('Download selected'))
    })
    expect(startModelDownload).toHaveBeenCalledWith('/models', 'hugging-face', false, true)
  })

  it('uses checked local files without starting a transfer or editing the other model', async () => {
    vi.mocked(getModelDownloadInfo).mockResolvedValue(installed)
    render(<LocalModelsPane />)
    await screen.findByText('Qwen')
    toggle('Speech model')
    expect(useAppStore.getState().config.local_models.polish_model_dir).toBe('')
    fireEvent.click(button('Use selected'))
    expect(useAppStore.getState().config.local_models).toMatchObject({
      asr_model_path: '',
      polish_model_dir: '/gemma',
    })
    expect(startModelDownload).not.toHaveBeenCalled()
  })
  it('switches only the checked custom model to the recommended one', async () => {
    configureBoth()
    render(<LocalModelsPane />)
    await screen.findByText('Qwen')
    fireEvent.click(button('Change models'))
    await screen.findByText(/2.00 GB/)
    toggle('Writing model')
    expect(screen.queryByRole('button', { name: 'Load selected' })).toBeNull()
    await act(async () => {
      fireEvent.click(button('Download selected'))
    })
    expect(startModelDownload).toHaveBeenCalledWith('/models', 'hugging-face', true, false)
    expect(useAppStore.getState().config.local_models.polish_model_dir).toBe('/gemma')
  })

  it('can reuse both recommended models without fetching remote metadata', async () => {
    configureBoth()
    vi.mocked(getModelDownloadInfo).mockResolvedValue({
      ...installed,
      recommendedSpeech: true,
      recommendedWriting: true,
    })
    render(<LocalModelsPane />)
    await screen.findByText('Qwen')
    fireEvent.click(button('Change models'))
    await act(async () => {
      fireEvent.click(button('Use selected'))
    })
    expect(startModelDownload).toHaveBeenCalledWith('/models', 'hugging-face', true, true)
    expect(getModelDownloadSize).not.toHaveBeenCalled()
  })

  it('does not report an unloaded runtime as ready when the command rejects', async () => {
    configureBoth()
    vi.mocked(loadLocalModels).mockRejectedValue(new Error('llama-server was not found'))
    render(<LocalModelsPane />)
    await screen.findByText('Qwen')
    fireEvent.click(button('Load selected'))
    expect(await screen.findByRole('alert')).toHaveTextContent('llama-server was not found')
    expect(screen.queryByText('Ready')).not.toBeInTheDocument()
    expect(getConfig).not.toHaveBeenCalled()
  })
})
