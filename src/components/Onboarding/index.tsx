import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useAppStore } from '../../stores/appStore'
import { saveOnboardingCompleted, saveOnboardingConfig } from '../../lib/tauri'
import { OnboardingLayout } from './OnboardingLayout'
import { WelcomeStep } from './WelcomeStep'
import { PermissionsStep } from './PermissionsStep'
import { isMacPlatform } from '../../lib/accessibility'
import { checkVoicePermissions } from '../../lib/voicePermissions'
import { ModelSetupStep } from './ModelSetupStep'
import { loadLocalModels } from '../../lib/localModels'
import { DoneStep } from './DoneStep'

const TOTAL_STEPS = 4

export function Onboarding() {
  const { t, i18n } = useTranslation()
  const zh = i18n.language.startsWith('zh')
  const text = (cn: string, en: string) => (zh ? cn : en)
  const [permissionsReady, setPermissionsReady] = useState(!isMacPlatform())
  const [saveFailed, setSaveFailed] = useState(false)
  const [modelBusy, setModelBusy] = useState(false)
  const [setupError, setSetupError] = useState('')
  const [saving, setSaving] = useState(false)
  const storedStep = useAppStore((s) => s.onboardingStep)
  const step = Math.max(0, Math.min(TOTAL_STEPS - 1, storedStep))
  const setStep = useAppStore((s) => s.setOnboardingStep)
  const setOnboardingCompleted = useAppStore((s) => s.setOnboardingCompleted)
  const config = useAppStore((s) => s.config)
  const setConfig = useAppStore((s) => s.setConfig)
  const setSavedConfig = useAppStore((s) => s.setSavedConfig)

  const titles = [
    text('欢迎使用 Speakmore', 'Welcome to Speakmore'),
    text('授予输入权限', 'Allow voice input'),
    text('准备语音识别模型', 'Set up speech recognition'),
    text('确认快捷键与使用方式', 'Shortcuts and first use'),
  ]

  const finish = async () => {
    setSaving(true)
    setSaveFailed(false)
    setSetupError('')
    try {
      if (isMacPlatform() && !(await checkVoicePermissions()).allowed) {
        setPermissionsReady(false)
        setStep(1)
        return
      }
      const saved = await saveOnboardingConfig(config)
      setConfig(saved)
      setSavedConfig(saved)
      if (saved.stt_provider === 'local-model') {
        const status = await loadLocalModels()
        if (status.asr.state !== 'ready' || status.polish.state !== 'ready')
          throw new Error(
            status.asr.message ||
              status.polish.message ||
              text('识别模型尚未就绪', 'Speech model is not ready'),
          )
      }
      await saveOnboardingCompleted()
      setOnboardingCompleted(true)
    } catch (error) {
      setSaveFailed(true)
      setSetupError(error instanceof Error ? error.message : String(error))
    } finally {
      setSaving(false)
    }
  }

  return (
    <OnboardingLayout
      step={step}
      totalSteps={TOTAL_STEPS}
      title={titles[step]}
      canNext={
        !saving &&
        !modelBusy &&
        (step !== 1 || permissionsReady) &&
        (step !== 2 ||
          config.stt_provider !== 'local-model' ||
          Boolean(
            config.local_models?.asr_model_path &&
            config.local_models?.asr_projector_path &&
            config.local_models?.polish_model_dir,
          ))
      }
      canBack={step > 0 && !saving && !modelBusy}
      nextLabel={
        step === TOTAL_STEPS - 1
          ? saving
            ? text('保存并检查中…', 'Saving and checking…')
            : text('保存并开始试用', 'Save and start')
          : t('onboarding.layout.next')
      }
      onNext={() => {
        if (step === TOTAL_STEPS - 1) void finish()
        else setStep(step + 1)
      }}
      onBack={() => setStep(Math.max(0, step - 1))}
    >
      {saveFailed && (
        <p role="alert" className="mb-3 text-sm text-error">
          {text('尚未完成初始化：', 'Setup is incomplete: ')}
          {setupError || t('common.saveFailed')}
        </p>
      )}
      {step === 0 && <WelcomeStep />}
      {step === 1 && <PermissionsStep onReady={setPermissionsReady} />}
      {step === 2 && <ModelSetupStep onBusy={setModelBusy} busy={modelBusy} />}
      {step === 3 && <DoneStep />}
    </OnboardingLayout>
  )
}
