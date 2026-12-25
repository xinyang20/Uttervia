import { useTranslation } from 'react-i18next'
import { RequiredPermissions } from '../MainLayout/RequiredPermissions'

export function PermissionsStep({ onReady }: { onReady?: (ready: boolean) => void }) {
  const { i18n } = useTranslation()
  const zh = i18n.language.startsWith('zh')
  return (
    <div className="space-y-3">
      <RequiredPermissions showReady onReady={onReady} />
      <p className="text-xs text-text-secondary">
        {zh
          ? '麦克风用于录音，辅助功能用于快捷键和跨应用输入。其他权限按需申请。'
          : 'Microphone records your voice. Accessibility enables shortcuts and typing in other apps. Other permissions are requested as needed.'}
      </p>
    </div>
  )
}
