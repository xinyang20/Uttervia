import { create } from 'zustand'

export interface PipelineFailure {
  message: string
  details: string | null
}

// Keep the last failure visible in the main window after the capsule's short error notice ends.
// Session-only: errors are not written to history or sent to a service.
export const usePipelineFailureStore = create<{
  failure: PipelineFailure | null
  setFailure: (failure: PipelineFailure) => void
  clearFailure: () => void
}>((set) => ({
  failure: null,
  setFailure: (failure) => set({ failure }),
  clearFailure: () => set({ failure: null }),
}))
