import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { RefreshCw } from 'lucide-react'
import { DEFAULT_LOCAL_MODELS, useAppStore, type LocalModelsConfig } from '../../stores/appStore'
import {
  getLocalModelStatus,
  loadLocalModels,
  scanLocalModels,
  unloadLocalModels,
  type LocalModelEntry,
  type LocalModelRuntimeStatus,
  type LocalModelsStatus,
} from '../../lib/localModels'
import { FormField } from './shared/FormField'
import { OptionsSection } from '../OptionsSection'
import { ModelDownload } from '../ModelDownload'
import { WritingRuntimeNotice } from '../WritingRuntimeNotice'
import { Select } from '../Select'
import { SuggestInput } from '../SuggestInput'

const controlClass =
  'w-full px-3 py-2.5 border border-border rounded-[8px] bg-bg-elevated text-[13px] text-text-primary outline-none'
const buttonClass =
  'px-3 py-2 rounded-[8px] bg-bg-secondary border-none text-[13px] text-text-primary cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed'
const emptyStatus: LocalModelRuntimeStatus = { state: 'unloaded', modelPath: '' }

function preferredAsr(entries: LocalModelEntry[]): LocalModelEntry[] {
  const priority = (entry: LocalModelEntry) =>
    entry.kind === 'qwen3-asr' ? (/1[._-]?7b?/i.test(entry.name) ? 0 : 1) : 2
  return entries
    .filter((entry) => entry.kind !== 'gemma')
    .sort((left, right) => priority(left) - priority(right) || left.name.localeCompare(right.name))
}

