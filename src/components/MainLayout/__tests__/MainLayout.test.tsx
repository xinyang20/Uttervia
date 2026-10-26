import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { MainLayout } from '../index'

vi.mock('../RequiredPermissions', () => ({ RequiredPermissions: () => null }))
vi.mock('../AccessibilityBanner', () => ({ AccessibilityBanner: () => null }))
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string) =>
      ({
        'app.tagline': 'Voice writing',
        'nav.home': 'Home',
        'nav.history': 'History',
        'nav.personalization': 'Personal style',
        'nav.settings': 'Settings',
        'nav.mainNavigation': 'Main navigation',
      })[key] ?? key,
  }),
}))

afterEach(() => {
  cleanup()
  window.location.hash = ''
})

describe('Speakmore navigation', () => {
  it('provides the writing workflow without upstream account or subscription entry points', () => {
    render(
      <MainLayout>
        <div>content</div>
      </MainLayout>,
    )
    expect(screen.getByText('Speakmore')).toBeInTheDocument()
    expect(screen.getByText('Speakmore · 0.0.1')).toBeInTheDocument()
    expect(screen.getAllByRole('button')).toHaveLength(4)
    expect(screen.queryByRole('button', { name: /Account|Upgrade|Ask/ })).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Personal style' }))
    expect(window.location.hash).toBe('#/personalization')
  })
})
