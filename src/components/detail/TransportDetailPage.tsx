import { useState } from 'react'
import { useWaytrace } from '../../context/WaytraceContext'
import { formatDateKorean } from '../../data/geoUtils'
import type { JourneySegment } from '../../types/waytrace'
import { BusDetailScreen } from './BusDetailScreen'
import { FlightDetailScreen } from './FlightDetailScreen'
import { TrainDetailScreen } from './TrainDetailScreen'
import { RailDetailScreen } from './RailDetailScreen'
import { TransportEditModal } from './TransportEditModal'

/** Page of one flight, train ride or bus ride. */
export function TransportDetailPage({ journey }: { journey: JourneySegment }) {
  const { currentDay, closeSegmentDetail, updateJourney, showToast } = useWaytrace()
  const [editOpen, setEditOpen] = useState(false)

  const ownerDate = currentDay?.items.some(item => item.kind === 'journey' && item.journey.id === journey.id) ? currentDay.date : ''
  const dateLabel = ownerDate ? formatDateKorean(ownerDate) : ''
  const screenProps = { journey, dateLabel, onBack: closeSegmentDetail, onEdit: () => setEditOpen(true) }

  return (
    <>
      {journey.mode === 'flight' && <FlightDetailScreen {...screenProps} />}
      {journey.mode === 'train' && journey.train && <TrainDetailScreen {...screenProps} />}
      {(journey.mode === 'subway' || (journey.mode === 'train' && !journey.train)) && <RailDetailScreen journey={journey} date={ownerDate} dateLabel={dateLabel} onBack={closeSegmentDetail} />}
      {journey.mode === 'bus' && <BusDetailScreen {...screenProps} />}
      <TransportEditModal
        key={`${journey.id}-${editOpen ? 'open' : 'closed'}`}
        open={editOpen}
        journey={journey}
        onClose={() => setEditOpen(false)}
        onSave={async (updated) => {
          if (!ownerDate) throw new Error('수정할 기록을 찾지 못했습니다.')
          await updateJourney(ownerDate, updated.id, () => updated)
          showToast('운행편 정보가 서버에 저장되었습니다.')
        }}
      />
    </>
  )
}
