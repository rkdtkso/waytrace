import { useMemo, useState } from 'react'
import { ChevronRight, FileJson, ListChecks, Search, X } from 'lucide-react'
import { useWaytrace } from '../../context/WaytraceContext'
import { formatDistance, formatDuration, getDayJourneys, getModeColor, getModeLabel } from '../../data/geoUtils'
import { searchableText } from '../../data/searchDays'
import { computeStats, describeModes, periodKeyOf, periodLabel, type PeriodStats } from '../../data/stats'
import type { DayTimeline, DistanceUnit, TransportMode } from '../../types/waytrace'
import { DataField } from '../ui/DataField'
import { DayCard } from '../ui/DayCard'
import { HeaderButton, PageHeader } from '../ui/PageHeader'
import { Segmented } from '../ui/Segmented'

type Granularity = 'day' | 'month' | 'year'
type ModeFilter = 'all' | TransportMode

const FILTER_MODES: ModeFilter[] = ['all', 'flight', 'train', 'bus', 'subway', 'walk']

function monthTitle(monthKey: string): string {
  const [year, month] = monthKey.split('-').map(Number)
  return `${year}년 ${month}월`
}

interface GroupCardProps {
  label: string
  stats: PeriodStats
  distanceUnit: DistanceUnit
  onClick: () => void
}

function GroupCard({ label, stats, distanceUnit, onClick }: GroupCardProps) {
  return (
    <button type="button" onClick={onClick} className="card card-interactive min-w-0 p-4 text-left sm:p-5">
      <div className="flex items-center gap-4">
        <div className="min-w-0 flex-1">
          <div className="text-[18px] font-bold">{label}</div>
          <div className="truncate text-[13px]" style={{ color: 'var(--wt-text-secondary)' }}>
            {stats.dayCount}일 기록 · {describeModes(stats)}
          </div>
        </div>
        <ChevronRight className="h-4 w-4 shrink-0" style={{ color: 'var(--wt-text-tertiary)' }} />
      </div>
      <div className="mt-4 flex flex-wrap gap-3">
        <DataField label="거리" value={formatDistance(stats.distanceKm, distanceUnit)} valueClassName="text-[16px]" />
        <DataField label="이동" value={`${stats.tripCount}회`} valueClassName="text-[16px]" />
        <DataField label="이동 시간" value={formatDuration(stats.durationMinutes)} valueClassName="text-[16px]" />
      </div>
    </button>
  )
}

