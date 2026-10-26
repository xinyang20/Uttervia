import { invoke } from '@tauri-apps/api/core'
import type { CopyOnlyApp } from '../stores/appStore'

export function listOutputApplications(): Promise<CopyOnlyApp[]> {
  return invoke('list_output_applications')
}
