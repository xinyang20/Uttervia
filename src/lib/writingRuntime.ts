import { invoke } from '@tauri-apps/api/core'

export interface WritingRuntimeStatus {
  state: 'idle' | 'preparing' | 'ready' | 'error'
  message?: string | null
}

export const writingRuntimeChanged = 'uttervia:writing-runtime-changed'

export function getWritingRuntimeStatus(): Promise<WritingRuntimeStatus> {
  return invoke('get_writing_runtime_status')
}

function notify(status: WritingRuntimeStatus) {
  window.dispatchEvent(new CustomEvent(writingRuntimeChanged, { detail: status }))
}

export async function prepareWritingRuntime(): Promise<void> {
  notify({ state: 'preparing' })
  try {
    await invoke('prepare_writing_runtime')
    notify({ state: 'ready' })
  } catch (reason) {
    notify({ state: 'error', message: reason instanceof Error ? reason.message : String(reason) })
  }
}