export function ExploreScreen() {
  const { days, settings, isDark, navigateToDayOnTimeline, openImporter, reviewCount, setActiveTab } = useWaytrace()
  const [granularity, setGranularity] = useState<Granularity>('day')
  const [query, setQuery] = useState('')
  const [modeFilter, setModeFilter] = useState<ModeFilter>('all')

  const matchingQuery = useMemo(() => {
    const needle = query.trim().toLowerCase()
    return days.filter((day) => needle === '' || searchableText(day).includes(needle))
  }, [days, query])

  const modeCounts = useMemo(() => {
    const counts = new Map<ModeFilter, number>([['all', matchingQuery.length]])
    for (const mode of FILTER_MODES.slice(1)) counts.set(mode, matchingQuery.filter((day) => getDayJourneys(day).some((journey) => journey.mode === mode)).length)
    return counts
  }, [matchingQuery])

  const filteredDays = useMemo(() => matchingQuery.filter((day) => modeFilter === 'all' || getDayJourneys(day).some((journey) => journey.mode === modeFilter)), [matchingQuery, modeFilter])

  const daysByMonth = useMemo(() => {
    const groups = new Map<string, DayTimeline[]>()
    for (const day of [...filteredDays].sort((a, b) => b.date.localeCompare(a.date))) {
      const monthKey = day.date.slice(0, 7)
      groups.set(monthKey, [...(groups.get(monthKey) ?? []), day])
    }
    return Array.from(groups.entries())
  }, [filteredDays])

  const summary = useMemo(() => computeStats(days), [days])

  /** One card for every month or year that holds records, newest first. */
  const groups = useMemo(() => {
    const period = granularity === 'year' ? 'year' : 'month'
    const byKey = new Map<string, DayTimeline[]>()
    for (const day of days) {
      const key = periodKeyOf(day.date, period)
      byKey.set(key, [...(byKey.get(key) ?? []), day])
    }
    return [...byKey.entries()].sort((a, b) => b[0].localeCompare(a[0])).map(([key, groupDays]) => ({
      key,
      label: periodLabel(period, key),
      firstDate: [...groupDays].sort((x, y) => x.date.localeCompare(y.date))[0].date,
      stats: computeStats(groupDays),
    }))
  }, [days, granularity])

  return (
    <div>
      <PageHeader
        title="이동 기록"
        subtitle={`기록한 ${days.length}일 · 총 ${formatDistance(summary.distanceKm, settings.distanceUnit)} · 이동 ${summary.tripCount}회`}
        actions={
          <>
            {reviewCount > 0 && (
              <HeaderButton onClick={() => setActiveTab('review')}>
                <ListChecks className="w-4 h-4" />
                확인 필요 {reviewCount}건
              </HeaderButton>
            )}
            <HeaderButton onClick={openImporter}>
              <FileJson className="w-4 h-4" />
              가져오기
            </HeaderButton>
          </>
        }
      />

      <div className="grid min-w-0 grid-cols-1 gap-6 lg:grid-cols-[300px_minmax(0,1fr)]">
        <aside className="card min-w-0 space-y-3 p-3 sm:p-4 lg:sticky lg:top-[var(--top)] lg:space-y-5 lg:self-start lg:p-5">
          <div className="flex items-center gap-2 rounded-xl px-3.5 py-2.5 focus-within:[box-shadow:0_0_0_2px_var(--wt-accent)]" style={{ backgroundColor: 'var(--wt-bg-secondary)' }}>
            <Search className="w-4 h-4 shrink-0" style={{ color: 'var(--wt-text-tertiary)' }} />
            <input
              type="text"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="날짜, 장소, 노선 검색"
              className="bare-input min-w-0 w-full bg-transparent text-[16px]"
            />
            {query && (
              <button type="button" onClick={() => setQuery('')} aria-label="검색어 지우기" className="cursor-pointer" style={{ color: 'var(--wt-text-tertiary)' }}>
                <X className="w-4 h-4" />
              </button>
            )}
          </div>

          <Segmented
            options={[
              { id: 'day', label: '일별' },
              { id: 'month', label: '월별' },
              { id: 'year', label: '연도별' },
            ]}
            value={granularity}
            onChange={setGranularity}
          />

          {granularity === 'day' && (
            <div>
              <div className="field-label mb-2 hidden lg:block">교통수단</div>
              <div className="no-scrollbar -mx-1 flex gap-2 overflow-x-auto px-1 lg:mx-0 lg:block lg:space-y-0.5 lg:overflow-visible lg:px-0">
                {FILTER_MODES.map((mode) => {
                  const isSelected = modeFilter === mode
                  return (
                    <button
                      key={mode}
                      type="button"
                      onClick={() => setModeFilter(mode)}
                      aria-pressed={isSelected}
                      className="flex shrink-0 items-center gap-2 rounded-full px-3.5 py-2 text-[14px] cursor-pointer lg:w-full lg:rounded-xl lg:px-3"
                      style={{
                        backgroundColor: isSelected ? 'color-mix(in srgb, var(--wt-text-primary) 10%, transparent)' : 'color-mix(in srgb, var(--wt-text-primary) 4%, transparent)',
                        fontWeight: isSelected ? 700 : 500,
                        color: isSelected ? 'var(--wt-text-primary)' : 'var(--wt-text-secondary)',
                      }}
                    >
                      {mode === 'all' ? null : <span className="h-2 w-2 rounded-full" style={{ backgroundColor: getModeColor(mode, undefined, isDark) }} />}
                      <span className="text-left lg:flex-1">{mode === 'all' ? '전체' : getModeLabel(mode)}</span>
                      <span className="text-[13px] tabular-nums" style={{ color: 'var(--wt-text-tertiary)' }}>
                        {modeCounts.get(mode) ?? 0}
                      </span>
                    </button>
                  )
                })}
              </div>
            </div>
          )}
        </aside>

        <div className="min-w-0 space-y-8">
          {granularity === 'day' &&
            (filteredDays.length === 0 ? (
              <div className="card py-16 text-center">
                <p className="text-[16px] font-semibold">일치하는 기록이 없습니다</p>
                <p className="mt-1 text-[13px]" style={{ color: 'var(--wt-text-secondary)' }}>
                  검색어나 교통수단 필터를 바꿔 보세요.
                </p>
              </div>
            ) : (
              daysByMonth.map(([monthKey, monthDays]) => (
                <section key={monthKey}>
                  <div className="mb-3 flex items-baseline justify-between">
                    <h2 className="text-[20px] font-bold">{monthTitle(monthKey)}</h2>
                    <span className="text-[13px]" style={{ color: 'var(--wt-text-secondary)' }}>
                      {monthDays.length}일
                    </span>
                  </div>
                  <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
                    {monthDays.map((day) => (
                      <DayCard key={day.date} day={day} distanceUnit={settings.distanceUnit} isDark={isDark} onClick={() => navigateToDayOnTimeline(day.date)} />
                    ))}
                  </div>
                </section>
              ))
            ))}

          {granularity !== 'day' && (
            <div className="grid grid-cols-1 gap-3 sm:gap-4 xl:grid-cols-2">
              {groups.map((group) => (
                <GroupCard key={group.key} label={group.label} stats={group.stats} distanceUnit={settings.distanceUnit} onClick={() => navigateToDayOnTimeline(group.firstDate)} />
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
