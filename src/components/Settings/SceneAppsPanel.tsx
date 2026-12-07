import { useMemo, useState } from 'react'
import { RefreshCw, Search } from 'lucide-react'
import { useAppStore, type ContextFamily } from '../../stores/appStore'
import {
  updateSceneTargets,
  type SceneAppTarget,
  type SceneTargets,
  type SceneWebsiteTarget,
} from '../../lib/tauri'
import {
  SCENE_FAMILIES,
  appRuleSource,
  effectiveAppFamily,
  effectiveAppScene,
  isOfficialApp,
  type AppRuleSource,
  type SceneCopy,
} from '../../lib/scenes/sceneOptions'
import { AppLogo } from '../AppLogo'
import { Select } from '../Select'
import { SegmentedControl } from './shared/SegmentedControl'
import { Switch } from './shared/Switch'

export interface SceneAppsPanelProps {
  copy: SceneCopy
  targets: SceneTargets | null
  icons: Record<string, string>
  loading: boolean
  error: boolean
  familyFilter: ContextFamily | ''
  onFamilyFilterChange: (family: ContextFamily | '') => void
  /** Hides apps whose bundle ID contains "apple" from the local app list. */
  hideOfficial: boolean
  onHideOfficialChange: (hide: boolean) => void
  onReload: () => void
  onTargetsChange: (targets: SceneTargets) => void
}

type Tab = 'apps' | 'websites'
type Row = { key: string; target: SceneAppTarget | SceneWebsiteTarget; selectable: boolean }

const ALL = '__all'
const NO_SCENE = 'none'
const FOLLOW = '__follow'

export function AppIcon({
  app,
  icon,
  small = false,
}: {
  app: SceneAppTarget
  icon?: string
  small?: boolean
}) {
  const size = small ? 'h-4 w-4 rounded-[4px] ring-1 ring-bg-primary' : 'h-6 w-6 rounded-[6px]'
  return icon ? (
    <img src={icon} alt="" className={`flex-none ${size}`} draggable={false} />
  ) : (
    <span className={`grid flex-none place-items-center bg-bg-secondary ${size}`}>
      <AppLogo iconKey="" family={effectiveAppFamily(app)} />
    </span>
  )
}

