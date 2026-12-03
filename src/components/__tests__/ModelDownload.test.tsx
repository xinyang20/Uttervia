import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ModelDownload } from '../ModelDownload'
import { ModelSetupStep } from '../Onboarding/ModelSetupStep'
import { useAppStore } from '../../stores/appStore'
import { optionLabels, selectByValue } from '../../test-utils/select'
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
    directory: '/data/Uttervia/models',
    total: 6890000000,
    engineReady: true,
  })
  vi.mocked(getModelDownloadStatus).mockResolvedValue(idle)
})
afterEach(() => cleanup())
describe('recommended model setup', () => {
  it('defaults to speech recognition and offers three sources on request without starting a download', async () => {
    render(<ModelSetupStep busy={false} onBusy={vi.fn()} />)
    fireEvent.click(screen.getByRole('button', { name: '下载设置' }))
    await screen.findByDisplayValue('/data/Uttervia/models')
    expect(screen.getByRole('radio', { name: '下载模型' })).toBeChecked()
    expect(screen.getByRole('combobox', { name: '下载来源' })).toHaveAttribute(
      'data-value',
      'hugging-face',
    )
    expect(optionLabels(screen.getByRole('combobox', { name: '下载来源' }))).toEqual(
      expect.arrayContaining(['Hugging Face · 默认方式', 'ModelScope · 国内推荐']),
    )
    expect(screen.getByRole('button', { name: /Qwen3-ASR-1.7B/ })).toBeInTheDocument()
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
    fireEvent.click(screen.getByRole('button', { name: '下载设置' }))
    await screen.findByDisplayValue('/data/Uttervia/models')
    selectByValue(screen.getByRole('combobox', { name: '下载来源' }), 'modelscope')
    fireEvent.change(screen.getByLabelText('模型保存目录'), { target: { value: '/models' } })
    const options = screen.getByRole('button', { name: '下载设置' })
    fireEvent.click(options)
    expect(screen.queryByLabelText('下载来源')).toBeNull()
    fireEvent.click(options)
    expect(screen.getByLabelText('模型保存目录')).toHaveValue('/models')
    expect(screen.getByRole('combobox', { name: '下载来源' })).toHaveAttribute(
      'data-value',
      'modelscope',
    )
    fireEvent.click(screen.getByRole('button', { name: '下载语音模型' }))
    await waitFor(() =>
      expect(startModelDownload).toHaveBeenCalledWith('/models', 'modelscope', false),
    )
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
    expect(screen.getByRole('status')).toHaveTextContent('模型已准备好')
    expect(startModelDownload).not.toHaveBeenCalled()
  })
  it('surfaces download errors and keeps incomplete weights out of configuration', async () => {
    vi.mocked(startModelDownload).mockRejectedValue(new Error('HTTP 403'))
    render(<ModelDownload />)
    expect(screen.queryByLabelText('下载来源')).toBeNull()
    await waitFor(() => expect(screen.getByRole('button', { name: '下载语音模型' })).toBeEnabled())
    fireEvent.click(screen.getByRole('button', { name: '下载语音模型' }))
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
    await screen.findByText(/模型已准备好/)
    expect(useAppStore.getState().config.local_models.asr_model_path).toBe('/user/custom.gguf')
    expect(useAppStore.getState().config.local_models.polish_model_dir).toBe('/user/gemma')
  })
})
