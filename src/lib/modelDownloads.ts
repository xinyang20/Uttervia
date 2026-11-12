import { invoke } from '@tauri-apps/api/core'
import type { LocalModelEntry } from './localModels'

export type DownloadSource = 'hugging-face' | 'hf-mirror' | 'modelscope'
export interface DownloadInfo {
  directory: string
  total: number
  engineReady: boolean
}
export interface DownloadStatus {
  id: string
  state: '' | 'downloading' | 'complete' | 'cancelled' | 'error'
  downloaded: number
  total: number
  file: string
  directory: string
  source?: DownloadSource
  message?: string
  writing?: boolean
  automatic?: boolean
  polishDirectory?: string
  model?: LocalModelEntry
}
export const getModelDownloadInfo = () => invoke<DownloadInfo>('get_model_download_info')
export const getModelDownloadStatus = () => invoke<DownloadStatus>('get_model_download_status')
export const startModelDownload = (directory: string, source: DownloadSource, writing = false) =>
  invoke<DownloadStatus>('start_model_download', { directory, source, writing })
export const cancelModelDownload = (id: string) => invoke<void>('cancel_model_download', { id })
