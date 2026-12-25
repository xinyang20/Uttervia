import { invoke } from '@tauri-apps/api/core'
import type { LocalModelEntry } from './localModels'

export type DownloadSource = 'hugging-face' | 'hf-mirror' | 'modelscope'
export type ModelKind = 'speech' | 'writing'
export interface DownloadInfo {
  directory: string
  engineReady: boolean
  runtimeReady: boolean
  recommendedSpeech?: boolean
  recommendedWriting?: boolean
  speech?: LocalModelEntry | null
  writing?: string | null
}
export interface DownloadStatus {
  id: string
  state: 'queued' | 'downloading' | 'preparing' | 'complete' | 'cancelled' | 'error'
  downloaded: number
  total: number
  file: string
  directory: string
  source: DownloadSource
  writing: boolean
  message?: string | null
}
export const getModelDownloadInfo = (directory?: string) =>
  invoke<DownloadInfo>('get_model_download_info', { directory })
export const getModelDownloadSize = (source: DownloadSource, writing: boolean) =>
  invoke<number>('get_model_download_size', { source, writing })
export const getModelDownloadStatus = () => invoke<DownloadStatus[]>('get_model_download_status')
export const startModelDownload = (
  directory: string,
  source: DownloadSource,
  speech: boolean,
  writing: boolean,
) => invoke<DownloadStatus[]>('start_model_download', { directory, source, speech, writing })
export const cancelModelDownload = (id: string) => invoke<void>('cancel_model_download', { id })
