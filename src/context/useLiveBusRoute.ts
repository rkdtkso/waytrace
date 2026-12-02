import { useCallback, useEffect, useState } from 'react'
import type { BusDetails } from '../types/waytrace'
import { fetchLiveRoute, LiveBusError, type LiveRoute } from '../data/liveBus'

/** The portal keeps live answers for 15 seconds, so asking more often only repeats the same answer. */
const REFRESH_MS = 20000

/** Follows the buses of a route while the owner has switched it on. It stops asking when the page is hidden or closed. */
export function useLiveBusRoute(bus: BusDetails | undefined) {
  const [enabled, setEnabled] = useState(false)
  const [route, setRoute] = useState<LiveRoute | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    if (!bus) return
    setLoading(true)
    try {
      setRoute(await fetchLiveRoute(bus))
      setError(null)
    } catch (failure) {
      setError(failure instanceof LiveBusError || failure instanceof Error ? failure.message : '실시간 정보를 불러오지 못했습니다.')
    } finally {
      setLoading(false)
    }
  }, [bus])

  useEffect(() => {
    if (!enabled) return
    void load()
    const timer = window.setInterval(() => { if (document.visibilityState === 'visible') void load() }, REFRESH_MS)
    return () => window.clearInterval(timer)
  }, [enabled, load])

  const toggle = useCallback(() => {
    setEnabled((on) => {
      if (on) { setRoute(null); setError(null) }
      return !on
    })
  }, [])

  return { enabled, route, loading, error, toggle }
}
