import { useCallback, useEffect, useRef, useState } from 'react'
import { ServerError, serverRequest, type SharedTimeline, type TimelineOperation } from '../data/serverApi'

export function useServerTimeline(initial: SharedTimeline, onExpired: () => void, showToast: (message: string) => void) {
  const [snapshot, setSnapshot] = useState(initial)
  const [saving, setSaving] = useState(false)
  const [syncError, setSyncError] = useState<string | null>(null)
  const current = useRef(initial)
  const queue = useRef<Promise<unknown>>(Promise.resolve())
  const pending = useRef(0)
  const mounted = useRef(true)
  const adopt = useCallback((next: SharedTimeline) => {
    if (!mounted.current || next.revision <= current.current.revision) return
    current.current = next
    setSnapshot(next)
  }, [])
  const refresh = useCallback(async () => {
    if (pending.current) return
    try {
      // Ask for the revision number first. The whole timeline is large and rarely changes.
      const head = await serverRequest<{ revision: number }>('/api/timeline/revision')
      if (head.revision > current.current.revision) {
        const next = await serverRequest<SharedTimeline>('/api/timeline')
        if (!pending.current) adopt(next)
      }
      if (mounted.current) setSyncError(null)
    } catch (error) {
      if (error instanceof ServerError && error.status === 401) onExpired()
      else if (mounted.current) setSyncError(error instanceof Error ? error.message : '기록을 불러오지 못했습니다.')
    }
  }, [adopt, onExpired])
  useEffect(() => {
    mounted.current = true
    const update = () => { if (document.visibilityState === 'visible') void refresh() }
    const timer = window.setInterval(update, 15000)
    window.addEventListener('focus', update)
    window.addEventListener('online', update)
    return () => { mounted.current = false; window.clearInterval(timer); window.removeEventListener('focus', update); window.removeEventListener('online', update) }
  }, [refresh])
  const mutate = useCallback((operation: TimelineOperation) => {
    pending.current++
    setSaving(true)
    const id = crypto.randomUUID()
    const execute = async () => {
      try {
        // A retry uses the same id, so an interrupted response cannot duplicate a successful upload.
        let result: SharedTimeline & { mergedCount: number; keptCount: number; staysChanged: number }
        try { result = await serverRequest('/api/timeline', { method: 'POST', body: JSON.stringify({ ...operation, id }) }) }
        catch (error) {
          if (!(error instanceof ServerError) || error.status !== 0) throw error
          result = await serverRequest('/api/timeline', { method: 'POST', body: JSON.stringify({ ...operation, id }) })
        }
        adopt(result)
        if (mounted.current) setSyncError(null)
        return result
      } catch (error) {
        if (error instanceof ServerError && error.status === 401) onExpired()
        else {
          const message = error instanceof Error ? error.message : '서버에 저장하지 못했습니다.'
          if (mounted.current) setSyncError(message)
          showToast(message)
          if (error instanceof ServerError && error.status === 409) adopt(await serverRequest<SharedTimeline>('/api/timeline'))
        }
        throw error
      } finally {
        pending.current--
        if (mounted.current) setSaving(pending.current > 0)
      }
    }
    const task = queue.current.then(execute, execute)
    queue.current = task.catch(() => undefined)
    return task
  }, [adopt, onExpired, showToast])
  return { snapshot, current, mutate, saving, syncError, refresh }
}
