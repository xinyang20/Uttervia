import { useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronDown, Download, Plus, RotateCcw, Trash2, Upload } from 'lucide-react'
import {
  useAppStore,
  type AppConfig,
  type ContextFamily,
  type CustomScene,
  type SceneFormatting,
  type SceneReplacement,
  type SceneStyle,
} from '../../stores/appStore'
import {
  getDefaultPresetScene,
  previewScene,
  restorePresetScenes,
  setFamilySceneAssignment,
  updateConfig as persistConfig,
  type SceneAppTarget,
} from '../../lib/tauri'
import { importCustomScenesJson, serializeCustomScenes } from '../../lib/scenes/sceneImportExport'
import {
  CATEGORY_FAMILIES,
  SCENE_REPLACEMENTS_MAX,
  invalidRegex,
  isOfficialApp,
  normalizeSceneFormatting,
  normalizeSceneStyle,
  effectiveAppFamily,
  effectiveAppScene,
  sceneSummary,
  useSceneCopy,
  type SceneCopy,
} from '../../lib/scenes/sceneOptions'
import { AppLogo } from '../AppLogo'
import { Select } from '../Select'
import { SegmentedControl } from './shared/SegmentedControl'
import { AppSceneRules } from './AppSceneRules'
import { AppIcon, SceneAppsPanel } from './SceneAppsPanel'
import { useSceneTargets } from '../../hooks/useSceneTargets'

const inputClass =
  'w-full px-3 py-2 rounded-[8px] border border-border bg-bg-primary text-[13px] text-text-primary outline-none focus:border-border-focus'
const quietButtonClass =
  'flex items-center gap-1.5 px-3 py-1.5 rounded-[8px] border border-border bg-transparent text-text-secondary text-[12px] cursor-pointer hover:text-text-primary hover:border-border-focus transition-colors disabled:opacity-45 disabled:cursor-not-allowed'

function createSceneId() {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) {
    return `custom_${crypto.randomUUID()}`
  }
  return `custom_${Date.now()}`
}

function nowIso() {
  return new Date().toISOString()
}

function choices<T extends string>(labels: Record<T, string>) {
  return (Object.entries(labels) as Array<[T, string]>).map(([value, label]) => ({ value, label }))
}

function emptyScene(): CustomScene {
  const timestamp = nowIso()
  return {
    id: '',
    name: '',
    description: '',
    prompt_template: '',
    created_at: timestamp,
    updated_at: timestamp,
    preset_id: '',
    style: normalizeSceneStyle(null),
    formatting: normalizeSceneFormatting(null),
  }
}

function withOptions(scene: CustomScene): CustomScene {
  return {
    ...scene,
    style: normalizeSceneStyle(scene.style),
    formatting: normalizeSceneFormatting(scene.formatting),
  }
}

function readFileText(file: File): Promise<string> {
  if (typeof file.text === 'function') {
    return file.text()
  }

  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '')
    reader.onerror = () => reject(reader.error)
    reader.readAsText(file)
  })
}

