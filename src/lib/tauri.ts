import { invoke } from '@tauri-apps/api/core'
import type {
  AppConfig,
  HistoryEntry,
  DictionaryEntry,
  CorrectionRule,
  PlatformCapabilities,
  TranslationConfig,
  ContextFamily,
  FamilySceneAssignment,
  CustomScene,
  SessionSceneView,
  BrowserAccessStatus,
  BrowserTarget,
} from '../stores/appStore'

// Pipeline commands
export async function startRecording(): Promise<void> {
  return invoke('start_recording')
}

export async function stopRecording(): Promise<void> {
  return invoke('stop_recording')
}

export async function abortRecording(): Promise<void> {
  return invoke('abort_recording')
}

export async function setActiveTranslationTarget(code: string): Promise<TranslationConfig> {
  return invoke('set_active_translation_target', { code })
}

export type AppMatcherType = 'native_bundle_id' | 'native_executable' | 'exact_web_host'

export interface MappingCandidateView {
  generation: number
  matcherType: AppMatcherType
  displayValue: string
  suggestedLabel: string
  currentFamily: ContextFamily
  iconKey: string
}

export interface CustomAppMappingView {
  id: string
  label: string
  matcherType: AppMatcherType
  displayValue: string
  family: ContextFamily
  sceneId: string | null
  enabled: boolean
  iconKey: string
}

export interface SaveCustomAppMappingInput {
  candidateGeneration: number
  label: string
  family: ContextFamily
  sceneId: string | null
}

export async function getLatestMappingCandidate(): Promise<MappingCandidateView | null> {
  return invoke('get_latest_mapping_candidate')
}

export async function saveCustomAppMapping(
  input: SaveCustomAppMappingInput,
): Promise<CustomAppMappingView> {
  return invoke('save_custom_app_mapping', { input })
}

export async function setFamilySceneAssignment(
  family: ContextFamily,
  sceneId: string | null,
): Promise<FamilySceneAssignment[]> {
  return invoke('set_family_scene_assignment', { input: { family, sceneId } })
}

export async function setSessionScene(choice: string): Promise<SessionSceneView> {
  return invoke('set_session_scene', { choice })
}

export async function rememberSessionScene(): Promise<void> {
  return invoke('remember_session_scene')
}

export async function restorePresetScenes(): Promise<{
  custom_scenes: CustomScene[]
  family_scene_assignments: FamilySceneAssignment[]
}> {
  return invoke('restore_preset_scenes')
}

export async function getDefaultPresetScene(presetId: string): Promise<CustomScene | null> {
  return invoke('get_default_preset_scene', { presetId })
}

export async function previewScene(input: {
  scene: CustomScene
  family: ContextFamily
  text: string
  useAi: boolean
}): Promise<{ text: string; usedAi: boolean }> {
  return invoke('preview_scene', { input })
}

export interface SceneAppTarget {
  id: string
  name: string
  builtinFamily: ContextFamily
  /** Scene automatic recognition suggests before the category scene, such as Email for mail apps. */
  builtinSceneId: string | null
  recognized: boolean
  /** False for apps that only have a rule and were not found in the scanned folders. */
  installed: boolean
  mapping: SceneTargetRule | null
}

export interface SceneTargetRule {
  id: string
  family: ContextFamily
  sceneId: string | null
  enabled: boolean
}

export interface SceneWebsiteTarget {
  id: string
  name: string
  builtinFamily: ContextFamily
  builtinSceneId: string | null
  hosts: string[]
  /** Built-in entries are read-only; rule entries were saved by the user while dictating. */
  userRule: boolean
  mapping: SceneTargetRule | null
}

export interface SceneTargets {
  apps: SceneAppTarget[]
  websites: SceneWebsiteTarget[]
}

export async function listSceneTargets(): Promise<SceneTargets> {
  return invoke('list_scene_targets')
}

