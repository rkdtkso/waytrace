import Foundation
import SQLite3

/// The current recording grows one location batch at a time, independently of the timeline JSON.
final class PendingLocationStore {
    private let url: URL
    private var database: OpaquePointer?

    init(url: URL) { self.url = url }

    deinit { sqlite3_close(database) }

    private func connection() throws -> OpaquePointer {
        if let database { return database }
        try FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
        var handle: OpaquePointer?
        let result = sqlite3_open(url.path, &handle)
        guard result == SQLITE_OK, let handle else {
            sqlite3_close(handle)
            throw NSError(domain: "SQLite", code: Int(result))
        }
        let schema = """
            CREATE TABLE IF NOT EXISTS fixes (
                time REAL PRIMARY KEY, longitude REAL NOT NULL, latitude REAL NOT NULL, accuracy REAL NOT NULL
            )
            """
        let created = sqlite3_exec(handle, schema, nil, nil, nil)
        guard created == SQLITE_OK else {
            sqlite3_close(handle)
            throw NSError(domain: "SQLite", code: Int(created))
        }
        database = handle
        return handle
    }

    private func withStatement<T>(_ sql: String, _ operation: (OpaquePointer) throws -> T) throws -> T {
        let db = try connection()
        var statement: OpaquePointer?
        let result = sqlite3_prepare_v2(db, sql, -1, &statement, nil)
        guard result == SQLITE_OK, let statement else { throw NSError(domain: "SQLite", code: Int(result)) }
        defer { sqlite3_finalize(statement) }
        return try operation(statement)
    }

    private func check(_ result: Int32, expecting expected: Int32) throws {
        guard result == expected else { throw NSError(domain: "SQLite", code: Int(result)) }
    }

    func append(_ fixes: [RecordedLocation]) throws {
        let db = try connection()
        try check(sqlite3_exec(db, "BEGIN IMMEDIATE", nil, nil, nil), expecting: SQLITE_OK)
        do {
            let upsert = """
                INSERT INTO fixes (time, longitude, latitude, accuracy) VALUES (?, ?, ?, ?)
                ON CONFLICT(time) DO UPDATE SET
                    longitude=excluded.longitude, latitude=excluded.latitude, accuracy=excluded.accuracy
                WHERE excluded.accuracy < fixes.accuracy
                """
            try withStatement(upsert) { statement in
                for fix in fixes {
                    sqlite3_bind_double(statement, 1, fix.timestamp.timeIntervalSinceReferenceDate)
                    sqlite3_bind_double(statement, 2, fix.coordinate.longitude)
                    sqlite3_bind_double(statement, 3, fix.coordinate.latitude)
                    sqlite3_bind_double(statement, 4, fix.horizontalAccuracy)
                    try check(sqlite3_step(statement), expecting: SQLITE_DONE)
                    sqlite3_reset(statement)
                }
            }
            try check(sqlite3_exec(db, "COMMIT", nil, nil, nil), expecting: SQLITE_OK)
        } catch {
            sqlite3_exec(db, "ROLLBACK", nil, nil, nil)
            throw error
        }
    }

    func samples() throws -> [RecordedLocation] {
        try withStatement("SELECT time, longitude, latitude, accuracy FROM fixes ORDER BY time") { statement in
            var samples: [RecordedLocation] = []
            var result = sqlite3_step(statement)
            while result == SQLITE_ROW {
                samples.append(RecordedLocation(
                    coordinate: GeoPoint(sqlite3_column_double(statement, 1), sqlite3_column_double(statement, 2)),
                    timestamp: Date(timeIntervalSinceReferenceDate: sqlite3_column_double(statement, 0)),
                    horizontalAccuracy: sqlite3_column_double(statement, 3)
                ))
                result = sqlite3_step(statement)
            }
            try check(result, expecting: SQLITE_DONE)
            return samples
        }
    }

    func summary() throws -> (count: Int, latest: Date?) {
        try withStatement("SELECT (SELECT count(*) FROM fixes), (SELECT max(time) FROM fixes)") { statement in
            try check(sqlite3_step(statement), expecting: SQLITE_ROW)
            let latest = sqlite3_column_type(statement, 1) == SQLITE_NULL ? nil : Date(timeIntervalSinceReferenceDate: sqlite3_column_double(statement, 1))
            return (Int(sqlite3_column_int64(statement, 0)), latest)
        }
    }

    func discard(through date: Date) throws {
        try withStatement("DELETE FROM fixes WHERE time <= ?") { statement in
            sqlite3_bind_double(statement, 1, date.timeIntervalSinceReferenceDate)
            try check(sqlite3_step(statement), expecting: SQLITE_DONE)
        }
    }
}
