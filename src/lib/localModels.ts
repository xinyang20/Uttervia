import { invoke } from '@tauri-apps/api/core'

export interface LocalModelEntry {
  name: string
  kind: 'qwen3-asr' | 'fun-asr-nano' | 'gemma'
  path: string
  projectorPath?: string | null
}

export interface LocalModelRuntimeStatus {
  state: 'unloaded' | 'loading' | 'ready' | 'error'
  modelPath: string
  message?: string | null
}

export interface LocalModelsStatus {
  asr: LocalModelRuntimeStatus
  polish: LocalModelRuntimeStatus
}

export function scanLocalModels(directory: string): Promise<LocalModelEntry[]> {
  return invoke('scan_local_models', { directory })
}

export function getLocalModelStatus(): Promise<LocalModelsStatus> {
  return invoke('get_local_model_status')
}

export function loadLocalModels(
  kind: 'all' | 'speech' | 'writing' = 'all',
): Promise<LocalModelsStatus> {
  if (kind === 'speech') return invoke('load_local_models', { speechOnly: true })
  if (kind === 'writing') return invoke('load_local_models', { writingOnly: true })
  return invoke('load_local_models')
}

export function unloadLocalModels(kind: 'all' | 'speech' | 'writing' = 'all'): Promise<void> {
  if (kind === 'speech') return invoke('unload_local_models', { speechOnly: true })
  if (kind === 'writing') return invoke('unload_local_models', { writingOnly: true })
  return invoke('unload_local_models')
}
