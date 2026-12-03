/** A single background scan, with conservative accounting for concurrent writes. */
export function createCacheInventory({ scan, now = Date.now, intervalMs = 300000 }) {
  const used = { satellite: 0, models: 0 }, growth = { satellite: 0, models: 0 }
  let pending = null, startedAt = null, completedAt = null, durationMs = null, errorCode = null
  return {
    bytes: () => ({ satellite: used.satellite + growth.satellite, models: used.models + growth.models }),
    add(kind, bytes) { growth[kind] += bytes },
    due(evictedAt = 0) {
      if (pending) return false
      return completedAt === null || now() - completedAt >= intervalMs || evictedAt > completedAt
    },
    status: () => ({ scanning: !!pending, startedAt, completedAt, durationMs, errorCode }),
    drain: () => pending ?? Promise.resolve(),
    refresh() {
      if (pending) return pending
      startedAt = now()
      const before = { ...growth }
      pending = Promise.resolve().then(scan).then(result => {
        if (!['satellite','models'].every(kind => Number.isFinite(result[kind]) && result[kind] >= 0)) throw Error('Invalid cache inventory')
        for (const kind of ['satellite','models']) {
          used[kind] = result[kind]
          // Files written during the walk may or may not already be included.
          // Retaining their growth can overcount, but cannot lose those writes.
          growth[kind] -= before[kind]
        }
        errorCode = null
      }).catch(error => {
        errorCode = /^[A-Z][A-Z0-9_]{0,39}$/.test(error?.code ?? '') ? error.code : 'INVENTORY_FAILED'
        throw error
      }).finally(() => {
        completedAt = now()
        durationMs = completedAt - startedAt
        pending = null
      })
      return pending
    },
  }
}
