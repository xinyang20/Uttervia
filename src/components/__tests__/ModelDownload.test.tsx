import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ModelDownload } from '../ModelDownload'
import { ModelSetupStep } from '../Onboarding/ModelSetupStep'
import { useAppStore } from '../../stores/appStore'
import {
  getModelDownloadInfo,
  getModelDownloadStatus,
  startModelDownload,
  cancelModelDownload,
  type DownloadStatus,
} from '../../lib/modelDownloads'
vi.mock('react-i18next', () => ({ useTranslation: () => ({ i18n: { language: 'zh' } }) }))
vi.mock('@tauri-apps/plugin-opener', () => ({ openPath: vi.fn(), openUrl: vi.fn() }))
vi.mock('../../lib/modelDownloads', () => ({
  getModelDownloadInfo: vi.fn(),
  getModelDownloadStatus: vi.fn(),
  startModelDownload: vi.fn(),
  cancelModelDownload: vi.fn(),
}))
const idle: DownloadStatus = { id: '', state: '', directory: '', downloaded: 0, total: 0, file: '' }
const running: DownloadStatus = {
  ...idle,
  id: 'download-1',
  state: 'downloading',
  directory: '/models',
  total: 100,
  downloaded: 25,
  file: 'model.gguf',
}
beforeEach(() => {
  vi.clearAllMocks()
  useAppStore.setState(useAppStore.getInitialState())
  useAppStore.getState().updateConfig({ stt_provider: 'local-model' })
  vi.mocked(getModelDownloadInfo).mockResolvedValue({
    directory: '/data/Speakmore/models',
    total: 6890000000,
    engineReady: true,
  })
  vi.mocked(getModelDownloadStatus).mockResolvedValue(idle)
})
afterEach(() => cleanup())
describe('recommended model setup', () => {
  it('defaults to the ASR and Gemma pair and shows all three sources without starting a download implicitly', async () => {
    render(<ModelSetupStep busy={false} onBusy={vi.fn()} />)
    await screen.findByDisplayValue('/data/Speakmore/models')
    expect(screen.getByRole('radio', { name: '下载模型' })).toBeChecked()
    expect(screen.getByRole('combobox', { name: '下载来源' })).toHaveValue('hugging-face')
    expect(screen.getByRole('option', { name: 'Hugging Face · 默认方式' })).toBeInTheDocument()
    expect(screen.getByRole('option', { name: 'ModelScope · 国内推荐' })).toBeInTheDocument()
    expect(screen.getByText('Qwen3-ASR-1.7B · Q8_0 / Gemma 4 E2B · MLX 4bit')).toBeInTheDocument()
    expect(startModelDownload).not.toHaveBeenCalled()
  })
  it('downloads from the selected source and directory, locks navigation, and supports cancellation', async () => {
    const busy = vi.fn()
    vi.mocked(startModelDownload).mockResolvedValue(running)
    vi.mocked(getModelDownloadStatus).mockResolvedValue(running)
    vi.mocked(cancelModelDownload).mockResolvedValue()
    // Start idle; subsequent polling can return the active download.
    vi.mocked(getModelDownloadStatus).mockResolvedValueOnce(idle)
    render(<ModelDownload onBusy={busy} />)
    await screen.findByDisplayValue('/data/Speakmore/models')
    fireEvent.change(screen.getByRole('combobox', { name: '下载来源' }), {
      target: { value: 'modelscope' },
    })
    fireEvent.change(screen.getByLabelText('模型保存目录'), { target: { value: '/models' } })
    fireEvent.click(screen.getByRole('button', { name: '下载这两个模型' }))
    await waitFor(() => expect(startModelDownload).toHaveBeenCalledWith('/models', 'modelscope'))
    expect(busy).toHaveBeenCalledWith(true)
    expect(screen.getByRole('combobox', { name: '下载来源' })).toBeDisabled()
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '取消下载' }))
    })
    expect(cancelModelDownload).toHaveBeenCalledWith('download-1')
  })
  it('recovers a completed background job and fills both paths without losing other preferences', async () => {
    useAppStore.getState().updateConfig({ auto_start: true })
    vi.mocked(getModelDownloadStatus).mockResolvedValue({
      ...running,
      state: 'complete',
      model: {
        name: 'Qwen 1.7B',
        kind: 'qwen3-asr',
        path: '/models/qwen.gguf',
        projectorPath: '/models/mmproj.gguf',
      },
      polishDirectory: '/models/gemma',
    })
    render(<ModelDownload />)
    await waitFor(() =>
      expect(useAppStore.getState().config.local_models.polish_model_dir).toBe('/models/gemma'),
    )
    expect(useAppStore.getState().config.local_models.asr_model_path).toBe('/models/qwen.gguf')
    expect(useAppStore.getState().config.auto_start).toBe(true)
    expect(screen.getByRole('status')).toHaveTextContent('两个模型下载完成')
    expect(startModelDownload).not.toHaveBeenCalled()
  })
  it('surfaces download errors and keeps incomplete weights out of configuration', async () => {
    vi.mocked(startModelDownload).mockRejectedValue(new Error('HTTP 403'))
    render(<ModelDownload />)
    await screen.findByDisplayValue('/data/Speakmore/models')
    fireEvent.click(screen.getByRole('button', { name: '下载这两个模型' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('HTTP 403')
    expect(useAppStore.getState().config.local_models.asr_model_path).toBe('')
  })
  it('does not overwrite a later manual selection when the download pane is reopened', async () => {
    useAppStore.getState().updateConfig({
      local_models: {
        ...useAppStore.getState().config.local_models,
        last_download_id: running.id,
        asr_model_path: '/user/custom.gguf',
        polish_model_dir: '/user/gemma',
      },
    })
    vi.mocked(getModelDownloadStatus).mockResolvedValue({
      ...running,
      state: 'complete',
      model: { name: 'Qwen', kind: 'qwen3-asr', path: '/download/qwen.gguf' },
      polishDirectory: '/download/gemma',
    })
    render(<ModelDownload />)
    await screen.findByText(/两个模型下载完成/)
    expect(useAppStore.getState().config.local_models.asr_model_path).toBe('/user/custom.gguf')
    expect(useAppStore.getState().config.local_models.polish_model_dir).toBe('/user/gemma')
  })
})
