import { useState, useEffect, useCallback, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { useAppStore } from '../../stores/appStore'
import type { PolishStyle } from '../../stores/appStore'
import { LLM_PROVIDERS, LLM_DEFAULT_CONFIG, llmProviderRequiresApiKey } from '../../lib/constants'
import { benchLlmConnection, fetchLlmModels, readCredential, setCredential } from '../../lib/tauri'
import { FormField } from './shared/FormField'
import { Select } from '../Select'
import { SuggestInput } from '../SuggestInput'
import { Toggle } from './shared/Toggle'
import { CheckCircle2, XCircle, Loader2, RefreshCw, ChevronDown } from 'lucide-react'
import { TranslationTargets } from './TranslationTargets'
import { WritingRuntimeNotice } from '../WritingRuntimeNotice'

export function LlmPane() {
  const config = useAppStore((s) => s.config)
  const updateConfig = useAppStore((s) => s.updateConfig)
  const llmTestStatus = useAppStore((s) => s.llmTestStatus)
  const setLlmTestStatus = useAppStore((s) => s.setLlmTestStatus)
  const llmLatencyMs = useAppStore((s) => s.llmLatencyMs)
  const setLlmLatencyMs = useAppStore((s) => s.setLlmLatencyMs)
  const { t } = useTranslation()

  const isCloud = config.llm_provider === 'cloud'
  const isLocalModel = config.llm_provider === 'local-model'
  const requiresApiKey = llmProviderRequiresApiKey(config.llm_provider)
  const polishPromptLength = config.polish_custom_prompt.length
  const hasCustomPolishConfig = config.polish_custom_prompt.trim().length > 0

  const models = useAppStore((s) => s.llmModels)
  const setModels = useAppStore((s) => s.setLlmModels)
  const [fetchingModels, setFetchingModels] = useState(false)
  const [testErrorMessage, setTestErrorMessage] = useState<string | null>(null)
  const [credentialErrorMessage, setCredentialErrorMessage] = useState<string | null>(null)
  const [polishAdvancedOpen, setPolishAdvancedOpen] = useState(hasCustomPolishConfig)
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const credentialSaveRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const [llmApiKey, setLlmApiKey] = useState(config.llm_api_key)

  useEffect(() => {
    if (hasCustomPolishConfig) setPolishAdvancedOpen(true)
  }, [hasCustomPolishConfig])

  useEffect(() => {
    if (isCloud || !requiresApiKey) {
      setLlmApiKey('')
      setCredentialErrorMessage(null)
      return
    }

    let cancelled = false
    const legacyApiKey = config.llm_api_key
    setLlmApiKey(legacyApiKey)
    setCredentialErrorMessage(null)
    readCredential('llm', config.llm_provider)
      .then((secret) => {
        if (!cancelled) setLlmApiKey(secret ?? legacyApiKey)
      })
      .catch((error) => console.error('[credentials] failed to read LLM credential', error))

    return () => {
      cancelled = true
    }
  }, [config.llm_api_key, config.llm_provider, isCloud, requiresApiKey])

  const persistLlmCredential = useCallback(
    (value: string, delayMs = 350) => {
      if (isCloud || !requiresApiKey) return
      if (credentialSaveRef.current) clearTimeout(credentialSaveRef.current)
      credentialSaveRef.current = setTimeout(() => {
        credentialSaveRef.current = null
        setCredential('llm', config.llm_provider, value)
          .then(() => setCredentialErrorMessage(null))
          .catch((error) => {
            const message = error instanceof Error ? error.message : String(error)
            setCredentialErrorMessage(message)
            console.error('[credentials] failed to save LLM credential', error)
          })
      }, delayMs)
    },
    [config.llm_provider, isCloud, requiresApiKey],
  )

  const doFetchModels = useCallback(
    async (apiKey: string, provider: string, baseUrl: string) => {
      if (!baseUrl) return
      setFetchingModels(true)
      try {
        const list = await fetchLlmModels(apiKey, provider, baseUrl)
        setModels(list)
      } catch {
        // Do not clear existing cache on failure — avoids infinite retry loop
        // (clearing would re-trigger the useEffect that checks models.length > 0)
      } finally {
        setFetchingModels(false)
      }
    },
    [setModels],
  )

  // Auto-fetch when API key or base URL changes (debounced); skips if models already cached
  useEffect(() => {
    if (isCloud || isLocalModel) return
    if ((requiresApiKey && !llmApiKey) || !config.llm_base_url) return
    if (models.length > 0) return
    if (debounceRef.current) clearTimeout(debounceRef.current)
    debounceRef.current = setTimeout(() => {
      doFetchModels(llmApiKey, config.llm_provider, config.llm_base_url)
    }, 500)
    return () => {
      if (debounceRef.current) {
        clearTimeout(debounceRef.current)
        debounceRef.current = null
      }
    }
  }, [
    config.llm_base_url,
    config.llm_provider,
    doFetchModels,
    isCloud,
    isLocalModel,
    llmApiKey,
    models.length,
    requiresApiKey,
  ])

  const handleTest = async () => {
    setLlmTestStatus('testing')
    setLlmLatencyMs(null)
    setTestErrorMessage(null)
    try {
      const ms = await benchLlmConnection(
        llmApiKey,
        config.llm_provider,
        config.llm_base_url,
        config.llm_model,
      )
      console.log('[LLM Test] Received latency:', ms, 'type:', typeof ms)
      setLlmLatencyMs(ms)
      setLlmTestStatus('success')
    } catch (err) {
      console.error('[LLM Test] Error:', err)
      setTestErrorMessage(err instanceof Error ? err.message : typeof err === 'string' ? err : null)
      setLlmTestStatus('error')
    }
  }

  const renderConnectionFeedback = (includeCredentialStatus: boolean) => (
    <>
      {llmTestStatus === 'success' && (
        <p className="flex items-center gap-1 text-[12px] text-success mt-2">
          <CheckCircle2 size={13} />{' '}
          {llmLatencyMs !== null ? `${llmLatencyMs}ms` : t('settings.connectionSuccess')}
        </p>
      )}
      {(llmTestStatus === 'error' || testErrorMessage) && (
        <div className="flex items-start gap-1 text-[12px] text-error mt-2">
          <XCircle size={13} className="mt-[1px] flex-shrink-0" />
          <span>{testErrorMessage || t('settings.connectionFailed')}</span>
        </div>
      )}
      {includeCredentialStatus &&
        (credentialErrorMessage ? (
          <p className="text-[11px] text-error mt-1.5">
            {t('settings.credentialSaveFailed', { details: credentialErrorMessage })}
          </p>
        ) : (
          <p className="text-[11px] text-text-tertiary mt-1.5">{t('settings.storedLocally')}</p>
        ))}
    </>
  )

  return (
    <div className="space-y-4">
      <FormField label={t('settings.provider')}>
        <Select
          aria-label={t('settings.provider')}
          value={config.llm_provider}
          options={LLM_PROVIDERS.filter((p) => p.value !== 'cloud').map((p) => ({
            value: p.value,
            label: t(p.labelKey),
          }))}
          onChange={(value) => {
            const provider = value as typeof config.llm_provider
            const defaults = LLM_DEFAULT_CONFIG[provider]
            updateConfig({
              llm_provider: provider,
              llm_base_url: defaults?.baseUrl ?? config.llm_base_url,
              llm_model: defaults?.model ?? config.llm_model,
            })
            setLlmTestStatus('idle')
            setLlmLatencyMs(null)
            setModels([])
            setTestErrorMessage(null)
          }}
        />
      </FormField>

      {isCloud && (
        <p className="text-[13px] text-text-secondary">{t('settings.chooseOwnProvider')}</p>
      )}

      {isLocalModel && (
        <div className="space-y-2 text-[13px] text-text-secondary">
          <p>{t('writingSetup.hint')}</p>
          <WritingRuntimeNotice showReady />
          <button
            type="button"
            onClick={() => {
              window.location.hash = '#/settings?pane=local-models'
            }}
            className="border-none bg-bg-secondary rounded-[8px] px-3 py-2 text-accent cursor-pointer"
          >
            {t('settings.openLocalModels')}
          </button>
        </div>
      )}

      {!isCloud && !isLocalModel && (
        <>
          {requiresApiKey && (
            <FormField label={t('settings.apiKey')}>
              <div className="flex gap-2">
                <input
                  type="password"
                  value={llmApiKey}
                  onChange={(e) => {
                    setLlmApiKey(e.target.value)
                    persistLlmCredential(e.target.value)
                    setLlmTestStatus('idle')
                    setLlmLatencyMs(null)
                    setTestErrorMessage(null)
                    setCredentialErrorMessage(null)
                  }}
                  onBlur={() => persistLlmCredential(llmApiKey, 0)}
                  placeholder={t('settings.enterApiKey')}
                  className="flex-1 px-3 py-2.5 bg-bg-secondary border border-border rounded-[10px] text-[13px] text-text-primary outline-none focus:border-border-focus transition-colors"
                />
                <button
                  onClick={handleTest}
                  disabled={!llmApiKey || llmTestStatus === 'testing'}
                  className="px-4 py-2.5 bg-accent text-white rounded-[10px] text-[13px] border-none cursor-pointer hover:bg-accent-hover disabled:opacity-40 disabled:cursor-not-allowed transition-colors flex items-center gap-1.5"
                >
                  {llmTestStatus === 'testing' && <Loader2 size={14} className="animate-spin" />}
                  {t('settings.test')}
                </button>
              </div>
              {renderConnectionFeedback(true)}
            </FormField>
          )}

          <FormField label={t('settings.model')}>
            <div className="flex gap-2">
              <div className="relative flex-1">
                <SuggestInput
                  aria-label={t('settings.model')}
                  value={config.llm_model}
                  suggestions={models.map((value) => ({ value }))}
                  onChange={(llm_model) => {
                    updateConfig({ llm_model })
                    setLlmLatencyMs(null)
                    setTestErrorMessage(null)
                  }}
                  placeholder={t('settings.llmModelPlaceholder')}
                  className="w-full px-3 py-2.5 bg-bg-secondary border border-border rounded-[10px] text-[13px] text-text-primary outline-none focus:border-border-focus transition-colors"
                />
              </div>
              <button
                onClick={() => doFetchModels(llmApiKey, config.llm_provider, config.llm_base_url)}
                disabled={fetchingModels || !config.llm_base_url || (requiresApiKey && !llmApiKey)}
                className="px-3 py-2.5 bg-bg-secondary border border-border rounded-[10px] text-[13px] text-text-secondary cursor-pointer hover:border-border-focus disabled:opacity-40 disabled:cursor-not-allowed transition-colors flex items-center gap-1.5"
                title={t('settings.fetchModels')}
              >
                <RefreshCw size={14} className={fetchingModels ? 'animate-spin' : ''} />
              </button>
            </div>
            {models.length > 0 && (
              <p className="text-[11px] text-text-tertiary mt-1">
                {t('settings.modelsAvailable', { count: models.length })}
              </p>
            )}
          </FormField>

          <FormField label={t('settings.baseUrl')}>
            <div className="flex gap-2">
              <input
                value={config.llm_base_url}
                onChange={(e) => {
                  updateConfig({ llm_base_url: e.target.value })
                  setLlmTestStatus('idle')
                  setLlmLatencyMs(null)
                  setTestErrorMessage(null)
                }}
                placeholder={
                  LLM_DEFAULT_CONFIG[config.llm_provider]?.baseUrl ?? 'https://api.openai.com/v1'
                }
                className="min-w-0 flex-1 px-3 py-2.5 bg-bg-secondary border border-border rounded-[10px] text-[13px] text-text-primary outline-none focus:border-border-focus transition-colors"
              />
              {!requiresApiKey && (
                <button
                  type="button"
                  onClick={handleTest}
                  disabled={!config.llm_base_url || llmTestStatus === 'testing'}
                  className="px-4 py-2.5 bg-accent text-white rounded-[10px] text-[13px] border-none cursor-pointer hover:bg-accent-hover disabled:opacity-40 disabled:cursor-not-allowed transition-colors flex items-center gap-1.5"
                >
                  {llmTestStatus === 'testing' && <Loader2 size={14} className="animate-spin" />}
                  {t('settings.test')}
                </button>
              )}
            </div>
            {!requiresApiKey && renderConnectionFeedback(false)}
          </FormField>
        </>
      )}

      <div className="space-y-3 pt-1">
        <div>
          <Toggle
            checked={config.polish_enabled}
            onChange={(checked) => updateConfig({ polish_enabled: checked })}
            label={t('settings.enableAiPolish')}
          />
        </div>
        <div>
          <Toggle
            checked={config.translate_enabled}
            onChange={(checked) => updateConfig({ translate_enabled: checked })}
            label={t('settings.translationMode')}
          />
          {config.translate_enabled && (
            <div className="mt-2 ml-[52px] min-w-0">
              <TranslationTargets
                value={config.translation}
                onChange={(translation) => updateConfig({ translation })}
              />
            </div>
          )}
        </div>
      </div>

      {config.polish_enabled && (
        <FormField label={t('settings.polishStyle')}>
          <Select<PolishStyle>
            aria-label={t('settings.polishStyle')}
            value={config.polish_style}
            options={[
              { value: 'minimal', label: t('settings.polishStyleMinimal') },
              { value: 'clean', label: t('settings.polishStyleClean') },
              { value: 'structured', label: t('settings.polishStyleStructured') },
              { value: 'professional', label: t('settings.polishStyleProfessional') },
            ]}
            onChange={(polish_style) => updateConfig({ polish_style })}
          />
        </FormField>
      )}

      <div>
        <button
          type="button"
          aria-expanded={polishAdvancedOpen}
          onClick={() => setPolishAdvancedOpen((open) => !open)}
          className="flex w-full items-center justify-between rounded-[10px] border border-border bg-bg-secondary/40 px-3 py-2 text-left text-[13px] font-medium text-text-primary transition-colors hover:border-border-focus"
        >
          <span>{t('settings.advancedPolishSettings')}</span>
          <ChevronDown
            size={14}
            className={`text-text-tertiary transition-transform ${
              polishAdvancedOpen ? 'rotate-180' : ''
            }`}
          />
        </button>

        {polishAdvancedOpen && (
          <div className="mt-3 space-y-3">
            <div>
              <Toggle
                checked={config.selected_text_enabled}
                onChange={(checked) => updateConfig({ selected_text_enabled: checked })}
                label={t('settings.selectedTextContext')}
              />
              <p className="mt-1 ml-[52px] text-[11px] leading-relaxed text-text-tertiary">
                {t('settings.selectedTextContextDesc')}
              </p>
            </div>

            {config.polish_enabled && (
              <FormField label={t('settings.customPolishInstructions')}>
                <textarea
                  value={config.polish_custom_prompt}
                  onChange={(e) => updateConfig({ polish_custom_prompt: e.target.value })}
                  maxLength={2000}
                  rows={4}
                  placeholder={t('settings.customPolishInstructionsPlaceholder')}
                  className="w-full resize-y px-3 py-2.5 bg-bg-secondary border border-border rounded-[10px] text-[13px] text-text-primary outline-none focus:border-border-focus transition-colors"
                />
                <p className="text-[11px] text-text-tertiary mt-1.5">
                  {t('settings.customPolishInstructionsCount', { count: polishPromptLength })}
                </p>
              </FormField>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
