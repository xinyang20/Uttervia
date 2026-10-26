import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useAppStore } from '../../../stores/appStore'
import { listOutputApplications } from '../../../lib/appOutputPolicy'
import { CopyOnlyApps } from '../CopyOnlyApps'

vi.mock('../../../lib/appOutputPolicy', () => ({ listOutputApplications: vi.fn() }))
vi.mock('react-i18next', () => ({ useTranslation: () => ({ i18n: { language: 'zh' } }) }))

beforeEach(() => {
  Object.defineProperty(navigator, 'platform', { value: 'MacIntel', configurable: true })
  useAppStore.setState(useAppStore.getInitialState(), true)
  vi.mocked(listOutputApplications).mockResolvedValue([
    { id: 'com.tencent.xinWeChat', name: 'WeChat' },
    { id: 'com.apple.TextEdit', name: 'TextEdit' },
  ])
})
afterEach(cleanup)

describe('copy-only app preferences', () => {
  it('lets users choose an app without changing the global insertion strategy', async () => {
    render(<CopyOnlyApps />)
    const original = useAppStore.getState().config.insertion_strategy
    fireEvent.click(screen.getByRole('button', { name: '选择应用' }))
    fireEvent.click(await screen.findByRole('checkbox', { name: 'WeChat' }))
    expect(useAppStore.getState().config.copy_only_apps).toEqual([
      { id: 'com.tencent.xinWeChat', name: 'WeChat' },
    ])
    expect(useAppStore.getState().config.insertion_strategy).toBe(original)
    expect(screen.getByText(/Command\+V/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '关闭 WeChat 仅复制' }))
    expect(useAppStore.getState().config.copy_only_apps).toEqual([])
  })

  it('keeps the existing rule when application discovery fails', async () => {
    useAppStore
      .getState()
      .updateConfig({ copy_only_apps: [{ id: 'com.tencent.xinwechat', name: '微信' }] })
    vi.mocked(listOutputApplications).mockRejectedValue(new Error('unavailable'))
    render(<CopyOnlyApps />)
    fireEvent.click(screen.getByRole('button', { name: '选择应用' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('无法读取应用列表')
    expect(useAppStore.getState().config.copy_only_apps).toHaveLength(1)
  })
})
