import type { DayTimeline, DistanceUnit } from '../../types/waytrace'
import { formatDistance, formatDuration, getDayJourneys, getModeColor } from '../../data/geoUtils'
import { ModeIcon } from '../timeline/TimelineRows'

interface DayRowProps {
  day: DayTimeline
  distanceUnit: DistanceUnit
  isDark: boolean
  showDivider: boolean
  onClick: () => void
}

/** One recorded day, laid out like a row in Flighty's flight list. */
export function DayRow({ day, distanceUnit, isDark, showDivider, onClick }: DayRowProps) {
  const journeys = getDayJourneys(day)
  const modes = Array.from(new Set(journeys.map((j) => j.mode)))
  const dayNumber = String(Number(day.date.slice(-2)))

  return (
    <button type="button" onClick={onClick} className="relative w-full flex items-start gap-3.5 py-3.5 text-left cursor-pointer">
      <div className="w-[46px] shrink-0">
        <div className="text-[28px] font-semibold leading-none tabular-nums">{dayNumber}</div>
        <div className="mt-1 text-[12px] font-semibold" style={{ color: 'var(--wt-text-secondary)' }}>
          {day.weekdayLabel}
        </div>
      </div>

      <div className="flex-1 min-w-0 space-y-[5px]">
        <div className="flex items-center gap-1.5">
          <span className="text-[12px] font-semibold tabular-nums truncate" style={{ color: 'var(--wt-text-secondary)' }}>
            구간 {journeys.length}개 · {formatDistance(day.totalDistanceKm, distanceUnit)} · {formatDuration(day.totalDurationMinutes)}
          </span>
          <span className="flex-1" />
          {modes.map((mode) => (
            <span key={mode} style={{ color: getModeColor(mode, undefined, isDark) }}>
              <ModeIcon mode={mode} className="w-3 h-3" />
            </span>
          ))}
        </div>
        <div className="text-[16px] font-bold leading-snug line-clamp-2">{day.title}</div>
        <div className="text-[12px] truncate" style={{ color: 'var(--wt-text-secondary)' }}>
          {day.summaryRoute}
        </div>
      </div>

      {showDivider && <div className="absolute bottom-0 right-0 left-[60px] h-px" style={{ backgroundColor: 'var(--wt-border)' }} />}
    </button>
  )
}
