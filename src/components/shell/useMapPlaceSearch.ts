import { useEffect, useState } from 'react'
import type { MapPlace } from '../../data/mapServices'

/** Only typed search text is sent; recorded days and stored locations stay local to this search. */
export function useMapPlaceSearch(value: string, enabled: boolean) {
  const query = value.trim(), eligible = enabled && query.length >= 2 && query.length <= 120 && /[가-힣A-Za-z]/.test(query)
  const [state, setState] = useState({ query: '', places: [] as MapPlace[], loading: false, error: '' })
  useEffect(() => {
    if (!eligible) return
    const controller = new AbortController()
    setState({ query, places: [], loading: true, error: '' })
    const timer = window.setTimeout(() => {
      void fetch(`/api/map/search?${new URLSearchParams({ q: query })}`, { credentials: 'same-origin', signal: controller.signal }).then(async response => {
        if (!response.ok) throw new Error('Search unavailable')
        const data = await response.json() as { places: MapPlace[] }
        if (!controller.signal.aborted) setState({ query, places: data.places, loading: false, error: '' })
      }).catch(() => { if (!controller.signal.aborted) setState({ query, places: [], loading: false, error: '지도 장소 검색을 잠시 사용할 수 없습니다. 기록 검색은 계속 이용할 수 있습니다.' }) })
    }, 400)
    return () => { window.clearTimeout(timer); controller.abort() }
  }, [query, eligible])
  return eligible ? state.query === query ? state : { query, places: [], loading: true, error: '' } : { query, places: [], loading: false, error: '' }
}
