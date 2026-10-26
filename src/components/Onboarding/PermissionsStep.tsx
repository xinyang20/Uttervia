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
          ? '麦克风用于采集语音，辅助功能用于快捷键和跨应用输入。浏览器访问或 Apple Speech 等额外权限会在使用对应功能时单独申请。'
          : 'Microphone captures speech; Accessibility enables shortcuts and cross-app input. Browser access and Apple Speech permissions are requested separately when needed.'}
      </p>
    </div>
  )
}
