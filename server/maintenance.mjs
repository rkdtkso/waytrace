import { chmodSync, mkdirSync, readdirSync, renameSync, existsSync, unlinkSync } from 'node:fs'
import { dirname, join } from 'node:path'

const DAILY_BACKUP = /^auto-\d{4}-\d{2}-\d{2}\.db$/
const CHECK_INTERVAL_MS = 60 * 60 * 1000
const DEFAULT_KEEP = 7

/**
 * Keeps the database tidy. Once a day it saves a full copy, keeps the newest few copies and removes older daily ones,
 * and it clears expired sessions and cached answers. Copies made by hand are never touched.
 */
export function createMaintenance({ store, config, now = () => new Date(), log = () => {} }) {
  const directory = config.backupDirectory ?? join(dirname(config.databasePath), 'backups')
  const keep = config.backupKeep ?? DEFAULT_KEEP

  function backupToday() {
    const target = join(directory, `auto-${now().toISOString().slice(0, 10)}.db`)
    if (existsSync(target)) return false
    mkdirSync(directory, { recursive: true, mode: 0o700 })
    const partial = `${target}.partial`
    if (existsSync(partial)) unlinkSync(partial)
    store.db.prepare('VACUUM INTO ?').run(partial)
    chmodSync(partial, 0o600)
    // The copy only gets its final name once it is complete.
    renameSync(partial, target)
    return true
  }

  function pruneBackups() {
    const copies = readdirSync(directory).filter(name => DAILY_BACKUP.test(name)).sort().reverse()
    for (const name of copies.slice(keep)) unlinkSync(join(directory, name))
  }

  function runOnce() {
    const time = Date.now()
    store.db.prepare('DELETE FROM sessions WHERE expires_at<=?').run(time)
    store.db.prepare('DELETE FROM api_cache WHERE expires_at<=?').run(time)
    try {
      if (backupToday()) log('saved the daily backup')
      pruneBackups()
    } catch (error) {
      log(`backup failed: ${error instanceof Error ? error.message : 'unknown error'}`)
    }
  }

  return {
    runOnce,
    start() {
      runOnce()
      const timer = setInterval(runOnce, CHECK_INTERVAL_MS)
      timer.unref()
      return () => clearInterval(timer)
    },
  }
}
