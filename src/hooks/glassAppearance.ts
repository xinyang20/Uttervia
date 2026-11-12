import { useEffect, type CSSProperties } from 'react'
import { invoke, isTauri } from '@tauri-apps/api/core'
import { create } from 'zustand'

type SystemGlass = 'reduced' | 'tinted' | 'clear'
const materialTransparency: Record<SystemGlass, number> = { reduced: 0, tinted: 12, clear: 38 }

// The override belongs to the current window session, outside the saved application config.
export const useGlassAppearance = create<{
  system: SystemGlass
  override: number | null
  setOverride: (value: number | null) => void
}>((set) => ({ system: 'clear', override: null, setOverride: (override) => set({ override }) }))

export function useGlassTransparency() {
  return useGlassAppearance((s) => s.override ?? materialTransparency[s.system])
}

export function useGlassStyle(): CSSProperties {
  const transparency = useGlassTransparency()
  useEffect(() => {
    const query = window.matchMedia?.('(prefers-reduced-transparency: reduce)')
    let generation = 0
    async function refresh() {
      const current = ++generation
      const fallback = query?.matches ? 'reduced' : 'clear'
      useGlassAppearance.setState({ system: fallback })
      if (!isTauri()) return
      const appearance = await invoke<SystemGlass | null>('system_glass_appearance').catch(
        () => null,
      )
      if (current === generation && appearance && !query?.matches) {
        useGlassAppearance.setState({ system: appearance })
      }
    }
    void refresh()
    query?.addEventListener('change', refresh)
    window.addEventListener('focus', refresh)
    return () => {
      generation++
      query?.removeEventListener('change', refresh)
      window.removeEventListener('focus', refresh)
    }
  }, [])
  return {
    '--glass-transparency': transparency + '%',
    '--glass-filter': transparency ? 'blur(18px) saturate(135%)' : 'none',
  } as CSSProperties
}