/** `sceneId`: omit to keep, `''` to follow the category, `'none'` for no scene. */
export async function updateSceneTargets(input: {
  appIds?: string[]
  hosts?: string[]
  family?: ContextFamily
  sceneId?: string
  reset?: boolean
}): Promise<SceneTargets> {
  return invoke('update_scene_targets', { input })
}

export async function sceneAppIcons(appIds: string[]): Promise<Record<string, string>> {
  return invoke('scene_app_icons', { appIds })
}

export async function requestBrowserAccess(target: BrowserTarget): Promise<BrowserAccessStatus> {
  return invoke('request_browser_access', { target })
}

// Config commands
export async function getConfig(): Promise<AppConfig> {
  return invoke('get_config')
}

export async function updateConfig(config: AppConfig): Promise<void> {
  // Normal settings saves must never replay onboarding credentials.
  return invoke('update_config', { config: configWithoutProviderSecrets(config) })
}

export function configWithoutProviderSecrets(config: AppConfig): AppConfig {
  return { ...config, stt_api_key: '', stt_custom_api_key: '', llm_api_key: '' }
}

export async function saveOnboardingConfig(config: AppConfig): Promise<AppConfig> {
  if (config.stt_provider === 'custom-whisper' && config.stt_custom_api_key?.trim()) {
    await setCredential('stt', 'custom-whisper', config.stt_custom_api_key)
  } else if (
    config.stt_api_key?.trim() &&
    config.stt_provider !== 'cloud' &&
    config.stt_provider !== 'custom-whisper' &&
    config.stt_provider !== 'apple-speech'
  ) {
    await setCredential('stt', config.stt_provider, config.stt_api_key)
  }
  if (config.llm_api_key?.trim() && config.llm_provider !== 'cloud') {
    await setCredential('llm', config.llm_provider, config.llm_api_key)
  }
  const sanitized = configWithoutProviderSecrets(config)
  await updateConfig(sanitized)
  return getConfig()
}

export type RecordingLimitMode = 'auto' | 'custom'
export type SttTransport = 'fileUpload' | 'streaming' | 'localBuffered' | 'managedUpload'
export type RecordingLimitSource =
  | 'provider'
  | 'managedProduct'
  | 'clientBuffer'
  | 'productSafety'
  | 'unknownUpstream'

export interface SttRecordingCapability {
  registryVersion: number
  providerId: string
  transport: SttTransport
  recommendedMaxSeconds: number
  hardMaxSeconds: number
  maxUploadBytes: number | null
  source: RecordingLimitSource
  explanationKey: string
}

export interface ResolvedSttRecordingLimit {
  capability: SttRecordingCapability
  mode: RecordingLimitMode
  requestedSeconds: number
  effectiveMaxSeconds: number
}

export async function getSttRecordingCapability(
  provider: string,
  mode: RecordingLimitMode,
  customSeconds: number,
): Promise<ResolvedSttRecordingLimit> {
  return invoke('get_stt_recording_capability', { provider, mode, customSeconds })
}

export type LlmModelCapability = 'certified' | 'best_effort' | 'unknown'

export async function getLlmModelCapability(
  provider: string,
  baseUrl: string,
  model: string,
): Promise<LlmModelCapability> {
  return invoke('get_llm_model_capability', { provider, baseUrl, model })
}

export interface CredentialStatus {
  namespace: string
  provider: string
  hasSecret: boolean
  updatedAt: string | null
  storage: 'unavailable' | 'os-vault' | 'session-only' | 'legacy-warning'
}

export async function getCredentialStatus(
  namespace: 'stt' | 'llm',
  provider: string,
): Promise<CredentialStatus> {
  return invoke('get_credential_status', { namespace, provider })
}

export async function readCredential(
  namespace: 'stt' | 'llm',
  provider: string,
): Promise<string | null> {
  return invoke('read_credential', { namespace, provider })
}

