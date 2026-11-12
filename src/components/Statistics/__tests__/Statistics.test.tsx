import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useAppStore, type HistoryEntry } from '../../../stores/appStore'
import { Statistics } from '../index'
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: () => '输入统计', i18n: { language: 'zh-CN' } }),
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

describe('statistics page', () => {
  afterEach(() => {
    cleanup()
    vi.useRealTimers()
    useAppStore.setState(useAppStore.getInitialState())
  })
  it('opens a 5000-entry day with 50 visible records and keeps the full totals', () => {
    const now = new Date()
    const entries = Array.from({ length: 5000 }, (_, i) => ({
      ...entry,
      id: i + 1,
      created_at: now.toISOString(),
      metrics: {
        version: 1,
        characters: 10,
        total_ms: 1000,
        preparation_ms: 0,
        recording_ms: 1000,
        after_stop_ms: 0,
        recognition_finalize_ms: 0,
        polish_ms: null,
      },
    }))
    useAppStore.setState({ history: entries })
    render(<Statistics />)
    expect(screen.getAllByRole('article')).toHaveLength(50)
    expect(screen.getByText(/对应记录.*5000/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '显示更多记录' }))
    expect(screen.getAllByRole('article')).toHaveLength(100)
  })
  it('selects whole weeks across New Year and whole months in a leap year', () => {
    vi.setSystemTime(new Date('2027-01-12T10:00:00'))
    const dates = [
      '2026-12-27T23:59',
      '2026-12-28T00:00',
      '2027-01-03T23:59',
      '2027-01-04T00:00',
      '2028-02-29T23:59',
      '2028-03-01T00:00',
    ]
    const records = dates.map((date, i) => ({
      ...entry,
      id: i + 1,
      created_at: date,
      polished_text: date,
      metrics: {
        version: 1,
        characters: 10,
        total_ms: 1000,
        preparation_ms: 0,
        recording_ms: 1000,
        after_stop_ms: 0,
        recognition_finalize_ms: null,
        polish_ms: null,
      },
    }))
    useAppStore.setState({ history: records })
    render(<Statistics />)
    fireEvent.click(screen.getByRole('button', { name: '周' }))
    fireEvent.click(screen.getByRole('button', { name: /^统计周 / }))
    expect(screen.queryByRole('button', { name: '2027-01-01' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '2026-12-28 — 2027-01-03' }))
    expect(
      screen.getByRole('button', { name: '统计周 2026-12-28 — 2027-01-03' }),
    ).toBeInTheDocument()
    for (const date of dates.slice(1, 3)) expect(screen.getByText(date)).toBeInTheDocument()
    for (const date of [dates[0], dates[3]]) expect(screen.queryByText(date)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '月' }))
    fireEvent.click(screen.getByRole('button', { name: /^统计月份 / }))
    fireEvent.click(screen.getByRole('button', { name: '下一年' }))
    fireEvent.click(screen.getByRole('button', { name: '下一年' }))
    expect(screen.queryByRole('button', { name: '2028-02-01' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '2028年2月' }))
    expect(screen.getByRole('button', { name: '统计月份 2028年2月' })).toBeInTheDocument()
    expect(screen.getByText(dates[4])).toBeInTheDocument()
    expect(screen.queryByText(dates[5])).toBeNull()
  })
  it('filters records by day and by a single cross-month range with minute precision', () => {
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
    vi.setSystemTime(new Date('2026-10-30T10:00:00'))
    render(<Statistics />)
    fireEvent.click(screen.getByRole('button', { name: /^统计日期/ }))
    fireEvent.click(screen.getByRole('button', { name: '2026-10-26' }))
    expect(screen.getByText('240.0 字符/分钟')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /2026-10-26 09:00/ }))
    expect(screen.getByRole('button', { name: '查看整个区间' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '自定义' }))
    fireEvent.click(screen.getByRole('button', { name: /^自定义日期范围/ }))
    fireEvent.click(screen.getByRole('button', { name: '2026-10-26' }))
    expect(screen.getByRole('button', { name: '应用范围' })).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: '下个月' }))
    fireEvent.click(screen.getByRole('button', { name: '2026-11-01' }))
    fireEvent.click(screen.getByRole('button', { name: '应用范围' }))
    expect(screen.getByText('240.0 字符/分钟')).toBeInTheDocument()
    const range = screen.getByRole('button', {
      name: /自定义日期范围 2026-10-26 00:00 — 2026-11-01 10:00/,
    })
    fireEvent.click(range)
    fireEvent.change(screen.getByLabelText('开始时间'), { target: { value: '09:01' } })
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })
    expect(screen.getByText('240.0 字符/分钟')).toBeInTheDocument()
    fireEvent.click(range)
    fireEvent.change(screen.getByLabelText('开始时间'), { target: { value: '09:01' } })
    fireEvent.click(screen.getByRole('button', { name: '应用范围' }))
    expect(screen.queryByText('240.0 字符/分钟')).not.toBeInTheDocument()
  })
})