export function ScenesPane() {
  const { t } = useTranslation()
  const copy = useSceneCopy()
  const config = useAppStore((s) => s.config)
  const setConfig = useAppStore((s) => s.setConfig)
  const setSavedConfig = useAppStore((s) => s.setSavedConfig)
  const applyPersistedConfigPatch = useAppStore((s) => s.applyPersistedConfigPatch)

  const [message, setMessage] = useState<{ text: string; ok: boolean } | null>(null)
  const [editor, setEditor] = useState<CustomScene | null>(null)
  const [deleteCandidateId, setDeleteCandidateId] = useState<string | null>(null)
  const importInputRef = useRef<HTMLInputElement | null>(null)

  const flash = (text: string, ok: boolean) => {
    setMessage({ text, ok })
    if (ok) setTimeout(() => setMessage(null), 3000)
  }

  const saveConfigPatch = async (patch: Partial<AppConfig>): Promise<boolean> => {
    const previousConfig = useAppStore.getState().config
    const previousSavedConfig = useAppStore.getState().savedConfig
    const nextConfig = { ...previousConfig, ...patch }
    const nextPersistedConfig = { ...(previousSavedConfig ?? previousConfig), ...patch }
    setConfig(nextConfig)
    setMessage(null)
    try {
      await persistConfig(nextPersistedConfig)
      if (previousSavedConfig) applyPersistedConfigPatch(patch)
      else setSavedConfig(nextPersistedConfig)
      return true
    } catch {
      setConfig(previousConfig)
      flash(copy.saveError, false)
      return false
    }
  }

  const sceneTargets = useSceneTargets()
  const [familyFilter, setFamilyFilter] = useState<ContextFamily | ''>('')
  const [hideOfficial, setHideOfficial] = useState(true)
  const appsByFamily = useMemo(() => {
    const groups = new Map<ContextFamily, SceneAppTarget[]>()
    for (const app of sceneTargets.targets?.apps ?? []) {
      if (hideOfficial && isOfficialApp(app)) continue
      const family = effectiveAppFamily(app)
      groups.set(family, [...(groups.get(family) ?? []), app])
    }
    return groups
  }, [hideOfficial, sceneTargets.targets])
  const appCountByScene = useMemo(() => {
    const counts = new Map<string, number>()
    for (const app of sceneTargets.targets?.apps ?? []) {
      const id = effectiveAppScene(config, app)?.id
      if (id) counts.set(id, (counts.get(id) ?? 0) + 1)
    }
    return counts
  }, [config, sceneTargets.targets])
  const showFamilyApps = (family: ContextFamily) => {
    setFamilyFilter(family)
    document.getElementById('scene-apps')?.scrollIntoView?.({ behavior: 'smooth', block: 'start' })
  }

  const sceneChoices = [
    { value: '', label: copy.noScene },
    ...config.custom_scenes.map((scene) => ({ value: scene.id, label: scene.name })),
  ]

  const familiesFor = (sceneId: string) =>
    config.family_scene_assignments
      .filter((assignment) => assignment.scene_id === sceneId)
      .map((assignment) => assignment.family)

  const handleFamilySceneChange = async (family: ContextFamily, sceneId: string) => {
    setMessage(null)
    try {
      const assignments = await setFamilySceneAssignment(family, sceneId || null)
      applyPersistedConfigPatch({ family_scene_assignments: assignments })
    } catch {
      flash(copy.saveError, false)
    }
  }

  const handleSaveEditor = async () => {
    if (!editor || !editor.name.trim()) return
    const timestamp = nowIso()
    const saved: CustomScene = {
      ...withOptions(editor),
      id: editor.id || createSceneId(),
      name: editor.name.trim(),
      description: editor.description.trim(),
      prompt_template: editor.prompt_template.trim(),
      updated_at: timestamp,
    }
    const exists = config.custom_scenes.some((scene) => scene.id === saved.id)
    const nextScenes = exists
      ? config.custom_scenes.map((scene) => (scene.id === saved.id ? saved : scene))
      : [...config.custom_scenes, saved]
    if (await saveConfigPatch({ custom_scenes: nextScenes })) setEditor(null)
  }

  const handleDuplicate = async (scene: CustomScene) => {
    const timestamp = nowIso()
    const duplicate: CustomScene = {
      ...withOptions(scene),
      id: createSceneId(),
      name: copy.copyName(scene.name),
      preset_id: '',
      created_at: timestamp,
      updated_at: timestamp,
    }
    await saveConfigPatch({ custom_scenes: [...config.custom_scenes, duplicate] })
  }

  const handleDelete = async (scene: CustomScene) => {
    const saved = await saveConfigPatch({
      custom_scenes: config.custom_scenes.filter((item) => item.id !== scene.id),
      family_scene_assignments: config.family_scene_assignments.filter(
        (assignment) => assignment.scene_id !== scene.id,
      ),
    })
    if (saved) setDeleteCandidateId(null)
  }

  const handleRestorePresets = async () => {
    setMessage(null)
    try {
      const restored = await restorePresetScenes()
      applyPersistedConfigPatch(restored)
      flash(copy.restoredPresets, true)
    } catch {
      flash(copy.saveError, false)
    }
  }

  const handleExport = () => {
    const json = serializeCustomScenes(config.custom_scenes)
    const blob = new Blob([json], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = `uttervia-scenes-${new Date().toISOString().slice(0, 10)}.json`
    link.click()
    URL.revokeObjectURL(url)
  }

  const handleImport = async (file: File | undefined) => {
    if (!file) return
    setMessage(null)
    try {
      const result = importCustomScenesJson(await readFileText(file), {
        existingIds: new Set(config.custom_scenes.map((scene) => scene.id)),
        createId: createSceneId,
        nowIso,
      })
      if (result.scenes.length === 0) {
        flash(t('scenes.importNothing'), false)
        return
      }
      if (!(await saveConfigPatch({ custom_scenes: [...config.custom_scenes, ...result.scenes] })))
        return
      const notes = [
        t('scenes.importedScenes', { count: result.scenes.length }),
        result.report.skippedInvalid > 0
          ? t('scenes.importSkippedInvalid', { count: result.report.skippedInvalid })
          : null,
        result.report.skippedLimit > 0
          ? t('scenes.importSkippedLimit', { count: result.report.skippedLimit })
          : null,
        result.report.renamedConflicts > 0
          ? t('scenes.importRenamedConflicts', { count: result.report.renamedConflicts })
          : null,
      ].filter(Boolean)
      flash(notes.join(' · '), true)
    } catch {
      flash(t('scenes.importFailed'), false)
    }
  }

  return (
    <div className="space-y-6">
      <section className="space-y-2">
        <AppSceneRules
          label={copy.enabledLabel}
          onMappingsChanged={() => void sceneTargets.reload()}
          onToggle={(enabled) => void saveConfigPatch({ context_adaptation_enabled: enabled })}
        />
        <p className="ml-[52px] text-[11px] leading-relaxed text-text-tertiary">
          {copy.enabledHint}
          {!config.polish_enabled && ` ${copy.noAiHint}`}
        </p>
      </section>

      <section
        className={`space-y-3 transition-opacity ${config.context_adaptation_enabled ? '' : 'opacity-50'}`}
      >
        <div>
          <h3 className="text-[13px] font-semibold text-text-primary">{copy.categoriesTitle}</h3>
          <p className="mt-1 text-[12px] leading-relaxed text-text-tertiary">
            {copy.categoriesHint}
          </p>
        </div>
        <div className="grid grid-cols-1 gap-2 min-[840px]:grid-cols-2">
          {CATEGORY_FAMILIES.map((family) => {
            const selected =
              config.family_scene_assignments.find((assignment) => assignment.family === family)
                ?.scene_id ?? ''
            return (
              <div
                key={family}
                className="flex min-w-0 items-center gap-2.5 rounded-[8px] border border-border px-3 py-2"
              >
                <AppLogo iconKey="" family={family} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[12px] text-text-primary">
                    {copy.families[family]}
                  </span>
                  {(appsByFamily.get(family)?.length ?? 0) > 0 && (
                    <button
                      type="button"
                      onClick={() => showFamilyApps(family)}
                      aria-label={copy.apps.viewCategory(copy.families[family])}
                      title={copy.apps.viewCategory(copy.families[family])}
                      className="mt-1 flex items-center gap-1 border-none bg-transparent p-0 text-[11px] text-text-tertiary hover:text-accent"
                    >
                      <span className="flex -space-x-1">
                        {appsByFamily
                          .get(family)!
                          .slice(0, 4)
                          .map((app) => (
                            <AppIcon
                              key={app.id}
                              app={app}
                              icon={sceneTargets.icons[app.id]}
                              small
                            />
                          ))}
                      </span>
                      {copy.apps.count(appsByFamily.get(family)!.length)}
                    </button>
                  )}
                </span>
                <div className="w-[148px] flex-none">
                  <Select
                    size="sm"
                    aria-label={copy.families[family]}
                    value={selected}
                    options={sceneChoices}
                    onChange={(sceneId) => void handleFamilySceneChange(family, sceneId)}
                  />
                </div>
              </div>
            )
          })}
        </div>
      </section>

      <SceneAppsPanel
        copy={copy}
        targets={sceneTargets.targets}
        icons={sceneTargets.icons}
        loading={sceneTargets.loading}
        error={sceneTargets.error}
        familyFilter={familyFilter}
        hideOfficial={hideOfficial}
        onHideOfficialChange={setHideOfficial}
        onFamilyFilterChange={setFamilyFilter}
        onReload={() => void sceneTargets.reload()}
        onTargetsChange={sceneTargets.setTargets}
      />

      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className="text-[13px] font-semibold text-text-primary">{copy.scenesTitle}</h3>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleExport}
              disabled={config.custom_scenes.length === 0}
              className={quietButtonClass}
            >
              <Download size={13} />
              {copy.importExport.export}
            </button>
            <button
              type="button"
              onClick={() => importInputRef.current?.click()}
              className={quietButtonClass}
            >
              <Upload size={13} />
              {copy.importExport.import}
            </button>
            <input
              ref={importInputRef}
              type="file"
              accept="application/json,.json"
              aria-label={copy.importExport.import}
              className="hidden"
              onChange={(event) => {
                const file = event.target.files?.[0]
                event.target.value = ''
                void handleImport(file)
              }}
            />
            <button
              type="button"
              onClick={() => void handleRestorePresets()}
              className={quietButtonClass}
            >
              <RotateCcw size={13} />
              {copy.restorePresets}
            </button>
            <button
              type="button"
              onClick={() => setEditor(emptyScene())}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-[8px] border-none bg-accent text-white text-[12px] cursor-pointer hover:bg-accent-hover transition-colors"
            >
              <Plus size={13} />
              {copy.newScene}
            </button>
          </div>
        </div>

        {editor && !editor.id && (
          <SceneEditor
            copy={copy}
            draft={editor}
            family="general"
            aiEnabled={config.polish_enabled}
            onChange={setEditor}
            onCancel={() => setEditor(null)}
            onSave={() => void handleSaveEditor()}
          />
        )}

        {config.custom_scenes.length === 0 ? (
          <p className="rounded-[8px] border border-dashed border-border px-4 py-6 text-center text-[12px] text-text-secondary">
            {copy.noScenes}
          </p>
        ) : (
          <div className="space-y-2">
            {config.custom_scenes.map((scene) => {
              const families = familiesFor(scene.id)
              return editor?.id === scene.id ? (
                <SceneEditor
                  key={scene.id}
                  copy={copy}
                  draft={editor}
                  family={families[0] ?? 'general'}
                  aiEnabled={config.polish_enabled}
                  onChange={setEditor}
                  onCancel={() => setEditor(null)}
                  onSave={() => void handleSaveEditor()}
                />
              ) : (
                <SceneCard
                  key={scene.id}
                  copy={copy}
                  scene={scene}
                  families={families}
                  appCount={appCountByScene.get(scene.id) ?? 0}
                  confirmingDelete={deleteCandidateId === scene.id}
                  onEdit={() => setEditor(withOptions(scene))}
                  onDuplicate={() => void handleDuplicate(scene)}
                  onDelete={() => setDeleteCandidateId(scene.id)}
                  onCancelDelete={() => setDeleteCandidateId(null)}
                  onConfirmDelete={() => void handleDelete(scene)}
                />
              )
            })}
          </div>
        )}
      </section>

      {message && (
        <p className={`text-[12px] ${message.ok ? 'text-green-500' : 'text-red-500'}`}>
          {message.text}
        </p>
      )}
    </div>
  )
}