export function SceneAppsPanel({
  copy,
  targets,
  icons,
  loading,
  error,
  familyFilter,
  onFamilyFilterChange,
  hideOfficial,
  onHideOfficialChange,
  onReload,
  onTargetsChange,
}: SceneAppsPanelProps) {
  const config = useAppStore((s) => s.config)
  const text = copy.apps
  const [tab, setTab] = useState<Tab>('apps')
  const [query, setQuery] = useState('')
  const [sceneFilter, setSceneFilter] = useState(ALL)
  const [sourceFilter, setSourceFilter] = useState<AppRuleSource | ''>('')
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [pendingFamily, setPendingFamily] = useState<ContextFamily | ''>('')
  const [pendingScene, setPendingScene] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<{ text: string; ok: boolean } | null>(null)

  const apps = useMemo(
    () => (targets?.apps ?? []).filter((app) => !hideOfficial || !isOfficialApp(app)),
    [hideOfficial, targets],
  )
  const rows = useMemo<Row[]>(() => {
    const needle = query.trim().toLowerCase()
    const all: Row[] =
      tab === 'apps'
        ? apps.map((app) => ({ key: app.id, target: app, selectable: true }))
        : (targets?.websites ?? []).map((site) => ({
            key: site.id,
            target: site,
            selectable: site.userRule,
          }))
    return all.filter(({ target }) => {
      if (familyFilter && effectiveAppFamily(target) !== familyFilter) return false
      if (sourceFilter && appRuleSource(target) !== sourceFilter) return false
      if (
        sceneFilter !== ALL &&
        (effectiveAppScene(config, target)?.id ?? NO_SCENE) !== sceneFilter
      )
        return false
      const searchable =
        'hosts' in target
          ? `${target.name} ${target.hosts.join(' ')}`
          : `${target.name} ${target.id}`
      return !needle || searchable.toLowerCase().includes(needle)
    })
  }, [apps, config, familyFilter, query, sceneFilter, sourceFilter, tab, targets])

  const selectableRows = rows.filter((row) => row.selectable)
  const allSelected =
    selectableRows.length > 0 && selectableRows.every((row) => selected.has(row.key))

  const clearSelection = () => {
    setSelected(new Set())
    setPendingFamily('')
    setPendingScene('')
  }

  const switchTab = (next: Tab) => {
    setTab(next)
    clearSelection()
    setMessage(null)
  }

  const toggle = (key: string) =>
    setSelected((current) => {
      const next = new Set(current)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })

  const apply = async (change: { family?: ContextFamily; sceneId?: string; reset?: boolean }) => {
    const keys = [...selected]
    if (keys.length === 0) return
    setBusy(true)
    setMessage(null)
    try {
      onTargetsChange(
        await updateSceneTargets(
          tab === 'apps' ? { appIds: keys, ...change } : { hosts: keys, ...change },
        ),
      )
      setMessage({ text: text.updated(keys.length), ok: true })
      // Keep the selection so the same apps can be adjusted again right away.
      setPendingFamily('')
      setPendingScene('')
    } catch {
      setMessage({ text: text.updateFailed, ok: false })
    } finally {
      setBusy(false)
    }
  }

  const familyOptions = [
    { value: '', label: text.allFamilies },
    ...SCENE_FAMILIES.map((family) => ({ value: family, label: copy.families[family] })),
  ]
  const sceneOptions = [
    { value: ALL, label: text.allScenes },
    ...config.custom_scenes.map((scene) => ({ value: scene.id, label: scene.name })),
    { value: NO_SCENE, label: text.sceneNone },
  ]
  const sourceOptions = [
    { value: '', label: text.allSources },
    ...(['custom', 'builtin', 'unrecognized'] as const)
      .filter((source) => tab === 'apps' || source !== 'unrecognized')
      .map((source) => ({ value: source, label: text.source[source] })),
  ]
  const emptyBox =
    'rounded-[8px] border border-dashed border-border px-4 py-6 text-center text-[12px] text-text-secondary'

  return (
    <section id="scene-apps" className="space-y-3">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-[13px] font-semibold text-text-primary">{text.title}</h3>
          <p className="mt-1 text-[12px] leading-relaxed text-text-tertiary">
            {tab === 'apps' ? text.hint : text.websitesHint}
          </p>
        </div>
        <button
          type="button"
          onClick={onReload}
          disabled={loading}
          className="flex flex-none items-center gap-1.5 rounded-[8px] border border-border bg-transparent px-3 py-1.5 text-[12px] text-text-secondary hover:border-border-focus hover:text-text-primary disabled:opacity-45"
        >
          <RefreshCw size={13} className={loading ? 'animate-spin' : ''} />
          {text.rescan}
        </button>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="w-[220px]">
          <SegmentedControl
            value={tab}
            onChange={(value) => switchTab(value as Tab)}
            options={[
              { value: 'apps', label: text.tabApps },
              { value: 'websites', label: text.tabWebsites },
            ]}
          />
        </div>
        {tab === 'apps' && (
          <label
            className="flex cursor-pointer items-center gap-2 text-[12px] text-text-secondary"
            title={text.hideOfficialHint}
          >
            <Switch
              size="sm"
              checked={hideOfficial}
              aria-label={text.hideOfficial}
              onChange={(hide) => {
                clearSelection()
                onHideOfficialChange(hide)
              }}
            />
            {text.hideOfficial}
          </label>
        )}
      </div>

      <div className="grid grid-cols-1 gap-2 min-[720px]:grid-cols-[minmax(0,1fr)_150px_150px_130px]">
        <label className="relative block min-w-0">
          <Search
            size={14}
            className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-text-tertiary"
          />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={text.search}
            aria-label={text.search}
            className="w-full rounded-[10px] border border-border bg-bg-elevated py-2 pl-8 pr-3 text-[13px] text-text-primary outline-none focus:border-border-focus"
          />
        </label>
        <Select
          aria-label={text.allFamilies}
          value={familyFilter}
          options={familyOptions}
          onChange={(value) => onFamilyFilterChange(value as ContextFamily | '')}
        />
        <Select
          aria-label={text.allScenes}
          value={sceneFilter}
          options={sceneOptions}
          onChange={setSceneFilter}
        />
        <Select
          aria-label={text.allSources}
          value={sourceFilter}
          options={sourceOptions}
          onChange={(value) => setSourceFilter(value as AppRuleSource | '')}
        />
      </div>

      {selected.size > 0 && (
        <div className="sticky top-0 z-10 flex flex-wrap items-center gap-2 rounded-[10px] border border-accent/40 bg-accent-light px-3 py-2">
          <span className="flex-none whitespace-nowrap text-[12px] font-medium text-text-primary">
            {text.selected(selected.size)}
          </span>
          <div className="w-[150px]">
            <Select
              size="sm"
              aria-label={text.setFamily}
              value={pendingFamily}
              disabled={busy}
              options={[
                { value: '', label: text.keepFamily },
                ...SCENE_FAMILIES.map((family) => ({
                  value: family,
                  label: copy.families[family],
                })),
              ]}
              onChange={(value) => setPendingFamily(value as ContextFamily | '')}
            />
          </div>
          <div className="w-[150px]">
            <Select
              size="sm"
              aria-label={text.setScene}
              value={pendingScene}
              disabled={busy}
              options={[
                { value: '', label: text.keepScene },
                { value: FOLLOW, label: text.followFamily },
                ...config.custom_scenes.map((scene) => ({ value: scene.id, label: scene.name })),
                { value: NO_SCENE, label: text.sceneNone },
              ]}
              onChange={setPendingScene}
            />
          </div>
          <button
            type="button"
            disabled={busy || (!pendingFamily && !pendingScene)}
            onClick={() =>
              void apply({
                ...(pendingFamily ? { family: pendingFamily } : {}),
                ...(pendingScene ? { sceneId: pendingScene === FOLLOW ? '' : pendingScene } : {}),
              })
            }
            className="rounded-[8px] border-none bg-accent px-3 py-1.5 text-[12px] text-white hover:bg-accent-hover disabled:opacity-40"
          >
            {text.applyChanges}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void apply({ reset: true })}
            className="rounded-[8px] border border-border bg-bg-primary px-2.5 py-1.5 text-[12px] text-text-secondary hover:text-text-primary disabled:opacity-45"
          >
            {text.reset}
          </button>
          <button
            type="button"
            onClick={clearSelection}
            className="ml-auto border-none bg-transparent text-[12px] text-text-tertiary hover:text-text-primary"
          >
            {text.clear}
          </button>
        </div>
      )}

      {message && (
        <p className={`text-[12px] ${message.ok ? 'text-green-500' : 'text-red-500'}`}>
          {message.text}
        </p>
      )}

      {error ? (
        <p className={emptyBox}>{text.scanFailed}</p>
      ) : !targets ? (
        <p className={emptyBox}>{text.scanning}</p>
      ) : (
        <div className="overflow-hidden rounded-[10px] border border-border">
          <label className="flex items-center gap-2.5 border-b border-border bg-bg-secondary/60 px-3 py-2 text-[12px] text-text-secondary">
            <input
              type="checkbox"
              checked={allSelected}
              disabled={selectableRows.length === 0}
              onChange={() =>
                setSelected((current) => {
                  const next = new Set(current)
                  selectableRows.forEach((row) =>
                    allSelected ? next.delete(row.key) : next.add(row.key),
                  )
                  return next
                })
              }
            />
            <span className="flex-1">{text.selectAll(selectableRows.length)}</span>
            {tab === 'apps' && (
              <span className="text-text-tertiary">{text.count(apps.length)}</span>
            )}
          </label>
          {rows.length === 0 ? (
            <p className="px-4 py-6 text-center text-[12px] text-text-tertiary">{text.empty}</p>
          ) : (
            <ul className="max-h-[420px] divide-y divide-border overflow-y-auto">
              {rows.map(({ key, target, selectable }) => {
                const source = appRuleSource(target)
                const scene = effectiveAppScene(config, target)
                const isApp = !('hosts' in target)
                const subtitle = isApp
                  ? `${target.id}${target.installed ? '' : ` · ${text.notInstalled}`}`
                  : target.hosts.join('、')
                return (
                  <li key={key}>
                    <label
                      className={`flex min-w-0 items-center gap-2.5 px-3 py-2 ${
                        selectable ? 'cursor-pointer hover:bg-bg-secondary/50' : ''
                      }`}
                    >
                      {selectable ? (
                        <input
                          type="checkbox"
                          aria-label={target.name}
                          checked={selected.has(key)}
                          onChange={() => toggle(key)}
                        />
                      ) : (
                        <span className="w-4 flex-none" />
                      )}
                      {isApp ? (
                        <AppIcon app={target} icon={icons[target.id]} />
                      ) : (
                        <span className="grid h-6 w-6 flex-none place-items-center rounded-[6px] bg-bg-secondary">
                          <AppLogo iconKey="" family={effectiveAppFamily(target)} />
                        </span>
                      )}
                      <span className="min-w-0 flex-1">
                        <span
                          className={`block truncate text-[13px] ${
                            isApp && !target.installed ? 'text-text-secondary' : 'text-text-primary'
                          }`}
                        >
                          {target.name}
                        </span>
                        <span className="block truncate text-[11px] text-text-tertiary">
                          {subtitle}
                        </span>
                      </span>
                      <span className="hidden w-[110px] flex-none truncate text-[12px] text-text-secondary min-[640px]:block">
                        {copy.families[effectiveAppFamily(target)]}
                      </span>
                      <span
                        className={`w-[96px] flex-none truncate rounded-full px-2 py-0.5 text-center text-[11px] ${
                          scene ? 'bg-accent/10 text-accent' : 'bg-bg-secondary text-text-tertiary'
                        }`}
                        title={scene?.name ?? text.sceneNone}
                      >
                        {scene?.name ?? text.sceneNone}
                      </span>
                      <span
                        className={`w-[64px] flex-none text-right text-[11px] ${
                          source === 'custom' ? 'text-accent' : 'text-text-tertiary'
                        }`}
                      >
                        {text.source[source]}
                      </span>
                    </label>
                  </li>
                )
              })}
            </ul>
          )}
        </div>
      )}
    </section>
  )
}
