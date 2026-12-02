import type { DayTimeline, JourneySegment, MyPlace } from '../types/waytrace'

export interface SharedTimeline {
  days: DayTimeline[]
  hasImportedGoogleTimeline: boolean
  revision: number
  updatedAt: string
  hasSource: boolean
  places: MyPlace[]
}
export interface ServerSession {
  authenticated: true
  providers: { tago: boolean; opensky: boolean; codex?: boolean }
  timeline: SharedTimeline
}
export interface OriginalTimelineFile { name: string; text: string }
export interface JourneyChange { date: string; segmentId: string; before: JourneySegment; journey: JourneySegment }
export type TimelineOperation =
  | { kind: 'import' | 'demo'; days: DayTimeline[]; source?: OriginalTimelineFile; expectedRevision?: number }
  | { kind: 'journey'; date: string; segmentId: string; before: JourneySegment; journey: JourneySegment }
  | { kind: 'journeys'; changes: JourneyChange[] }
  | { kind: 'place'; place: MyPlace }
  | { kind: 'place-delete'; placeId: string }
  | { kind: 'clear'; revision: number }

export class ServerError extends Error {
  constructor(message: string, readonly status: number) { super(message) }
}
export async function serverRequest<T>(path: string, options: RequestInit = {}): Promise<T> {
  let response: Response
  try {
    response = await fetch(path, { ...options, credentials: 'same-origin', cache: 'no-store', headers: { 'Content-Type': 'application/json', ...options.headers } })
  } catch { throw new ServerError('서버에 연결하지 못했습니다. 연결을 확인하고 다시 시도해 주세요.', 0) }
  const payload = await response.json().catch(() => null)
  if (!response.ok) throw new ServerError(payload?.error || '서버 요청을 완료하지 못했습니다.', response.status)
  if (!payload) throw new ServerError('서버의 응답을 읽지 못했습니다.', 502)
  return payload as T
}