export async function setCredential(
  namespace: 'stt' | 'llm',
  provider: string,
  value: string,
): Promise<void> {
  return invoke('set_credential', { namespace, provider, value })
}

export async function clearCredential(namespace: 'stt' | 'llm', provider: string): Promise<void> {
  return invoke('clear_credential', { namespace, provider })
}

export async function migrateLegacyCredentials(): Promise<void> {
  return invoke('migrate_legacy_credentials')
}

export async function setCapsuleAutoHide(enabled: boolean): Promise<void> {
  return invoke('set_capsule_auto_hide', { enabled })
}

export async function getPlatformCapabilities(): Promise<PlatformCapabilities> {
  return invoke('get_platform_capabilities')
}

export async function getHotkeyRegistrationError(): Promise<string | null> {
  return invoke('get_hotkey_registration_error')
}

export interface HotkeyBindingStatus {
  value: string
  valid: boolean
}

export type HotkeyAdapter = 'tauriGlobalShortcut' | 'nativeHook' | 'unavailable'
export type HotkeyInstallState = 'starting' | 'installed' | 'failed' | 'disabled'
export type HotkeyRole =
  | 'dictation'
  | 'ask'
  | 'translate'
  | 'editSelection'
  | 'switchScene'
  | 'openApp'

export interface HotkeyStatusError {
  code: string
  message: string
}

export interface HotkeyRoleStatus {
  role: HotkeyRole | string
  index: number
  display: string
  backend: HotkeyAdapter
  valid: boolean
  conflictWith: { role: HotkeyRole | string; index: number } | null
  adapter: HotkeyAdapter
  state: HotkeyInstallState
  message: string | null
  lastError: HotkeyStatusError | null
}

export interface HotkeyCapability {
  platform: 'macos' | 'windows' | 'linux' | 'unknown' | string
  sessionType: 'wayland' | 'x11' | 'unknown' | string
  supportsGlobalHotkey: boolean
  supportsHoldMode: boolean
  supportsReleasedEdge: boolean
  supportsSideSpecificModifiers: boolean
  requiresAccessibilityPermission: boolean
  statusHint: string | null
}

export interface HotkeyStatus {
  dictation: HotkeyBindingStatus
  ask: HotkeyBindingStatus
  conflict: boolean
  registration_error: string | null
  roles: HotkeyRoleStatus[]
  capability: HotkeyCapability
}

export async function getHotkeyStatus(): Promise<HotkeyStatus> {
  return invoke('get_hotkey_status')
}

export type DiagnosticStatus = 'ok' | 'warning' | 'error' | 'notApplicable' | 'checking'

export interface DiagnosticRow {
  id: 'microphone' | 'accessibility' | 'hotkey' | 'clipboard' | 'insertion' | 'platform' | string
  status: DiagnosticStatus
  message: string
  action: string | null
  lastCheckedAt: string
}

export interface SystemDiagnosticsReport {
  checkedAt: string
  rows: DiagnosticRow[]
}

export async function getSystemDiagnostics(): Promise<SystemDiagnosticsReport> {
  return invoke('get_system_diagnostics')
}

export interface SttProviderDiagnosticIssue {
  code: string
  message: string
}

export interface SttProviderDiagnostics {
  provider: string
  kind: 'localCompatible' | 'builtinLocal' | 'byokRemote' | 'cloudManaged' | 'unknown'
  endpoint: string | null
  model: string | null
  requiresApiKey: boolean
  apiKeyConfigured: boolean
  ready: boolean
  issues: SttProviderDiagnosticIssue[]
}

export async function getSttProviderDiagnostics(
  apiKey: string,
  provider: string,
  customBaseUrl?: string,
  customModel?: string,
  providerRegion?: string,
  language?: string,
): Promise<SttProviderDiagnostics> {
  return invoke('get_stt_provider_diagnostics', {
    apiKey,
    provider,
    customBaseUrl,
    customModel,
    providerRegion,
    language,
  })
}

