import type { IndexedRoute } from './tagoClient'

/** Bus routes of one city with the stops of each route. Routes whose stops are not downloaded yet have an empty list. */
export interface StoredCityIndex {
  cityCode: string
  savedAt: number
  complete: boolean
  routes: IndexedRoute[]
}

export interface RouteIndexStore {
  load(cityCode: string): Promise<StoredCityIndex | null>
  save(index: StoredCityIndex): Promise<void>
}

const DATABASE_NAME = 'waytrace-route-index'
const STORE_NAME = 'cities'

function promisify<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

/** Keeps downloaded routes in IndexedDB so each city is downloaded once. Without IndexedDB the index lives in memory for the visit. */
export function createRouteIndexStore(): RouteIndexStore {
  const memory = new Map<string, StoredCityIndex>()
  let opening: Promise<IDBDatabase> | null = null

  const open = (): Promise<IDBDatabase> => {
    if (!opening) {
      opening = new Promise((resolve, reject) => {
        const request = indexedDB.open(DATABASE_NAME, 1)
        request.onupgradeneeded = () => request.result.createObjectStore(STORE_NAME, { keyPath: 'cityCode' })
        request.onsuccess = () => resolve(request.result)
        request.onerror = () => reject(request.error)
      })
    }
    return opening
  }

  return {
    async load(cityCode) {
      try {
        const database = await open()
        const stored = await promisify<StoredCityIndex | undefined>(database.transaction(STORE_NAME).objectStore(STORE_NAME).get(cityCode))
        return stored ?? memory.get(cityCode) ?? null
      } catch {
        return memory.get(cityCode) ?? null
      }
    },
    async save(index) {
      memory.set(index.cityCode, index)
      try {
        const database = await open()
        await promisify(database.transaction(STORE_NAME, 'readwrite').objectStore(STORE_NAME).put(index))
      } catch {
        // The index stays in memory for this visit.
      }
    },
  }
}

/** Store that keeps everything in memory. */
export function createMemoryRouteIndexStore(): RouteIndexStore {
  const memory = new Map<string, StoredCityIndex>()
  return {
    load: async (cityCode) => memory.get(cityCode) ?? null,
    save: async (index) => {
      memory.set(index.cityCode, index)
    },
  }
}
