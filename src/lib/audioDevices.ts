import { invoke } from '@tauri-apps/api/core'

export interface AudioInputDevice {
  id: string
  name: string
}

export interface AudioInputDevices {
  devices: AudioInputDevice[]
  defaultDevice: AudioInputDevice | null
}

export async function getAudioInputDevices(): Promise<AudioInputDevices> {
  return invoke('get_audio_input_devices')
}
