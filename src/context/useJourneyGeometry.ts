import { useEffect, useMemo, useState } from 'react'
import type { JourneyGeometry, JourneySegment } from '../types/waytrace'
import { geometryKey, needsRoadGeometry, roadWaypoints } from '../data/journeyGeometry'
import { serverRequest } from '../data/serverApi'
import { withRailGeometry } from '../data/railGeometry'

const cache = new Map<string, { until: number; value: Promise<JourneyGeometry | null> }>()

function roadGeometry(journey: JourneySegment): Promise<JourneyGeometry | null> {
  const key = geometryKey(journey), known = cache.get(key)
  if (known && known.until > Date.now()) return known.value
  const value = serverRequest<JourneyGeometry>('/api/route', { method: 'POST', body: JSON.stringify({ mode: journey.mode, coordinates: roadWaypoints(journey) }), signal: AbortSignal.timeout(45000) })
    .then(geometry => geometry.source === 'road' && geometry.paths.length > 0 ? geometry : null).catch(() => null)
  cache.set(key, { until: Date.now() + 5 * 60000, value })
  if (cache.size > 300) cache.delete(cache.keys().next().value!)
  return value
}

/** Resolve visible rides only; an overview never bulk-downloads months of routes. */
export function useJourneyGeometry(segments: JourneySegment[], selectedId?: string | null) {
  const [results, setResults] = useState<Record<string, JourneyGeometry>>({})
  const [loading, setLoading] = useState(false)
  const targets = useMemo(() => segments.filter(journey => needsRoadGeometry(journey) && (segments.length <= 24 || journey.id === selectedId)), [segments, selectedId])
  useEffect(() => {
    let active = true
    setLoading(targets.length > 0)
    void (async () => {
      for (const journey of targets) {
        if (!active) break
        const geometry = await roadGeometry(journey)
        if (active && geometry) setResults(previous => ({ ...previous, [geometryKey(journey)]: geometry }))
      }
      if (active) setLoading(false)
    })()
    return () => { active = false }
  }, [targets])
  const resolved = useMemo(() => segments.map(journey => {
    const geometry = results[geometryKey(journey)]
    return geometry ? { ...journey, geometry } : withRailGeometry(journey)
  }), [segments, results])
  return { segments: resolved, loading }
}
