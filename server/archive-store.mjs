import { DatabaseSync } from 'node:sqlite'
import { mkdirSync, chmodSync } from 'node:fs'
import { dirname } from 'node:path'
import { createHash } from 'node:crypto'

export function archiveRevision(namespace, value) {
  if (!value) return ''
  const fields = namespace === 'raster' ? ['size','contentType','etag','upstreamETag','expires','cacheable'] : ['headers','cacheable','expires','allowStale','size','etag']
  const metadata = Object.fromEntries(fields.filter(k => value[k] !== undefined).map(k => [k, value[k]]))
  if (metadata.headers) metadata.headers = Object.fromEntries(['age','cache-control','etag','expires','last-modified'].filter(k => typeof metadata.headers[k] === 'string').map(k => [k,metadata.headers[k]]))
  return createHash('sha256').update(JSON.stringify(metadata)).digest('hex')
}

export function archiveKey(namespace, key) {
  return typeof key === 'string' && (namespace === 'models' ? /^[a-f0-9]{64}$/.test(key) : namespace === 'raster' && /^(?:vworld|imagery|terrain|elevation|ground-[a-z0-9-]{1,80})-\d{1,2}-\d{1,10}-\d{1,10}$/.test(key))
}

/** Only public map cache identifiers, offsets and checksums live here; never account data. */
export class ArchiveCatalog {
  constructor(path) {
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
    this.db = new DatabaseSync(path)
    chmodSync(path, 0o600)
    this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;
      CREATE TABLE IF NOT EXISTS packs (id TEXT PRIMARY KEY, state TEXT NOT NULL, bytes INTEGER NOT NULL, md5 TEXT NOT NULL, created INTEGER NOT NULL, entries INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS items (namespace TEXT NOT NULL, key TEXT NOT NULL, pack TEXT NOT NULL, offset INTEGER NOT NULL, length INTEGER NOT NULL, etag TEXT NOT NULL, checksum TEXT NOT NULL, blocked INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(namespace,key)) WITHOUT ROWID;
      CREATE TABLE IF NOT EXISTS pending (namespace TEXT NOT NULL,key TEXT NOT NULL,etag TEXT NOT NULL,group_key TEXT NOT NULL DEFAULT '',retry_at INTEGER NOT NULL DEFAULT 0,PRIMARY KEY(namespace,key)) WITHOUT ROWID;
      CREATE TABLE IF NOT EXISTS state (key TEXT PRIMARY KEY,value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS counters (key TEXT PRIMARY KEY,value INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS tombstones (namespace TEXT NOT NULL,key TEXT NOT NULL,at INTEGER NOT NULL,uploaded_at INTEGER NOT NULL DEFAULT 0,PRIMARY KEY(namespace,key)) WITHOUT ROWID;
      CREATE TABLE IF NOT EXISTS pack_invalidations (pack TEXT NOT NULL,namespace TEXT NOT NULL,key TEXT NOT NULL,at INTEGER NOT NULL,PRIMARY KEY(pack,namespace,key)) WITHOUT ROWID;
      CREATE TRIGGER IF NOT EXISTS archive_item_insert AFTER INSERT ON items WHEN new.blocked=0 BEGIN UPDATE counters SET value=value+1 WHERE key='items'; END;
      CREATE TRIGGER IF NOT EXISTS archive_item_block AFTER UPDATE OF blocked ON items WHEN old.blocked<>new.blocked BEGIN UPDATE counters SET value=value+(CASE WHEN new.blocked=0 THEN 1 ELSE -1 END) WHERE key='items'; END;
      CREATE INDEX IF NOT EXISTS pending_ready ON pending(retry_at,namespace,key);
      CREATE INDEX IF NOT EXISTS items_pack ON items(pack);`)
    if(!this.db.prepare('PRAGMA table_info(pending)').all().some(c=>c.name==='size'))this.db.exec('ALTER TABLE pending ADD COLUMN size INTEGER NOT NULL DEFAULT 0')
    for (const table of ['items','pending']) {
      const fields = this.db.prepare(`PRAGMA table_info(${table})`).all()
      if (!fields.some(c=>c.name==='revision')) this.db.exec(`ALTER TABLE ${table} ADD COLUMN revision TEXT NOT NULL DEFAULT ''`)
      if (!fields.some(c=>c.name==='noted_at')) {
        this.db.exec(`ALTER TABLE ${table} ADD COLUMN noted_at INTEGER NOT NULL DEFAULT 0`)
        if (table==='items') this.db.exec('UPDATE items SET noted_at=(SELECT created FROM packs WHERE id=items.pack)')
        else this.db.prepare('UPDATE pending SET noted_at=?').run(Date.now())
      }
    }
    this.db.exec(`CREATE TRIGGER IF NOT EXISTS archive_pending_insert AFTER INSERT ON pending BEGIN UPDATE counters SET value=value+1 WHERE key='pending';UPDATE counters SET value=value+new.size WHERE key='pendingBytes';END;
      CREATE TRIGGER IF NOT EXISTS archive_pending_update AFTER UPDATE OF size ON pending BEGIN UPDATE counters SET value=value+new.size-old.size WHERE key='pendingBytes';END;
      CREATE TRIGGER IF NOT EXISTS archive_pending_delete AFTER DELETE ON pending BEGIN UPDATE counters SET value=value-1 WHERE key='pending';UPDATE counters SET value=value-old.size WHERE key='pendingBytes';END;`)
    if (!this.db.prepare("SELECT 1 FROM counters WHERE key='items'").get()) this.db.prepare("INSERT INTO counters SELECT 'items',count(*) FROM items WHERE blocked=0").run()
    if(!this.db.prepare("SELECT 1 FROM counters WHERE key='pending'").get())this.db.prepare("INSERT INTO counters SELECT 'pending',count(*) FROM pending").run()
    if(!this.db.prepare("SELECT 1 FROM counters WHERE key='pendingBytes'").get())this.db.prepare("INSERT INTO counters SELECT 'pendingBytes',coalesce(sum(size),0) FROM pending").run()
  }
  get(namespace, key) {
    if (!archiveKey(namespace, key)) return null
    return this.db.prepare('SELECT i.*,p.state,p.bytes AS pack_bytes FROM items i JOIN packs p ON p.id=i.pack WHERE i.namespace=? AND i.key=? AND i.blocked=0').get(namespace, key) ?? null
  }
  note(namespace, key, etag, group = '', size = 0, metadata) {
    if (!archiveKey(namespace, key) || !/^"[a-f0-9]{64}"$/.test(etag)) return false
    const revision=archiveRevision(namespace,metadata), existing=this.get(namespace,key)
    if (existing?.etag===etag && existing.revision===revision) return false
    const queued=this.db.prepare('SELECT * FROM pending WHERE namespace=? AND key=?').get(namespace,key)
    const queuedSize=Number.isSafeInteger(size)&&size>0?size+1024:0
    if (queued?.etag===etag && queued.revision===revision && queued.size===queuedSize) return false
    const invalidation=this.db.prepare('SELECT at FROM tombstones WHERE namespace=? AND key=?').get(namespace,key)
    const notedAt=Math.max(Date.now(),(existing?.noted_at??0)+1,(queued?.noted_at??0)+1,(invalidation?.at??0)+1)
    this.db.prepare('INSERT INTO pending(namespace,key,etag,group_key,size,revision,noted_at) VALUES(?,?,?,?,?,?,?) ON CONFLICT(namespace,key) DO UPDATE SET etag=excluded.etag,group_key=excluded.group_key,size=excluded.size,revision=excluded.revision,noted_at=excluded.noted_at,retry_at=0').run(namespace,key,etag,String(group).slice(0,120),queuedSize,revision,notedAt)
    return true
  }
  forget(namespace, key) {
    if (!archiveKey(namespace, key)) return
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const latest=this.db.prepare('SELECT max(at) AS at FROM (SELECT noted_at AS at FROM items WHERE namespace=? AND key=? UNION ALL SELECT noted_at FROM pending WHERE namespace=? AND key=? UNION ALL SELECT at FROM tombstones WHERE namespace=? AND key=?)').get(namespace,key,namespace,key,namespace,key)
      this.db.prepare('INSERT INTO tombstones(namespace,key,at) VALUES(?,?,?) ON CONFLICT(namespace,key) DO UPDATE SET at=excluded.at').run(namespace,key,Math.max(Date.now(),(latest.at??0)+1))
      this.db.prepare('UPDATE items SET blocked=1 WHERE namespace=? AND key=?').run(namespace,key)
      this.db.prepare('DELETE FROM pending WHERE namespace=? AND key=?').run(namespace,key)
      this.db.exec('COMMIT')
    } catch(error) { this.db.exec('ROLLBACK');throw error }
  }
  next(limit = 256) { return this.db.prepare('SELECT * FROM pending WHERE retry_at<=? ORDER BY retry_at,namespace,key LIMIT ?').all(Date.now(), limit) }
  retry(namespace, key) { this.db.prepare('UPDATE pending SET retry_at=? WHERE namespace=? AND key=?').run(Date.now() + 30000, namespace, key) }
  drop(namespace,key,etag,revision,notedAt) {
    if (revision===undefined) this.db.prepare('DELETE FROM pending WHERE namespace=? AND key=? AND etag=?').run(namespace,key,etag)
    else this.db.prepare('DELETE FROM pending WHERE namespace=? AND key=? AND etag=? AND revision=? AND noted_at=?').run(namespace,key,etag,revision,notedAt)
  }
  invalidations(limit=2000) { return this.db.prepare('SELECT namespace,key,at FROM tombstones WHERE at>uploaded_at LIMIT ?').all(limit) }
  addPack(manifest, state = 'sealed') {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      this.db.prepare('INSERT INTO packs VALUES(?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING').run(manifest.id, state, manifest.bytes, manifest.md5, manifest.createdAt, manifest.entries.length)
      for(const e of manifest.invalidations??[]) {
        this.db.prepare('INSERT INTO pack_invalidations VALUES(?,?,?,?) ON CONFLICT DO NOTHING').run(manifest.id,e.namespace,e.key,e.at)
        this.db.prepare('INSERT INTO tombstones(namespace,key,at,uploaded_at) VALUES(?,?,?,?) ON CONFLICT(namespace,key) DO UPDATE SET at=max(at,excluded.at),uploaded_at=max(uploaded_at,excluded.uploaded_at)').run(e.namespace,e.key,e.at,state==='verified'?e.at:0)
        this.db.prepare('UPDATE items SET blocked=1 WHERE namespace=? AND key=? AND noted_at<=?').run(e.namespace,e.key,e.at)
      }
      const insert = this.db.prepare(`INSERT INTO items(namespace,key,pack,offset,length,etag,checksum,revision,noted_at,blocked) VALUES(?,?,?,?,?,?,?,?,?,?)
        ON CONFLICT(namespace,key) DO UPDATE SET pack=excluded.pack,offset=excluded.offset,length=excluded.length,etag=excluded.etag,checksum=excluded.checksum,revision=excluded.revision,noted_at=excluded.noted_at,blocked=excluded.blocked
        WHERE items.noted_at<=excluded.noted_at`)
      for (const e of manifest.entries) {
        const at=e.notedAt??manifest.createdAt,revision=e.revision??'',invalidated=this.db.prepare('SELECT at FROM tombstones WHERE namespace=? AND key=?').get(e.namespace,e.key)
        insert.run(e.namespace,e.key,manifest.id,e.offset,e.length,e.etag,e.checksum,revision,at,Number((invalidated?.at??0)>=at))
        this.drop(e.namespace,e.key,e.etag,revision,at)
      }
      this.db.exec('COMMIT')
    } catch (error) { this.db.exec('ROLLBACK'); throw error }
  }
  verified(id) {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      this.db.prepare("UPDATE packs SET state='verified' WHERE id=?").run(id)
      this.db.prepare('UPDATE tombstones SET uploaded_at=max(uploaded_at,coalesce((SELECT at FROM pack_invalidations p WHERE p.pack=? AND p.namespace=tombstones.namespace AND p.key=tombstones.key),0)) WHERE EXISTS(SELECT 1 FROM pack_invalidations p WHERE p.pack=? AND p.namespace=tombstones.namespace AND p.key=tombstones.key)').run(id,id)
      this.db.exec('COMMIT')
    } catch(error) { this.db.exec('ROLLBACK');throw error }
  }
  sealed() { return this.db.prepare("SELECT * FROM packs WHERE state='sealed' ORDER BY created,id").all() }
  canEvict(namespace,key,etag,metadata) { const item=this.get(namespace,key);return item?.state==='verified'&&item.etag===etag&&(!metadata||item.revision===archiveRevision(namespace,metadata)) }
  getState(key, fallback = null) { const value = this.db.prepare('SELECT value FROM state WHERE key=?').get(key)?.value; return value === undefined ? fallback : JSON.parse(value) }
  setState(key, value) { this.db.prepare('INSERT INTO state VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(key, JSON.stringify(value)) }
  stats() {
    const rows = this.db.prepare('SELECT state,count(*) AS packs,coalesce(sum(bytes),0) AS bytes,coalesce(sum(entries),0) AS entries FROM packs GROUP BY state').all()
    return { packs: rows, pending: this.db.prepare("SELECT value FROM counters WHERE key='pending'").get().value, pendingBytes:this.db.prepare("SELECT value FROM counters WHERE key='pendingBytes'").get().value, invalidations:this.db.prepare('SELECT count(*) AS n FROM tombstones WHERE at>uploaded_at').get().n, items: this.db.prepare("SELECT value FROM counters WHERE key='items'").get().value }
  }
  backlogBytes() {
    return this.db.prepare("SELECT value FROM counters WHERE key='pendingBytes'").get().value +
      this.db.prepare("SELECT coalesce(sum(bytes),0) AS bytes FROM packs WHERE state='sealed'").get().bytes
  }
  close() { this.db.close() }
}
