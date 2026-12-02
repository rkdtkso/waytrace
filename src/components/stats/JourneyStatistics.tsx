import { useEffect, useMemo, useState } from 'react'
import { ChevronLeft, ChevronRight, TramFront } from 'lucide-react'
import { useWaytrace } from '../../context/WaytraceContext'
import { formatDistance, formatDuration, getDayJourneys, getModeColor, getModeLabel } from '../../data/geoUtils'
import { availablePeriodKeys, computeStats, daysInPeriod, periodLabel, shortDate, type StatsPeriod } from '../../data/stats'
import type { TransportMode } from '../../types/waytrace'
import { TimelineMap } from '../map/TimelineMap'
import { ModeIcon } from '../timeline/TimelineRows'
import { DataField } from '../ui/DataField'
import { PageHeader } from '../ui/PageHeader'
import { Panel, SectionHeader } from '../ui/Panel'
import { Segmented } from '../ui/Segmented'

const EARTH_CIRCUMFERENCE_KM = 40075
const MOON_DISTANCE_KM = 384400
const SEOUL_BUSAN_DISTANCE_KM = 325
const WEEKDAY_SYMBOLS = ['월', '화', '수', '목', '금', '토', '일']

function formatRatio(ratio: number): string {
  if (ratio >= 10) return `${ratio.toFixed(0)}배`
  if (ratio >= 0.1) return `${ratio.toFixed(1)}배`
  if (ratio >= 0.01) return `${ratio.toFixed(2)}배`
  return `${ratio.toFixed(3)}배`
}

interface ComparisonBarProps {
  icon: React.ReactNode
  color: string
  title: string
  ratio: number
}

/** Bar with an icon at its leading end. The fill shows the ratio up to a full bar. */
function ComparisonBar({ icon, color, title, ratio }: ComparisonBarProps) {
  const fillRatio = Math.min(1, ratio)
  return (
    <div className="relative h-[42px] rounded-full overflow-hidden" style={{ backgroundColor: 'color-mix(in srgb, var(--wt-text-primary) 9%, transparent)' }}>
      <div className="absolute inset-y-0 left-0 rounded-full" style={{ backgroundColor: `color-mix(in srgb, ${color} 20%, transparent)`, width: `max(42px, ${fillRatio * 100}%)` }} />
      <div className="relative h-full flex items-center justify-between">
        <span className="w-[42px] h-[42px] rounded-full overflow-hidden flex items-center justify-center" style={{ color, boxShadow: 'inset 0 0 0 1px rgb(var(--glass-edge-hi) / 0.4)' }}>
          {icon}
        </span>
        <span className="pr-4 text-[13px] font-bold tabular-nums">
          {title} {formatRatio(ratio)}
        </span>
      </div>
    </div>
  )
}

function PlanetIcon({ name }: { name: 'EarthPlanet' | 'MoonPlanet' }) {
  return <img src={`/art/${name}.png`} alt="" className="w-full h-full object-cover" />
}

interface ListRowProps {
  icon?: React.ReactNode
  label: string
  value: string
  /** A smaller line under the value, such as the date of a record. */
  note?: string
  showDivider: boolean
}

function ListRow({ icon, label, value, note, showDivider }: ListRowProps) {
  return (
    <div className="relative flex items-baseline gap-3 py-3">
      {icon}
      <span className={`${icon ? 'text-[15px]' : 'text-[13.5px]'}`} style={icon ? undefined : { color: 'var(--wt-text-secondary)' }}>
        {label}
      </span>
      <span className="flex-1" />
      <span className="text-right">
        <span className="block text-[14px] font-semibold tabular-nums">{value}</span>
        {note && <span className="block text-[12px] tabular-nums" style={{ color: 'var(--wt-text-secondary)' }}>{note}</span>}
      </span>
      {showDivider && <div className="absolute bottom-0 right-0 h-px" style={{ left: icon ? 36 : 0, backgroundColor: 'var(--wt-border)' }} />}
    </div>
  )
}

