import type { Map } from 'maplibre-gl'

export type Real3dStatus = 'off' | 'loading' | 'ready' | 'empty' | 'zoom' | 'unavailable' | 'unauthorized' | 'invalid'

/** Keep the large model decoder out of the initial bundle and maps without a configured provider. */
export function connectVworldBuildings(map: Map, status: (value: Real3dStatus) => void) {
  const controller = new AbortController()
  let disposed = false, disconnect: (() => void) | undefined
  void fetch('/api/map/vworld/config', { credentials: 'same-origin', signal: controller.signal }).then(async response => {
    if (!response.ok) { if (!disposed) status(response.status === 401 || response.status === 403 ? 'unauthorized' : 'unavailable'); return }
    const config = await response.json() as { enabled?: boolean }
    if (!config.enabled || disposed) return
    status('loading')
    const { createVworldOverlay } = await import('./vworldOverlay')
    if (disposed) return
    disconnect = createVworldOverlay(map, value => { if (!disposed) status(value) })
  }).catch(() => { if (!disposed) status('unavailable') })
  return () => { disposed = true; controller.abort(); disconnect?.() }
}
