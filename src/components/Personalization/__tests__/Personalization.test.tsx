import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PersonalizationPage } from '../index'
import {
  clearPersonalizationSamples,
  deletePersonalizationSample,
  getPersonalization,
  savePersonalizationSettings,
  type PersonalizationState,
} from '../../../lib/personalization'

vi.mock('react-i18next', () => ({ useTranslation: () => ({ i18n: { language: 'zh-CN' } }) }))
vi.mock('../../../lib/personalization', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../lib/personalization')>()),
  getPersonalization: vi.fn(),
  savePersonalizationSettings: vi.fn(),
  deletePersonalizationSample: vi.fn(),
  clearPersonalizationSamples: vi.fn(),
}))

const initial: PersonalizationState = {
  enabled: false,
  style_instructions: '',
  samples: [
    {
      id: 1,
      original_text: '我想就是明天开会',
      corrected_text: '明天开会',
      context_family: 'work_chat',
      created_at: '2026-10-26T01:00:00',
    },
  ],
}

describe('PersonalizationPage', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(getPersonalization).mockResolvedValue(initial)
    vi.mocked(deletePersonalizationSample).mockResolvedValue(undefined)
    vi.mocked(clearPersonalizationSamples).mockResolvedValue(undefined)
  })
  afterEach(cleanup)

  it('saves preferences and the opt-in together only after explicit confirmation', async () => {
    vi.mocked(savePersonalizationSettings).mockResolvedValue({
      ...initial,
      enabled: true,
      style_instructions: '保留英文术语',
    })
    render(<PersonalizationPage />)
    const toggle = await screen.findByRole('checkbox')
    expect(toggle).not.toBeChecked()
    fireEvent.click(toggle)
    fireEvent.change(screen.getByRole('textbox', { name: '表达偏好' }), {
      target: { value: '保留英文术语' },
    })
    expect(savePersonalizationSettings).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: '保存设置' }))
    await waitFor(() =>
      expect(savePersonalizationSettings).toHaveBeenCalledWith(true, '保留英文术语'),
    )
    expect(
      screen.getByText(/云端润色或改写时.*最多两条相关样例.*发送至所选服务商/),
    ).toBeInTheDocument()
  })

  it('deletes an individual example without discarding unsaved preferences', async () => {
    render(<PersonalizationPage />)
    await screen.findByRole('checkbox')
    fireEvent.change(screen.getByRole('textbox', { name: '表达偏好' }), {
      target: { value: '用短句' },
    })
    fireEvent.click(screen.getByRole('button', { name: '删除样例' }))
    await waitFor(() => expect(deletePersonalizationSample).toHaveBeenCalledWith(1))
    await waitFor(() => expect(screen.queryByText('明天开会')).not.toBeInTheDocument())
    expect(screen.getByRole('textbox', { name: '表达偏好' })).toHaveValue('用短句')
  })

  it('requires confirmation to clear all examples', async () => {
    render(<PersonalizationPage />)
    await screen.findByRole('checkbox')
    fireEvent.click(screen.getByRole('button', { name: '清空样例' }))
    expect(clearPersonalizationSamples).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: '确认清空' }))
    await waitFor(() => expect(clearPersonalizationSamples).toHaveBeenCalledOnce())
    expect(savePersonalizationSettings).not.toHaveBeenCalled()
  })

  it('shows a retry action when loading fails', async () => {
    vi.mocked(getPersonalization)
      .mockRejectedValueOnce(new Error('read failed'))
      .mockResolvedValue(initial)
    render(<PersonalizationPage />)
    expect(await screen.findByRole('alert')).toHaveTextContent('无法读取个人风格')
    fireEvent.click(screen.getByRole('button', { name: '重试' }))
    expect(await screen.findByRole('checkbox')).toBeInTheDocument()
  })
})