function SceneCard({
  copy,
  scene,
  families,
  appCount,
  confirmingDelete,
  onEdit,
  onDuplicate,
  onDelete,
  onCancelDelete,
  onConfirmDelete,
}: {
  copy: SceneCopy
  scene: CustomScene
  families: ContextFamily[]
  appCount: number
  confirmingDelete: boolean
  onEdit: () => void
  onDuplicate: () => void
  onDelete: () => void
  onCancelDelete: () => void
  onConfirmDelete: () => void
}) {
  const summary = sceneSummary(scene, copy)
  return (
    <div className="rounded-[8px] border border-border px-3 py-2.5">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="truncate text-[13px] font-medium text-text-primary">{scene.name}</p>
          {scene.description && (
            <p className="mt-0.5 truncate text-[12px] text-text-tertiary">{scene.description}</p>
          )}
        </div>
        <div className="flex flex-none items-center gap-3">
          <button
            type="button"
            onClick={onEdit}
            className="border-none bg-transparent text-[12px] text-accent hover:opacity-80"
          >
            {copy.edit}
          </button>
          <button
            type="button"
            onClick={onDuplicate}
            className="border-none bg-transparent text-[12px] text-text-secondary hover:text-text-primary"
          >
            {copy.duplicate}
          </button>
          <button
            type="button"
            onClick={onDelete}
            aria-label={`${copy.remove} ${scene.name}`}
            className="border-none bg-transparent text-text-tertiary hover:text-red-500"
          >
            <Trash2 size={13} />
          </button>
        </div>
      </div>
      {summary.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-1.5">
          {summary.map((item) => (
            <span
              key={item}
              className="rounded-full bg-bg-secondary px-2 py-0.5 text-[11px] text-text-secondary"
            >
              {item}
            </span>
          ))}
        </div>
      )}
      <p className="mt-2 text-[11px] text-text-tertiary">
        {families.length > 0
          ? `${copy.usedBy}：${families.map((family) => copy.families[family]).join('、')}`
          : appCount > 0
            ? copy.usedByApps(appCount)
            : copy.notUsed}
      </p>
      {confirmingDelete && (
        <div className="mt-2 rounded-[8px] border border-error/20 bg-error/10 px-3 py-2">
          <p className="text-[12px] leading-relaxed text-text-secondary">{copy.removeConfirm}</p>
          <div className="mt-2 flex justify-end gap-2">
            <button
              type="button"
              onClick={onCancelDelete}
              className="rounded-[7px] border border-border bg-transparent px-2.5 py-1 text-[11px] text-text-secondary hover:text-text-primary"
            >
              {copy.cancel}
            </button>
            <button
              type="button"
              onClick={onConfirmDelete}
              className="rounded-[7px] border border-error/30 bg-error/15 px-2.5 py-1 text-[11px] font-medium text-error hover:bg-error/20"
            >
              {copy.remove}
            </button>
          </div>
        </div>
      )}
    </div>
  )
}

