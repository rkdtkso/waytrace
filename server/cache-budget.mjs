import { opendir, stat, rm, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { withCacheLock } from './cache-lock.mjs'

/** Scan large caches without keeping every filename/stat object in the API heap. */
export async function pruneCachedFiles({ directory, extension, maxBytes, evicted = () => {}, closed = () => false, candidateLimit = 32768, canEvict, allocatedBytes = false }) {
  for (;;) {
    const oldest = []
    let total = 0, batch = []
    const keep = entry => {
      if (oldest.length < candidateLimit) {
        oldest.push(entry)
        let i = oldest.length - 1
        while (i > 0) {
          const p = (i - 1) >> 1
          if (oldest[p].time >= oldest[i].time) break
          ;[oldest[p], oldest[i]] = [oldest[i], oldest[p]]; i = p
        }
      } else if (entry.time < oldest[0].time) {
        oldest[0] = entry
        let i = 0
        for (;;) {
          let next = i
          for (const child of [i * 2 + 1, i * 2 + 2]) if (child < oldest.length && oldest[child].time > oldest[next].time) next = child
          if (next === i) break
          ;[oldest[i], oldest[next]] = [oldest[next], oldest[i]]; i = next
        }
      }
    }
    const inspect = async names => Promise.all(names.map(async name => {
      try {
        const key = name.slice(0, -extension.length), info = await stat(join(directory, name))
        let size = allocatedBytes ? info.blocks * 512 : info.size
        if (allocatedBytes) { try { size += (await stat(join(directory, `${key}.json`))).blocks * 512 } catch {} }
        total += size
        if (canEvict) {
          try {
            const metadata = JSON.parse(await readFile(join(directory, `${key}.json`), 'utf8'))
            if (!await canEvict(key, metadata)) return
          } catch { return }
        }
        keep({ name, size, time: info.mtimeMs, ino: info.ino, logicalSize: info.size })
      } catch {}
    }))
    for await (const file of await opendir(directory)) {
      if (closed()) return
      if (!file.isFile() || !file.name.endsWith(extension)) continue
      batch.push(file.name)
      if (batch.length === 16) { await inspect(batch); batch = [] }
    }
    await inspect(batch)
    if (closed() || total <= maxBytes || !oldest.length) return
    let removed = 0
    for (const entry of oldest.sort((a, b) => a.time - b.time)) {
      if (closed() || total <= maxBytes) break
      const key = entry.name.slice(0, -extension.length)
      try {
        const deleted = await withCacheLock(directory, key, async () => {
          if (closed()) return false
          const bodyNow = await stat(join(directory, entry.name))
          if (bodyNow.ino !== entry.ino || bodyNow.size !== entry.logicalSize || bodyNow.mtimeMs !== entry.time) return false
          if (canEvict) {
            const metadata = JSON.parse(await readFile(join(directory, `${key}.json`), 'utf8'))
            if (!await canEvict(key, metadata)) return false
            const metaNow = await stat(join(directory, `${key}.json`))
            if (metaNow.mtimeMs < bodyNow.mtimeMs) return false
          }
          await Promise.all([rm(join(directory, entry.name), { force: true }), rm(join(directory, `${key}.json`), { force: true })])
          return true
        })
        if (deleted) { evicted(key); total -= entry.size; removed++ }
      } catch { /* A busy or changed entry stays in the cache. */ }
    }
    if (!removed || total <= maxBytes) return
  }
}
