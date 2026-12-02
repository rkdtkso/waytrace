import { useEffect, useRef } from 'react'
import { Bus, ChevronRight, Compass, Loader2, MapPin, TrainFront } from 'lucide-react'
import type { DayTimeline, DistanceUnit, StayRecord, TransportMode } from '../../types/waytrace'
import { formatDistance, formatDuration, getDayJourneys } from '../../data/geoUtils'
import { DataField } from '../ui/DataField'
import { DayRow } from '../ui/DayRow'
import { JourneyTimelineRow, StayTimelineRow } from './TimelineRows'

interface DayPanelProps {
  day: DayTimeline | undefined
  allDays: DayTimeline[]
  isAllDays: boolean
  selectedSegmentId: string | null
  distanceUnit: DistanceUnit
  isDark: boolean
  onSelectSegment: (segmentId: string | null) => void
  onOpenDetail: (segmentId: string) => void
  onSelectDayFromList: (date: string) => void
  onFocusCoordinate: (coord: [number, number]) => void
  onOpenImporter: () => void
  /** Bus rides of the selected day that have no route yet. */
  pendingBusCount: number
  pendingRailCount: number
  onEstimateRailDay: () => void
  isEstimatingRoutes: boolean
  estimatingJourneyId: string | null
  onEstimateDay: () => void
  onEstimateJourney: (journeyId: string) => void
  onChangeJourneyMode: (journeyId: string, mode: TransportMode) => void
  onRenameStay: (stay: StayRecord) => void
}

function EmptyState({ onOpenImporter }: { onOpenImporter: () => void }) {
  return (
    <div className="py-14 text-center">
      <Compass className="w-8 h-8 mx-auto mb-3 opacity-40" style={{ color: 'var(--wt-text-tertiary)' }} />
      <p className="text-[15px] font-semibold">아직 이동 기록이 없습니다</p>
      <p className="text-[12.5px] mt-1" style={{ color: 'var(--wt-text-secondary)' }}>
        Google Timeline JSON을 가져오거나 설정에서 시연 기록을 복원하세요.
      </p>
      <button type="button" onClick={onOpenImporter} className="mt-4 px-5 py-2.5 rounded-full text-[13.5px] font-semibold cursor-pointer" style={{ backgroundColor: 'var(--wt-accent)', color: 'var(--wt-on-accent)' }}>
        Google Timeline 가져오기
      </button>
    </div>
  )
}

interface DaySummaryProps {
  day: DayTimeline | undefined
  allDays: DayTimeline[]
  isAllDays: boolean
  distanceUnit: DistanceUnit
}

/** Three figures at the top of the sheet. They stay visible while the sheet is lowered. */
export function DaySummary({ day, allDays, isAllDays, distanceUnit }: DaySummaryProps) {
  const journeys = day ? getDayJourneys(day) : []
  const items = isAllDays
    ? [
        { label: '기록한 날', value: `${allDays.length}일` },
        { label: '총 거리', value: formatDistance(allDays.reduce((sum, d) => sum + d.totalDistanceKm, 0), distanceUnit) },
        { label: '이동', value: `${allDays.reduce((sum, d) => sum + getDayJourneys(d).length, 0)}회` },
      ]
    : day
    ? [
        { label: '이동 거리', value: formatDistance(day.totalDistanceKm, distanceUnit) },
        { label: '이동 시간', value: formatDuration(day.totalDurationMinutes) },
        { label: '이동', value: `${journeys.length}회` },
      ]
    : []

  return (
    <div className="grid grid-cols-[auto_auto_1fr] gap-x-5 pr-10">
      {items.map((item) => (
        <DataField key={item.label} label={item.label} value={item.value} valueClassName="text-[17px]" />
      ))}
    </div>
  )
}

