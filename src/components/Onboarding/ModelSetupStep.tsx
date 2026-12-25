import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { DEFAULT_LOCAL_MODELS, useAppStore } from '../../stores/appStore'
import { scanLocalModels } from '../../lib/localModels'
import { isMacPlatform } from '../../lib/accessibility'
import { ModelDownload } from '../ModelDownload'
import { OptionsSection } from '../OptionsSection'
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
  const selection = useState({ speech: config.stt_provider === 'local-model', writing: true })
  const [selected, setSelected] = selection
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
      const writing = found.find((m) => m.kind === 'gemma')
      if (selected.speech && !model && !(selected.writing && writing))
        throw new Error(
          text(
            '未找到 Qwen3-ASR-1.7B 和配套 mmproj 文件。',
            'No Qwen3-ASR-1.7B and mmproj pair found.',
          ),
        )
      if (selected.writing && !writing && !(selected.speech && model))
        throw new Error(text('未找到 Gemma 模型。', 'No Gemma model found.'))
      patch({
        ...(selected.speech && model
          ? {
              asr_model_path: model.path,
              asr_projector_path: model.projectorPath ?? '',
              asr_engine: 'qwen3-asr' as const,
            }
          : {}),
        ...(selected.writing && writing ? { polish_model_dir: writing.path } : {}),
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
          onChange={(value) => {
            setSelected({ ...selected, speech: value === 'local-model' })
            update({ stt_provider: value as typeof config.stt_provider })
          }}
        />
      </label>
      {config.stt_provider === 'apple-speech' && (
        <p className="text-[12px] text-text-secondary">
          {text(
            '部分语言会通过 Apple 在线服务识别。',
            'Some languages use Apple’s online service.',
          )}
        </p>
      )}
      <ModelDownload key={config.stt_provider} onBusy={onBusy} selection={selection} />
      <OptionsSection title={text('使用已有模型', 'Use existing models')}>
        <div className="space-y-3">
          <p className="text-text-secondary">
            {text(
              '选择存放已勾选模型的文件夹。',
              'Choose the folder containing the selected models.',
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
            disabled={
              busy || scanning || !models.root_dir.trim() || (!selected.speech && !selected.writing)
            }
            onClick={() => void scan()}
          >
            {text('查找所选模型', 'Find selected models')}
          </button>
          {selected.speech && (
            <label className="block space-y-1">
              <span>Qwen3-ASR GGUF</span>
              <input
                className="w-full p-2 border border-border rounded-lg bg-bg-elevated"
                value={models.asr_model_path}
                onChange={(e) => patch({ asr_model_path: e.target.value, asr_engine: 'qwen3-asr' })}
              />
            </label>
          )}
          {selected.speech && (
            <label className="block space-y-1">
              <span>{text('配套 mmproj GGUF', 'Matching mmproj GGUF')}</span>
              <input
                className="w-full p-2 border border-border rounded-lg bg-bg-elevated"
                value={models.asr_projector_path}
                onChange={(e) => patch({ asr_projector_path: e.target.value })}
              />
            </label>
          )}
          {selected.writing && (
            <label className="block space-y-1">
              <span>{text('Gemma 模型目录', 'Gemma model folder')}</span>
              <input
                className="w-full p-2 border border-border rounded-lg bg-bg-elevated"
                value={models.polish_model_dir}
                onChange={(e) => patch({ polish_model_dir: e.target.value })}
              />
            </label>
          )}
          {error && (
            <p role="alert" className="text-error">
              {error}
            </p>
          )}
        </div>
      </OptionsSection>
    </div>
  )
}
