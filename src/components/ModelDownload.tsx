import { useEffect, useState, type Dispatch, type SetStateAction } from 'react'
import { useTranslation } from 'react-i18next'
import { Loader2 } from 'lucide-react'
import { revealItemInDir, openUrl } from '@tauri-apps/plugin-opener'
import { OptionsSection } from './OptionsSection'
import { Select } from './Select'
import { useAppStore } from '../stores/appStore'
import {
  cancelModelDownload,
  getModelDownloadInfo,
  getModelDownloadSize,
  getModelDownloadStatus,
  startModelDownload,
  type DownloadInfo,
  type DownloadSource,
  type DownloadStatus,
  type ModelKind,
} from '../lib/modelDownloads'
import type { LocalModelsStatus } from '../lib/localModels'

const kinds = ['speech', 'writing'] as const
const active = (job: DownloadStatus) => ['queued', 'downloading', 'preparing'].includes(job.state)
const capacity = (bytes: number) =>
  bytes < 1e9 ? Math.ceil(bytes / 1e6) + ' MB' : (bytes / 1e9).toFixed(2) + ' GB'
const link = 'text-accent text-[12px] hover:underline disabled:opacity-50 cursor-pointer'
const control =
  'w-full px-3 py-2 border border-border rounded-lg bg-bg-elevated text-[13px] text-text-primary'

type Selection = Record<ModelKind, boolean>
type Management = {
  runtime: LocalModelsStatus
  pending: 'load' | 'unload' | 'scan' | null
  dirty: boolean
  setDownloading: (busy: boolean) => void
  onLoad: (kind: ModelKind | 'all') => void
  onUnload: (kind: ModelKind | 'all') => void
}

