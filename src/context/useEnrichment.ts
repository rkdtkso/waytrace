import { useCallback, useEffect, useState } from 'react'
import { serverRequest } from '../data/serverApi'

export interface EnrichmentStatus {
  enabled: boolean
  running?: boolean
  phase?: 'idle' | 'modes' | 'lines' | 'dwells' | 'names' | 'routes' | 'trains' | 'rails'
  done?: number
  total?: number
  error?: string
  remaining?: { names: number; routes: number; trains: number; modes: number; lines: number; dwells: number; rails: number }
}

const WHILE_RUNNING_MS = 4000
const WHILE_IDLE_MS = 30000

/** What the server is still filling in. It is read often while the work runs and rarely afterwards. */
export function useEnrichment() {
  const [status, setStatus] = useState<EnrichmentStatus | null>(null)

  const refresh = useCallback(async () => {
    try { setStatus(await serverRequest<EnrichmentStatus>('/api/enrichment')) } catch { /* The next poll tries again. */ }
  }, [])

  useEffect(() => {
    void refresh()
    const timer = window.setInterval(() => { if (document.visibilityState === 'visible') void refresh() }, status?.running ? WHILE_RUNNING_MS : WHILE_IDLE_MS)
    return () => window.clearInterval(timer)
  }, [refresh, status?.running])

  const send = useCallback(async (action: 'run' | 'stop') => {
    try { setStatus(await serverRequest<EnrichmentStatus>(`/api/enrichment/${action}`, { method: 'POST', body: '{}' })) } catch { /* Shown by the status on the next poll. */ }
  }, [])

  return { status, start: () => send('run'), stop: () => send('stop') }
}
