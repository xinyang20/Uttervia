import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Loader2, RefreshCw } from 'lucide-react'
import { DEFAULT_LOCAL_MODELS, useAppStore, type LocalModelsConfig } from '../../stores/appStore'
import { getConfig } from '../../lib/tauri'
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
import { ModelDownload } from '../ModelDownload'
import { Toggle } from './shared/Toggle'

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
  const [entries, setEntries] = useState<LocalModelEntry[]>([])
  const [scanned, setScanned] = useState(false)
  const [status, setStatus] = useState<LocalModelsStatus>({ asr: emptyStatus, polish: emptyStatus })
  const [pending, setPending] = useState<'scan' | 'load' | 'unload' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [showKey, setShowKey] = useState(false)
  const [copied, setCopied] = useState(false)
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
  }, [])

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
      if (!models.asr_model_path && firstAsr) {
        patch.asr_model_path = firstAsr.path
        patch.asr_projector_path = firstAsr.projectorPath ?? ''
        patch.asr_engine = firstAsr.kind as LocalModelsConfig['asr_engine']
      }
      if (!models.polish_model_dir && firstGemma) patch.polish_model_dir = firstGemma.path
      if (Object.keys(patch).length) updateModels(patch)
    } catch (reason) {
      showError(reason)
    } finally {
      setPending(null)
    }
  }

  const load = async () => {
    setPending('load')
    setError(null)
    try {
      setStatus(await loadLocalModels())
      // A first load may generate the local API key. Preserve unrelated unsaved preferences.
      const backend = await getConfig()
      const current = useAppStore.getState()
      current.updateConfig({ local_models: backend.local_models })
      current.setSavedConfig(
        current.savedConfig
          ? { ...current.savedConfig, local_models: backend.local_models }
          : backend,
      )
    } catch (reason) {
      showError(reason)
      await refreshStatus().catch(() => {})
    } finally {
      setPending(null)
    }
  }

  const unload = async () => {
    setPending('unload')
    setError(null)
    try {
      await unloadLocalModels()
      await refreshStatus()
    } catch (reason) {
      showError(reason)
    } finally {
      setPending(null)
    }
  }

  const copyKey = async () => {
    try {
      await navigator.clipboard.writeText(models.api_key)
      setCopied(true)
    } catch (reason) {
      showError(reason)
    }
  }

  const stateLabel = (state: LocalModelRuntimeStatus['state']) =>
    ({
      unloaded: text('未加载', 'Unloaded'),
      loading: text('加载中', 'Loading'),
      ready: text('已就绪', 'Ready'),
      error: text('加载失败', 'Error'),
    })[state]
  const configuredUrl = `http://127.0.0.1:${models.api_port || 8765}/v1`

  return (
    <div className="space-y-5">
      <ModelDownload />
      <p className="text-[13px] leading-relaxed text-text-secondary">
        {text(
          'Speakmore 直接读取你选择的模型权重，并管理本地运行时。原目录只读使用，不复制、移动或修改权重，也不依赖 LM Studio 服务。',
          'Speakmore reads your selected weights and manages its own local runtime. Files stay in their original directories and are not copied, moved, or modified. No LM Studio service is required.',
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
            disabled={!models.root_dir.trim() || pending !== null}
            className={buttonClass}
          >
            {pending === 'scan' ? text('扫描中…', 'Scanning…') : text('扫描目录', 'Scan directory')}
          </button>
          {scanned && (
            <p className="text-[12px] text-text-secondary">
              {text(`找到 ${entries.length} 个模型。`, `Found ${entries.length} models.`)}
            </p>
          )}
        </div>
      </FormField>
      <FormField label={text('语音识别模型', 'Speech recognition model')}>
        <div className="space-y-2">
          <select
            aria-label={text('语音识别模型', 'Speech recognition model')}
            value={models.asr_model_path}
            onChange={(event) => {
              const entry = asrEntries.find((item) => item.path === event.target.value)
              if (entry)
                updateModels({
                  asr_model_path: entry.path,
                  asr_projector_path: entry.projectorPath ?? '',
                  asr_engine: entry.kind as LocalModelsConfig['asr_engine'],
                })
            }}
            className={controlClass}
          >
            <option value="">{text('先扫描并选择模型', 'Scan and select a model')}</option>
            {models.asr_model_path &&
              !asrEntries.some((entry) => entry.path === models.asr_model_path) && (
                <option value={models.asr_model_path}>
                  {models.asr_model_path.split(/[\\/]/).pop()}
                </option>
              )}
            {asrEntries.map((entry) => (
              <option key={entry.path} value={entry.path}>
                {entry.kind === 'qwen3-asr' ? 'Qwen3 ASR' : 'Fun-ASR-Nano'} · {entry.name}
              </option>
            ))}
          </select>
          <p className="text-[12px] text-text-tertiary leading-relaxed">
            {text(
              '默认使用 Qwen3 ASR 1.7B。这里也可手动选择其他已有模型；兼容性取决于运行时，不支持时会显示实际加载错误。',
              'Qwen3 ASR 1.7B is the default. Other existing models can be selected manually; compatibility depends on the runtime and unsupported models report a load error.',
            )}
          </p>
          {models.asr_model_path && (
            <p className="text-[11px] text-text-tertiary break-all select-text">
              {models.asr_model_path}
            </p>
          )}
        </div>
      </FormField>
      <FormField label={text('润色模型目录', 'Cleanup model directory')}>
        <div className="space-y-2">
          <input
            aria-label={text('润色模型目录', 'Cleanup model directory')}
            list="local-gemma-models"
            value={models.polish_model_dir}
            onChange={(event) => updateModels({ polish_model_dir: event.target.value })}
            placeholder={text(
              '选择或输入 Gemma4 E2B 目录',
              'Select or enter a Gemma4 E2B directory',
            )}
            className={controlClass}
          />
          <datalist id="local-gemma-models">
            {gemmaEntries.map((entry) => (
              <option key={entry.path} value={entry.path}>
                {entry.name}
              </option>
            ))}
          </datalist>
          <p className="text-[12px] text-text-tertiary">
            {text(
              '可以填写另一目录中的 Gemma4 E2B 权重路径，无需移动到搜索目录。',
              'Gemma4 E2B weights may stay in a different directory; enter that directory without moving them.',
            )}
          </p>
        </div>
      </FormField>
      <div className="space-y-3">
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => {
              void load()
            }}
            disabled={
              pending !== null ||
              modelDraftDirty ||
              (!models.asr_model_path && !models.polish_model_dir)
            }
            className={`${buttonClass} flex items-center gap-2`}
          >
            {pending === 'load' && <Loader2 size={14} className="animate-spin" />}
            {pending === 'load' ? text('加载中…', 'Loading…') : text('加载模型', 'Load models')}
          </button>
          <button
            type="button"
            onClick={() => {
              void unload()
            }}
            disabled={pending !== null}
            className={buttonClass}
          >
            {pending === 'unload'
              ? text('卸载中…', 'Unloading…')
              : text('卸载模型', 'Unload models')}
          </button>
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
        <p className="text-[12px] text-text-secondary">
          {modelDraftDirty
            ? text(
                '模型配置已修改，请先点击底部“保存”，再加载。',
                'Save your model configuration using the bar below before loading.',
              )
            : text(
                '加载后，在语音识别或 AI 整理中选择“本地模型”即可使用。',
                'After loading, choose Local models in Speech recognition or AI cleanup to use them.',
              )}
        </p>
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
      <section className="space-y-4 border-t border-border pt-5">
        <h3 className="text-[13px] font-medium">{text('供其他程序调用', 'Use from other apps')}</h3>
        <Toggle
          checked={models.api_enabled}
          onChange={(enabled) => updateModels({ api_enabled: enabled })}
          label={text('提供本机 OpenAI 兼容 API', 'Enable the local OpenAI-compatible API')}
        />
        <FormField label={text('本机端口', 'Local port')}>
          <input
            type="number"
            min={1}
            max={65535}
            aria-label={text('本机端口', 'Local port')}
            value={models.api_port}
            onChange={(event) => {
              const port = Number(event.target.value)
              if (Number.isInteger(port) && port > 0 && port <= 65535)
                updateModels({ api_port: port })
            }}
            className={controlClass}
          />
        </FormField>
        <div className="space-y-1">
          <p className="text-[12px] text-text-secondary">
            {status.api?.running
              ? text('当前运行地址', 'Running endpoint')
              : text('配置地址', 'Configured endpoint')}
          </p>
          <code className="text-[12px] select-text break-all">
            {status.api?.running ? status.api.url : configuredUrl}
          </code>
        </div>
        <FormField label="API key">
          <div className="space-y-2">
            <input
              readOnly
              type={showKey ? 'text' : 'password'}
              aria-label="API key"
              value={models.api_key}
              placeholder={text('首次加载时自动生成', 'Generated on first load')}
              className={controlClass}
            />
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setShowKey((shown) => !shown)}
                className={buttonClass}
              >
                {showKey ? text('隐藏', 'Hide') : text('显示', 'Show')}
              </button>
              <button
                type="button"
                onClick={() => {
                  void copyKey()
                }}
                disabled={!models.api_key}
                className={buttonClass}
              >
                {copied ? text('已复制', 'Copied') : text('复制密钥', 'Copy key')}
              </button>
            </div>
          </div>
        </FormField>
        <p className="text-[12px] leading-relaxed text-text-tertiary">
          {text(
            '接口仅监听 127.0.0.1。其他程序使用上面的地址和 API key 访问模型；修改端口或开关后请保存并重新加载。',
            'The API listens only on 127.0.0.1. Other programs use this endpoint and API key to access models. Save and reload after changing the port or API switch.',
          )}
        </p>
      </section>
      <details className="border-t border-border pt-4">
        <summary className="text-[13px] text-text-secondary cursor-pointer">
          {text('高级：运行时路径', 'Advanced: runtime path')}
        </summary>
        <div className="mt-4">
          <FormField label="llama-server">
            <input
              aria-label="llama-server"
              value={models.llama_server_path}
              onChange={(event) => updateModels({ llama_server_path: event.target.value })}
              placeholder={text(
                '留空，使用应用自动查找的运行时',
                'Leave empty to let the app find its runtime',
              )}
              className={controlClass}
            />
          </FormField>
        </div>
      </details>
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
