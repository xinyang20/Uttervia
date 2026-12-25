import { useCallback, useEffect, useRef, useState } from 'react'
import { listen } from '@tauri-apps/api/event'
import { ShieldAlert, CheckCircle2 } from 'lucide-react'
import { OptionsSection } from '../OptionsSection'
import { useTranslation } from 'react-i18next'
import { isMacPlatform } from '../../lib/accessibility'
import {
  checkVoicePermissions,
  requestMicrophonePermission,
  type VoicePermissions,
} from '../../lib/voicePermissions'
import { requestAccessibilityPermission, resumeHotkey } from '../../lib/tauri'
import { useAppStore } from '../../stores/appStore'
import { useUpdateStore } from '../../stores/updateStore'

export function RequiredPermissions({
  showReady = false,
  onReady,
}: {
  showReady?: boolean
  onReady?: (ready: boolean) => void
}) {
  const { i18n } = useTranslation()
  const zh = i18n.language.startsWith('zh')
  const text = (cn: string, en: string) => (zh ? cn : en)
  const replaced = useUpdateStore((s) => s.state?.reauthorize === true)
  const [status, setStatus] = useState<VoicePermissions | null>(null)
  const [failed, setFailed] = useState(false)
  const [busy, setBusy] = useState(false)
  const mounted = useRef(false)
  const requestId = useRef(0)
  const previouslyAllowed = useRef(false)
  const onReadyRef = useRef(onReady)
  useEffect(() => {
    onReadyRef.current = onReady
  }, [onReady])
  const apply = useCallback((next: VoicePermissions) => {
    if (!mounted.current) return
    setStatus(next)
    setFailed(false)
    onReadyRef.current?.(next.allowed)
    useAppStore.getState().setAccessibilityTrusted(next.accessibility)
    if (next.allowed && !previouslyAllowed.current) {
      void resumeHotkey().catch(() => {})
    }
    previouslyAllowed.current = next.allowed
  }, [])
  const refresh = useCallback(async () => {
    const id = ++requestId.current
    try {
      const next = await checkVoicePermissions()
      if (id === requestId.current) apply(next)
    } catch {
      if (!mounted.current || id !== requestId.current) return
      setStatus(null)
      setFailed(true)
      previouslyAllowed.current = false
      onReadyRef.current?.(false)
    }
  }, [apply])
  useEffect(() => {
    mounted.current = true
    if (!isMacPlatform()) {
      onReadyRef.current?.(true)
      return () => {
        mounted.current = false
      }
    }
    void refresh()
    const onFocus = () => {
      void refresh()
    }
    window.addEventListener('focus', onFocus)
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void refresh()
    }, 3000)
    const unlisten = listen<VoicePermissions>('permissions:blocked', (event) => {
      ++requestId.current
      apply(event.payload)
    }).catch(() => () => {})
    return () => {
      mounted.current = false
      clearInterval(timer)
      window.removeEventListener('focus', onFocus)
      void unlisten.then((stop) => stop())
    }
  }, [apply, refresh])
  if (!isMacPlatform() || (status?.allowed && !showReady)) return null
  const grant = async (kind: 'microphone' | 'accessibility') => {
    setBusy(true)
    try {
      if (kind === 'microphone') await requestMicrophonePermission()
      else await requestAccessibilityPermission()
      await refresh()
    } catch {
      if (mounted.current) setFailed(true)
    } finally {
      if (mounted.current) setBusy(false)
    }
  }
  const ready = status?.allowed === true
  const buttonClass =
    'rounded-lg border border-error/30 px-3 py-1.5 text-xs font-medium text-error bg-bg-primary disabled:opacity-50'
  if (!status) {
    if (!failed && !showReady) return null
    return (
      <div role={failed ? 'alert' : 'status'} className="m-4 p-4 text-sm text-text-secondary">
        {failed ? (
          <>
            {text('无法确认系统权限。', 'Unable to verify system permissions.')}
            <button className={buttonClass} onClick={() => void refresh()}>
              {text('重新检查', 'Check again')}
            </button>
          </>
        ) : (
          text('正在检查系统授权状态…', 'Checking system authorization…')
        )}
      </div>
    )
  }
  return (
    <section
      role={ready ? 'status' : 'alert'}
      aria-label={text('语音输入权限', 'Voice input permissions')}
      className={`m-4 rounded-xl border p-4 shrink-0 ${ready ? 'border-success/30 bg-success/10' : 'border-error/40 bg-error/10'}`}
    >
      <div className="flex items-center gap-2 font-medium text-sm">
        {ready ? (
          <CheckCircle2 size={18} className="text-success" />
        ) : (
          <ShieldAlert size={18} className="text-error" />
        )}
        <span className={ready ? 'text-success' : 'text-error'}>
          {ready
            ? text('权限已齐全，可以使用语音输入', 'Permissions ready for voice input')
            : text('完成授权后即可开始听写', 'Allow access to start dictating')}
        </span>
      </div>
      <div className="mt-3 flex flex-wrap gap-3 text-xs items-center">
        <span>
          {text('麦克风', 'Microphone')}：
          {
            {
              authorized: text('已授权', 'Granted'),
              denied: text('已拒绝', 'Denied'),
              not_determined: text('尚未请求授权', 'Not yet requested'),
              restricted: text('受系统限制', 'Restricted'),
              unknown: text('状态未知', 'Unknown'),
              unsupported: text('当前系统不支持', 'Unsupported'),
            }[status.microphone]
          }
        </span>
        {status?.microphone !== 'authorized' && (
          <button disabled={busy} className={buttonClass} onClick={() => void grant('microphone')}>
            {text('授权麦克风', 'Authorize microphone')}
          </button>
        )}
        <span>
          {text('辅助功能', 'Accessibility')}：
          {status?.accessibility
            ? text('已授权', 'Granted')
            : text('当前应用未获授权', 'Not granted to this app')}
        </span>
        {!status?.accessibility && (
          <button
            disabled={busy}
            className={buttonClass}
            onClick={() => void grant('accessibility')}
          >
            {text('授权辅助功能', 'Authorize Accessibility')}
          </button>
        )}
        {!ready && (
          <button disabled={busy} className={buttonClass} onClick={() => void refresh()}>
            {text('重新检查', 'Check again')}
          </button>
        )}
      </div>
      {!ready && (
        <p className="mt-3 text-xs leading-relaxed text-text-secondary">
          {text(
            '在“系统设置 → 隐私与安全性”中为 Uttervia 开启所需权限。',
            'Allow Uttervia in System Settings → Privacy & Security.',
          )}
        </p>
      )}
      {!status.accessibility && replaced && (
        <p className="mb-3 mt-2 text-xs leading-relaxed text-text-secondary">
          {text(
            '刚更新过 Uttervia？列表中的旧条目可能仍显示为开启，但已对新版无效。请先在辅助功能列表中选中 Uttervia 并点“−”删除，再重新添加并开启。',
            'Just updated Uttervia? The old entry may still look enabled but no longer applies. Select Uttervia in the Accessibility list, remove it with “−”, then add it again and turn it on.',
          )}
        </p>
      )}
      {!status.accessibility && (
        <OptionsSection title={text('辅助功能授权遇到问题？', 'Trouble with Accessibility?')}>
          <p className="text-xs text-text-secondary">
            {text(
              '在辅助功能列表中重新添加当前使用的 Uttervia，然后点“重新检查”。',
              'Add the current Uttervia app to Accessibility again, then choose Check again.',
            )}
          </p>
        </OptionsSection>
      )}
      {failed && status && (
        <p className="mt-2 text-xs text-error">
          {text(
            '授权操作未完成，请在系统设置中检查后重试。',
            'Authorization did not complete. Check System Settings and retry.',
          )}
        </p>
      )}
    </section>
  )
}