/** The list inside the sheet. It shows the stays and rides of one day, or every recorded day. */
export function DayPanel({
  day,
  allDays,
  isAllDays,
  selectedSegmentId,
  distanceUnit,
  isDark,
  onSelectSegment,
  onOpenDetail,
  onSelectDayFromList,
  onFocusCoordinate,
  onOpenImporter,
  pendingBusCount,
  pendingRailCount,
  onEstimateRailDay,
  isEstimatingRoutes,
  estimatingJourneyId,
  onEstimateDay,
  onEstimateJourney,
  onChangeJourneyMode,
  onRenameStay,
}: DayPanelProps) {
  const rowRefs = useRef<Record<string, HTMLDivElement | null>>({})

  // A route chosen on the map scrolls its row into view.
  useEffect(() => {
    if (selectedSegmentId) rowRefs.current[selectedSegmentId]?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
  }, [selectedSegmentId])

  return (
    <div className="pt-1">
      <div>
        {isAllDays ? (
          allDays.length === 0 ? (
            <EmptyState onOpenImporter={onOpenImporter} />
          ) : (
            [...allDays]
              .sort((a, b) => b.date.localeCompare(a.date))
              .map((d, index) => (
                <DayRow key={d.date} day={d} distanceUnit={distanceUnit} isDark={isDark} showDivider={index < allDays.length - 1} onClick={() => onSelectDayFromList(d.date)} />
              ))
          )
        ) : !day ? (
          <EmptyState onOpenImporter={onOpenImporter} />
        ) : (
          <div className="pt-3">
            {pendingRailCount > 0 && (
              <button type="button" onClick={onEstimateRailDay} disabled={isEstimatingRoutes} className="mb-3 flex w-full items-center gap-3 rounded-2xl px-4 py-3 text-left cursor-pointer disabled:opacity-60" style={{ backgroundColor: 'var(--wt-bg-secondary)' }}>
                <TrainFront className="h-5 w-5 shrink-0" style={{ color: 'var(--wt-mode-train)' }} />
                <span className="flex-1 text-[14px] font-semibold">철도·지하철 {pendingRailCount}개 함께 추정</span>
                <ChevronRight className="h-4 w-4" />
              </button>
            )}
            {pendingBusCount > 0 && (
              <button
                type="button"
                onClick={onEstimateDay}
                disabled={isEstimatingRoutes}
                className="w-full mb-3 px-4 py-3 rounded-2xl flex items-center gap-3 text-left cursor-pointer disabled:opacity-60"
                style={{ backgroundColor: 'var(--wt-bg-secondary)' }}
              >
                <span className="w-9 h-9 rounded-full flex items-center justify-center shrink-0" style={{ backgroundColor: 'var(--wt-mode-bus)', color: 'var(--wt-mode-bus-on)' }}>
                  {isEstimatingRoutes ? <Loader2 className="w-4 h-4 animate-spin" /> : <Bus className="w-4 h-4" />}
                </span>
                <span className="flex-1 min-w-0">
                  <span className="block text-[14px] font-semibold">버스 {pendingBusCount}건 노선 미확인</span>
                  <span className="block text-[12px]" style={{ color: 'var(--wt-text-secondary)' }}>
                    {isEstimatingRoutes ? '노선을 찾는 중입니다' : '정류소 위치로 탄 노선을 추정합니다'}
                  </span>
                </span>
                <ChevronRight className="w-4 h-4 shrink-0" style={{ color: 'var(--wt-text-tertiary)' }} />
              </button>
            )}

            {getDayJourneys(day).length === 0 && (
              <div className="py-6 text-center">
                <p className="text-[15px] font-semibold">이 날은 이동 기록이 없습니다</p>
                <p className="mt-1 text-[13px]" style={{ color: 'var(--wt-text-secondary)' }}>
                  {day.items.length > 0 ? '머문 곳만 기록됐습니다.' : '위치 기록이 없는 날입니다.'}
                </p>
              </div>
            )}

            {day.items.map((item, index) => {
              if (item.kind === 'stay') {
                return <StayTimelineRow key={item.stay.id} stay={item.stay} isFirst={index === 0} isLast={index === day.items.length - 1} onClick={() => onFocusCoordinate(item.stay.coordinate)} onRename={() => onRenameStay(item.stay)} />
              }
              const journey = item.journey
              const isSelected = selectedSegmentId === journey.id
              return (
                <div
                  key={journey.id}
                  ref={(el) => {
                    rowRefs.current[journey.id] = el
                  }}
                >
                  <JourneyTimelineRow
                    journey={journey}
                    distanceUnit={distanceUnit}
                    isDark={isDark}
                    isSelected={isSelected}
                    onSelect={() => onSelectSegment(isSelected ? null : journey.id)}
                    onOpenDetail={() => onOpenDetail(journey.id)}
                    onEstimateRoute={() => onEstimateJourney(journey.id)}
                    isEstimatingRoute={estimatingJourneyId === journey.id}
                    onChangeMode={(mode) => onChangeJourneyMode(journey.id, mode)}
                  />
                </div>
              )
            })}

            {day.cities.length > 0 && (
              <div className="mt-5 flex items-center justify-center gap-1.5 text-[12px]" style={{ color: 'var(--wt-text-tertiary)' }}>
                <MapPin className="w-3 h-3" />
                <span>방문 도시 · {day.cities.join(' · ')}</span>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
