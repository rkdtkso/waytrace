import { useMemo } from 'react'
import { ChevronRight } from 'lucide-react'
import { useWaytrace } from '../../context/WaytraceContext'
import { formatDuration } from '../../data/geoUtils'
import { CATEGORY_LABELS, countStaysWithin, draftFromFrequentPlace, draftFromPlace, frequentPlaces } from '../../data/myPlaces'
import { Group, Row, SectionTitle } from './SettingsParts'

const SUGGESTION_LIMIT = 6

/** The places the owner named, and the places visited so often that they are worth naming. */
export function MyPlacesSection() {
  const { places, days, openPlaceEditor } = useWaytrace()
  const suggestions = useMemo(() => frequentPlaces(days, SUGGESTION_LIMIT), [days])
  const stayCounts = useMemo(() => places.map((place) => countStaysWithin(days, place.coordinate, place.radiusMeters)), [places, days])

  return (
    <>
      <section>
        <SectionTitle>내 장소</SectionTitle>
        <Group>
          {places.length === 0 ? (
            <Row label="저장한 장소가 없습니다" detail="타임라인에서 체류 옆의 연필을 누르거나 아래 자주 가는 곳에서 이름을 정해 보세요." showDivider={false} />
          ) : (
            places.map((place, index) => (
              <Row
                key={place.id}
                label={place.name}
                detail={`${CATEGORY_LABELS[place.category]} · 체류 ${stayCounts[index]}곳 · 반경 ${place.radiusMeters}m`}
                trailing={<ChevronRight className="h-4 w-4" style={{ color: 'var(--wt-text-tertiary)' }} />}
                onClick={() => openPlaceEditor(draftFromPlace(place))}
                showDivider={index < places.length - 1}
              />
            ))
          )}
        </Group>
      </section>
      {suggestions.length > 0 && (
        <section>
          <SectionTitle>자주 가는 곳</SectionTitle>
          <Group>
            {suggestions.map((place, index) => (
              <Row
                key={place.key}
                label={place.name}
                detail={`${place.visits}번 방문 · 모두 ${formatDuration(place.totalMinutes)}`}
                trailing={<span className="text-[13px] font-semibold" style={{ color: 'var(--wt-accent)' }}>이름 정하기</span>}
                onClick={() => openPlaceEditor(draftFromFrequentPlace(place))}
                showDivider={index < suggestions.length - 1}
              />
            ))}
          </Group>
        </section>
      )}
    </>
  )
}
