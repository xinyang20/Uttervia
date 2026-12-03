import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { revealItemInDir, openUrl } from '@tauri-apps/plugin-opener'
import { OptionsSection } from './OptionsSection'
import { Select } from './Select'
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

export function ModelDownload({
  onBusy,
  writing = false,
}: {
  onBusy?: (busy: boolean) => void
  writing?: boolean
}) {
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
  const busy = pending || status?.state === 'downloading'
  const completed =
    status?.state === 'complete' &&
    (writing ? Boolean(status.polishDirectory) : Boolean(status.model))
  const showError = (e: unknown) => setError(e instanceof Error ? e.message : String(e))

  useEffect(() => {
    let active = true
    Promise.all([getModelDownloadInfo(), getModelDownloadStatus()])
      .then(([nextInfo, nextStatus]) => {
        if (!active) return
        setInfo(nextInfo)
        setDirectory(
          useAppStore.getState().config.local_models?.download_dir ||
            nextStatus.directory ||
            nextInfo.directory,
        )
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
    if (
      status?.state !== 'complete' ||
      status.automatic ||
      (!status.model && !status.polishDirectory) ||
      applied.current === status.id
    )
      return
    applied.current = status.id
    const store = useAppStore.getState()
    if (store.config.local_models?.last_download_id === status.id) return
    store.updateConfig({
      local_models: {
        ...(store.config.local_models ?? DEFAULT_LOCAL_MODELS),
        last_download_id: status.id,
        download_dir: status.directory,
        root_dir: status.directory,
        ...(status.model
          ? {
              asr_model_path: status.model.path,
              asr_projector_path: status.model.projectorPath ?? '',
              asr_engine: 'qwen3-asr' as const,
            }
          : {}),
        polish_model_dir:
          status.polishDirectory ?? store.config.local_models?.polish_model_dir ?? '',
      },
    })
  }, [status])

  const start = async () => {
    setPending(true)
    setError('')
    try {
      setStatus(await startModelDownload(directory.trim(), source, writing))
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
        {writing
          ? text(
              '首次使用时会自动准备约 150 MB 的运行组件和约 4.37 GB 的文字模型。也可在这里提前下载模型。',
              'First use automatically prepares about 150 MB of components and a 4.37 GB writing model. You can download the model here ahead of time.',
            )
          : text(
              '本机中英文听写需要下载约 2.52 GB。下载完成后即可离线使用。',
              'Download about 2.52 GB for offline Chinese and English dictation.',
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
            : writing
              ? text('下载文字模型', 'Download writing model')
              : text('下载语音模型', 'Download speech model')}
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
        {completed && status && (
          <button
            type="button"
            className={button}
            onClick={() => void revealItemInDir(status.directory).catch(showError)}
          >
            {text('打开模型目录', 'Open model folder')}
          </button>
        )}
      </div>
      {busy && (
        <div role="status" className="space-y-1 text-[12px]">
          <progress
            className="w-full"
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
      {completed && status && (
        <p role="status" className="text-[12px] text-success">
          {text(
            '模型已准备好，保存设置后即可使用。',
            'The model is ready. Save your settings to use it.',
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
      {!writing && info && !info.engineReady && (
        <p className="text-[12px] text-error">
          {text(
            '当前安装缺少本地识别引擎；下载权重后仍需准备运行时。可以先使用 Apple Speech。',
            'This installation is missing the local speech engine. Weights alone will not make recognition ready; Apple Speech is available as an alternative.',
          )}
        </p>
      )}
      <OptionsSection title={text('下载设置', 'Download settings')}>
        <label className="block space-y-1 text-[13px]">
          <span>{text('下载来源', 'Download source')}</span>
          <Select<DownloadSource>
            aria-label={text('下载来源', 'Download source')}
            value={source}
            disabled={busy}
            options={[
              { value: 'hugging-face', label: `Hugging Face · ${text('默认方式', 'Default')}` },
              {
                value: 'hf-mirror',
                label: `Hugging Face ${text('镜像', 'mirror')} · hf-mirror.com`,
              },
              {
                value: 'modelscope',
                label: `ModelScope · ${text('国内推荐', 'Recommended in China')}`,
              },
            ]}
            onChange={(next) => {
              setSource(next)
              const store = useAppStore.getState()
              store.updateConfig({
                local_models: { ...store.config.local_models, download_source: next },
              })
            }}
          />
        </label>
        <p className="text-[12px] text-text-tertiary">
          {source === 'hf-mirror'
            ? text(
                '第三方镜像，模型更新可能稍晚。',
                'This third-party mirror may receive updates later.',
              )
            : text('连接较慢时可以切换下载来源。', 'Switch sources if the connection is slow.')}
        </p>
        <label className="block space-y-1 text-[13px]">
          <span>{text('模型保存目录', 'Model download directory')}</span>
          <input
            value={directory}
            disabled={busy}
            onChange={(e) => {
              const value = e.target.value
              setDirectory(value)
              const store = useAppStore.getState()
              store.updateConfig({
                local_models: { ...store.config.local_models, download_dir: value },
              })
            }}
            className={control}
            placeholder={text('正在读取默认目录…', 'Reading default directory…')}
          />
        </label>
        <button
          type="button"
          className="min-h-7 text-left text-[12px] text-accent hover:underline"
          onClick={() =>
            void openUrl(
              writing
                ? 'https://huggingface.co/lmstudio-community/gemma-4-E2B-it-MLX-4bit'
                : 'https://huggingface.co/Qwen/Qwen3-ASR-1.7B',
            ).catch(showError)
          }
        >
          {writing ? 'Gemma 4 E2B · MLX 4bit' : 'Qwen3-ASR-1.7B · Q8_0'}
          {' · '}
          {text('模型来源与许可', 'Model source and license')}
        </button>
      </OptionsSection>
    </section>
  )
}
