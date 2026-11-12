import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TermPacksSection } from '../TermPacksSection'
import * as tauri from '../../../lib/tauri'
import en from '../../../i18n/locales/en.json'

vi.mock('../../../lib/tauri')
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, values?: Record<string, unknown>) => {
      const label = en.termPacks[key.split('.')[1] as keyof typeof en.termPacks] ?? key
      return label.replace(/\{\{(\w+)\}\}/g, (_, name: string) => String(values?.[name] ?? ''))
    },
  }),
}))
const store = { setDictionary: vi.fn() }
vi.mock('../../../stores/appStore', () => ({
  useAppStore: (selector: (value: typeof store) => unknown) => selector(store),
}))

let packs: tauri.TermPackInfo[]
let disabled: boolean
const builtin: tauri.TermPackInfo = {
  id: 'ai-dev',
  version: 1,
  name: 'AI 与软件开发',
  description: 'Models and tools',
  source: 'Manually curated names',
  license: 'CC0-1.0',
  term_count: 495,
  enabled: false,
  installed_version: null,
}

describe('TermPacksSection', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    packs = [{ ...builtin }]
    disabled = false
    vi.mocked(tauri.listTermPacks).mockImplementation(async () =>
      packs.map((pack) => ({ ...pack })),
    )
    vi.mocked(tauri.setTermPackEnabled).mockImplementation(async (id, enabled) => {
      packs = packs.map((pack) => (pack.id === id ? { ...pack, enabled } : pack))
    })
    vi.mocked(tauri.searchTermPack).mockImplementation(async () => [
      { id: 'gemma', word: 'Gemma', aliases: ['杰玛'], disabled },
    ])
    vi.mocked(tauri.setTermDisabled).mockImplementation(async (_, __, next) => {
      disabled = next
    })
    vi.mocked(tauri.addDictionaryEntry).mockResolvedValue(undefined)
    vi.mocked(tauri.getDictionary).mockResolvedValue([
      { id: 1, word: 'Gemma', pronunciation: '杰玛' },
    ])
  })
  afterEach(cleanup)

  it('shows bundled metadata and sends the enable switch to the backend', async () => {
    render(<TermPacksSection />)
    expect(await screen.findByRole('button', { name: builtin.name })).toBeInTheDocument()
    expect(screen.getByText(/Version 1 · 495 terms/)).toBeInTheDocument()
    expect(screen.queryByText(/CC0-1.0/)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: builtin.name }))
    expect(screen.getByText(/CC0-1.0/)).toBeInTheDocument()
    expect(screen.getByText('Changes take effect from the next recording.')).toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: 'Delete installed version' }),
    ).not.toBeInTheDocument()
    const toggle = screen.getByRole('switch', { name: `Enable ${builtin.name}` })
    expect(toggle).not.toBeChecked()
    fireEvent.click(toggle)
    await waitFor(() => expect(tauri.setTermPackEnabled).toHaveBeenCalledWith('ai-dev', true))
    await waitFor(() => expect(toggle).toBeChecked())
  })

  it('installs a file, searches, disables a term, saves its alias personally, and removes the file version', async () => {
    const installed = {
      ...builtin,
      id: 'local-test',
      name: 'Local pack',
      version: 2,
      installed_version: 2,
    }
    vi.mocked(tauri.installTermPack).mockImplementation(async () => {
      packs = [...packs, installed]
      return installed
    })
    vi.mocked(tauri.removeInstalledTermPack).mockImplementation(async (id) => {
      packs = packs.filter((pack) => pack.id !== id)
    })
    render(<TermPacksSection />)
    await screen.findByRole('button', { name: builtin.name })
    const bytes = new TextEncoder().encode('{"format":1}')
    const file = new File([bytes], 'pack.json', { type: 'application/json' })
    Object.defineProperty(file, 'arrayBuffer', { value: async () => bytes.buffer })
    fireEvent.change(screen.getByLabelText('Dictionary pack JSON file'), {
      target: { files: [file] },
    })
    fireEvent.click(await screen.findByRole('button', { name: 'Local pack' }))
    await waitFor(() => expect(tauri.installTermPack).toHaveBeenCalledWith(Array.from(bytes)))
    fireEvent.change(
      screen.getByRole('textbox', { name: 'Search words or aliases in this pack' }),
      { target: { value: '杰玛' } },
    )
    await waitFor(() => expect(tauri.searchTermPack).toHaveBeenCalledWith('local-test', '杰玛'))
    const toggle = await screen.findByRole('checkbox', { name: 'Disable Gemma' })
    await waitFor(() => expect(toggle).not.toBeDisabled())
    fireEvent.click(toggle)
    await waitFor(() =>
      expect(tauri.setTermDisabled).toHaveBeenCalledWith('local-test', 'gemma', true),
    )
    const add = await screen.findByRole('button', { name: 'Add Gemma to personal dictionary' })
    await waitFor(() => expect(add).not.toBeDisabled())
    fireEvent.click(add)
    await waitFor(() => expect(tauri.addDictionaryEntry).toHaveBeenCalledWith('Gemma', '杰玛'))
    await waitFor(() =>
      expect(store.setDictionary).toHaveBeenCalledWith([
        { id: 1, word: 'Gemma', pronunciation: '杰玛' },
      ]),
    )
    const remove = screen.getByRole('button', { name: 'Delete installed version' })
    await waitFor(() => expect(remove).not.toBeDisabled())
    fireEvent.click(remove)
    await waitFor(() => expect(tauri.removeInstalledTermPack).toHaveBeenCalledWith('local-test'))
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: 'Local pack' })).not.toBeInTheDocument(),
    )
  })
})
