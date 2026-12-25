import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '../../i18n'
import en from '../../i18n/locales/en.json'
import { useUpdateEvents } from '../../hooks/useUpdateEvents'
import { useUpdateStore, type UpdateState } from '../../stores/updateStore'
import { UpdateSection } from '../Settings/UpdateSection'
import { RequiredUpdate, UpdatePrompt } from '../UpdatePrompt'

const { invoke, listeners, exit } = vi.hoisted(() => ({
  invoke: vi.fn(),
  listeners: new Map<string, (event: { payload: unknown }) => void>(),
  exit: vi.fn(),
}))
vi.mock('@tauri-apps/api/core', () => ({ invoke }))
vi.mock('@tauri-apps/api/event', () => ({
  listen: vi.fn((name: string, handler: (event: { payload: unknown }) => void) => {
    listeners.set(name, handler)
    return Promise.resolve(() => listeners.delete(name))
  }),
}))
vi.mock('@tauri-apps/plugin-process', () => ({ exit }))

const base: UpdateState = {
  currentVersion: '0.0.2',
  automatic: true,
  status: 'optional',
  version: '0.0.4',
  publishedAt: null,
  notes: [
    { version: '0.0.4', notes: { 'zh-Hans': ['中文说明'], en: ['Newest change'] } },
    { version: '0.0.3', notes: { 'zh-Hans': ['较早说明'], en: ['Earlier change'] } },
  ],
  checkedAt: 1_800_000_000,
  prompt: true,
  reauthorize: false,
}
const settled: UpdateState = { ...base, prompt: false }

let visibility = 'visible'
beforeEach(async () => {
  await i18n.changeLanguage('en')
  HTMLDialogElement.prototype.showModal = vi.fn(function (this: HTMLDialogElement) {
    this.open = true
  })
  HTMLDialogElement.prototype.close = vi.fn()
  visibility = 'visible'
  vi.spyOn(document, 'visibilityState', 'get').mockImplementation(
    () => visibility as DocumentVisibilityState,
  )
  invoke.mockResolvedValue(undefined)
  useUpdateStore.setState({ state: null, checking: false, problem: null, detailsOpen: false })
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  invoke.mockReset()
  listeners.clear()
})

function Harness() {
  useUpdateEvents()
  return <UpdatePrompt />
}
const prompted = () => invoke.mock.calls.filter(([name]) => name === 'mark_update_prompted')

describe('UpdatePrompt', () => {
  it('shows skipped releases once and stays closed after dismissal', async () => {
    invoke.mockImplementation((name) =>
      Promise.resolve(name === 'get_update_state' ? base : undefined),
    )
    render(<Harness />)
    expect(await screen.findByText('Newest change')).toBeInTheDocument()
    expect(screen.getByText('Earlier change')).toBeInTheDocument()
    expect(prompted()[0][1]).toEqual({ version: '0.0.4' })
    fireEvent.click(screen.getAllByRole('button', { name: en.common.close })[0])
    expect(screen.queryByText('Newest change')).not.toBeInTheDocument()

    act(() => listeners.get('updates:changed')?.({ payload: settled }))
    expect(screen.queryByText('Newest change')).not.toBeInTheDocument()
    act(() => listeners.get('updates:open')?.({ payload: null }))
    expect(screen.getByText('Newest change')).toBeInTheDocument()
  })

  it('does not count the offer while the main window is hidden', async () => {
    visibility = 'hidden'
    useUpdateStore.getState().receive(base)
    render(<UpdatePrompt />)
    expect(prompted()).toHaveLength(0)
    visibility = 'visible'
    fireEvent(document, new Event('visibilitychange'))
    expect(prompted()).toHaveLength(1)
  })

  it('opens the download without exposing an address to the page', async () => {
    useUpdateStore.getState().receive(base)
    render(<UpdatePrompt />)
    fireEvent.click(screen.getByRole('button', { name: en.updates.download }))
    expect(invoke).toHaveBeenCalledWith('open_update_page', { page: 'download' })
  })

  it('stays hidden when this Mac cannot run the update', () => {
    useUpdateStore.getState().receive({ ...settled, status: 'unsupported' })
    useUpdateStore.getState().openDetails()
    render(<UpdatePrompt />)
    expect(screen.queryByText('Newest change')).not.toBeInTheDocument()
  })
})

describe('RequiredUpdate', () => {
  it('offers no way to dismiss and reports a failed recheck', async () => {
    useUpdateStore.getState().receive({ ...settled, status: 'required' })
    render(<RequiredUpdate />)
    expect(screen.queryByRole('button', { name: en.common.close })).not.toBeInTheDocument()
    invoke.mockRejectedValueOnce('unreachable')
    fireEvent.click(screen.getByRole('button', { name: en.updates.checkAgain }))
    expect(await screen.findByRole('alert')).toHaveTextContent(en.updates.problems.unreachable)
    fireEvent.click(screen.getByRole('button', { name: en.updates.quit }))
    expect(exit).toHaveBeenCalledWith(0)
  })
})

describe('UpdateSection', () => {
  it('reports unpublished information and saves the automatic check immediately', async () => {
    useUpdateStore.getState().receive({ ...settled, status: 'current', version: null, notes: [] })
    render(<UpdateSection />)
    expect(screen.getByRole('status')).toHaveTextContent(en.updates.upToDate)
    invoke.mockRejectedValueOnce('unpublished')
    fireEvent.click(screen.getByRole('button', { name: en.updates.check }))
    await waitFor(() =>
      expect(screen.getByRole('status')).toHaveTextContent(en.updates.problems.unpublished),
    )
    invoke.mockResolvedValueOnce({ ...settled, status: 'current', automatic: false })
    fireEvent.click(screen.getByRole('switch'))
    await waitFor(() => expect(useUpdateStore.getState().state?.automatic).toBe(false))
    expect(invoke).toHaveBeenCalledWith('set_automatic_updates', { enabled: false })
  })
})
