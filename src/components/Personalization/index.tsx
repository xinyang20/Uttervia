import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { listen } from '@tauri-apps/api/event'
import { Trash2 } from 'lucide-react'
import {
  clearPersonalizationSamples,
  deletePersonalizationSample,
  getPersonalization,
  personalizationCopy,
  savePersonalizationSettings,
  type PersonalizationState,
} from '../../lib/personalization'
import { toast } from '../toast-service'

export function PersonalizationPage() {
  const { i18n } = useTranslation()
  const copy = personalizationCopy(i18n.language)
  const [state, setState] = useState<PersonalizationState | null>(null)
  const [enabled, setEnabled] = useState(false)
  const [instructions, setInstructions] = useState('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(false)
  const [busy, setBusy] = useState(false)
  const [confirmClear, setConfirmClear] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    setError(false)
    try {
      const next = await getPersonalization()
      setState(next)
      setEnabled(next.enabled)
      setInstructions(next.style_instructions)
    } catch {
      setError(true)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
    const subscription = listen<PersonalizationState['samples']>(
      'personalization:samples',
      ({ payload }) => {
        setState((current) => current && { ...current, samples: payload })
      },
    ).catch(() => null)
    return () => {
      void subscription.then((unlisten) => unlisten?.())
    }
  }, [load])

  const save = async () => {
    setBusy(true)
    try {
      const next = await savePersonalizationSettings(enabled, instructions.trim())
      setState(next)
      setEnabled(next.enabled)
      setInstructions(next.style_instructions)
      toast.success(copy.saved)
    } catch {
      toast.error(copy.saveError)
    } finally {
      setBusy(false)
    }
  }

  const remove = async (id: number) => {
    setBusy(true)
    try {
      await deletePersonalizationSample(id)
      setState(
        (current) =>
          current && { ...current, samples: current.samples.filter((sample) => sample.id !== id) },
      )
    } catch {
      toast.error(copy.deleteError)
    } finally {
      setBusy(false)
    }
  }

  const clear = async () => {
    setBusy(true)
    try {
      await clearPersonalizationSamples()
      setState((current) => current && { ...current, samples: [] })
      setConfirmClear(false)
    } catch {
      toast.error(copy.deleteError)
    } finally {
      setBusy(false)
    }
  }

  const buttonClass =
    'rounded-[8px] border border-border px-3 py-1.5 text-[12px] text-text-secondary hover:text-text-primary disabled:opacity-40'

  return (
    <div className="mx-auto max-w-3xl space-y-5 px-6 py-5 text-text-primary">
      <header>
        <h2 className="text-[18px] font-semibold">{copy.title}</h2>
        <p className="mt-1 text-[13px] leading-relaxed text-text-secondary">{copy.description}</p>
      </header>
      {loading ? (
        <p className="text-[13px] text-text-secondary">{copy.loading}</p>
      ) : error ? (
        <div role="alert" className="space-y-3 text-[13px]">
          <p>{copy.loadError}</p>
          <button type="button" onClick={() => void load()} className={buttonClass}>
            {copy.retry}
          </button>
        </div>
      ) : (
        state && (
          <>
            <section className="space-y-4 rounded-[14px] border border-border bg-bg-secondary p-4">
              <label className="flex cursor-pointer items-center gap-3 text-[13px]">
                <input
                  type="checkbox"
                  checked={enabled}
                  onChange={(event) => setEnabled(event.target.checked)}
                  disabled={busy}
                  className="h-4 w-4 accent-accent"
                />
                {copy.enabled}
              </label>
              <label className="block text-[13px]">
                {copy.instructions}
                <textarea
                  value={instructions}
                  onChange={(event) => setInstructions(event.target.value)}
                  placeholder={copy.placeholder}
                  maxLength={1000}
                  rows={5}
                  disabled={busy}
                  className="mt-2 w-full resize-y rounded-[10px] border border-border bg-bg-primary p-3 text-[13px] leading-relaxed outline-none focus:border-border-focus"
                />
              </label>
              <p className="text-[12px] leading-relaxed text-text-secondary">{copy.privacy}</p>
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={() => void save()}
                  disabled={
                    busy || (enabled === state.enabled && instructions === state.style_instructions)
                  }
                  className="rounded-[8px] bg-accent px-4 py-2 text-[13px] text-white hover:bg-accent-hover disabled:opacity-40"
                >
                  {busy ? copy.saving : copy.save}
                </button>
              </div>
            </section>
            <section className="space-y-3">
              <div className="flex items-center justify-between gap-3">
                <h3 className="text-[14px] font-medium">
                  {copy.samples}{' '}
                  <span className="text-text-tertiary">({state.samples.length})</span>
                </h3>
                {state.samples.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setConfirmClear(true)}
                    disabled={busy}
                    className={buttonClass}
                  >
                    {copy.clear}
                  </button>
                )}
              </div>
              <p className="text-[12px] leading-relaxed text-text-tertiary">{copy.sampleLimit}</p>
              {confirmClear && (
                <div className="space-y-3 rounded-[10px] border border-border bg-bg-secondary p-3 text-[12px]">
                  <p>{copy.clearConfirm}</p>
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setConfirmClear(false)}
                      disabled={busy}
                      className={buttonClass}
                    >
                      {copy.cancel}
                    </button>
                    <button
                      type="button"
                      onClick={() => void clear()}
                      disabled={busy}
                      className={`${buttonClass} text-error`}
                    >
                      {copy.confirm}
                    </button>
                  </div>
                </div>
              )}
              {state.samples.length === 0 ? (
                <p className="rounded-[12px] border border-dashed border-border p-5 text-[13px] leading-relaxed text-text-secondary">
                  {copy.empty}
                </p>
              ) : (
                state.samples.map((sample) => (
                  <article key={sample.id} className="rounded-[12px] border border-border p-4">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0 flex-1 space-y-3">
                        <div>
                          <p className="mb-1 text-[11px] text-text-tertiary">{copy.original}</p>
                          <p className="whitespace-pre-wrap break-words text-[13px] leading-relaxed text-text-secondary">
                            {sample.original_text}
                          </p>
                        </div>
                        <div>
                          <p className="mb-1 text-[11px] text-text-tertiary">{copy.corrected}</p>
                          <p className="whitespace-pre-wrap break-words text-[13px] leading-relaxed">
                            {sample.corrected_text}
                          </p>
                        </div>
                      </div>
                      <button
                        type="button"
                        aria-label={copy.remove}
                        title={copy.remove}
                        onClick={() => void remove(sample.id)}
                        disabled={busy}
                        className="rounded-[6px] p-1.5 text-text-tertiary hover:bg-bg-secondary hover:text-error disabled:opacity-40"
                      >
                        <Trash2 size={15} />
                      </button>
                    </div>
                  </article>
                ))
              )}
            </section>
          </>
        )
      )}
    </div>
  )
}
