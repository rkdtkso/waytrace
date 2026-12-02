import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readdirSync, rmSync, writeFileSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { TimelineStore } from './store.mjs'
import { createMaintenance } from './maintenance.mjs'

test('maintenance saves one copy a day, keeps the newest ones and leaves copies made by hand', t => {
  const dir = mkdtempSync(join(tmpdir(), 'waytrace-maintenance-'))
  const store = new TimelineStore(join(dir, 'timeline.db'))
  t.after(() => { store.close(); rmSync(dir, { recursive: true, force: true }) })
  const backups = join(dir, 'backups')
  const config = { databasePath: join(dir, 'timeline.db'), backupKeep: 2 }
  let today = '2026-03-01'
  const maintenance = createMaintenance({ store, config, now: () => new Date(`${today}T12:00:00Z`) })
  maintenance.runOnce()
  maintenance.runOnce()
  assert.deepEqual(readdirSync(backups), ['auto-2026-03-01.db'])
  assert.equal(statSync(join(backups, 'auto-2026-03-01.db')).mode & 0o777, 0o600)
  writeFileSync(join(backups, 'before-codex-1.db'), 'manual')
  for (today of ['2026-03-02', '2026-03-03']) maintenance.runOnce()
  assert.deepEqual(readdirSync(backups).sort(), ['auto-2026-03-02.db', 'auto-2026-03-03.db', 'before-codex-1.db'])
  assert.equal(new TimelineStore(join(backups, 'auto-2026-03-03.db')).snapshot().days.length, 0)
})

test('maintenance clears expired sessions and cached answers only', t => {
  const dir = mkdtempSync(join(tmpdir(), 'waytrace-maintenance-'))
  const store = new TimelineStore(join(dir, 'timeline.db'))
  t.after(() => { store.close(); rmSync(dir, { recursive: true, force: true }) })
  const now = Date.now()
  store.db.prepare('INSERT INTO sessions VALUES (?, ?)').run('old', now - 1000)
  store.db.prepare('INSERT INTO sessions VALUES (?, ?)').run('live', now + 100000)
  store.db.prepare('INSERT INTO api_cache VALUES (?, ?, ?)').run('stale', '{}', now - 1000)
  store.db.prepare('INSERT INTO api_cache VALUES (?, ?, ?)').run('fresh', '{}', now + 100000)
  createMaintenance({ store, config: { databasePath: join(dir, 'timeline.db') } }).runOnce()
  assert.deepEqual(store.db.prepare('SELECT token_hash FROM sessions').all().map(row => row.token_hash), ['live'])
  assert.deepEqual(store.db.prepare('SELECT key FROM api_cache').all().map(row => row.key), ['fresh'])
})