export function JourneyStatistics() {
  const { days, settings, isDark } = useWaytrace()
  const [period, setPeriod] = useState<StatsPeriod>('month')
  const [keyIndex, setKeyIndex] = useState(0)
  const [mapModeFilter, setMapModeFilter] = useState<'all' | TransportMode>('all')

  const keys = useMemo(() => availablePeriodKeys(days, period), [days, period])
  // The index counts back from the newest month or year that holds records.
  useEffect(() => setKeyIndex(0), [period])
  const key = period === 'all' ? 'all' : keys[Math.min(keyIndex, Math.max(0, keys.length - 1))] ?? ''
  const periodDays = useMemo(() => daysInPeriod(days, period, key), [days, period, key])
  const stats = useMemo(() => computeStats(periodDays), [periodDays])
  const label = periodLabel(period, key)

  const overviewSegments = useMemo(() => {
    const journeys = periodDays.flatMap((day) => getDayJourneys(day))
    return mapModeFilter === 'all' ? journeys : journeys.filter((journey) => journey.mode === mapModeFilter)
  }, [periodDays, mapModeFilter])

  const distanceParts = formatDistance(stats.distanceKm, settings.distanceUnit).split(' ')
  const weekdayPeak = Math.max(1, ...stats.weekdayTrips)
  const hasPlaces = stats.cityCount > 0

  const modeShares: { mode: TransportMode; count: number }[] = [
    { mode: 'train', count: stats.modeTrips.train },
    { mode: 'subway', count: stats.modeTrips.subway },
    { mode: 'bus', count: stats.modeTrips.bus },
    { mode: 'flight', count: stats.modeTrips.flight },
  ]
  const shareTotal = Math.max(1, modeShares.reduce((sum, share) => sum + share.count, 0))

  const modeRows: { mode: TransportMode; label: string; value: string }[] = [
    { mode: 'train', label: '철도 탑승', value: `${stats.modeTrips.train}회` },
    { mode: 'subway', label: '지하철 탑승', value: `${stats.modeTrips.subway}회` },
    { mode: 'bus', label: '버스 탑승', value: `${stats.modeTrips.bus}회` },
    { mode: 'flight', label: '항공편 탑승', value: `${stats.modeTrips.flight}회` },
    { mode: 'car', label: '자동차 이동 거리', value: formatDistance(stats.carDistanceKm, settings.distanceUnit) },
    { mode: 'walk', label: '도보 이동 거리', value: formatDistance(stats.walkDistanceKm, settings.distanceUnit) },
  ]

  const records: { label: string; value: string; note?: string }[] = [
    ...stats.topRailLines.slice(0, 1).map((line) => ({ label: '많이 탄 철도·지하철 노선', value: `${line.name} · ${line.count}회` })),
    ...(stats.longestRail ? [{ label: '가장 긴 철도 이동', value: `${stats.longestRail.label} (${formatDistance(stats.longestRail.km, settings.distanceUnit)})`, note: shortDate(stats.longestRail.date) }] : []),
    ...(stats.longestFlight ? [{ label: '가장 긴 비행', value: `${stats.longestFlight.label} (${formatDistance(stats.longestFlight.km, settings.distanceUnit)})`, note: shortDate(stats.longestFlight.date) }] : []),
  ]

  const busColor = getModeColor('bus', undefined, isDark)
  const maxBusCount = Math.max(1, stats.topBusRoutes[0]?.count ?? 1)
  const accent = 'var(--wt-accent)'
  const stepButton = 'press flex h-10 w-10 items-center justify-center rounded-full cursor-pointer disabled:opacity-30'

  return (
    <div>
      <PageHeader
        title="이동 통계"
        subtitle={`${label} · ${stats.dayCount}일 · 이동 ${stats.tripCount}회${hasPlaces ? ` · 도시 ${stats.cityCount}곳 · ${stats.countryCount}개국` : ''}`}
        actions={
          <>
            {period !== 'all' && (
              <div className="map-chip flex items-center p-0.5">
                <button type="button" aria-label="이전 기간" disabled={keyIndex >= keys.length - 1} onClick={() => setKeyIndex((index) => index + 1)} className={stepButton}>
                  <ChevronLeft className="h-5 w-5" />
                </button>
                <button type="button" aria-label="다음 기간" disabled={keyIndex <= 0} onClick={() => setKeyIndex((index) => index - 1)} className={stepButton}>
                  <ChevronRight className="h-5 w-5" />
                </button>
              </div>
            )}
            <div className="map-chip w-[220px] p-1" style={{ '--r': '16px' } as React.CSSProperties}>
              <Segmented
                options={[
                  { id: 'month', label: '월간' },
                  { id: 'year', label: '연간' },
                  { id: 'all', label: '전체' },
                ]}
                value={period}
                onChange={setPeriod}
              />
            </div>
          </>
        }
      />

      {days.length === 0 ? (
        <Panel strong>
          <p className="py-10 text-center text-[15px]" style={{ color: 'var(--wt-text-secondary)' }}>
            아직 이동 기록이 없습니다. 기록 탭에서 Google Timeline을 가져와 주세요.
          </p>
        </Panel>
      ) : (
        <div className="grid gap-4 sm:gap-5 xl:grid-cols-12">
          <Panel strong className="xl:col-span-12">
            <div className="grid gap-6 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:gap-8">
              <div className="flex flex-col">
                <div className="flex items-center justify-between text-[12px]" style={{ color: 'var(--wt-text-secondary)' }}>
                  <span className="font-extrabold tracking-[0.16em]">WAYTRACE</span>
                  <span className="font-semibold">{label}</span>
                </div>

                <div className="mt-4 sm:mt-6">
                  <div className="field-label">총 이동 거리</div>
                  <div className="mt-1.5 flex items-baseline gap-2">
                    <span className="numeral text-[56px] leading-none sm:text-[76px]">{distanceParts[0]}</span>
                    <span className="text-[20px] font-medium" style={{ color: 'var(--wt-text-secondary)' }}>
                      {distanceParts[1]}
                    </span>
                  </div>
                </div>

                <div className="mt-5 grid grid-cols-2 gap-4 sm:mt-6 sm:grid-cols-4">
                  <DataField label="이동 시간" value={formatDuration(stats.durationMinutes)} valueClassName="text-[17px]" />
                  <DataField label="이동" value={`${stats.tripCount}회`} valueClassName="text-[17px]" />
                  {hasPlaces && <DataField label="도시" value={`${stats.cityCount}곳`} valueClassName="text-[17px]" />}
                  {hasPlaces && <DataField label="국가" value={`${stats.countryCount}개국`} valueClassName="text-[17px]" />}
                </div>

                <div className="mt-6 space-y-3 sm:mt-8">
                  <ComparisonBar icon={<TramFront className="h-[18px] w-[18px]" />} color={getModeColor('train', undefined, isDark)} title="서울–부산 거리" ratio={stats.distanceKm / SEOUL_BUSAN_DISTANCE_KM} />
                  <ComparisonBar icon={<PlanetIcon name="EarthPlanet" />} color={getModeColor('flight')} title="지구 한 바퀴" ratio={stats.distanceKm / EARTH_CIRCUMFERENCE_KM} />
                  <ComparisonBar icon={<PlanetIcon name="MoonPlanet" />} color={getModeColor('unknown')} title="달까지 거리" ratio={stats.distanceKm / MOON_DISTANCE_KM} />
                </div>
              </div>

              <div className="relative min-h-[300px] overflow-hidden rounded-[18px] lg:min-h-[360px]">
                <TimelineMap segments={overviewSegments} topPadding={40} bottomPadding={96} leftPadding={40} rightPadding={40} isDark={isDark} paletteId={settings.palette} mapStyle={settings.mapStyle} thinOverviewMode={true} dimUnselected={false} />
                <div className="no-scrollbar absolute inset-x-0 bottom-9 flex items-center gap-2 overflow-x-auto px-3">
                  {(['all', 'flight', 'train', 'bus', 'subway'] as const).map((mode) => {
                    const isActive = mapModeFilter === mode
                    const activeColor = mode === 'all' ? accent : getModeColor(mode, undefined, isDark)
                    return (
                      <button
                        key={mode}
                        type="button"
                        onClick={() => setMapModeFilter(mode)}
                        aria-pressed={isActive}
                        className="map-chip press shrink-0 px-4 py-2.5 text-[13px] font-semibold cursor-pointer"
                        style={isActive ? { color: activeColor, boxShadow: `inset 0 0 0 1.5px ${activeColor}` } : undefined}
                      >
                        {mode === 'all' ? '전체' : getModeLabel(mode)}
                      </button>
                    )
                  })}
                </div>
              </div>
            </div>
          </Panel>

          <Panel className="xl:col-span-4">
            <SectionHeader title="요일별 이동" trailing="이동 횟수" />
            <div className="flex h-[150px] items-end gap-2 sm:gap-3">
              {stats.weekdayTrips.map((count, index) => (
                <div key={WEEKDAY_SYMBOLS[index]} className="flex flex-1 flex-col items-center justify-end gap-1.5">
                  <span className="h-4 text-[12px] font-semibold tabular-nums" style={{ color: 'var(--wt-text-secondary)' }}>
                    {count > 0 ? count : ''}
                  </span>
                  <div className="w-full rounded-[6px]" style={{ height: Math.max(4, (100 * count) / weekdayPeak), backgroundColor: accent, opacity: count === weekdayPeak && count > 0 ? 1 : 0.28 }} />
                  <span className="text-[12px] font-semibold" style={{ color: 'var(--wt-text-secondary)' }}>
                    {WEEKDAY_SYMBOLS[index]}
                  </span>
                </div>
              ))}
            </div>
          </Panel>

          <Panel className="xl:col-span-4">
            <SectionHeader title="이동 수단 비율" trailing="탑승 횟수 기준" />
            {modeShares.every((share) => share.count === 0) ? (
              <p className="text-[13.5px]" style={{ color: 'var(--wt-text-secondary)' }}>
                이 기간에는 철도·지하철·버스·항공 탑승 기록이 없습니다.
              </p>
            ) : (
              <>
                <div className="flex h-3.5 gap-[3px]">
                  {modeShares
                    .filter((share) => share.count > 0)
                    .map((share) => (
                      <div key={share.mode} className="rounded-[4px]" style={{ flexGrow: share.count / shareTotal, flexBasis: 6, backgroundColor: getModeColor(share.mode, undefined, isDark) }} />
                    ))}
                </div>
                <div className="mt-5 grid grid-cols-2 gap-x-4 gap-y-3">
                  {modeShares.map((share) => (
                    <div key={share.mode} className="flex items-center gap-2 text-[13.5px]">
                      <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: getModeColor(share.mode, undefined, isDark) }} />
                      <span className="flex-1" style={{ color: 'var(--wt-text-secondary)' }}>
                        {getModeLabel(share.mode)}
                      </span>
                      <span className="font-semibold tabular-nums">{share.count}회</span>
                    </div>
                  ))}
                </div>
              </>
            )}
          </Panel>

          <Panel className="xl:col-span-4">
            <SectionHeader title="교통수단별" />
            {modeRows.map((row, index) => (
              <ListRow
                key={row.mode}
                icon={
                  <span className="flex w-6 justify-center self-center" style={{ color: getModeColor(row.mode, undefined, isDark) }}>
                    <ModeIcon mode={row.mode} className="h-4 w-4" />
                  </span>
                }
                label={row.label}
                value={row.value}
                showDivider={index < modeRows.length - 1}
              />
            ))}
          </Panel>

          {stats.topBusRoutes.length > 0 && (
            <Panel className={records.length > 0 ? 'xl:col-span-6' : 'xl:col-span-12'}>
              <SectionHeader title="가장 많이 탄 버스" trailing="노선이 확인된 탑승 기준" />
              <div className="space-y-4">
                {stats.topBusRoutes.map((item, index) => (
                  <div key={`${item.route}-${index}`} className="space-y-[7px]">
                    <div className="flex items-center gap-2.5">
                      <span className="w-4 text-[13px] font-bold tabular-nums" style={{ color: 'var(--wt-text-secondary)' }}>
                        {index + 1}
                      </span>
                      <span className="mode-badge flex min-h-[22px] items-center rounded-[7px] px-1.5 text-[12px] font-bold tabular-nums" style={{ '--mode-color': busColor } as React.CSSProperties}>
                        {item.route}
                      </span>
                      <span className="text-[13px]" style={{ color: 'var(--wt-text-secondary)' }}>
                        {item.region}
                      </span>
                      <span className="flex-1" />
                      <span className="text-[14px] font-semibold tabular-nums">{item.count}회</span>
                    </div>
                    <div className="h-1.5 overflow-hidden rounded-full" style={{ backgroundColor: 'color-mix(in srgb, var(--wt-text-primary) 10%, transparent)' }}>
                      <div className="h-full rounded-full" style={{ width: `${(item.count / maxBusCount) * 100}%`, backgroundColor: busColor }} />
                    </div>
                  </div>
                ))}
              </div>
            </Panel>
          )}

          {records.length > 0 && (
            <Panel className={stats.topBusRoutes.length > 0 ? 'xl:col-span-6' : 'xl:col-span-12'}>
              <SectionHeader title="기록" />
              {records.map((row, index) => (
                <ListRow key={row.label} label={row.label} value={row.value} note={row.note} showDivider={index < records.length - 1} />
              ))}
            </Panel>
          )}
        </div>
      )}
    </div>
  )
}
