import { invoke } from '@tauri-apps/api/core'

export interface VoicePermissions {
  required: boolean
  microphone: 'not_determined' | 'restricted' | 'denied' | 'authorized' | 'unknown' | 'unsupported'
  accessibility: boolean
  allowed: boolean
}
export const checkVoicePermissions = () => invoke<VoicePermissions>('check_voice_permissions')
export const requestMicrophonePermission = () =>
  invoke<VoicePermissions>('request_microphone_permission')
