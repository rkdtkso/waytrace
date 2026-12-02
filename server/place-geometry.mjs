/** Names the importers use while the real place is still unknown. */
const PLACEHOLDER_NAMES = new Set(['출발 지점', '도착 지점', '경로 시작', '경로 종료', '출발', '도착', ''])
export const DEFAULT_SUMMARY = 'Google Timeline JSON에서 복원됨'

export const isPlaceholder = name => PLACEHOLDER_NAMES.has(String(name ?? '').trim())

export function metersBetween(a, b) {
  const radians = Math.PI / 180
  const h = Math.sin((b[1] - a[1]) * radians / 2) ** 2 + Math.cos(a[1] * radians) * Math.cos(b[1] * radians) * Math.sin((b[0] - a[0]) * radians / 2) ** 2
  return 12742017.6 * Math.asin(Math.min(1, Math.sqrt(h)))
}

export const endpointsOf = journey => [journey.coordinates[0], journey.coordinates[journey.coordinates.length - 1]]

/** A stay carries a real name once it was looked up or given by a known place. */
export const hasRealName = stay => Boolean(stay.geocoded || stay.placeId)

/** The first three different places of a day, written as "A → B → C". */
export function summaryRouteOf(items) {
  const names = items.flatMap(item => (item.kind === 'stay' && hasRealName(item.stay) ? [item.stay.placeName] : []))
  return [...new Set(names)].slice(0, 3).join(' → ')
}
