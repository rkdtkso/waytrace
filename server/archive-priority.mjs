export const ARCHIVE_PAUSE_BYTES = 20_000_000_000
export const ARCHIVE_RESUME_BYTES = 15_000_000_000

// Hysteresis prevents repeatedly starting/stopping collection around 20 GB.
export function archiveFirst(bytes, paused = false) {
  if (!Number.isFinite(bytes) || bytes < 0) throw Error('Invalid archive backlog')
  return paused ? bytes > ARCHIVE_RESUME_BYTES : bytes > ARCHIVE_PAUSE_BYTES
}
