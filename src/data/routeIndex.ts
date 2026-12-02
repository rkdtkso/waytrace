import type { IndexedRoute, RouteSummary, TagoApi } from './tagoClient'
import type { RouteIndexStore, StoredCityIndex } from './routeIndexStore'

const INDEX_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000
const SAVE_EVERY_ROUTES = 40
const PARALLEL_ROUTE_DOWNLOADS = 4

export interface IndexProgress {
  cityCode: string
  done: number
  total: number
}

export interface LoadIndexOptions {
  onProgress?: (progress: IndexProgress) => void
  shouldStop?: () => boolean
  now?: () => number
}

export interface LoadedIndex {
  routes: IndexedRoute[]
  /** False when the download stopped before every route had its stops. */
  complete: boolean
}

/** Returns the routes of a city with their stops. Downloaded routes are kept, so an interrupted download continues where it stopped. */
export async function loadCityIndex(api: TagoApi, store: RouteIndexStore, cityCode: string, options: LoadIndexOptions = {}): Promise<LoadedIndex> {
  const now = options.now ?? Date.now
  const stored = await store.load(cityCode)
  if (stored?.complete && now() - stored.savedAt < INDEX_MAX_AGE_MS) return { routes: stored.routes, complete: true }

  const summaries: RouteSummary[] = stored && !stored.complete ? stored.routes.map((entry) => entry.route) : await api.cityRoutes(cityCode)
  const routes: IndexedRoute[] = summaries.map((route, index) => ({ route, stops: stored && !stored.complete ? stored.routes[index].stops : [] }))
  const missing = routes.filter((entry) => entry.stops.length === 0)
  let done = routes.length - missing.length

  const persist = (complete: boolean) => store.save({ cityCode, savedAt: now(), complete, routes } satisfies StoredCityIndex)
  const report = () => options.onProgress?.({ cityCode, done, total: routes.length })
  report()

  let failure: unknown = null
  const queue = [...missing]
  const worker = async () => {
    while (!options.shouldStop?.() && failure === null) {
      const entry = queue.shift()
      if (!entry) return
      try {
        entry.stops = await api.routeStops(entry.route)
      } catch (error) {
        failure = error
        return
      }
      // A route without stops stays empty and is skipped by the estimator.
      done++
      report()
      if (done % SAVE_EVERY_ROUTES === 0) await persist(false)
    }
  }
  await Promise.all(Array.from({ length: PARALLEL_ROUTE_DOWNLOADS }, worker))

  const complete = failure === null && queue.length === 0 && !options.shouldStop?.()
  await persist(complete)
  if (failure !== null) throw failure
  return { routes, complete }
}
