import { DatabaseSync } from 'node:sqlite'
import { createHash } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'

import { HttpError } from './store-errors.mjs'
import { applyKnownPlaces, placeLimit, validPlace } from './known-places.mjs'

export { HttpError }

const modes = new Set(['walk', 'bus', 'train', 'subway', 'flight', 'car', 'unknown'])
const finite = (value) => typeof value === 'number' && Number.isFinite(value) && value >= 0
const coordinate = (value) => Array.isArray(value) && value.length === 2 && value.every(Number.isFinite) && Math.abs(value[0]) <= 180 && Math.abs(value[1]) <= 90
const validGeometry = value => value === undefined || (value && ['recorded', 'imported', 'road', 'rail', 'stops', 'unavailable'].includes(value.source)
  && Array.isArray(value.paths) && value.paths.every(path => Array.isArray(path) && path.length >= 2 && path.every(coordinate)))
export function validJourney(value) {
  return value && typeof value.id === 'string' && modes.has(value.mode) && typeof value.startTime === 'string' && typeof value.endTime === 'string'
    && finite(value.distanceKm) && finite(value.durationMinutes) && Array.isArray(value.coordinates) && value.coordinates.every(coordinate)
    && validGeometry(value.geometry)
    && typeof value.originName === 'string' && typeof value.destinationName === 'string'
}
function validDay(day) {
  return day && /^\d{4}-\d{2}-\d{2}$/.test(day.date) && typeof day.title === 'string' && typeof day.weekdayLabel === 'string'
    && typeof day.summaryRoute === 'string' && Array.isArray(day.cities) && day.cities.every(v => typeof v === 'string')
    && Array.isArray(day.countries) && day.countries.every(v => typeof v === 'string') && Array.isArray(day.items)
    && day.items.every(item => item?.kind === 'journey' ? validJourney(item.journey) : item?.kind === 'stay' && item.stay && typeof item.stay.id === 'string' && coordinate(item.stay.coordinate))
}
function summarize(day) {
  const journeys = day.items.filter(item => item.kind === 'journey').map(item => item.journey)
  return { ...day, totalDistanceKm: Number(journeys.reduce((sum, j) => sum + j.distanceKm, 0).toFixed(1)), totalDurationMinutes: journeys.reduce((sum, j) => sum + j.durationMinutes, 0) }
}
function sameRide(a, b) {
  return a.id === b.id || (a.mode === b.mode && a.startTime === b.startTime && a.endTime === b.endTime && isDeepStrictEqual(a.coordinates[0], b.coordinates[0]))
}
function keepCorrections(previous, incoming) {
  const known = previous.items.filter(item => item.kind === 'journey' && (item.journey.userCorrected || item.journey.reviewDismissed || item.journey.trainRun || item.journey.bus || item.journey.transit || item.journey.transitReview || item.journey.modeReview)).map(item => item.journey)
  return summarize({ ...incoming, items: incoming.items.map(item => {
    if (item.kind !== 'journey') return item
    const match = known.find(journey => sameRide(journey, item.journey))
    if (!match || (item.journey.userCorrected && !match.userCorrected)) return item
    return { kind: 'journey', journey: { ...item.journey, ...match, id: item.journey.id } }
  }) })
}

