import { useEffect, useRef, useState } from 'react'
import { ChevronDown, Upload } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import {
  addDictionaryEntry,
  getDictionary,
  installTermPack,
  listTermPacks,
  removeInstalledTermPack,
  searchTermPack,
  setTermDisabled,
  setTermPackEnabled,
  type TermPackInfo,
  type TermPackSearchEntry,
} from '../../lib/tauri'
import { useAppStore } from '../../stores/appStore'

export function TermPacksSection() {
  const { t } = useTranslation()
  const setDictionary = useAppStore((state) => state.setDictionary)
  const [packs, setPacks] = useState<TermPackInfo[]>([])
  const [expanded, setExpanded] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [terms, setTerms] = useState<TermPackSearchEntry[]>([])
  const [loading, setLoading] = useState(true)
  const [searching, setSearching] = useState(false)
  const [busy, setBusy] = useState(false)
  const [revision, setRevision] = useState(0)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const fileInput = useRef<HTMLInputElement>(null)

  useEffect(() => {
    let cancelled = false
    void listTermPacks()
      .then((next) => {
        if (!cancelled) setPacks(next)
      })
      .catch((reason: unknown) => {
        if (!cancelled) setError(String(reason))
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    if (!expanded) return
    let cancelled = false
    setSearching(true)
    setTerms([])
    void searchTermPack(expanded, query)
      .then((next) => {
        if (!cancelled) setTerms(next)
      })
      .catch((reason: unknown) => {
        if (!cancelled) setError(String(reason))
      })
      .finally(() => {
        if (!cancelled) setSearching(false)
      })
    return () => {
      cancelled = true
    }
  }, [expanded, query, revision])

  async function change(action: () => Promise<void>) {
    setBusy(true)
    setError('')
    setMessage('')
    try {
      await action()
      const next = await listTermPacks()
      setPacks(next)
      if (expanded && !next.some((pack) => pack.id === expanded)) setExpanded(null)
      setRevision((value) => value + 1)
    } catch (reason) {
      setError(String(reason))
    } finally {
      setBusy(false)
    }
  }

  function install(file: File | undefined) {
    if (!file) return
    void change(async () => {
      if (file.size > 5 * 1024 * 1024) throw new Error(t('termPacks.tooLarge'))
      const pack = await installTermPack(Array.from(new Uint8Array(await file.arrayBuffer())))
      setMessage(t('termPacks.installed', { name: pack.name, version: pack.version }))
    })
  }

  const buttonClass =
    'rounded-[6px] border border-border px-2.5 py-1.5 text-[12px] text-text-secondary hover:border-border-focus hover:text-text-primary disabled:opacity-40'

  return (
    <section aria-label={t('termPacks.title')} className="space-y-3 border-t border-border pt-5">
      {packs
        .flatMap((pack) => pack.warnings ?? [])
        .map((warning) => (
          <p key={warning} role="alert">
            {warning}
          </p>
        ))}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-[14px] font-medium text-text-primary">{t('termPacks.title')}</h3>
        <button
          type="button"
          disabled={busy || loading}
          className={`${buttonClass} flex items-center gap-1.5`}
          onClick={() => fileInput.current?.click()}
        >
          <Upload size={13} />
          {t('termPacks.install')}
        </button>
        <input
          ref={fileInput}
          type="file"
          accept=".json,application/json"
          className="hidden"
          aria-label={t('termPacks.file')}
          onChange={(event) => {
            const file = event.target.files?.[0]
            event.target.value = ''
            install(file)
          }}
        />
      </div>
      <p className="text-[12px] text-text-secondary">{t('termPacks.nextRecording')}</p>
      {error && (
        <p role="alert" className="break-words text-[12px] text-error">
          {error}
        </p>
      )}
      {message && (
        <p role="status" className="text-[12px] text-success">
          {message}
        </p>
      )}
      {loading && <p className="text-[12px] text-text-tertiary">{t('termPacks.loading')}</p>}
      {packs.map((pack) => (
        <div key={pack.id} className="overflow-hidden rounded-[8px] border border-border">
          <div className="space-y-2 bg-bg-secondary/50 p-3">
            <div className="flex items-center justify-between gap-3">
              <button
                type="button"
                aria-expanded={expanded === pack.id}
                aria-controls={`pack-terms-${pack.id}`}
                className="flex min-h-8 min-w-0 flex-1 items-center justify-between gap-1.5 rounded-md px-1 text-left text-[13px] font-medium text-text-primary"
                onClick={() => {
                  setExpanded(expanded === pack.id ? null : pack.id)
                  setQuery('')
                }}
              >
                <span>{pack.name}</span>
                <ChevronDown
                  size={14}
                  aria-hidden="true"
                  className={`shrink-0 text-text-tertiary motion-safe:transition-transform ${expanded === pack.id ? 'rotate-180' : ''}`}
                />
              </button>
              <label className="flex shrink-0 items-center gap-1.5 text-[12px] text-text-secondary">
                <input
                  type="checkbox"
                  role="switch"
                  checked={pack.enabled}
                  disabled={busy}
                  aria-label={t('termPacks.enable', { name: pack.name })}
                  className="h-4 w-4 accent-accent"
                  onChange={(event) => {
                    void change(() => setTermPackEnabled(pack.id, event.target.checked))
                  }}
                />
                {t('termPacks.enabled')}
              </label>
            </div>
            <p className="text-[12px] text-text-secondary">
              {t('termPacks.summary', { version: pack.version, count: pack.term_count })} ·{' '}
              {pack.description}
            </p>
          </div>
          <div id={`pack-terms-${pack.id}`} hidden={expanded !== pack.id}>
            {expanded === pack.id && (
              <div className="space-y-2 border-t border-border p-3">
                <input
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder={t('termPacks.search')}
                  aria-label={t('termPacks.search')}
                  className="w-full rounded-[6px] border border-border bg-bg-secondary px-2.5 py-2 text-[12px] text-text-primary outline-none focus:border-border-focus"
                />
                <p className="text-[11px] text-text-tertiary">{t('termPacks.searchLimit')}</p>
                {searching ? (
                  <p className="text-[12px] text-text-tertiary">{t('termPacks.loading')}</p>
                ) : terms.length === 0 ? (
                  <p className="text-[12px] text-text-tertiary">{t('termPacks.noResults')}</p>
                ) : (
                  <div className="max-h-80 overflow-y-auto divide-y divide-border">
                    {terms.map((term) => (
                      <div
                        key={term.id}
                        className="flex flex-wrap items-center justify-between gap-2 py-2"
                      >
                        <div className="min-w-0 flex-1">
                          <p className="break-words text-[13px] text-text-primary">{term.word}</p>
                          {term.aliases.length > 0 && (
                            <p className="break-words text-[11px] text-text-secondary">
                              {term.aliases.join(' / ')}
                            </p>
                          )}
                        </div>
                        <div className="flex shrink-0 items-center gap-3">
                          <label className="flex items-center gap-1.5 text-[12px] text-text-secondary">
                            <input
                              type="checkbox"
                              checked={term.disabled}
                              disabled={busy}
                              aria-label={t('termPacks.disableTerm', { word: term.word })}
                              className="h-4 w-4 accent-accent"
                              onChange={(event) => {
                                void change(() =>
                                  setTermDisabled(pack.id, term.id, event.target.checked),
                                )
                              }}
                            />
                            {t('termPacks.disabled')}
                          </label>
                          <button
                            type="button"
                            disabled={busy}
                            className={buttonClass}
                            aria-label={t('termPacks.addTerm', { word: term.word })}
                            onClick={() => {
                              void change(async () => {
                                await addDictionaryEntry(term.word, term.aliases[0] ?? null)
                                setDictionary(await getDictionary())
                                setMessage(t('termPacks.added', { word: term.word }))
                              })
                            }}
                          >
                            {t('termPacks.addPersonal')}
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
                <p className="break-words text-[11px] text-text-tertiary">
                  {t('termPacks.source')}：{pack.source}
                </p>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-[11px] text-text-tertiary">
                    {t('termPacks.license')}：{pack.license}
                  </p>
                  {pack.installed_version !== null && (
                    <button
                      type="button"
                      disabled={busy}
                      className={buttonClass}
                      onClick={() => {
                        void change(() => removeInstalledTermPack(pack.id))
                      }}
                    >
                      {t('termPacks.removeInstalled')}
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      ))}
    </section>
  )
}
