import {
  BookOpen,
  ChartNoAxesColumn,
  CircleArrowDown,
  History,
  Home,
  LayoutGrid,
  Settings,
  Sparkles,
} from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { APP_VERSION } from '../../lib/constants'
import { useRoute, type Route } from '../../lib/router'
import { useGlassStyle } from '../../hooks/glassAppearance'
import { hasUpdate, useUpdateStore } from '../../stores/updateStore'
import { RequiredPermissions } from './RequiredPermissions'
import { AccessibilityBanner } from './AccessibilityBanner'

const navItems: { id: Route; labelKey: string; icon: typeof Home }[] = [
  { id: 'home', labelKey: 'nav.home', icon: Home },
  { id: 'history', labelKey: 'nav.history', icon: History },
  { id: 'statistics', labelKey: 'nav.statistics', icon: ChartNoAxesColumn },
  { id: 'dictionary', labelKey: 'nav.dictionary', icon: BookOpen },
  { id: 'scenes', labelKey: 'nav.scenes', icon: LayoutGrid },
  { id: 'personalization', labelKey: 'nav.personalization', icon: Sparkles },
  { id: 'settings', labelKey: 'nav.settings', icon: Settings },
]

export function MainLayout({ children }: { children: React.ReactNode }) {
  const { route, navigate } = useRoute()
  const { t } = useTranslation()
  const glassStyle = useGlassStyle()
  const update = useUpdateStore((s) => s.state)
  const openUpdate = useUpdateStore((s) => s.openDetails)

  return (
    <div
      style={glassStyle}
      className="uttervia-app w-full h-full flex bg-bg-primary text-text-primary"
    >
      <aside className="w-[192px] flex flex-col border-r border-border jelly-surface-flat shrink-0">
        <div className="px-5 pt-5 pb-4" data-tauri-drag-region>
          <h1 className="text-[15px] font-semibold tracking-tight">Uttervia</h1>
          <p className="text-[11px] text-text-tertiary mt-0.5">{t('app.tagline')}</p>
        </div>
        <nav className="flex-1 px-3 space-y-1" aria-label={t('nav.mainNavigation')}>
          {navItems.map(({ id, labelKey, icon: Icon }) => (
            <button
              key={id}
              onClick={() => navigate(id)}
              aria-label={t(labelKey)}
              aria-current={route === id ? 'page' : undefined}
              className={`flex items-center gap-2.5 w-full px-3 py-2.5 text-[13px] rounded-[8px] border-none cursor-pointer text-left ${route === id ? 'jelly-nav-active text-text-primary font-medium' : 'bg-transparent text-text-secondary hover:bg-bg-secondary'}`}
            >
              <Icon size={16} />
              {t(labelKey)}
            </button>
          ))}
        </nav>
        {hasUpdate(update) && (
          <button
            type="button"
            onClick={openUpdate}
            className="mx-3 flex items-center gap-2.5 rounded-[8px] border-none bg-accent/10 px-3 py-2.5 text-left text-[13px] font-medium text-accent cursor-pointer hover:bg-accent/15"
          >
            <CircleArrowDown size={16} />
            {t('updates.entry', { version: update.version })}
          </button>
        )}
        <p className="px-5 py-4 text-[11px] text-text-tertiary">Uttervia · {APP_VERSION}</p>
      </aside>
      <main className="flex-1 min-w-0 flex flex-col">
        <RequiredPermissions />
        <AccessibilityBanner browserOnly />
        <div className="flex-1 overflow-y-auto">{children}</div>
      </main>
    </div>
  )
}
