import { useEffect, useState } from 'react'
import { getModelDownloadStatus } from '../lib/modelDownloads'
import {
  getWritingRuntimeStatus,
  writingRuntimeChanged,
  type WritingRuntimeStatus,
} from '../lib/writingRuntime'

type Status = WritingRuntimeStatus & { percent?: number }

export function useWritingRuntimeStatus(watch = false) {
  const [status, setStatus] = useState<Status>({ state: 'idle' })

  useEffect(() => {
    let generation = 0
    let timer: ReturnType<typeof setTimeout>
    const refresh = async () => {
      const current = ++generation
      try {
        const next = await getWritingRuntimeStatus()
        let percent: number | undefined
        if (next.state === 'preparing') {
          const transfer = (await getModelDownloadStatus()).find((item) => item.writing)
          if (transfer?.state === 'downloading' && transfer.total > 0)
            percent = Math.floor((transfer.downloaded / transfer.total) * 100)
        }
        if (current !== generation) return
        setStatus({ ...next, percent })
        if (next.state === 'preparing' || (watch && next.state !== 'ready'))
          timer = setTimeout(refresh, 800)
      } catch {
        // The read-only indicator is also rendered in the browser preview.
      }
    }
    const onChange = (event: Event) => {
      ++generation
      clearTimeout(timer)
      const next = (event as CustomEvent<WritingRuntimeStatus>).detail
      setStatus(next)
      if (next.state === 'preparing') timer = setTimeout(refresh, 800)
    }

    window.addEventListener(writingRuntimeChanged, onChange)
    void refresh()
    return () => {
      ++generation
      clearTimeout(timer)
      window.removeEventListener(writingRuntimeChanged, onChange)
    }
  }, [watch])

  return status
}
