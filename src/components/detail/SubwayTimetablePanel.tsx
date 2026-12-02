import { useState } from 'react'
import { Clock } from 'lucide-react'
import type { JourneySegment } from '../../types/waytrace'
import { fetchSubwayTimetable, type SubwayTimetable } from '../../data/subwayTimetable'
import { Panel, SectionHeader } from '../ui/Panel'

interface SubwayTimetablePanelProps {
  journey: JourneySegment
  date: string
  color: string
}

type Loaded = { state: 'idle' } | { state: 'loading' } | { state: 'none' } | { state: 'failed'; message: string } | { state: 'ready'; table: SubwayTimetable }

/** The trains that left the boarding station around the recorded start, and the exits of the station. It is asked for on request. */
export function SubwayTimetablePanel({ journey, date, color }: SubwayTimetablePanelProps) {
  const [loaded, setLoaded] = useState<Loaded>({ state: 'idle' })
  const leg = journey.transit?.legs[0]
  if (!leg || !date) return null

  const load = async () => {
    setLoaded({ state: 'loading' })
    try {
      const table = await fetchSubwayTimetable(leg.from.name, leg.lineName, date, journey.startTime)
      setLoaded(table ? { state: 'ready', table } : { state: 'none' })
    } catch (failure) {
      setLoaded({ state: 'failed', message: failure instanceof Error ? failure.message : '시간표를 불러오지 못했습니다.' })
    }
  }

  return (
    <Panel>
      <SectionHeader title="승차역 시간표" trailing={loaded.state === 'ready' ? loaded.table.dayLabel : undefined} />
      {loaded.state === 'idle' || loaded.state === 'loading' ? (
        <button type="button" onClick={() => void load()} disabled={loaded.state === 'loading'} className="inline-flex min-h-[44px] cursor-pointer items-center gap-2 rounded-full px-5 text-[14px] font-semibold disabled:opacity-60" style={{ backgroundColor: 'var(--wt-bg-secondary)', color }}>
          <Clock className="h-4 w-4" />
          {loaded.state === 'loading' ? '불러오는 중' : `${leg.from.name}역 ${journey.startTime} 전후 열차 보기`}
        </button>
      ) : null}
      {loaded.state === 'none' && <p className="text-[13px]" style={{ color: 'var(--wt-text-secondary)' }}>이 역의 시간표를 찾지 못했습니다.</p>}
      {loaded.state === 'failed' && <p role="alert" className="text-[13px] font-medium" style={{ color: 'rgb(var(--danger))' }}>{loaded.message}</p>}
      {loaded.state === 'ready' && (
        <div>
          <p className="text-[13px]" style={{ color: 'var(--wt-text-secondary)' }}>{loaded.table.stationName} · {loaded.table.lineName} · {journey.startTime} 전후</p>
          {loaded.table.departures.length > 0 ? loaded.table.departures.map((departure, index) => (
            <p key={`${departure.time}-${index}`} className="mt-1.5 text-[14px] tabular-nums">
              <span className="font-semibold">{departure.time}</span> · {departure.towards} 방면
            </p>
          )) : <p className="mt-1.5 text-[13px]" style={{ color: 'var(--wt-text-secondary)' }}>이 시각 전후의 열차가 시간표에 없습니다.</p>}
          {loaded.table.exits.length > 0 && (
            <details className="mt-3 text-[13px]" style={{ color: 'var(--wt-text-secondary)' }}>
              <summary className="cursor-pointer font-semibold">출구별 주변 {loaded.table.exits.length}곳</summary>
              {loaded.table.exits.map((exit, index) => <p key={index} className="mt-1">{exit.exitNo}번 출구 · {exit.place}</p>)}
            </details>
          )}
          <p className="mt-3 text-[12px] leading-relaxed" style={{ color: 'var(--wt-text-secondary)' }}>평소 시간표이며 공휴일과 지연은 반영하지 않습니다. 실제로 탄 열차를 확정하지 않습니다.</p>
          <a href="https://www.data.go.kr/data/15098554/openapi.do" target="_blank" rel="noreferrer" className="mt-2 block text-[12px] underline" style={{ color: 'var(--wt-text-secondary)' }}>국토교통부 TAGO 지하철정보</a>
        </div>
      )}
    </Panel>
  )
}
