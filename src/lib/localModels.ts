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

export function loadLocalModels(speechOnly = false): Promise<LocalModelsStatus> {
  return speechOnly ? invoke('load_local_models', { speechOnly }) : invoke('load_local_models')
}

export function unloadLocalModels(): Promise<void> {
  return invoke('unload_local_models')
}
