import { useCallback, useEffect, useRef, useState } from 'react'
import { listSceneTargets, sceneAppIcons, type SceneTargets } from '../lib/tauri'

const ICON_BATCH = 40

/** Local apps and known websites for the Scenes page; icons load in the background. */
export function useSceneTargets() {
  const [targets, setTargets] = useState<SceneTargets | null>(null)
  const [icons, setIcons] = useState<Record<string, string>>({})
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState(false)
  const requested = useRef(new Set<string>())

  const reload = useCallback(async () => {
    setLoading(true)
    setError(false)
    try {
      setTargets(await listSceneTargets())
    } catch {
      setError(true)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void reload()
  }, [reload])

  useEffect(() => {
    if (!targets) return
    const missing = targets.apps.map((app) => app.id).filter((id) => !requested.current.has(id))
    if (missing.length === 0) return
    let cancelled = false
    void (async () => {
      for (let start = 0; start < missing.length && !cancelled; start += ICON_BATCH) {
        const batch = missing.slice(start, start + ICON_BATCH)
        batch.forEach((id) => requested.current.add(id))
        const found = await sceneAppIcons(batch).catch(() => ({}))
        // Icons do not depend on rules, so keep a batch that finished after a refresh.
        setIcons((current) => ({ ...current, ...found }))
      }
    })()
    return () => {
      cancelled = true
    }
  }, [targets])

  return { targets, setTargets, icons, loading, error, reload }
}