// Connection test
export async function testSttConnection(
  apiKey: string,
  provider: string,
  customBaseUrl?: string,
  customModel?: string,
  volcengineResourceId?: string,
  providerRegion?: string,
): Promise<boolean> {
  return invoke('test_stt_connection', {
    apiKey,
    provider,
    customBaseUrl,
    customModel,
    volcengineResourceId,
    providerRegion,
  })
}

export async function testLlmConnection(
  apiKey: string,
  provider: string,
  baseUrl: string,
  model: string,
): Promise<boolean> {
  return invoke('test_llm_connection', { apiKey, provider, baseUrl, model })
}

// Latency benchmark — returns round-trip time in milliseconds
export async function benchSttConnection(
  apiKey: string,
  provider: string,
  customBaseUrl?: string,
  customModel?: string,
  volcengineResourceId?: string,
  providerRegion?: string,
  language?: string,
): Promise<number> {
  return invoke('bench_stt_connection', {
    apiKey,
    provider,
    customBaseUrl,
    customModel,
    volcengineResourceId,
    providerRegion,
    language,
  })
}

export async function benchLlmConnection(
  apiKey: string,
  provider: string,
  baseUrl: string,
  model: string,
): Promise<number> {
  return invoke('bench_llm_connection', { apiKey, provider, baseUrl, model })
}

// LLM models
export async function fetchLlmModels(
  apiKey: string,
  provider: string,
  baseUrl: string,
): Promise<string[]> {
  return invoke('fetch_llm_models', { apiKey, provider, baseUrl })
}

// Hotkey
export async function updateHotkey(hotkey: string): Promise<void> {
  return invoke('update_hotkey', { hotkey })
}

export async function updateAskHotkey(hotkey: string): Promise<void> {
  return invoke('update_ask_hotkey', { hotkey })
}

export async function pauseHotkey(): Promise<void> {
  return invoke('pause_hotkey')
}

export async function resumeHotkey(): Promise<void> {
  return invoke('resume_hotkey')
}

export type OutputPreview = { kind: 'text' | 'error'; text: string }

export function takeOutputPreview(): Promise<OutputPreview | null> {
  return invoke('take_output_preview')
}

// History
export async function getHistory(limit: number, offset: number): Promise<HistoryEntry[]> {
  return invoke('get_history', { limit, offset })
}

export async function clearHistory(): Promise<void> {
  return invoke('clear_history')
}

export interface RestoreBackupResult {
  history: HistoryEntry[]
  dictionary: DictionaryEntry[]
  correctionRules: CorrectionRule[]
}

export async function restoreBackupData(
  history: unknown | null,
  dictionary: unknown | null,
): Promise<RestoreBackupResult> {
  return invoke('restore_backup_data', { history, dictionary })
}

// Public dictionary packs
export interface TermPackInfo {
  warnings?: string[]
  id: string
  version: number
  name: string
  description: string
  source: string
  license: string
  term_count: number
  enabled: boolean
  installed_version: number | null
}

export interface TermPackSearchEntry {
  id: string
  word: string
  aliases: string[]
  disabled: boolean
}

export async function listTermPacks(): Promise<TermPackInfo[]> {
  return invoke('list_term_packs')
}

export async function setTermPackEnabled(packId: string, enabled: boolean): Promise<void> {
  return invoke('set_term_pack_enabled', { packId, enabled })
}

export async function installTermPack(bytes: number[]): Promise<TermPackInfo> {
  return invoke('install_term_pack', { bytes })
}

export async function removeInstalledTermPack(packId: string): Promise<void> {
  return invoke('remove_installed_term_pack', { packId })
}

export async function searchTermPack(
  packId: string,
  query: string,
): Promise<TermPackSearchEntry[]> {
  return invoke('search_term_pack', { packId, query })
}

