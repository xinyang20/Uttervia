import { create } from 'zustand'
import { invoke } from '@tauri-apps/api/core'

export interface UpdateState {
  currentVersion: string
  automatic: boolean
  status: 'current' | 'unsupported' | 'optional' | 'required'
  version: string | null
  publishedAt: string | null
  notes: { version: string; notes: Record<string, string[]> }[]
  checkedAt: number | null
  prompt: boolean
  reauthorize: boolean
}

export type UpdateProblem = 'unreachable' | 'unpublished' | 'invalid'

interface UpdateStore {
  state: UpdateState | null
  checking: boolean
  problem: UpdateProblem | null
  detailsOpen: boolean
  receive: (state: UpdateState) => void
  load: () => Promise<void>
  check: () => Promise<void>
  setAutomatic: (enabled: boolean) => Promise<void>
  openDetails: () => void
  closeDetails: () => void
}

const problems: UpdateProblem[] = ['unreachable', 'unpublished', 'invalid']

export const useUpdateStore = create<UpdateStore>((set, get) => ({
  state: null,
  checking: false,
  problem: null,
  detailsOpen: false,
  receive: (state) =>
    set((previous) => ({ state, detailsOpen: previous.detailsOpen || state.prompt })),
  load: async () => get().receive(await invoke<UpdateState>('get_update_state')),
  check: async () => {
    if (get().checking) return
    set({ checking: true, problem: null })
    try {
      get().receive(await invoke<UpdateState>('check_for_updates'))
    } catch (reason) {
      set({ problem: problems.find((problem) => problem === reason) ?? 'unreachable' })
    } finally {
      set({ checking: false })
    }
  },
  setAutomatic: async (enabled) =>
    get().receive(await invoke<UpdateState>('set_automatic_updates', { enabled })),
  openDetails: () => set({ detailsOpen: true }),
  closeDetails: () => set({ detailsOpen: false }),
}))

export function hasUpdate(state: UpdateState | null): state is UpdateState & { version: string } {
  return state?.version != null && (state.status === 'optional' || state.status === 'required')
}

export function markUpdatePrompted(version: string) {
  return invoke('mark_update_prompted', { version })
}

export function openUpdatePage(page: 'download' | 'releases' | 'data') {
  return invoke('open_update_page', { page })
}
