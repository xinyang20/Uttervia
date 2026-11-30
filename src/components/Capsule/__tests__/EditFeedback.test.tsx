import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { invoke } from '@tauri-apps/api/core'
import { useAppStore, type EditNotice } from '../../../stores/appStore'
import { EditFeedback } from '../EditFeedback'

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }))
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))
const notice: EditNotice = { id: 'first', word: '王立', remembered: false }
afterEach(() => {
  cleanup()
  useAppStore.setState({ editNotice: null })
  vi.resetAllMocks()
})

it('saves the displayed correction only when the user asks', async () => {
  useAppStore.setState({ editNotice: notice })
  render(<EditFeedback notice={notice} />)
  expect(invoke).not.toHaveBeenCalled()
  vi.mocked(invoke).mockResolvedValue({ ...notice, remembered: true })
  fireEvent.click(screen.getByText('capsule.rememberWord'))
  await waitFor(() => expect(useAppStore.getState().editNotice?.remembered).toBe(true))
  expect(invoke).toHaveBeenCalledWith('edit_action', { id: 'first', action: 'remember' })
})

it('keeps a newer edit when an earlier undo completes', async () => {
  let finish!: (value: null) => void
  vi.mocked(invoke).mockReturnValue(
    new Promise((resolve) => {
      finish = resolve
    }),
  )
  useAppStore.setState({ editNotice: notice })
  render(<EditFeedback notice={notice} />)
  fireEvent.click(screen.getByText('capsule.undoEdit'))
  useAppStore.setState({ editNotice: { ...notice, id: 'second' } })
  await act(async () => finish(null))
  expect(useAppStore.getState().editNotice?.id).toBe('second')
})