export async function setTermDisabled(
  packId: string,
  termId: string,
  disabled: boolean,
): Promise<void> {
  return invoke('set_term_disabled', { packId, termId, disabled })
}

// Dictionary
export async function getDictionary(): Promise<DictionaryEntry[]> {
  return invoke('get_dictionary')
}

export async function addDictionaryEntry(
  word: string,
  pronunciation: string | null,
): Promise<void> {
  return invoke('add_dictionary_entry', { word, pronunciation })
}

export async function removeDictionaryEntry(id: number): Promise<void> {
  return invoke('remove_dictionary_entry', { id })
}

export async function updateDictionaryEntry(
  id: number,
  word: string,
  pronunciation: string | null,
): Promise<void> {
  return invoke('update_dictionary_entry', { id, word, pronunciation })
}

export async function getCorrectionRules(): Promise<CorrectionRule[]> {
  return invoke('get_correction_rules')
}

export async function addCorrectionRule(pattern: string, replacement: string): Promise<void> {
  return invoke('add_correction_rule', { pattern, replacement })
}

export async function removeCorrectionRule(id: number): Promise<void> {
  return invoke('remove_correction_rule', { id })
}

export async function setCorrectionRuleEnabled(id: number, enabled: boolean): Promise<void> {
  return invoke('set_correction_rule_enabled', { id, enabled })
}

export async function updateCorrectionRule(
  id: number,
  pattern: string,
  replacement: string,
  enabled: boolean,
): Promise<void> {
  return invoke('update_correction_rule', { id, pattern, replacement, enabled })
}

export type DictionaryImportFormat = 'txt' | 'csv' | 'json'

export interface DictionaryImportRowError {
  row: number
  code: string
}

export interface DictionaryImportReport {
  accepted: number
  skippedDuplicates: number
  skippedInvalid: number
  errors: DictionaryImportRowError[]
}

export async function previewDictionaryImport(
  bytes: number[],
  format: DictionaryImportFormat,
): Promise<DictionaryImportReport> {
  return invoke('preview_dictionary_import', { bytes, format })
}

export async function commitDictionaryImport(
  bytes: number[],
  format: DictionaryImportFormat,
): Promise<DictionaryImportReport> {
  return invoke('commit_dictionary_import', { bytes, format })
}

export async function exportDictionaryJson(): Promise<string> {
  return invoke('export_dictionary_json')
}

export async function exportDictionaryCsv(): Promise<string> {
  return invoke('export_dictionary_csv')
}

// Auto-start
export async function setAutoStart(enabled: boolean): Promise<void> {
  return invoke('set_auto_start', { enabled })
}

// macOS Accessibility permission
export async function checkAccessibilityPermission(): Promise<boolean> {
  return invoke('check_accessibility_permission')
}

export async function requestAccessibilityPermission(): Promise<boolean> {
  return invoke('request_accessibility_permission')
}

export async function waitForAccessibilityPermission({
  timeoutMs = 60_000,
  intervalMs = 1_000,
}: {
  timeoutMs?: number
  intervalMs?: number
} = {}): Promise<boolean> {
  const deadline = Date.now() + timeoutMs

  while (true) {
    const trusted = await checkAccessibilityPermission()
    if (trusted || Date.now() >= deadline) return trusted
    await new Promise((resolve) => setTimeout(resolve, intervalMs))
  }
}

// Onboarding persistence via tauri-plugin-store
export async function loadOnboardingCompleted(): Promise<boolean> {
  const { load } = await import('@tauri-apps/plugin-store')
  const store = await load('settings.json')
  const val = await store.get<boolean>('onboarding_completed')
  return val === true
}

export async function saveOnboardingCompleted(): Promise<void> {
  try {
    const { load } = await import('@tauri-apps/plugin-store')
    const store = await load('settings.json')
    await store.set('onboarding_completed', true)
    await store.save()
  } catch (e) {
    console.error('Failed to persist onboarding state:', e)
    throw e
  }
}
