import { DatabaseSync } from 'node:sqlite'
import { mkdirSync, chmodSync } from 'node:fs'
import { dirname } from 'node:path'

/** Independent checkpoint database; timeline records and login sessions are never opened. */
export class KoreaPrecacheStore {
  constructor(path) {
    if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
    this.db = new DatabaseSync(path)
    if (path !== ':memory:') chmodSync(path, 0o600)
    this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;
      CREATE TABLE IF NOT EXISTS state (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS jobs (path TEXT PRIMARY KEY, kind TEXT NOT NULL, priority INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'pending', attempts INTEGER NOT NULL DEFAULT 0, retry_at INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE IF NOT EXISTS missing_tiles(key TEXT PRIMARY KEY);
      CREATE TABLE IF NOT EXISTS errors (id INTEGER PRIMARY KEY, event TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS jobs_ready ON jobs(status,kind,priority,path);
      UPDATE jobs SET status='pending' WHERE status='running';`)
  }
  get(key, fallback = null) { const row = this.db.prepare('SELECT value FROM state WHERE key=?').get(key); return row ? JSON.parse(row.value) : fallback }
  set(key, value) { this.db.prepare('INSERT INTO state VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(key, JSON.stringify(value)) }
  add(links) {
    const insert = this.db.prepare('INSERT OR IGNORE INTO jobs(path,kind,priority) VALUES (?,?,?)')
    this.db.exec('BEGIN')
    try { for (const link of links) insert.run(link.path, link.kind, link.priority); this.db.exec('COMMIT') }
    catch (error) { this.db.exec('ROLLBACK'); throw error }
  }
  next(preferModel = false, now = Date.now()) {
    const kind = preferModel ? 'model' : 'metadata'
    const query = this.db.prepare(`SELECT * FROM jobs WHERE status='pending' AND kind=? AND retry_at<=? ORDER BY priority,path LIMIT 1`)
    const row = query.get(kind, now) ?? query.get(kind === 'model' ? 'metadata' : 'model', now)
    if (row) this.db.prepare("UPDATE jobs SET status='running' WHERE path=?").run(row.path)
    return row
  }
  finish(path, status = 'done') { this.db.prepare('UPDATE jobs SET status=?,retry_at=0 WHERE path=?').run(status, path) }
  missingTile({z,x,y}) { this.db.prepare('INSERT OR IGNORE INTO missing_tiles(key) VALUES(?)').run(`vworld-${z}-${x}-${y}`) }
  retry(path, now = Date.now()) { this.db.prepare("UPDATE jobs SET status='pending',attempts=attempts+1,retry_at=? WHERE path=?").run(now + 60000, path) }
  counts() { return this.db.prepare('SELECT kind,status,count(*) AS count FROM jobs GROUP BY kind,status').all() }
  recordError(event) {
    this.db.exec('BEGIN')
    try {
      this.db.prepare('INSERT INTO errors(event) VALUES(?)').run(JSON.stringify(event))
      this.db.exec('DELETE FROM errors WHERE id <= (SELECT max(id)-2000 FROM errors); COMMIT')
    } catch (error) { this.db.exec('ROLLBACK'); throw error }
  }
  recentErrors(limit = 5) { return this.db.prepare('SELECT event FROM errors ORDER BY id DESC LIMIT ?').all(limit).map(row => JSON.parse(row.event)) }
  close() { this.db.close() }
}
