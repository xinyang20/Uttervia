import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { isMacPlatform, useAppStore, type CopyOnlyApp } from '../../stores/appStore'
import { listOutputApplications } from '../../lib/appOutputPolicy'

export function CopyOnlyApps() {
  const { i18n } = useTranslation()
  const text = (cn: string, en: string) => (i18n.language.startsWith('zh') ? cn : en)
  const rules = useAppStore((s) => s.config.copy_only_apps) ?? []
  const updateConfig = useAppStore((s) => s.updateConfig)
  const [apps, setApps] = useState<CopyOnlyApp[] | null>(null)
  const [open, setOpen] = useState(false)
  const [loading, setLoading] = useState(false)
  const [query, setQuery] = useState('')
  const [error, setError] = useState(false)
  const shortcut = isMacPlatform() ? 'Command+V' : 'Ctrl+V'
  const toggle = (app: CopyOnlyApp) => {
    const exists = rules.some((rule) => rule.id.toLowerCase() === app.id.toLowerCase())
    updateConfig({
      copy_only_apps: exists
        ? rules.filter((rule) => rule.id.toLowerCase() !== app.id.toLowerCase())
        : [...rules, app],
    })
  }
  const choose = async () => {
    setOpen(!open)
    if (apps || open) return
    setLoading(true)
    setError(false)
    try {
      setApps(await listOutputApplications())
    } catch {
      setError(true)
    } finally {
      setLoading(false)
    }
  }
  return (
    <section
      className="space-y-3"
      aria-label={text('指定应用仅复制', 'Copy only in selected apps')}
    >
      <div className="text-[13px] font-medium">
        {text('指定应用仅复制', 'Copy only in selected apps')}
      </div>
      <p className="text-[12px] leading-relaxed text-text-secondary">
        {text(
          `在以下应用中，语音结果只写入剪贴板，不自动输入、粘贴或读取选中文字。请手动按 ${shortcut} 粘贴，再自行发送。`,
          `In these apps, voice results are copied to the clipboard without automatic typing, pasting, or selected-text capture. Press ${shortcut} to paste, then send manually.`,
        )}
      </p>
      {rules.length > 0 ? (
        <ul className="space-y-2">
          {rules.map((app) => (
            <li
              key={app.id}
              className="flex items-center justify-between gap-3 rounded-[8px] border border-border px-3 py-2"
            >
              <span className="min-w-0 truncate text-[13px]" title={app.id}>
                {app.name}
              </span>
              <button
                type="button"
                onClick={() => toggle(app)}
                className="shrink-0 text-[12px] text-text-secondary"
                aria-label={text(`关闭 ${app.name} 仅复制`, `Disable copy only for ${app.name}`)}
              >
                {text('关闭', 'Disable')}
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-[12px] text-text-tertiary">
          {text('尚未选择应用。', 'No apps selected.')}
        </p>
      )}
      {isMacPlatform() && (
        <button
          type="button"
          aria-expanded={open}
          onClick={() => void choose()}
          className="rounded-[8px] border border-border bg-bg-secondary px-3 py-2 text-[13px]"
        >
          {text('选择应用', 'Choose apps')}
        </button>
      )}
      {open && (
        <div className="space-y-2 rounded-[10px] border border-border p-3">
          <input
            aria-label={text('搜索应用', 'Search apps')}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={text('搜索应用名称', 'Search app names')}
            className="w-full rounded-[8px] border border-border bg-bg-elevated px-3 py-2 text-[13px]"
          />
          {loading && (
            <p className="text-[12px] text-text-secondary">
              {text('正在读取已安装应用…', 'Reading installed apps…')}
            </p>
          )}
          {error && (
            <p role="alert" className="text-[12px] text-error">
              {text(
                '无法读取应用列表，请关闭后重试。',
                'Could not read apps. Close and try again.',
              )}
            </p>
          )}
          <div className="max-h-52 overflow-y-auto space-y-1">
            {apps
              ?.filter((app) =>
                `${app.name} ${app.id}`.toLowerCase().includes(query.trim().toLowerCase()),
              )
              .map((app) => (
                <label
                  key={app.id}
                  className="flex cursor-pointer items-center gap-2 rounded-[6px] px-2 py-2 text-[13px] hover:bg-bg-secondary"
                >
                  <input
                    type="checkbox"
                    checked={rules.some((rule) => rule.id.toLowerCase() === app.id.toLowerCase())}
                    onChange={() => toggle(app)}
                  />
                  <span className="min-w-0 truncate" title={app.id}>
                    {app.name}
                  </span>
                </label>
              ))}
            {apps?.length === 0 && (
              <p className="text-[12px] text-text-secondary">
                {text('没有找到已安装应用。', 'No installed apps found.')}
              </p>
            )}
          </div>
        </div>
      )}
      <p className="text-[11px] leading-relaxed text-text-tertiary">
        {text(
          '选择后请保存设置。若暂时无法识别目标应用，将仅复制。此设置用于减少自动操作，不代表第三方应用的账号安全保证。',
          'Save settings after choosing apps. If the target cannot be identified, results are copied only. This reduces automation and does not guarantee account safety in third-party apps.',
        )}
      </p>
    </section>
  )
}
