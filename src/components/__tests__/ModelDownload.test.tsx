import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ModelDownload } from '../ModelDownload'
import { ModelSetupStep } from '../Onboarding/ModelSetupStep'
import { useAppStore } from '../../stores/appStore'
import { optionLabels, selectByValue } from '../../test-utils/select'
import {
  getModelDownloadInfo,
  getModelDownloadSize,
  getModelDownloadStatus,
  startModelDownload,
  cancelModelDownload,
  type DownloadStatus,
} from '../../lib/modelDownloads'
import { scanLocalModels } from '../../lib/localModels'
import '../../i18n'

vi.mock('../../lib/localModels', () => ({ scanLocalModels: vi.fn() }))

vi.mock('@tauri-apps/plugin-opener', () => ({ revealItemInDir: vi.fn(), openUrl: vi.fn() }))
vi.mock('../../lib/modelDownloads', () => ({
  getModelDownloadInfo: vi.fn(),
  getModelDownloadSize: vi.fn(),
  getModelDownloadStatus: vi.fn(),
  startModelDownload: vi.fn(),
  cancelModelDownload: vi.fn(),
}))
const info = { directory: '/models', engineReady: true, runtimeReady: false }
const running: DownloadStatus = {
  id: 'download-1',
  state: 'downloading',
  directory: '/models',
  total: 1e9,
  downloaded: 0.3e9,
  file: 'sample',
  source: 'hugging-face',
  writing: false,
}
const queued: DownloadStatus = {
  ...running,
  writing: true,
  state: 'queued',
  id: 'download-2',
  downloaded: 0,
  total: 0,
}
const speech = {
  name: 'Qwen',
  kind: 'qwen3-asr' as const,
  path: '/models/Qwen.gguf',
  projectorPath: '/models/mmproj.gguf',
}
beforeEach(() => {
  vi.resetAllMocks()
  useAppStore.setState(useAppStore.getInitialState())
  useAppStore.getState().updateConfig({ stt_provider: 'local-model' })
  vi.mocked(getModelDownloadInfo).mockResolvedValue(info)
  vi.mocked(getModelDownloadSize).mockImplementation(async (source, writing) =>
    writing ? 4e9 : source === 'modelscope' ? 3e9 : 2e9,
  )
  vi.mocked(getModelDownloadStatus).mockResolvedValue([])
  vi.mocked(startModelDownload).mockResolvedValue([running, queued])
})
afterEach(cleanup)
const download = () => screen.getByRole('button', { name: '下载所选模型' })
describe('combined model setup', () => {
  it('defaults to both models and updates the total for the selected source', async () => {
    render(<ModelSetupStep busy={false} onBusy={vi.fn()} />)
    await screen.findByText(/6.15 GB/)
    expect(screen.getByRole('checkbox', { name: '语音识别模型' })).toBeChecked()
    expect(screen.getByRole('checkbox', { name: '文字处理模型' })).toBeChecked()
    fireEvent.click(screen.getByRole('button', { name: '下载设置' }))
    const sources = screen.getByRole('combobox', { name: '下载来源' })
    expect(optionLabels(sources)).toHaveLength(3)
    selectByValue(sources, 'modelscope')
    await screen.findByText(/7.15 GB/)
    expect(startModelDownload).not.toHaveBeenCalled()
    fireEvent.click(download())
    await waitFor(() =>
      expect(startModelDownload).toHaveBeenCalledWith('/models', 'modelscope', true, true),
    )
    expect(sources).toBeDisabled()
  })
  it('scans only checked models during onboarding', async () => {
    vi.mocked(scanLocalModels).mockResolvedValue([
      speech,
      { name: 'Gemma', kind: 'gemma', path: '/models/gemma' },
    ])
    render(<ModelSetupStep busy={false} onBusy={vi.fn()} />)
    await screen.findByText(/6.15 GB/)
    fireEvent.click(screen.getByRole('checkbox', { name: '语音识别模型' }))
    fireEvent.click(screen.getByRole('button', { name: '使用已有模型' }))
    fireEvent.change(screen.getByLabelText('已有模型目录'), { target: { value: '/models' } })
    fireEvent.click(screen.getByRole('button', { name: '查找所选模型' }))
    await waitFor(() =>
      expect(useAppStore.getState().config.local_models).toMatchObject({
        asr_model_path: '',
        polish_model_dir: '/models/gemma',
      }),
    )
    expect(startModelDownload).not.toHaveBeenCalled()
  })
  it('skips the writing model and its runtime when deselected', async () => {
    render(<ModelDownload />)
    await screen.findByText(/6.15 GB/)
    fireEvent.click(screen.getByRole('checkbox', { name: '文字处理模型' }))
    await screen.findByText(/已选 1 个模型 · 2.00 GB/)
    expect(screen.queryByText(/150 MB/)).toBeNull()
    fireEvent.click(download())
    expect(startModelDownload).toHaveBeenCalledWith('/models', 'hugging-face', true, false)
  })
  it('supports only writing, and no download when both are unchecked', async () => {
    render(<ModelDownload onBusy={vi.fn()} />)
    await screen.findByText(/6.15 GB/)
    fireEvent.click(screen.getByRole('checkbox', { name: '语音识别模型' }))
    expect(screen.getByText(/本机听写需要语音模型/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('checkbox', { name: '文字处理模型' }))
    expect(screen.queryByRole('button', { name: '下载所选模型' })).toBeNull()
    fireEvent.click(screen.getByRole('checkbox', { name: '文字处理模型' }))
    fireEvent.click(download())
    expect(startModelDownload).toHaveBeenCalledWith('/models', 'hugging-face', false, true)
  })
  it('cancels only the queued job and lets onboarding advance during background writing', async () => {
    const onBusy = vi.fn()
    vi.mocked(getModelDownloadStatus).mockResolvedValue([running, queued])
    render(<ModelDownload onBusy={onBusy} />)
    fireEvent.click(await screen.findByRole('button', { name: '取消下载 文字处理模型' }))
    expect(cancelModelDownload).toHaveBeenCalledWith(queued.id)
    await waitFor(() => expect(onBusy).toHaveBeenLastCalledWith(true))
    vi.mocked(getModelDownloadInfo).mockResolvedValue({ ...info, speech })
    vi.mocked(getModelDownloadStatus).mockResolvedValue([
      { ...running, state: 'complete' },
      { ...queued, state: 'downloading' },
    ])
    await waitFor(() => expect(onBusy).toHaveBeenLastCalledWith(false))
    await waitFor(() =>
      expect(useAppStore.getState().config.local_models.asr_projector_path).toBe(
        speech.projectorPath,
      ),
    )
    expect(screen.getByRole('progressbar')).not.toHaveAttribute('value')
  })
  it('uses installed models offline without replacing a manual selection', async () => {
    vi.mocked(getModelDownloadInfo).mockResolvedValue({ ...info, speech, writing: '/models/gemma' })
    useAppStore.getState().updateConfig({
      local_models: { ...useAppStore.getState().config.local_models, asr_model_path: '/custom' },
    })
    render(<ModelDownload />)
    await screen.findByText('Qwen')
    expect(getModelDownloadSize).not.toHaveBeenCalled()
    expect(screen.getAllByRole('checkbox')).toHaveLength(2)
    expect(useAppStore.getState().config.local_models.asr_model_path).toBe('/custom')
    expect(startModelDownload).not.toHaveBeenCalled()
  })
  it('retries just the failed part of a batch', async () => {
    vi.mocked(getModelDownloadInfo).mockResolvedValue({ ...info, speech })
    vi.mocked(getModelDownloadStatus).mockResolvedValue([
      { ...running, state: 'complete' },
      { ...queued, state: 'error', message: 'HTTP 403' },
    ])
    render(<ModelDownload />)
    expect(await screen.findByRole('alert')).toHaveTextContent('HTTP 403')
    await waitFor(() => expect(screen.getByRole('button', { name: '重试' })).toBeEnabled())
    fireEvent.click(screen.getByRole('button', { name: '重试' }))
    expect(startModelDownload).toHaveBeenCalledWith('/models', 'hugging-face', false, true)
  })
  it('preserves draft settings when a background installation finishes', () => {
    const store = useAppStore.getState()
    store.setSavedConfig(store.config)
    store.updateConfig({
      auto_start: true,
      local_models: { ...store.config.local_models, asr_model_path: '/draft' },
    })
    store.applyPersistedConfigPatch({
      local_models: { ...store.config.local_models, polish_model_dir: '/gemma' },
    })
    const { config, savedConfig } = useAppStore.getState()
    expect(config.auto_start).toBe(true)
    expect(config.local_models.asr_model_path).toBe('/draft')
    expect(config.local_models.polish_model_dir).toBe('/gemma')
    expect(savedConfig?.local_models.asr_model_path).toBe('')
  })
})
