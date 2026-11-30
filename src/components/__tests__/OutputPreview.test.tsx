import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { takeOutputPreview } from '../../lib/tauri'
import { OutputPreview } from '../OutputPreview'

const mocks = vi.hoisted(() => ({ hide: vi.fn().mockResolvedValue(undefined), off: vi.fn() }))
vi.mock('@tauri-apps/api/window', () => ({ getCurrentWindow: () => ({ hide: mocks.hide }) }))
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(async () => mocks.off) }))
vi.mock('../../lib/tauri', () => ({ takeOutputPreview: vi.fn() }))
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

it('shows a recoverable result with copy and close actions', async () => {
  vi.mocked(takeOutputPreview).mockResolvedValue({ kind: 'text', text: '麻烦王立下午回信。' })
  render(<OutputPreview />)
  expect(await screen.findByRole('status')).toHaveTextContent('麻烦王立下午回信。')
  expect(screen.getAllByRole('button')).toHaveLength(2)
  const writeText = vi.fn().mockResolvedValue(undefined)
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
  fireEvent.click(screen.getByRole('button', { name: 'preview.copy' }))
  await waitFor(() => expect(writeText).toHaveBeenCalledWith('麻烦王立下午回信。'))
  fireEvent.keyDown(window, { key: 'Escape' })
  expect(mocks.hide).toHaveBeenCalledTimes(1)
})
it('shows an edit error without offering to copy or start a recording', async () => {
  vi.mocked(takeOutputPreview).mockResolvedValue({ kind: 'error', text: '请说明要改哪一处' })
  render(<OutputPreview />)
  expect(await screen.findByRole('alert')).toHaveTextContent('请说明要改哪一处')
  expect(screen.getAllByRole('button')).toHaveLength(1)
})