export function LocalModelsPane() {
  const { i18n } = useTranslation()
  const zh = i18n.language.startsWith('zh')
  const text = (cn: string, en: string) => (zh ? cn : en)
  const config = useAppStore((state) => state.config)
  const savedConfig = useAppStore((state) => state.savedConfig)
  const updateConfig = useAppStore((state) => state.updateConfig)
  const models = config.local_models ?? DEFAULT_LOCAL_MODELS
  const selection = useState({ speech: true, writing: true })
  const [selected] = selection
  const [downloading, setDownloading] = useState(false)
  const [entries, setEntries] = useState<LocalModelEntry[]>([])
  const [scanned, setScanned] = useState(false)
  const [status, setStatus] = useState<LocalModelsStatus>({ asr: emptyStatus, polish: emptyStatus })
  const [pending, setPending] = useState<'scan' | 'load' | 'unload' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const modelDraftDirty =
    savedConfig !== null &&
    JSON.stringify(models) !== JSON.stringify(savedConfig.local_models ?? DEFAULT_LOCAL_MODELS)
  const asrEntries = preferredAsr(entries)
  const gemmaEntries = entries.filter((entry) => entry.kind === 'gemma')
  const updateModels = (patch: Partial<LocalModelsConfig>) =>
    updateConfig({ local_models: { ...models, ...patch } })
  const showError = (reason: unknown) =>
    setError(reason instanceof Error ? reason.message : String(reason))

  const refreshStatus = useCallback(async () => {
    const next = await getLocalModelStatus()
    setStatus(next)
    return next
  }, [])

  useEffect(() => {
    let active = true
    getLocalModelStatus()
      .then((next) => {
        if (active) setStatus(next)
      })
      .catch((reason) => {
        if (active) showError(reason)
      })
    return () => {
      active = false
    }
  }, [
    models.last_download_id,
    savedConfig?.local_models.asr_model_path,
    savedConfig?.local_models.polish_model_dir,
    downloading,
  ])

  useEffect(() => {
    if (status.asr.state !== 'loading' && status.polish.state !== 'loading') return
    const timer = setTimeout(() => {
      void refreshStatus().catch(showError)
    }, 1000)
    return () => clearTimeout(timer)
  }, [status, refreshStatus])

  const scan = async () => {
    setPending('scan')
    setError(null)
    try {
      const found = await scanLocalModels(models.root_dir.trim())
      setEntries(found)
      setScanned(true)
      const firstAsr = preferredAsr(found)[0]
      const firstGemma = found.find((entry) => entry.kind === 'gemma')
      const patch: Partial<LocalModelsConfig> = {}
      if (selected.speech && firstAsr) {
        patch.asr_model_path = firstAsr.path
        patch.asr_projector_path = firstAsr.projectorPath ?? ''
        patch.asr_engine = firstAsr.kind as LocalModelsConfig['asr_engine']
      }
      if (selected.writing && firstGemma) patch.polish_model_dir = firstGemma.path
      if (Object.keys(patch).length) updateModels(patch)
    } catch (reason) {
      showError(reason)
    } finally {
      setPending(null)
    }
  }

  const load = async (kind: 'speech' | 'writing' | 'all') => {
    setPending('load')
    setError(null)
    try {
      setStatus(await loadLocalModels(kind))
    } catch (reason) {
      showError(reason)
      await refreshStatus().catch(() => {})
    } finally {
      setPending(null)
    }
  }

  const unload = async (kind: 'speech' | 'writing' | 'all') => {
    setPending('unload')
    setError(null)
    try {
      await unloadLocalModels(kind)
      await refreshStatus()
    } catch (reason) {
      showError(reason)
    } finally {
      setPending(null)
    }
  }

  const stateLabel = (state: LocalModelRuntimeStatus['state']) =>
    ({
      unloaded: text('未加载', 'Unloaded'),
      loading: text('加载中', 'Loading'),
      ready: text('已就绪', 'Ready'),
      error: text('加载失败', 'Error'),
    })[state]

  return (
    <div className="space-y-5">
      <ModelDownload
        selection={selection}
        management={{
          runtime: status,
          pending,
          dirty: modelDraftDirty,
          setDownloading,
          onLoad: load,
          onUnload: unload,
        }}
      />
      {pending === 'load' && selected.writing && <WritingRuntimeNotice watch />}
      <OptionsSection title={text('高级设置', 'Advanced settings')}>
        <div className="space-y-3">
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => {
                setError(null)
                void refreshStatus().catch(showError)
              }}
              disabled={pending !== null}
              className={`${buttonClass} flex items-center gap-1.5`}
            >
              <RefreshCw size={13} />
              {text('刷新状态', 'Refresh status')}
            </button>
          </div>
          <div className="space-y-2">
            {(['asr', 'polish'] as const).map((kind) => (
              <div key={kind} className="rounded-[12px] bg-bg-secondary p-3 space-y-1">
                <p className="text-[13px] font-medium">
                  {kind === 'asr'
                    ? text('语音识别', 'Speech recognition')
                    : text('AI 整理', 'AI cleanup')}{' '}
                  · {stateLabel(status[kind].state)}
                </p>
                {status[kind].modelPath && (
                  <p className="text-[11px] text-text-tertiary break-all select-text">
                    {status[kind].modelPath}
                  </p>
                )}
                {status[kind].message && (
                  <p
                    role={status[kind].state === 'error' ? 'alert' : undefined}
                    className={`text-[12px] whitespace-pre-wrap break-words select-text ${status[kind].state === 'error' ? 'text-error' : 'text-text-secondary'}`}
                  >
                    {status[kind].message}
                  </p>
                )}
              </div>
            ))}
          </div>
        </div>
      </OptionsSection>
      <OptionsSection title={text('已有模型与路径', 'Existing models and paths')}>
        <p className="text-[12px] text-text-secondary">
          {text(
            '扫描目录并为上方勾选的模型设置路径。',
            'Scan the folder to set paths for the models selected above.',
          )}
        </p>
        <FormField label={text('模型搜索目录', 'Model search directory')}>
          <div className="space-y-2">
            <input
              aria-label={text('模型搜索目录', 'Model search directory')}
              value={models.root_dir}
              onChange={(event) => {
                updateModels({ root_dir: event.target.value })
                setScanned(false)
              }}
              placeholder={text('输入存放模型的目录', 'Enter the directory containing your models')}
              className={controlClass}
            />
            <button
              type="button"
              onClick={() => {
                void scan()
              }}
              disabled={
                !models.root_dir.trim() ||
                pending !== null ||
                downloading ||
                (!selected.speech && !selected.writing)
              }
              className={buttonClass}
            >
              {pending === 'scan'
                ? text('扫描中…', 'Scanning…')
                : text('扫描目录', 'Scan directory')}
            </button>
            {scanned && (
              <p className="text-[12px] text-text-secondary">
                {text(`找到 ${entries.length} 个模型。`, `Found ${entries.length} models.`)}
              </p>
            )}
          </div>
        </FormField>
        {selected.speech && (
          <FormField label={text('语音识别模型', 'Speech recognition model')}>
            <div className="space-y-2">
              <Select
                aria-label={text('语音识别模型', 'Speech recognition model')}
                value={models.asr_model_path}
                options={[
                  { value: '', label: text('先扫描并选择模型', 'Scan and select a model') },
                  ...(models.asr_model_path &&
                  !asrEntries.some((entry) => entry.path === models.asr_model_path)
                    ? [
                        {
                          value: models.asr_model_path,
                          label:
                            models.asr_model_path.split(/[\\/]/).pop() ?? models.asr_model_path,
                        },
                      ]
                    : []),
                  ...asrEntries.map((entry) => ({
                    value: entry.path,
                    label: `${entry.kind === 'qwen3-asr' ? 'Qwen3 ASR' : 'Fun-ASR-Nano'} · ${entry.name}`,
                  })),
                ]}
                onChange={(path) => {
                  const entry = asrEntries.find((item) => item.path === path)
                  if (entry)
                    updateModels({
                      asr_model_path: entry.path,
                      asr_projector_path: entry.projectorPath ?? '',
                      asr_engine: entry.kind as LocalModelsConfig['asr_engine'],
                    })
                }}
              />
              {models.asr_model_path && (
                <p className="text-[11px] text-text-tertiary break-all select-text">
                  {models.asr_model_path}
                </p>
              )}
            </div>
          </FormField>
        )}
        {selected.writing && (
          <FormField label={text('润色模型目录', 'Cleanup model directory')}>
            <div className="space-y-2">
              <SuggestInput
                aria-label={text('润色模型目录', 'Cleanup model directory')}
                value={models.polish_model_dir}
                suggestions={gemmaEntries.map((entry) => ({
                  value: entry.path,
                  label: entry.name,
                }))}
                onChange={(polish_model_dir) => updateModels({ polish_model_dir })}
                placeholder={text(
                  '选择或输入 Gemma4 E2B 目录',
                  'Select or enter a Gemma4 E2B directory',
                )}
                className={controlClass}
              />
            </div>
          </FormField>
        )}
        {selected.speech && (
          <FormField label={text('自定义识别引擎（可选）', 'Custom speech engine (optional)')}>
            <input
              aria-label={text('自定义识别引擎（可选）', 'Custom speech engine (optional)')}
              value={models.llama_server_path}
              onChange={(event) => updateModels({ llama_server_path: event.target.value })}
              placeholder={text(
                'llama-server 路径，留空自动选择',
                'Path to llama-server, or leave empty for automatic selection',
              )}
              className={controlClass}
            />
          </FormField>
        )}
      </OptionsSection>
      {error && (
        <p
          role="alert"
          className="text-[12px] text-error whitespace-pre-wrap break-words select-text"
        >
          {error}
        </p>
      )}
    </div>
  )
}
