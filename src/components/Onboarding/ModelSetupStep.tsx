import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { DEFAULT_LOCAL_MODELS, useAppStore } from '../../stores/appStore'
import { scanLocalModels } from '../../lib/localModels'
import { isMacPlatform } from '../../lib/accessibility'
import { ModelDownload } from '../ModelDownload'
import { Select } from '../Select'

export function ModelSetupStep({
  onBusy,
  busy,
}: {
  onBusy: (busy: boolean) => void
  busy: boolean
}) {
  const { i18n } = useTranslation()
  const text = (zh: string, en: string) => (i18n.language.startsWith('zh') ? zh : en)
  const config = useAppStore((s) => s.config)
  const update = useAppStore((s) => s.updateConfig)
  const models = config.local_models ?? DEFAULT_LOCAL_MODELS
  const [mode, setMode] = useState<'existing' | 'download'>('download')
  const [error, setError] = useState('')
  const [scanning, setScanning] = useState(false)
  const patch = (values: Partial<typeof models>) =>
    update({ local_models: { ...models, ...values } })
  const scan = async () => {
    setScanning(true)
    setError('')
    onBusy(true)
    try {
      const found = await scanLocalModels(models.root_dir.trim())
      const model = found.find(
        (m) => m.kind === 'qwen3-asr' && /1[._-]?7b/i.test(m.name) && m.projectorPath,
      )
      if (!model)
        throw new Error(
          text(
            '未找到完整的 Qwen3-ASR-1.7B 和配套 mmproj 文件，请检查目录或使用下载选项。',
            'No complete Qwen3-ASR-1.7B and mmproj pair found. Check the folder or use the download option.',
          ),
        )
      patch({
        asr_model_path: model.path,
        asr_projector_path: model.projectorPath ?? '',
        asr_engine: 'qwen3-asr',
        polish_model_dir: found.find((m) => m.kind === 'gemma')?.path ?? models.polish_model_dir,
      })
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setScanning(false)
      onBusy(false)
    }
  }
  return (
    <div className="space-y-4 text-[13px]">
      <label className="block space-y-1">
        <span>{text('语音识别方式', 'Speech recognition')}</span>
        <Select
          aria-label={text('语音识别方式', 'Speech recognition')}
          disabled={busy}
          value={config.stt_provider}
          options={[
            {
              value: 'local-model',
              label: text('本机听写（推荐）', 'On-device dictation (recommended)'),
            },
            ...(isMacPlatform()
              ? [
                  {
                    value: 'apple-speech',
                    label: text('先用 Apple Speech（无需下载）', 'Try Apple Speech (no download)'),
                  },
                ]
              : []),
            ...(!['local-model', 'apple-speech'].includes(config.stt_provider)
              ? [
                  {
                    value: config.stt_provider,
                    label: text(
                      '保留当前服务，稍后在设置中配置',
                      'Keep current provider; configure in Settings',
                    ),
                  },
                ]
              : []),
          ]}
          onChange={(value) =>
            update({
              stt_provider: value as typeof config.stt_provider,
              ...(value === 'local-model'
                ? {
                    llm_provider: 'local-model' as const,
                    llm_model: 'gemma4-e2b',
                    llm_base_url: '',
                  }
                : {}),
            })
          }
        />
      </label>
      {config.stt_provider === 'local-model' ? (
        <>
          <fieldset className="flex gap-4">
            <legend className="sr-only">{text('模型准备方式', 'Model setup')}</legend>
            {(['download', 'existing'] as const).map((value) => (
              <label key={value} className="flex gap-2 items-center">
                <input
                  type="radio"
                  disabled={busy}
                  name="model-mode"
                  checked={mode === value}
                  onChange={() => setMode(value)}
                />
                {value === 'existing'
                  ? text('使用已有模型', 'Use existing model')
                  : text('下载模型', 'Download model')}
              </label>
            ))}
          </fieldset>
          {mode === 'download' ? (
            <ModelDownload onBusy={onBusy} />
          ) : (
            <div className="space-y-3">
              <p className="text-text-secondary">
                {text(
                  '直接读取已有权重，不复制、不移动，也不下载 0.6B。',
                  'Read existing weights in place, without copying, moving, or downloading 0.6B.',
                )}
              </p>
              <label className="block space-y-1">
                <span>{text('已有模型目录', 'Existing model folder')}</span>
                <input
                  className="w-full p-2 border border-border rounded-lg bg-bg-elevated"
                  value={models.root_dir}
                  onChange={(e) => patch({ root_dir: e.target.value })}
                />
              </label>
              <button
                type="button"
                className="px-3 py-2 bg-bg-secondary rounded-lg disabled:opacity-40"
                disabled={scanning || !models.root_dir.trim()}
                onClick={() => void scan()}
              >
                {text('查找已有 1.7B 模型', 'Find existing 1.7B model')}
              </button>
              <label className="block space-y-1">
                <span>Qwen3-ASR GGUF</span>
                <input
                  className="w-full p-2 border border-border rounded-lg bg-bg-elevated"
                  value={models.asr_model_path}
                  onChange={(e) =>
                    patch({ asr_model_path: e.target.value, asr_engine: 'qwen3-asr' })
                  }
                />
              </label>
              <label className="block space-y-1">
                <span>{text('配套 mmproj GGUF', 'Matching mmproj GGUF')}</span>
                <input
                  className="w-full p-2 border border-border rounded-lg bg-bg-elevated"
                  value={models.asr_projector_path}
                  onChange={(e) => patch({ asr_projector_path: e.target.value })}
                />
              </label>
              <label className="block space-y-1">
                <span>{text('Gemma 模型目录', 'Gemma model folder')}</span>
                <input
                  className="w-full p-2 border border-border rounded-lg bg-bg-elevated"
                  value={models.polish_model_dir}
                  onChange={(e) => patch({ polish_model_dir: e.target.value })}
                />
              </label>
              {error && (
                <p role="alert" className="text-error">
                  {error}
                </p>
              )}
            </div>
          )}
          <p className="text-text-secondary">
            {text(
              '完成引导时会实际加载模型。下载完成不代表已能识别；首次加载可能需要几分钟。',
              'The model will be loaded when you finish setup. A download alone does not mean recognition is ready; the first load may take a few minutes.',
            )}
          </p>
        </>
      ) : (
        <p className="text-text-secondary">
          {text(
            'Apple Speech 是否在本机处理取决于系统和语言，部分情况下可能联网。之后可在“设置 → 本地模型”中下载或选择 Qwen3-ASR。',
            'Apple Speech may use online processing depending on the system and language. Download or select Qwen3-ASR later in Settings → Local models.',
          )}
        </p>
      )}
      <p className="text-text-secondary">
        {text(
          '日常听写只需语音模型。首次启用本地文字整理或使用自由改写时，Uttervia 会自动下载所需组件和文字模型，之后可离线使用。',
          'Dictation only needs the speech model. When you first enable local cleanup or rewrite a selection, Uttervia downloads the components and writing model for offline use.',
        )}
      </p>
    </div>
  )
}
