import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { RefreshCw } from 'lucide-react'
import { useAppStore } from '../../stores/appStore'
import { getAudioInputDevices, type AudioInputDevices } from '../../lib/audioDevices'
import { Select } from '../Select'

export function MicrophoneSelect() {
  const { t } = useTranslation()
  const selected = useAppStore((s) => s.config.audio_input_device ?? null)
  const updateConfig = useAppStore((s) => s.updateConfig)
  const [inventory, setInventory] = useState<AudioInputDevices | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(false)
  const request = useRef({ id: 0 })

  const refresh = useCallback(async () => {
    const id = ++request.current.id
    setLoading(true)
    try {
      const result = await getAudioInputDevices()
      if (id !== request.current.id) return
      setInventory(result)
      setError(false)
    } catch {
      if (id === request.current.id) setError(true)
    } finally {
      if (id === request.current.id) setLoading(false)
    }
  }, [])

  useEffect(() => {
    const requests = request.current
    void refresh()
    const onFocus = () => void refresh()
    window.addEventListener('focus', onFocus)
    return () => {
      requests.id++
      window.removeEventListener('focus', onFocus)
    }
  }, [refresh])

  const missing = Boolean(
    selected && inventory && !inventory.devices.some((device) => device.id === selected.id),
  )
  const defaultName = inventory?.defaultDevice?.name

  return (
    <section className="space-y-3">
      <label
        htmlFor="audio-input-device"
        className="block text-[13px] font-medium text-text-primary"
      >
        {t('microphone.title')}
      </label>
      <div className="flex items-center gap-2">
        <div className="min-w-0 flex-1">
          <Select
            id="audio-input-device"
            value={selected?.id ?? ''}
            disabled={loading && !inventory}
            aria-describedby="microphone-routing-help"
            options={[
              {
                value: '',
                label: defaultName
                  ? t('microphone.systemWithDevice', { name: defaultName })
                  : t('microphone.system'),
              },
              ...(selected && (!inventory || missing)
                ? [
                    {
                      value: selected.id,
                      label: `${selected.name}${missing ? ` — ${t('microphone.disconnected')}` : ''}`,
                    },
                  ]
                : []),
              ...(inventory?.devices.map((device) => ({ value: device.id, label: device.name })) ??
                []),
            ]}
            onChange={(id) => {
              const device = inventory?.devices.find((item) => item.id === id)
              if (id === '') updateConfig({ audio_input_device: null })
              else if (device)
                updateConfig({ audio_input_device: { id: device.id, name: device.name } })
            }}
          />
        </div>
        <button
          type="button"
          onClick={() => void refresh()}
          disabled={loading}
          aria-label={t('microphone.refresh')}
          title={t('microphone.refresh')}
          className="grid h-9 w-9 shrink-0 place-items-center rounded-[8px] border border-border text-text-secondary hover:bg-bg-secondary disabled:opacity-50"
        >
          <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
        </button>
      </div>
      {error && (
        <p role="alert" className="text-[12px] text-error">
          {t('microphone.loadError')}
        </p>
      )}
      {!error && missing && (
        <p role="alert" className="text-[12px] text-warning">
          {t('microphone.missing')}
        </p>
      )}
      {!error && inventory?.devices.length === 0 && (
        <p role="status" className="text-[12px] text-warning">
          {t('microphone.empty')}
        </p>
      )}
      <div
        id="microphone-routing-help"
        className="space-y-1 text-[12px] leading-relaxed text-text-tertiary"
      >
        <p>{t('microphone.scope')}</p>
        {/bluetooth|airpods|蓝牙/i.test(selected?.name ?? defaultName ?? '') && (
          <p>{t('microphone.bluetooth')}</p>
        )}
      </div>
    </section>
  )
}
