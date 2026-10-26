import React from 'react'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useAppStore, type HistoryEntry } from '../../../stores/appStore'
import { addCorrectionRule, clearHistory, getCorrectionRules } from '../../../lib/tauri'
import { History } from '../index'
import { teachPersonalization } from '../../../lib/personalization'

vi.mock('framer-motion', () => ({
  AnimatePresence: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  motion: new Proxy(
    {},
    {
      get:
        (_target, tag: string) =>
        ({ children, ...props }: React.HTMLAttributes<HTMLElement>) =>
          React.createElement(tag, props, children),
    },
  ),
}))

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'zh-CN' } }),
}))

vi.mock('../../../lib/personalization', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../lib/personalization')>()),
  teachPersonalization: vi.fn(),
}))

vi.mock('../../../lib/tauri', () => ({
  addCorrectionRule: vi.fn().mockResolvedValue(undefined),
  clearHistory: vi.fn().mockResolvedValue(undefined),
  getCorrectionRules: vi.fn().mockResolvedValue([]),
}))

const entry: HistoryEntry = {
  id: 1,
  created_at: new Date().toISOString(),
  context_profile_id: 'chat.slack',
  context_label: 'Slack',
  context_icon_key: 'slack',
  context_family: 'work_chat',
  browser_access_status: 'not_applicable',
  provider_kind: 'local',
  raw_text: 'open type less',
  polished_text: 'OpenTypeless',
  language: 'en',
  duration_ms: 1000,
  active_scene_id: null,
  active_scene_source: null,
  active_scene_name: null,
  active_scene_prompt_chars: null,
  active_scene_prompt_truncated: false,
  output_status: null,
  output_error: null,
}

describe('History correction creation', () => {
  beforeEach(() => {
    useAppStore.setState({ history: [entry], correctionRules: [] })
    vi.clearAllMocks()
    vi.mocked(addCorrectionRule).mockResolvedValue(undefined)
    vi.mocked(getCorrectionRules).mockResolvedValue([
      { id: 2, pattern: 'open type less', replacement: 'OpenTypeless', enabled: true },
    ])
  })

  afterEach(() => {
    cleanup()
    useAppStore.setState(useAppStore.getInitialState())
  })

  it('shows statistics only when opened and supports drilling into a period', () => {
    useAppStore.setState({
      history: [
        {
          ...entry,
          created_at: '2026-10-26T09:00:00',
          metrics: {
            version: 1,
            characters: 120,
            total_ms: 30000,
            preparation_ms: 1000,
            recording_ms: 27000,
            after_stop_ms: 2000,
            recognition_finalize_ms: 500,
            polish_ms: 1000,
          },
        },
      ],
    })
    render(<History />)
    expect(screen.queryByText('平均速度')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '输入统计' }))
    fireEvent.change(screen.getByLabelText('统计日期'), { target: { value: '2026-10-26' } })
    expect(screen.getByText('240.0 字符/分钟')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /2026-10-26 09:00/ }))
    expect(screen.getByRole('button', { name: '查看整个区间' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '自定义' }))
    fireEvent.change(screen.getByLabelText('开始时间'), { target: { value: '2027-01-01T00:00' } })
    fireEvent.change(screen.getByLabelText('结束时间'), { target: { value: '2026-01-01T00:00' } })
    expect(screen.getByRole('alert')).toHaveTextContent('请选择有效的起止时间')
  })

  it('only learns the user-confirmed wording without creating a replacement rule', async () => {
    vi.mocked(teachPersonalization).mockResolvedValue({
      enabled: false,
      style_instructions: '',
      samples: [],
    })
    render(<History />)
    expect(teachPersonalization).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: '修改并学习' }))
    const save = screen.getByRole('button', { name: '保存并学习' })
    expect(save).toBeDisabled()
    fireEvent.change(screen.getByRole('textbox', { name: '我更喜欢的表达' }), {
      target: { value: '请使用 Speakmore 输入中英文' },
    })
    fireEvent.click(save)
    await waitFor(() =>
      expect(teachPersonalization).toHaveBeenCalledWith(
        'OpenTypeless',
        '请使用 Speakmore 输入中英文',
        'work_chat',
      ),
    )
    expect(addCorrectionRule).not.toHaveBeenCalled()
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: '修改并学习' })).not.toBeInTheDocument(),
    )
  })

  it('keeps a failed correction editable so it can be retried', async () => {
    vi.mocked(teachPersonalization).mockRejectedValue(new Error('save failed'))
    render(<History />)
    fireEvent.click(screen.getByRole('button', { name: '修改并学习' }))
    fireEvent.change(screen.getByRole('textbox', { name: '我更喜欢的表达' }), {
      target: { value: 'Speakmore' },
    })
    fireEvent.click(screen.getByRole('button', { name: '保存并学习' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('保存失败')
    expect(screen.getByRole('textbox', { name: '我更喜欢的表达' })).toHaveValue('Speakmore')
  })

  it('does not infer a correction until the user explicitly opens and saves it', async () => {
    render(<History />)
    expect(addCorrectionRule).not.toHaveBeenCalled()

    const menuButton = screen.getByRole('button', { name: 'history.moreActions' })
    fireEvent.click(menuButton)
    fireEvent.click(screen.getByRole('menuitem', { name: 'history.createCorrection' }))

    const dialog = screen.getByRole('dialog', { name: 'history.createCorrection' })
    expect(dialog).toBeInTheDocument()
    expect(screen.getByLabelText('dictionary.wrongPhrase')).toHaveValue('open type less')
    expect(screen.getByLabelText('dictionary.correctPhrase')).toHaveValue('OpenTypeless')
    expect(addCorrectionRule).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: 'history.saveCorrection' }))
    await waitFor(() => {
      expect(addCorrectionRule).toHaveBeenCalledWith('open type less', 'OpenTypeless')
      expect(getCorrectionRules).toHaveBeenCalled()
      expect(useAppStore.getState().correctionRules).toHaveLength(1)
    })
  })

  it('leaves fields empty instead of truncating an overlong history source', () => {
    useAppStore.setState({
      history: [{ ...entry, raw_text: 'x'.repeat(121), polished_text: 'y'.repeat(121) }],
    })
    render(<History />)

    fireEvent.click(screen.getByRole('button', { name: 'history.moreActions' }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'history.createCorrection' }))

    expect(screen.getByLabelText('dictionary.wrongPhrase')).toHaveValue('')
    expect(screen.getByLabelText('dictionary.correctPhrase')).toHaveValue('')
    expect(screen.getByLabelText('dictionary.wrongPhrase')).toHaveFocus()
  })

  it('closes the row menu on Escape and restores its trigger focus', async () => {
    render(<History />)
    const menuButton = screen.getByRole('button', { name: 'history.moreActions' })

    fireEvent.click(menuButton)
    expect(screen.getByRole('menu')).toBeInTheDocument()
    fireEvent.keyDown(window, { key: 'Escape' })

    expect(screen.queryByRole('menu')).toBeNull()
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'history.moreActions' })).toHaveFocus(),
    )
  })

  it('clears history through an in-app confirmation instead of window.confirm', async () => {
    const confirmSpy = vi.spyOn(window, 'confirm')
    render(<History />)

    fireEvent.click(screen.getByRole('button', { name: 'history.clearAll' }))
    expect(confirmSpy).not.toHaveBeenCalled()
    expect(screen.getByText('history.clearConfirm')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'history.confirmClear' }))

    await waitFor(() => {
      expect(clearHistory).toHaveBeenCalled()
      expect(useAppStore.getState().history).toEqual([])
    })
    confirmSpy.mockRestore()
  })
})
