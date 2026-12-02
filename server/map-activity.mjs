import { mkdir, writeFile, stat } from 'node:fs/promises'
import { join } from 'node:path'

export function createMapActivity(directory, now = Date.now) {
  let last = -Infinity, pending = null
  return {
    touch() {
      if (!directory || pending || now() - last < 2000) return
      last = now()
      pending = mkdir(directory, { recursive: true, mode: 0o700 }).then(() => writeFile(join(directory, 'foreground'), '', { mode: 0o600 })).catch(() => {}).finally(() => { pending = null })
    },
    async drain() { await pending },
  }
}
export async function mapRecentlyActive(directory, now = Date.now(), windowMs = 15000) {
  try { return now - (await stat(join(directory, 'foreground'))).mtimeMs < windowMs } catch { return false }
}
