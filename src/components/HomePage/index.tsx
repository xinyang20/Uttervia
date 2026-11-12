import { Mic, Settings, Sparkles, History } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useAppStore } from '../../stores/appStore'
import { usePipelineFailureStore } from '../../stores/pipelineFailureStore'
import { useRoute } from '../../lib/router'
import { STT_PROVIDERS, LLM_PROVIDERS } from '../../lib/constants'

export function HomePage() {
  const config = useAppStore((s) => s.config)
  const history = useAppStore((s) => s.history)
  const failure = usePipelineFailureStore((s) => s.failure)
  const clearFailure = usePipelineFailureStore((s) => s.clearFailure)
  const { navigate } = useRoute()
  const { t, i18n } = useTranslation()
  const zh = i18n.language.startsWith('zh')
  const text = (cn: string, en: string) => (zh ? cn : en)

  return (
    <div className="p-6 space-y-5 max-w-[900px] mx-auto">
      <div className="rounded-[18px] p-6 jelly-card">
        <div className="flex items-center gap-3 mb-3">
          <Mic size={22} className="text-accent" />
          <h2 className="text-[22px] font-semibold">
            {text('让表达自然成文', 'Speak naturally. Write clearly.')}
          </h2>
        </div>
        <p className="text-[14px] text-text-secondary leading-relaxed">
          {text(
            '在任意输入框按快捷键说话，结果会输入到当前应用。',
            'Use your shortcut in any text field. Your words go directly into the app you are using.',
          )}
        </p>
        <div className="mt-5 inline-flex items-center gap-3 bg-bg-secondary rounded-[12px] px-4 py-3">
          <kbd className="font-mono text-[18px] font-semibold">{config.hotkey}</kbd>
          <span className="text-[13px] text-text-secondary">
            {config.hotkey_mode === 'hold'
              ? text('按住说话，松开处理', 'Hold to speak, release to process')
              : text('按一下开始，再按一下结束', 'Press to start, press again to finish')}
          </span>
        </div>
      </div>
      {failure && (
        <section
          role="alert"
          className="rounded-[12px] border border-error/25 bg-error/5 p-4 space-y-2"
        >
          <div className="flex items-start justify-between gap-4">
            <p className="text-[13px] font-medium text-error">{failure.message}</p>
            <button
              type="button"
              onClick={clearFailure}
              className="shrink-0 border-none bg-transparent text-[12px] text-text-secondary cursor-pointer"
            >
              {text('关闭', 'Dismiss')}
            </button>
          </div>
          {failure.details && (
            <pre className="max-h-[180px] overflow-y-auto whitespace-pre-wrap break-words select-text text-[12px] leading-5 text-text-secondary font-mono m-0">
              {failure.details}
            </pre>
          )}
        </section>
      )}
      <div className="rounded-[18px] p-5 jelly-card space-y-3 text-[13px]">
        <h3 className="font-medium">{text('当前输入方式', 'Current setup')}</h3>
        <div className="flex justify-between">
          <span className="text-text-secondary">{text('麦克风', 'Microphone')}</span>
          <span>{config.audio_input_device?.name || text('跟随系统', 'System default')}</span>
        </div>
        <div className="flex justify-between">
          <span className="text-text-secondary">{t('home.sttProvider')}</span>
          <span>
            {t(
              STT_PROVIDERS.find((provider) => provider.value === config.stt_provider)?.labelKey ??
                config.stt_provider,
            )}
          </span>
        </div>
        <div className="flex justify-between">
          <span className="text-text-secondary">{t('home.aiPolish')}</span>
          <span>
            {config.polish_enabled
              ? text('已启用', 'Enabled')
              : text('纯转写', 'Transcription only')}
          </span>
        </div>
        {config.polish_enabled && (
          <div className="flex justify-between">
            <span className="text-text-secondary">{t('home.llmProvider')}</span>
            <span>
              {t(
                LLM_PROVIDERS.find((provider) => provider.value === config.llm_provider)
                  ?.labelKey ?? config.llm_provider,
              )}{' '}
              · {config.llm_model}
            </span>
          </div>
        )}
        <p className="text-[12px] text-text-tertiary leading-relaxed pt-2 border-t border-border">
          {config.stt_provider === 'local-model'
            ? text(
                '语音在这台 Mac 上识别。可以在“设置 → 本地模型”准备听写或文字整理。',
                'Speech is recognized on this Mac. Open Settings → Local models to prepare dictation or writing.',
              )
            : text(
                '先试用语音转写，再到设置中启用 AI 整理。Apple Speech 可能使用 Apple 在线服务，处理方式取决于语言和系统支持；其他服务会按你的设置接收音频或文字。',
                'Try transcription first, then enable AI cleanup in Settings. Apple Speech may use online processing depending on your language and system. Other services receive audio or text according to your configuration.',
              )}
        </p>
      </div>
      <div className="grid grid-cols-3 gap-3">
        <button
          onClick={() => navigate('settings')}
          className="rounded-[14px] p-4 text-left jelly-btn cursor-pointer"
        >
          <Settings size={17} className="mb-2 text-accent" />
          <span className="text-[13px]">{t('nav.settings')}</span>
        </button>
        <button
          onClick={() => navigate('personalization')}
          className="rounded-[14px] p-4 text-left jelly-btn cursor-pointer"
        >
          <Sparkles size={17} className="mb-2 text-accent" />
          <span className="text-[13px]">{text('设置个人风格', 'Personal style')}</span>
        </button>
        <button
          onClick={() => navigate('history')}
          className="rounded-[14px] p-4 text-left jelly-btn cursor-pointer"
        >
          <History size={17} className="mb-2 text-accent" />
          <span className="text-[13px]">
            {text('历史记录', 'History')} · {history.length}
          </span>
        </button>
      </div>
      <p className="text-[12px] text-text-tertiary leading-relaxed">
        {text(
          '不满意的输出可以在历史记录中修改并保存为学习样例。个人风格默认关闭，由你决定何时启用。',
          'Correct an output in History and save it as a learning example. Personal style is off by default and enabled by you.',
        )}
      </p>
    </div>
  )
}
