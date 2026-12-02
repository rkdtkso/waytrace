import type { Real3dStatus } from './connectVworldBuildings'

export type VworldIssue = 'missing' | 'unavailable' | 'unauthorized' | 'invalid'
export type Bounds = [number, number, number, number]
interface SpatialTile { header: { boundingVolume?: { region?: number[] } } }

export function tileInView(tile: SpatialTile, view: Bounds): boolean {
  const region = tile.header.boundingVolume?.region
  if (!region) return true
  const [w, s, e, n] = region.map(value => value * 180 / Math.PI)
  return w <= view[2] && e >= view[0] && s <= view[3] && n >= view[1]
}

/** Request failures carry a stable category through the decoder's string-only callback. */
export function vworldIssue(message: string): VworldIssue {
  return /waytrace3d:(missing|unavailable|unauthorized|invalid)\b/.exec(message)?.[1] as VworldIssue ?? 'invalid'
}

export function createVworldFetch(signal: AbortSignal, fetchImpl: typeof fetch = fetch, pause = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms))): typeof fetch {
  return async (input, init) => {
    for (let attempt = 0; ; attempt++) {
      let issue: VworldIssue = 'unavailable'
      try {
        const response = await fetchImpl(input, { ...init, credentials: 'same-origin', signal: init?.signal ? AbortSignal.any([signal, init.signal]) : signal })
        if (response.ok && response.status !== 204) return response
        issue = response.status === 401 || response.status === 403 ? 'unauthorized'
          : response.status === 404 || response.status === 204 ? 'missing'
          : response.status >= 500 || response.status === 429 ? 'unavailable' : 'invalid'
        if (response.headers.get('content-type')?.includes('application/json')) {
          const error = await response.json().catch(() => null) as { code?: string } | null
          if (error?.code === 'MODEL_INVALID') issue = 'invalid'
        }
        if (!response.bodyUsed) await response.body?.cancel()
      } catch (error) { if (signal.aborted || init?.signal?.aborted) throw error }
      if (issue !== 'unavailable' || attempt >= 1) throw new Error(`waytrace3d:${issue}`)
      await pause(500)
      signal.throwIfAborted()
    }
  }
}

/** Only failures intersecting this view may affect its status. A 404 means missing data. */
export function createVworldStatus<T extends SpatialTile>() {
  const failures = new Map<T, { issue: VworldIssue; time: number }>()
  return {
    failed(tile: T, message: string, now = Date.now()) {
      failures.delete(tile); failures.set(tile, { issue: vworldIssue(message), time: now })
      if (failures.size > 256) failures.delete(failures.keys().next().value!)
    },
    loaded(tile: T) { failures.delete(tile) },
    retry(view: Bounds, now = Date.now()): T[] {
      const result: T[] = []
      for (const [tile, failure] of failures) if (failure.issue !== 'missing' && failure.issue !== 'unauthorized' && now - failure.time >= 30000 && tileInView(tile, view)) {
        failures.delete(tile); result.push(tile)
      }
      return result
    },
    state({ models, zoom, settled, covered, view }: { models: number; zoom: number; settled: boolean; covered: boolean | undefined; view: Bounds }): Real3dStatus {
      if (models) return 'ready'
      if (zoom < 11) return 'zoom'
      if (covered === false) return 'empty'
      const issues = [...failures].filter(([tile]) => tileInView(tile, view)).map(([, failure]) => failure.issue)
      if (issues.includes('unauthorized')) return 'unauthorized'
      if (!settled) return 'loading'
      if (issues.includes('unavailable')) return 'unavailable'
      if (issues.includes('invalid')) return 'invalid'
      return 'empty'
    },
  }
}