export class TimelineStore {
  constructor(path) {
    this.db = new DatabaseSync(path)
    this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;
      CREATE TABLE IF NOT EXISTS timeline (id INTEGER PRIMARY KEY CHECK(id=1), days TEXT NOT NULL, imported INTEGER NOT NULL, revision INTEGER NOT NULL, updated_at TEXT NOT NULL);
      INSERT OR IGNORE INTO timeline VALUES (1, '[]', 0, 0, '');
      CREATE TABLE IF NOT EXISTS imports (id TEXT PRIMARY KEY, name TEXT NOT NULL, content TEXT NOT NULL, created_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS operations (id TEXT PRIMARY KEY, result TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS sessions (token_hash TEXT PRIMARY KEY, expires_at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS api_cache (key TEXT PRIMARY KEY, payload TEXT NOT NULL, expires_at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS places (id TEXT PRIMARY KEY, name TEXT NOT NULL, lng REAL NOT NULL, lat REAL NOT NULL, radius INTEGER NOT NULL, category TEXT NOT NULL, created_at TEXT NOT NULL);`)
  }
  /** Places the owner named. Every stay and ride inside one takes its name. */
  places() {
    return this.db.prepare('SELECT * FROM places ORDER BY created_at, id').all().map(row => ({ id: row.id, name: row.name, coordinate: [row.lng, row.lat], radiusMeters: row.radius, category: row.category }))
  }
  snapshot() {
    const row = this.db.prepare('SELECT * FROM timeline WHERE id=1').get()
    return { days: JSON.parse(row.days), hasImportedGoogleTimeline: Boolean(row.imported), revision: row.revision, updatedAt: row.updated_at, hasSource: Boolean(this.db.prepare('SELECT 1 FROM imports LIMIT 1').get()), places: this.places() }
  }
  /**
   * A change the server makes by itself, such as filling in place names. `edit` receives the current days and returns
   * `{ days, changed }`, so it always works on the latest records and never overwrites a change made a moment ago.
   */
  transform(edit) {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const before = this.snapshot()
      const { days, changed } = edit(before.days)
      if (changed > 0) {
        this.db.prepare('UPDATE timeline SET days=?, revision=revision+1, updated_at=? WHERE id=1').run(JSON.stringify(days.map(summarize)), new Date().toISOString())
      }
      this.db.exec('COMMIT')
      return changed
    } catch (error) { this.db.exec('ROLLBACK'); throw error }
  }
  revision() { return this.db.prepare('SELECT revision FROM timeline WHERE id=1').get().revision }
  latestSource() { return this.db.prepare('SELECT * FROM imports ORDER BY created_at DESC LIMIT 1').get() }
  mutate(operation) {
    if (!operation || typeof operation.id !== 'string' || operation.id.length < 1 || operation.id.length > 128) throw new HttpError(400, '저장 요청이 올바르지 않습니다.')
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const done = this.db.prepare('SELECT result FROM operations WHERE id=?').get(operation.id)
      if (done) { this.db.exec('COMMIT'); return { ...this.snapshot(), ...JSON.parse(done.result) } }
      const before = this.snapshot()
      if (operation.kind === 'import' && operation.expectedRevision !== undefined && operation.expectedRevision !== before.revision) throw new HttpError(409, '기록이 변경됐습니다. 최신 기록으로 다시 처리해 주세요.')
      let days = before.days
      let imported = before.hasImportedGoogleTimeline
      let result = {}
      if (operation.kind === 'import' || operation.kind === 'demo') {
        if (!Array.isArray(operation.days) || operation.days.length === 0 || operation.days.length > 15000 || !operation.days.every(validDay)) throw new HttpError(400, '타임라인 형식을 확인해 주세요.')
        if (operation.source) {
          if (typeof operation.source.text !== 'string' || typeof operation.source.name !== 'string') throw new HttpError(400, '원본 파일을 읽을 수 없습니다.')
          try { JSON.parse(operation.source.text) } catch { throw new HttpError(400, '원본 JSON 형식을 확인해 주세요.') }
          const id = createHash('sha256').update(operation.source.text).digest('hex')
          this.db.prepare('INSERT OR IGNORE INTO imports VALUES (?, ?, ?, ?)').run(id, operation.source.name.slice(0, 255), operation.source.text, new Date().toISOString())
        }
        const byDate = new Map(days.map(day => [day.date, day]))
        let mergedCount = 0
        let keptCount = 0
        for (const incoming of operation.days) {
          const previous = byDate.get(incoming.date)
          if (previous && (operation.kind === 'demo' || (!previous.isImported && !previous.isDemo))) { keptCount++; continue }
          const next = operation.kind === 'demo' ? { ...incoming, isDemo: true } : incoming
          byDate.set(next.date, previous ? keepCorrections(previous, next) : summarize(next))
          mergedCount++
        }
        days = [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date))
        if (operation.kind === 'import') imported = true
        result = { mergedCount, keptCount }
      } else if (operation.kind === 'journey' || operation.kind === 'journeys') {
        const changes = operation.kind === 'journey' ? [operation] : operation.changes
        if (!Array.isArray(changes) || changes.length < 1 || changes.length > 200) throw new HttpError(400, '저장할 이동 구간을 확인해 주세요.')
        const byId = new Map()
        for (const change of changes) {
          if (!validJourney(change?.journey) || change.journey.id !== change.segmentId) throw new HttpError(400, '이동 구간 형식을 확인해 주세요.')
          const key = `${change.date}/${change.segmentId}`
          if (byId.has(key)) throw new HttpError(400, '같은 이동 구간이 중복됐습니다.')
          const item = days.find(day => day.date === change.date)?.items.find(item => item.kind === 'journey' && item.journey.id === change.segmentId)
          if (!item) throw new HttpError(409, '이 기록이 다른 기기에서 변경되거나 삭제됐습니다. 최신 기록을 확인해 주세요.')
          if (!isDeepStrictEqual(item.journey, change.before)) throw new HttpError(409, '같은 이동 구간이 다른 기기에서 수정됐습니다. 최신 기록을 확인하고 다시 저장해 주세요.')
          byId.set(key, change.journey)
        }
        days = days.map(day => summarize({ ...day, items: day.items.map(item => item.kind === 'journey' && byId.has(`${day.date}/${item.journey.id}`) ? { kind: 'journey', journey: byId.get(`${day.date}/${item.journey.id}`) } : item) }))
      } else if (operation.kind === 'place') {
        const place = validPlace(operation.place)
        const isNew = !this.db.prepare('SELECT 1 FROM places WHERE id=?').get(place.id)
        if (isNew && this.db.prepare('SELECT COUNT(*) AS count FROM places').get().count >= placeLimit) throw new HttpError(400, `내 장소는 ${placeLimit}곳까지 저장할 수 있습니다.`)
        this.db.prepare(`INSERT INTO places VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET
          name=excluded.name, lng=excluded.lng, lat=excluded.lat, radius=excluded.radius, category=excluded.category`)
          .run(place.id, place.name, place.coordinate[0], place.coordinate[1], place.radiusMeters, place.category, new Date().toISOString())
        const applied = applyKnownPlaces(days, this.places())
        days = applied.days
        result = { staysChanged: applied.staysChanged }
      } else if (operation.kind === 'place-delete') {
        if (typeof operation.placeId !== 'string') throw new HttpError(400, '지울 장소를 확인해 주세요.')
        this.db.prepare('DELETE FROM places WHERE id=?').run(operation.placeId)
        const applied = applyKnownPlaces(days, this.places())
        days = applied.days
        result = { staysChanged: applied.staysChanged }
      } else if (operation.kind === 'clear') {
        if (operation.revision !== before.revision) throw new HttpError(409, '다른 기기에서 기록이 변경됐습니다. 최신 기록을 확인한 뒤 다시 삭제해 주세요.')
        days = []
        imported = false
        this.db.exec('DELETE FROM imports')
      } else throw new HttpError(400, '지원하지 않는 저장 요청입니다.')
      this.db.prepare('UPDATE timeline SET days=?, imported=?, revision=revision+1, updated_at=? WHERE id=1').run(JSON.stringify(days), imported ? 1 : 0, new Date().toISOString())
      this.db.prepare('INSERT INTO operations VALUES (?, ?)').run(operation.id, JSON.stringify(result))
      this.db.exec('COMMIT')
      return { ...this.snapshot(), ...result }
    } catch (error) { this.db.exec('ROLLBACK'); throw error }
  }
  close() { this.db.close() }
}
