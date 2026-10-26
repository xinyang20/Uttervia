import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { revealItemInDir, openUrl } from '@tauri-apps/plugin-opener'
import { DEFAULT_LOCAL_MODELS, useAppStore } from '../stores/appStore'
import {
  cancelModelDownload,
  getModelDownloadInfo,
  getModelDownloadStatus,
  startModelDownload,
  type DownloadInfo,
  type DownloadSource,
  type DownloadStatus,
} from '../lib/modelDownloads'

const control =
  'w-full px-3 py-2 border border-border rounded-lg bg-bg-elevated text-[13px] text-text-primary'
const button =
  'px-3 py-2 rounded-lg bg-bg-secondary text-[13px] border border-border cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed'

export function ModelDownload({ onBusy }: { onBusy?: (busy: boolean) => void }) {
  const { i18n } = useTranslation()
  const text = (zh: string, en: string) => (i18n.language.startsWith('zh') ? zh : en)
  const [source, setSource] = useState<DownloadSource>(
    useAppStore.getState().config.local_models?.download_source ?? 'hugging-face',
  )
  const [directory, setDirectory] = useState('')
  const [info, setInfo] = useState<DownloadInfo | null>(null)
  const [status, setStatus] = useState<DownloadStatus | null>(null)
  const [error, setError] = useState('')
  const [pending, setPending] = useState(false)
  const applied = useRef('')
  const config = useAppStore((s) => s.config)
  const busy = pending || status?.state === 'downloading'
  const showError = (e: unknown) => setError(e instanceof Error ? e.message : String(e))

  useEffect(() => {
    let active = true
    Promise.all([getModelDownloadInfo(), getModelDownloadStatus()])
      .then(([nextInfo, nextStatus]) => {
        if (!active) return
        setInfo(nextInfo)
        setDirectory(nextStatus.directory || nextInfo.directory)
        setStatus(nextStatus)
        if (nextStatus.source) setSource(nextStatus.source)
      })
      .catch((e) => {
        if (active) showError(e)
      })
    return () => {
      active = false
    }
  }, [])

  useEffect(() => {
    onBusy?.(busy)
    return () => onBusy?.(false)
  }, [busy, onBusy])
  useEffect(() => {
    if (status?.state !== 'downloading') return
    let active = true
    const timer = setInterval(() => {
      getModelDownloadStatus()
        .then((next) => {
          if (active) {
            setStatus(next)
            setError('')
          }
        })
        .catch((e) => {
          if (active) showError(e)
        })
    }, 500)
    return () => {
      active = false
      clearInterval(timer)
    }
  }, [status?.state])
  useEffect(() => {
    if (status?.state !== 'complete' || !status.model || applied.current === status.id) return
    applied.current = status.id
    const store = useAppStore.getState()
    if (store.config.local_models?.last_download_id === status.id) return
    store.updateConfig({
      local_models: {
        ...(store.config.local_models ?? DEFAULT_LOCAL_MODELS),
        last_download_id: status.id,
        root_dir: status.directory,
        asr_model_path: status.model.path,
        asr_projector_path: status.model.projectorPath ?? '',
        asr_engine: 'qwen3-asr',
        polish_model_dir:
          status.polishDirectory ?? store.config.local_models?.polish_model_dir ?? '',
      },
    })
  }, [status])

  const start = async () => {
    setPending(true)
    setError('')
    try {
      setStatus(await startModelDownload(directory.trim(), source))
    } catch (e) {
      showError(e)
    } finally {
      setPending(false)
    }
  }
  const cancel = async () => {
    if (!status) return
    setPending(true)
    setError('')
    try {
      await cancelModelDownload(status.id)
    } catch (e) {
      showError(e)
    } finally {
      setPending(false)
    }
  }
  const progress = status?.total ? Math.min(100, (status.downloaded / status.total) * 100) : 0
  return (
    <section className="space-y-3 rounded-xl border border-border p-4">
      <h3 className="text-[14px] font-medium">
        {text('下载推荐模型', 'Download recommended models')}
      </h3>
      <p className="text-[12px] text-text-secondary leading-relaxed">
        {text(
          'Qwen3-ASR-1.7B 用于中英文识别，Gemma 4 E2B 4bit 用于本地润色。共约 6.89 GB，建议至少预留 8 GB 空间；只下载这一款 ASR 模型。',
          'Qwen3-ASR-1.7B for Chinese and English recognition, and Gemma 4 E2B 4bit for local cleanup. About 6.89 GB total; allow 8 GB free. Only one ASR model is downloaded.',
        )}
      </p>
      <p className="text-[12px] text-text-secondary">
        Qwen3-ASR-1.7B · Q8_0 / Gemma 4 E2B · MLX 4bit
      </p>
      <label className="block space-y-1 text-[13px]">
        <span>{text('下载来源', 'Download source')}</span>
        <select
          value={source}
          disabled={busy}
          onChange={(e) => {
            const next = e.target.value as DownloadSource
            setSource(next)
            const store = useAppStore.getState()
            store.updateConfig({
              local_models: { ...store.config.local_models, download_source: next },
            })
          }}
          className={control}
        >
          <option value="hugging-face">Hugging Face · {text('默认方式', 'Default')}</option>
          <option value="hf-mirror">Hugging Face {text('镜像', 'mirror')} · hf-mirror.com</option>
          <option value="modelscope">
            ModelScope · {text('国内推荐', 'Recommended in China')}
          </option>
        </select>
      </label>
      <p className="text-[12px] text-text-secondary">
        {source === 'hugging-face'
          ? text(
              '优先使用 Hugging Face；若国内网络连接缓慢，可选 ModelScope。',
              'Use Hugging Face by default. If access is slow in China, choose ModelScope.',
            )
          : source === 'modelscope'
            ? text(
                '国内网络推荐。该仓库同步 ggml-org 的转换模型；下载可用性以实际连接为准。',
                'Recommended for networks in China. This repository mirrors ggml-org conversions; availability depends on the connection.',
              )
            : text(
                'hf-mirror.com 是第三方镜像，并非 Hugging Face 官方服务；可能存在同步延迟。',
                'hf-mirror.com is a third-party mirror, not an official Hugging Face service; updates may be delayed.',
              )}
      </p>
      <label className="block space-y-1 text-[13px]">
        <span>{text('模型保存目录', 'Model download directory')}</span>
        <input
          value={directory}
          disabled={busy}
          onChange={(e) => setDirectory(e.target.value)}
          className={control}
          placeholder={text('正在读取默认目录…', 'Reading default directory…')}
        />
      </label>
      <p className="text-[12px] text-text-tertiary">
        {text(
          '首次下载时自动创建 models 子目录及模型文件夹。原有模型保持在原目录。',
          'The models directory and model folder are created on first download. Existing models stay in place.',
        )}
      </p>
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          className={button}
          disabled={busy || !directory.trim() || !info}
          onClick={() => void start()}
        >
          {status?.state === 'error' || status?.state === 'cancelled'
            ? text('重试下载', 'Retry download')
            : text('下载这两个模型', 'Download both models')}
        </button>
        {busy && (
          <button
            type="button"
            className={button}
            disabled={pending || !status?.id}
            onClick={() => void cancel()}
          >
            {text('取消下载', 'Cancel download')}
          </button>
        )}
        {status?.state === 'complete' && (
          <button
            type="button"
            className={button}
            onClick={() => void revealItemInDir(status.directory).catch(showError)}
          >
            {text('打开模型目录', 'Open model folder')}
          </button>
        )}
        <button
          type="button"
          className={button}
          onClick={() =>
            void openUrl('https://huggingface.co/Qwen/Qwen3-ASR-1.7B').catch(showError)
          }
        >
          {text('模型来源与许可', 'Model source & license')}
        </button>
      </div>
      {busy && (
        <div role="status" className="space-y-1 text-[12px]">
          <progress
            className="w-full accent-accent"
            value={progress}
            max={100}
            aria-label={text('下载进度', 'Download progress')}
          />
          <p>
            {progress.toFixed(1)}% · {((status?.downloaded ?? 0) / 1e9).toFixed(2)} /{' '}
            {((status?.total ?? info?.total ?? 0) / 1e9).toFixed(2)} GB
          </p>
          <p className="break-all text-text-tertiary">{status?.file}</p>
        </div>
      )}
      {status?.state === 'complete' && (
        <p role="status" className="text-[12px] text-success">
          {text(
            '两个模型下载完成，识别与润色路径已填入。保存并加载后即可使用。',
            'Both models are downloaded and selected. Save and load them before use.',
          )}
        </p>
      )}
      {status?.message && (
        <p
          role={status.state === 'error' ? 'alert' : 'status'}
          className="text-[12px] text-text-secondary break-words"
        >
          {status.message}
        </p>
      )}
      {error && (
        <p role="alert" className="text-[12px] text-error break-words">
          {error}
        </p>
      )}
      <button
        type="button"
        className="text-[12px] text-accent"
        onClick={() =>
          void openUrl('https://huggingface.co/lmstudio-community/gemma-4-E2B-it-MLX-4bit').catch(
            showError,
          )
        }
      >
        {text('Gemma 来源与 Apache-2.0 许可', 'Gemma source & Apache-2.0 license')}
      </button>
      {config.local_models?.asr_model_path && (
        <p className="text-[12px] text-text-secondary break-all">
          {text('当前已选模型：', 'Selected model: ')}
          {config.local_models.asr_model_path}
        </p>
      )}
      {info && !info.engineReady && (
        <p className="text-[12px] text-error">
          {text(
            '当前安装缺少本地识别引擎；下载权重后仍需准备运行时。可以先使用 Apple Speech。',
            'This installation is missing the local speech engine. Weights alone will not make recognition ready; Apple Speech is available as an alternative.',
          )}
        </p>
      )}
    </section>
  )
}
