import type { DayTimeline, DistanceUnit } from '../../types/waytrace'
import { formatDistance, formatDuration, getDayJourneys, getModeColor } from '../../data/geoUtils'
import { ModeIcon } from '../timeline/TimelineRows'

interface DayCardProps {
  day: DayTimeline
  distanceUnit: DistanceUnit
  isDark: boolean
  onClick: () => void
}

/** One recorded day as a card, for the grid of the records page. */
export function DayCard({ day, distanceUnit, isDark, onClick }: DayCardProps) {
  const journeys = getDayJourneys(day)
  const modes = Array.from(new Set(journeys.map((journey) => journey.mode)))

  return (
    <button type="button" onClick={onClick} className="card card-interactive flex min-w-0 w-full gap-5 p-5 text-left">
      <div className="w-[56px] shrink-0">
        <div className="numeral text-[34px] leading-none">{Number(day.date.slice(-2))}</div>
        <div className="mt-1.5 text-[12px] font-semibold" style={{ color: 'var(--wt-text-secondary)' }}>
          {day.weekdayLabel}
        </div>
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <span className="flex items-center gap-1.5">
            {modes.map((mode) => (
              <span key={mode} style={{ color: getModeColor(mode, undefined, isDark) }}>
                <ModeIcon mode={mode} className="w-3.5 h-3.5" />
              </span>
            ))}
          </span>
          <span className="flex-1" />
          <span className="text-[12px] font-semibold tabular-nums" style={{ color: 'var(--wt-text-secondary)' }}>
            {journeys.length}구간
          </span>
        </div>
        <div className="mt-1.5 text-[17px] font-bold leading-snug line-clamp-2">{day.title}</div>
        <div className="mt-1 text-[12.5px] truncate" style={{ color: 'var(--wt-text-secondary)' }}>
          {day.summaryRoute}
        </div>
        <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-[13px] font-semibold tabular-nums">
          <span>{formatDistance(day.totalDistanceKm, distanceUnit)}</span>
          <span style={{ color: 'var(--wt-text-secondary)' }}>{formatDuration(day.totalDurationMinutes)}</span>
        </div>
      </div>
    </button>
  )
}