function Disclosure({
  label,
  defaultOpen,
  children,
}: {
  label: string
  defaultOpen: boolean
  children: React.ReactNode
}) {
  const [open, setOpen] = useState(defaultOpen)
  return (
    <div>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        className="flex items-center gap-1 border-none bg-transparent p-0 text-[12px] font-medium text-text-secondary hover:text-text-primary"
      >
        {label}
        <ChevronDown size={13} className={`transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && <div className="mt-2 space-y-2">{children}</div>}
    </div>
  )
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block min-w-0 text-[12px] text-text-secondary">
      <span className="mb-1 block">{label}</span>
      {children}
    </label>
  )
}

function SceneEditor({
  copy,
  draft,
  family,
  aiEnabled,
  onChange,
  onCancel,
  onSave,
}: {
  copy: SceneCopy
  draft: CustomScene
  family: ContextFamily
  aiEnabled: boolean
  onChange: (scene: CustomScene) => void
  onCancel: () => void
  onSave: () => void
}) {
  const style = normalizeSceneStyle(draft.style)
  const formatting = normalizeSceneFormatting(draft.formatting, true)
  const setStyle = (patch: Partial<SceneStyle>) =>
    onChange({ ...draft, style: { ...style, ...patch } })
  const setFormatting = (patch: Partial<SceneFormatting>) =>
    onChange({ ...draft, formatting: { ...formatting, ...patch } })
  const setRule = (index: number, patch: Partial<SceneReplacement>) =>
    setFormatting({
      replacements: formatting.replacements.map((rule, i) =>
        i === index ? { ...rule, ...patch } : rule,
      ),
    })

  const resetPreset = async () => {
    if (!draft.preset_id) return
    const preset = await getDefaultPresetScene(draft.preset_id).catch(() => null)
    if (preset) onChange({ ...withOptions(preset), id: draft.id, created_at: draft.created_at })
  }

  return (
    <div className="space-y-4 rounded-[8px] border border-border-focus bg-bg-secondary px-3 py-3">
      <div className="grid grid-cols-1 gap-3 min-[720px]:grid-cols-2">
        <Field label={copy.name}>
          <input
            value={draft.name}
            onChange={(event) => onChange({ ...draft, name: event.target.value })}
            maxLength={80}
            className={inputClass}
          />
        </Field>
        <Field label={copy.description}>
          <input
            value={draft.description}
            onChange={(event) => onChange({ ...draft, description: event.target.value })}
            maxLength={240}
            className={inputClass}
          />
        </Field>
      </div>

      <div className="space-y-2">
        <p className="text-[12px] font-medium text-text-primary">
          {copy.styleTitle}
          <span className="ml-2 font-normal text-text-tertiary">{copy.styleHint}</span>
        </p>
        <div className="grid grid-cols-1 gap-3 min-[720px]:grid-cols-2">
          <Field label={copy.polishStyle}>
            <Select
              aria-label={copy.polishStyle}
              value={style.polish_style}
              options={choices(copy.polishStyles)}
              onChange={(polish_style) => setStyle({ polish_style })}
            />
          </Field>
          <Field label={copy.format}>
            <Select
              aria-label={copy.format}
              value={style.format}
              options={choices(copy.formats)}
              onChange={(format) => setStyle({ format })}
            />
          </Field>
        </div>
        <div className="space-y-1">
          <span className="block text-[12px] text-text-secondary">{copy.tone}</span>
          <SegmentedControl
            value={style.tone}
            onChange={(value) => setStyle({ tone: value as SceneStyle['tone'] })}
            options={Object.entries(copy.tones).map(([value, label]) => ({ value, label }))}
          />
        </div>
      </div>

      <div className="space-y-2">
        <p className="text-[12px] font-medium text-text-primary">
          {copy.textRulesTitle}
          <span className="ml-2 font-normal text-text-tertiary">{copy.textRulesHint}</span>
        </p>
        <label className="flex items-center gap-2 text-[12px] text-text-primary">
          <input
            type="checkbox"
            checked={formatting.drop_trailing_period}
            onChange={(event) => setFormatting({ drop_trailing_period: event.target.checked })}
          />
          {copy.dropTrailingPeriod}
        </label>
        <label className="flex items-center gap-2 text-[12px] text-text-primary">
          <input
            type="checkbox"
            checked={formatting.fullwidth_punctuation}
            onChange={(event) => setFormatting({ fullwidth_punctuation: event.target.checked })}
          />
          {copy.fullwidth}
        </label>
        <div className="max-w-[320px]">
          <Field label={copy.cjkSpacing}>
            <Select
              aria-label={copy.cjkSpacing}
              value={formatting.cjk_spacing}
              options={choices(copy.spacing)}
              onChange={(cjk_spacing) => setFormatting({ cjk_spacing })}
            />
          </Field>
        </div>
      </div>

      <Disclosure label={copy.extraTitle} defaultOpen={draft.prompt_template.trim().length > 0}>
        <p className="text-[11px] leading-relaxed text-text-tertiary">{copy.extraHint}</p>
        <textarea
          aria-label={copy.extraTitle}
          value={draft.prompt_template}
          onChange={(event) => onChange({ ...draft, prompt_template: event.target.value })}
          maxLength={4000}
          rows={4}
          className={`${inputClass} resize-y`}
        />
      </Disclosure>

      <Disclosure
        label={`${copy.replacementsTitle}${formatting.replacements.length ? `（${formatting.replacements.length}）` : ''}`}
        defaultOpen={formatting.replacements.length > 0}
      >
        <p className="text-[11px] leading-relaxed text-text-tertiary">{copy.replacementsHint}</p>
        {formatting.replacements.map((rule, index) => {
          const broken = rule.regex && invalidRegex(rule.pattern)
          return (
            <div key={index} className="space-y-1">
              <div className="flex items-center gap-2">
                <input
                  aria-label={copy.pattern}
                  placeholder={copy.pattern}
                  value={rule.pattern}
                  onChange={(event) => setRule(index, { pattern: event.target.value })}
                  maxLength={200}
                  className={`${inputClass} min-w-0 flex-1 ${broken ? 'border-error' : ''}`}
                />
                <input
                  aria-label={copy.replacement}
                  placeholder={copy.replacement}
                  value={rule.replacement}
                  onChange={(event) => setRule(index, { replacement: event.target.value })}
                  maxLength={200}
                  className={`${inputClass} min-w-0 flex-1`}
                />
                <label className="flex flex-none items-center gap-1 text-[11px] text-text-secondary">
                  <input
                    type="checkbox"
                    checked={rule.regex}
                    onChange={(event) => setRule(index, { regex: event.target.checked })}
                  />
                  {copy.regex}
                </label>
                <label className="flex flex-none items-center gap-1 text-[11px] text-text-secondary">
                  <input
                    type="checkbox"
                    checked={rule.enabled}
                    onChange={(event) => setRule(index, { enabled: event.target.checked })}
                  />
                  {copy.ruleEnabled}
                </label>
                <button
                  type="button"
                  aria-label={copy.removeRule}
                  onClick={() =>
                    setFormatting({
                      replacements: formatting.replacements.filter((_, i) => i !== index),
                    })
                  }
                  className="flex-none border-none bg-transparent text-text-tertiary hover:text-red-500"
                >
                  <Trash2 size={13} />
                </button>
              </div>
              {broken && <p className="text-[11px] text-error">{copy.invalidRegex}</p>}
            </div>
          )
        })}
        <button
          type="button"
          disabled={formatting.replacements.length >= SCENE_REPLACEMENTS_MAX}
          onClick={() =>
            setFormatting({
              replacements: [
                ...formatting.replacements,
                { pattern: '', replacement: '', regex: false, enabled: true },
              ],
            })
          }
          className={quietButtonClass}
        >
          <Plus size={13} />
          {copy.addRule}
        </button>
      </Disclosure>

      <Disclosure label={copy.previewTitle} defaultOpen={false}>
        <ScenePreview copy={copy} draft={draft} family={family} aiEnabled={aiEnabled} />
      </Disclosure>

      <div className="flex flex-wrap items-center justify-between gap-2">
        {draft.preset_id ? (
          <button
            type="button"
            onClick={() => void resetPreset()}
            className="border-none bg-transparent text-[12px] text-text-tertiary hover:text-text-primary"
          >
            {copy.resetPreset}
          </button>
        ) : (
          <span />
        )}
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="px-3 py-1.5 rounded-[8px] border border-border bg-transparent text-[12px] text-text-secondary cursor-pointer hover:text-text-primary"
          >
            {copy.cancel}
          </button>
          <button
            type="button"
            onClick={onSave}
            disabled={!draft.name.trim()}
            className="px-3 py-1.5 rounded-[8px] border-none bg-accent text-[12px] text-white cursor-pointer hover:bg-accent-hover disabled:opacity-40 disabled:cursor-not-allowed"
          >
            {copy.save}
          </button>
        </div>
      </div>
    </div>
  )
}

function ScenePreview({
  copy,
  draft,
  family,
  aiEnabled,
}: {
  copy: SceneCopy
  draft: CustomScene
  family: ContextFamily
  aiEnabled: boolean
}) {
  const [text, setText] = useState(copy.previewSample)
  const [result, setResult] = useState<{ text: string; usedAi: boolean } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [running, setRunning] = useState(false)

  const run = async () => {
    setRunning(true)
    setError(null)
    try {
      setResult(await previewScene({ scene: withOptions(draft), family, text, useAi: aiEnabled }))
    } catch (previewError) {
      setResult(null)
      setError(previewError instanceof Error ? previewError.message : String(previewError))
    } finally {
      setRunning(false)
    }
  }

  return (
    <>
      <p className="text-[11px] leading-relaxed text-text-tertiary">
        {copy.previewHint} {!aiEnabled && copy.previewAiOff}
      </p>
      <textarea
        aria-label={copy.previewTitle}
        value={text}
        onChange={(event) => setText(event.target.value)}
        maxLength={2000}
        rows={3}
        className={`${inputClass} resize-y`}
      />
      <button
        type="button"
        disabled={running || !text.trim()}
        onClick={() => void run()}
        className={quietButtonClass}
      >
        {running ? copy.previewRunning : copy.previewRun}
      </button>
      {result && (
        <div className="space-y-1">
          <p className="whitespace-pre-wrap rounded-[8px] bg-bg-primary px-3 py-2 text-[13px] leading-relaxed text-text-primary">
            {result.text}
          </p>
          <p className="text-[11px] text-text-tertiary">
            {result.usedAi ? copy.previewUsedAi : copy.previewRulesOnly}
          </p>
        </div>
      )}
      {error && (
        <p className="text-[11px] text-error">
          {copy.previewFailed}：{error}
        </p>
      )}
    </>
  )
}
