import { useEffect } from 'react'
import { listen } from '@tauri-apps/api/event'
import { useUpdateStore, type UpdateState } from '../stores/updateStore'

export function useUpdateEvents() {
  useEffect(() => {
    const { load, receive, openDetails } = useUpdateStore.getState()
    const listeners = [
      listen<UpdateState>('updates:changed', (event) => receive(event.payload)),
      listen('updates:open', () => openDetails()),
    ]
    void load().catch((error) => console.warn('Failed to read update state:', error))
    return () => {
      for (const listener of listeners) void listener.then((stop) => stop()).catch(() => {})
    }
  }, [])
}