export function ModelDownload({
  onBusy,
  management,
  selection,
}: {
  onBusy?: (busy: boolean) => void
  management?: Management
  selection?: [Selection, Dispatch<SetStateAction<Selection>>]
}) {
  const { i18n, t } = useTranslation()
  const text = (zh: string, en: string) => (i18n.language.startsWith('zh') ? zh : en)
  const models = useAppStore((s) => s.config.local_models)
  const localSpeech = useAppStore((s) => s.config.stt_provider === 'local-model')
  const [source, setSource] = useState<DownloadSource>(models.download_source ?? 'hugging-face')
  const [directory, setDirectory] = useState<string>(models.download_dir ?? '')
  const [editingDirectory, setEditingDirectory] = useState(false)
  const [info, setInfo] = useState<DownloadInfo | null>(null)
  const [jobs, setJobs] = useState<DownloadStatus[]>([])
  const defaultSelection = useState({ speech: !onBusy || localSpeech, writing: true })
  const [selected, setSelected] = selection ?? defaultSelection
  const [recommended, setRecommended] = useState(false)
  const adoptSpeech = !management && selected.speech
  const adoptWriting = !management && selected.writing
  const setDownloading = management?.setDownloading
  const [sizes, setSizes] = useState<Partial<Record<ModelKind, number>>>({})
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const failed = (e: unknown) => setError(e instanceof Error ? e.message : String(e))
  const running = jobs.some(active)
  const busy = pending || running
  const speechBusy = jobs.some((j) => !j.writing && active(j))
  const locked = busy || Boolean(management?.pending)
  const installedSpeech = recommended ? Boolean(info?.recommendedSpeech) : Boolean(info?.speech)
  const installedWriting = recommended ? Boolean(info?.recommendedWriting) : Boolean(info?.writing)
  const installed = { speech: installedSpeech, writing: installedWriting }
  const inventoryKey = jobs.map((j) => j.id + j.state).join(',')
  const busyForPage = onBusy && localSpeech ? pending || speechBusy : false

  useEffect(() => {
    let live = true
    getModelDownloadStatus()
      .then((next) => {
        if (!live) return
        setJobs(next)
        const current = next.find(active)
        if (current) {
          setSource(current.source)
          setDirectory(current.directory)
          setSelected({
            speech: next.some((j) => !j.writing),
            writing: next.some((j) => j.writing),
          })
        }
      })
      .catch((e) => {
        if (live) failed(e)
      })
    return () => {
      live = false
    }
  }, [setSelected])

  useEffect(() => {
    setDownloading?.(busy)
  }, [busy, setDownloading])

  useEffect(() => {
    let live = true
    const timer = setTimeout(
      () => {
        getModelDownloadInfo(directory.trim() || undefined)
          .then((next) => {
            if (!live) return
            setInfo(next)
            if (!directory && !editingDirectory) setDirectory(next.directory)
            if (!adoptSpeech && !adoptWriting) return
            const store = useAppStore.getState()
            const config = store.config.local_models
            const asr = next.speech
            const speech = adoptSpeech && asr && !config.asr_model_path
            const writing = adoptWriting && next.writing && !config.polish_model_dir
            if (speech || writing)
              store.updateConfig({
                local_models: {
                  ...config,
                  ...(speech
                    ? {
                        asr_model_path: asr.path,
                        asr_projector_path: asr.projectorPath ?? '',
                        asr_engine: 'qwen3-asr' as const,
                      }
                    : {}),
                  ...(writing ? { polish_model_dir: next.writing! } : {}),
                },
              })
          })
          .catch((e) => {
            if (live) failed(e)
          })
      },
      directory && directory !== models.download_dir ? 150 : 0,
    )
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [
    directory,
    editingDirectory,
    inventoryKey,
    adoptSpeech,
    adoptWriting,
    models.download_dir,
    models.last_download_id,
    models.asr_model_path,
    models.polish_model_dir,
  ])

  const hasInfo = Boolean(info) && !running
  useEffect(() => {
    if (!hasInfo) return
    let live = true
    setSizes({})
    for (const kind of kinds) {
      if ((kind === 'speech' ? installedSpeech : installedWriting) || !selected[kind]) continue
      getModelDownloadSize(source, kind === 'writing')
        .catch(() => 0)
        .then((size) => {
          if (live) setSizes((prev) => ({ ...prev, [kind]: size }))
        })
    }
    return () => {
      live = false
    }
  }, [source, selected, installedSpeech, installedWriting, hasInfo])

  useEffect(() => {
    onBusy?.(busyForPage)
    return () => onBusy?.(false)
  }, [busyForPage, onBusy])

  useEffect(() => {
    if (!running) return
    let live = true
    let timer: ReturnType<typeof setTimeout>
    const refresh = async () => {
      try {
        const next = await getModelDownloadStatus()
        if (live) {
          setJobs(next)
          setError('')
        }
      } catch (e) {
        if (live) failed(e)
      }
      if (live) timer = setTimeout(refresh, 500)
    }
    timer = setTimeout(refresh, 400)
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [running])

  const chosen = kinds.filter((kind) => selected[kind])
  const missing = chosen.filter((kind) => !installed[kind])
  const available = chosen.filter((kind) => installed[kind])
  const target = available.length === 2 ? 'all' : available[0]
  const requested = recommended ? chosen : missing
  const hasInstalled = installedSpeech || installedWriting
  const configured = available.every((kind) =>
    kind === 'speech'
      ? info?.speech?.path === models.asr_model_path
      : info?.writing === models.polish_model_dir,
  )
  const canStart =
    info && directory.trim() && info.directory === directory.trim() && !management?.dirty && !locked
  const mixed = available.length > 0 && missing.length > 0
  const known = missing.every((kind) => sizes[kind])
  const runtimeBytes = missing.includes('writing') && !info?.runtimeReady ? 150e6 : 0
  const bytes = missing.reduce((n, k) => n + (sizes[k] ?? 0), runtimeBytes)
  const applyInstalled = () => {
    const speech = selected.speech && info?.speech
    const writing = selected.writing && info?.writing
    useAppStore.getState().updateConfig({
      local_models: {
        ...models,
        ...(speech && speech.kind !== 'gemma'
          ? {
              asr_engine: speech.kind,
              asr_model_path: speech.path,
              asr_projector_path: speech.projectorPath ?? '',
            }
          : {}),
        ...(writing ? { polish_model_dir: writing } : {}),
      },
    })
  }
  const start = async (requested: ModelKind[]) => {
    setPending(true)
    setError('')
    try {
      setJobs(
        await startModelDownload(
          directory.trim(),
          source,
          requested.includes('speech'),
          requested.includes('writing'),
        ),
      )
      setRecommended(false)
    } catch (e) {
      failed(e)
    } finally {
      setPending(false)
    }
  }
  const cancel = async (job: DownloadStatus) => {
    try {
      await cancelModelDownload(job.id)
      setSelected((prev) => ({ ...prev, [job.writing ? 'writing' : 'speech']: false }))
      setJobs(await getModelDownloadStatus())
    } catch (e) {
      failed(e)
    }
  }
  const jobFor = (kind: ModelKind) =>
    jobs.find(
      (j) =>
        j.writing === (kind === 'writing') &&
        (running || (j.directory === directory.trim() && j.source === source)),
    )
  const speechMissing =
    onBusy && localSpeech && !installedSpeech && !selected.speech && !models.asr_model_path
  return (
    <section className="space-y-3 rounded-xl border border-border p-4">
      <div className="flex items-center justify-between gap-3">
        <h3 className="text-[14px] font-medium">
          {t(recommended ? 'models.recommended' : 'models.title')}
        </h3>
        {management && (recommended || hasInstalled) && (
          <button
            type="button"
            className={link}
            disabled={locked || (!recommended && management.dirty)}
            onClick={() => setRecommended(!recommended)}
          >
            {t(recommended ? 'models.back' : 'models.change')}
          </button>
        )}
      </div>
      <div className="divide-y divide-border">
        {kinds.map((kind) => {
          const speech = kind === 'speech'
          const label = t('models.' + kind)
          const job = jobFor(kind)
          const installed = speech ? installedSpeech : installedWriting
          const working = job && active(job)
          const showCurrent = installed && !recommended && !working
          const status = management?.runtime[speech ? 'asr' : 'polish']
          const ready =
            !recommended &&
            status?.state === 'ready' &&
            status.modelPath === (speech ? info?.speech?.path : info?.writing)
          const failedJob = !recommended && job?.state === 'error'
          const total = job?.state === 'downloading' ? job.total : sizes[kind]
          const percent = job && total ? Math.min(100, (100 * job.downloaded) / total) : undefined
          return (
            <div key={kind} className="space-y-2 py-3 first:pt-1 last:pb-1">
              <div className="flex items-start gap-3">
                <label className="flex flex-1 gap-3 items-start min-w-0">
                  {working ? (
                    <Loader2 className="mt-0.5 text-accent animate-spin" size={17} />
                  ) : (
                    <input
                      type="checkbox"
                      aria-label={label}
                      checked={selected[kind]}
                      disabled={locked}
                      className="mt-0.5 size-4 shrink-0 accent-accent cursor-pointer"
                      onChange={(e) => setSelected({ ...selected, [kind]: e.target.checked })}
                    />
                  )}
                  <span className="space-y-0.5 min-w-0">
                    <span className="block text-[13px] font-medium">{label}</span>
                    <span className="block text-[12px] text-text-secondary break-words">
                      {showCurrent
                        ? speech
                          ? info?.speech?.name
                          : info?.writing?.split('/').pop()
                        : speech
                          ? 'Qwen3-ASR 1.7B'
                          : 'Gemma 4 E2B'}
                    </span>
                    {!showCurrent && (
                      <span className="block text-[12px] text-text-tertiary">
                        {t(speech ? 'models.speechHint' : 'models.writingHint')}
                      </span>
                    )}
                  </span>
                </label>
                <div className="shrink-0 text-right text-[12px] space-y-1">
                  <p className={installed ? 'text-accent' : 'text-text-secondary'}>
                    {working
                      ? t('models.' + job.state)
                      : installed
                        ? ready
                          ? t('models.ready')
                          : t('models.installed')
                        : job?.state === 'cancelled'
                          ? t('models.cancelled')
                          : total
                            ? capacity(total)
                            : null}
                  </p>
                  {job && (job.state === 'queued' || job.state === 'downloading') && (
                    <button
                      className={link}
                      type="button"
                      aria-label={t('models.cancel') + ' ' + label}
                      onClick={() => void cancel(job)}
                    >
                      {t('models.cancel')}
                    </button>
                  )}
                  {failedJob && (
                    <button
                      className={link}
                      type="button"
                      disabled={!canStart || !selected[kind]}
                      onClick={() => void start([kind])}
                    >
                      {t('models.retry')}
                    </button>
                  )}
                </div>
              </div>
              {job?.state === 'downloading' && (
                <div role="status" className="pl-7 text-[12px] text-text-secondary">
                  <progress
                    className="model-progress w-full"
                    max={100}
                    value={percent}
                    aria-label={label}
                  />
                  <div className="flex justify-between gap-3">
                    <span>
                      {capacity(job.downloaded)}
                      {total ? ' / ' + capacity(total) : ''}
                    </span>
                    {percent !== undefined && <span>{percent.toFixed(1)}%</span>}
                  </div>
                </div>
              )}
              {failedJob && (
                <div role="alert" className="pl-7 text-[12px] break-words text-error">
                  {job.message?.split('。')[0]}
                  {job.message?.includes('。') && '。'}
                  {job.message?.split('。').slice(1).join('。').trim() && (
                    <OptionsSection title={text('查看详情', 'Details')}>
                      <p className="text-text-secondary select-text break-all">
                        {job.message.split('。').slice(1).join('。')}
                      </p>
                    </OptionsSection>
                  )}
                </div>
              )}
            </div>
          )
        })}
      </div>
      {!busy && info && requested.length > 0 && (
        <div className="flex items-center gap-3 flex-wrap justify-between pt-1">
          <div className="text-[12px] text-text-secondary" role="status">
            <p>
              {t(mixed ? 'models.remaining' : 'models.selected', {
                count: missing.length || requested.length,
              })}
              {missing.length === 0
                ? ''
                : known
                  ? ' · ' + capacity(bytes)
                  : missing.some((k) => sizes[k] === undefined)
                    ? ' · ' + t('models.checking')
                    : ''}
            </p>
            {runtimeBytes > 0 && <p className="text-text-tertiary">{t('models.runtime')}</p>}
          </div>
          <button
            type="button"
            disabled={!canStart}
            className="px-4 py-2 bg-accent text-white rounded-lg text-[13px] cursor-pointer disabled:opacity-50 hover:bg-accent-hover"
            onClick={() => void start(requested)}
          >
            {t(missing.length === 0 ? 'models.apply' : 'models.download')}
          </button>
        </div>
      )}
      {management && !recommended && !busy && (hasInstalled || management.dirty) && (
        <div className="space-y-2">
          <div className="flex items-center gap-2 flex-wrap">
            <button
              type="button"
              disabled={locked || !target || management.dirty}
              className={`px-4 py-2 rounded-lg text-[13px] cursor-pointer disabled:opacity-50 ${missing.length > 0 ? 'bg-bg-secondary text-text-primary' : 'bg-accent text-white hover:bg-accent-hover'}`}
              onClick={() => (configured ? management.onLoad(target) : applyInstalled())}
            >
              {t(
                management.pending === 'load'
                  ? 'models.loading'
                  : !configured
                    ? 'models.apply'
                    : mixed
                      ? 'models.loadInstalled'
                      : 'models.load',
              )}
            </button>
            <button
              type="button"
              disabled={locked || !target}
              className="px-3 py-2 bg-bg-secondary rounded-lg text-[13px] cursor-pointer disabled:opacity-50"
              onClick={() => management.onUnload(target)}
            >
              {t(management.pending === 'unload' ? 'models.unloading' : 'models.unload')}
            </button>
          </div>
          {management.dirty && (
            <p className="text-[12px] text-text-secondary">
              {text('请先保存模型设置。', 'Save your model settings first.')}
            </p>
          )}
        </div>
      )}
      {speechMissing && <p className="text-[12px] text-text-secondary">{t('models.needSpeech')}</p>}
      {info && !info.engineReady && localSpeech && (
        <p role="alert" className="text-[12px] text-error">
          {t('models.engineMissing')}
        </p>
      )}
      {error && (
        <p role="alert" className="text-[12px] text-error break-words">
          {error}
        </p>
      )}
      {hasInstalled && !recommended && (
        <button
          type="button"
          className={link}
          onClick={() =>
            void revealItemInDir(
              (selected.speech && info?.speech?.path) ||
                info?.writing ||
                info?.speech?.path ||
                directory,
            ).catch(failed)
          }
        >
          {t('models.open')}
        </button>
      )}
      <OptionsSection title={t('models.settings')}>
        <label className="block space-y-1 text-[13px]">
          <span>{t('models.source')}</span>
          <Select<DownloadSource>
            aria-label={t('models.source')}
            value={source}
            disabled={locked}
            options={[
              { value: 'hugging-face', label: 'Hugging Face · ' + text('默认方式', 'Default') },
              {
                value: 'hf-mirror',
                label: 'Hugging Face ' + text('镜像', 'mirror') + ' · hf-mirror.com',
              },
              {
                value: 'modelscope',
                label: 'ModelScope · ' + text('国内推荐', 'Recommended in China'),
              },
            ]}
            onChange={(next) => {
              setError('')
              setSource(next)
            }}
          />
        </label>
        {source === 'hf-mirror' && (
          <p className="text-[12px] text-text-tertiary">
            {text('由第三方镜像提供。', 'Provided by a third-party mirror.')}
          </p>
        )}
        <label className="block space-y-1 text-[13px]">
          <span>{t('models.directory')}</span>
          <input
            value={directory}
            disabled={locked}
            onChange={(e) => {
              setEditingDirectory(true)
              setDirectory(e.target.value)
            }}
            className={control}
          />
        </label>
        <div className="flex gap-3 flex-wrap">
          <button
            type="button"
            className={link}
            onClick={() =>
              void openUrl('https://huggingface.co/ggml-org/Qwen3-ASR-1.7B-GGUF').catch(failed)
            }
          >
            Qwen3-ASR-1.7B · Q8_0 · {t('models.license')}
          </button>
          <button
            type="button"
            className={link}
            onClick={() =>
              void openUrl(
                'https://huggingface.co/lmstudio-community/gemma-4-E2B-it-MLX-4bit',
              ).catch(failed)
            }
          >
            Gemma 4 E2B · MLX 4bit · {t('models.license')}
          </button>
        </div>
      </OptionsSection>
    </section>
  )
}
