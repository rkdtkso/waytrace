import { opendir, stat, rm } from 'node:fs/promises'
import { join } from 'node:path'

/** Scan large caches without keeping every filename/stat object in the API heap. */
export async function pruneCachedFiles({ directory, extension, maxBytes, evicted = () => {}, closed = () => false, candidateLimit = 32768 }) {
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
      try { const info = await stat(join(directory, name)); total += info.size; keep({ name, size: info.size, time: info.mtimeMs }) } catch {}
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
      await Promise.all([rm(join(directory, entry.name), { force: true }), rm(join(directory, `${key}.json`), { force: true })])
      evicted(key); total -= entry.size; removed++
    }
    if (!removed || total <= maxBytes) return
  }
}
