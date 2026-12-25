import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { invoke } from '@tauri-apps/api/core'
import { WritingRuntimeNotice } from '../WritingRuntimeNotice'

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }))
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))
afterEach(() => {
  cleanup()
  vi.mocked(invoke).mockReset()
})

it('reads preparation and model download progress without starting either download', async () => {
  vi.mocked(invoke)
    .mockResolvedValueOnce({ state: 'preparing' })
    .mockResolvedValueOnce([
      {
        state: 'downloading',
        writing: true,
        downloaded: 180,
        total: 240,
      },
    ])
  render(<WritingRuntimeNotice />)
  expect(await screen.findByRole('progressbar')).toHaveAttribute('value', '75')
  expect(invoke).not.toHaveBeenCalledWith('prepare_writing_runtime')
})

it('retries a failed first-use download and reports completion', async () => {
  vi.mocked(invoke)
    .mockResolvedValueOnce({ state: 'error', message: 'No network' })
    .mockResolvedValueOnce(undefined)
  render(<WritingRuntimeNotice showReady />)
  expect(await screen.findByRole('alert')).toHaveTextContent('No network')
  fireEvent.click(screen.getByRole('button', { name: 'writingSetup.retry' }))
  expect(await screen.findByText('writingSetup.ready')).toBeInTheDocument()
  expect(invoke).toHaveBeenCalledWith('prepare_writing_runtime')
})
