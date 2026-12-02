import { CheckCircle2, HelpCircle, Loader2, TrainFront } from 'lucide-react'
import { useState } from 'react'
import { useWaytrace } from '../../context/WaytraceContext'
import { formatDistance, formatDuration, getModeColor, getModeLabel } from '../../data/geoUtils'
import type { JourneySegment } from '../../types/waytrace'
import { TimelineMap } from '../map/TimelineMap'
import type { MapMarkerPin } from '../map/FallbackMap'
import { DataField } from '../ui/DataField'
import { Panel, SectionHeader } from '../ui/Panel'
import { DetailScaffold } from './DetailParts'
import { SubwayTimetablePanel } from './SubwayTimetablePanel'
import { confirmRailJourney, isRailConfirmed, railServiceMark } from '../../data/railReview'
import { distanceMeters, journeyPaths } from '../../data/journeyGeometry'
import { withRailGeometry } from '../../data/railGeometry'

export function RailDetailScreen({ journey, date, dateLabel, onBack }: { journey: JourneySegment; date: string; dateLabel: string; onBack: () => void }) {
  const { settings, isDark, railEstimation, updateJourney, showToast } = useWaytrace()
  const [confirming, setConfirming] = useState(false)
  const color = getModeColor(journey.mode, undefined, isDark)
  const route = journey.transit
  const confirmed = isRailConfirmed(journey)
  const service = railServiceMark(journey)
  const displayJourney = withRailGeometry(journey)
  const hasRailGeometry = displayJourney.geometry?.source === 'rail'
  const missingPath = journeyPaths(displayJourney).length === 0
  const railDistance = hasRailGeometry ? displayJourney.geometry!.paths.reduce((sum, path) => sum + path.reduce((length, point, index) => length + (index ? distanceMeters(path[index - 1], point) : 0), 0), 0) / 1000 : 0
  const confirm = async () => {
    setConfirming(true)
    try { await updateJourney(date, journey.id, previous => confirmRailJourney(previous)); showToast('본인이 확인한 탑승 기록으로 저장했습니다.') }
    catch (error) { showToast(error instanceof Error ? error.message : '저장하지 못했습니다.') }
    finally { setConfirming(false) }
  }
  const run = journey.trainRun
  const routeMarkers: MapMarkerPin[] = route ? route.legs.flatMap((leg, index) => [
    { id: `boarding-${index}`, coordinate: leg.from.coordinate, label: leg.from.name, color, kind: index === 0 ? 'origin' as const : 'stop' as const },
    ...(index === route.legs.length - 1 ? [{ id: 'alighting', coordinate: leg.to.coordinate, label: leg.to.name, color, kind: 'destination' as const }] : []),
  ]) : []
  // The stops of the matched train replace the two ends of the line, so every station it called at shows on the map.
  const runMarkers: MapMarkerPin[] = run ? run.stops.flatMap((stop, index) => stop.coordinate ? [{
    id: `run-stop-${index}`, coordinate: stop.coordinate, label: `${stop.name} ${stop.departureTime ?? stop.arrivalTime ?? ''}`.trim(), color,
    kind: index === 0 ? 'origin' as const : index === run.stops.length - 1 ? 'destination' as const : 'stop' as const,
  }] : []) : []
  const markers = runMarkers.length > 0 ? runMarkers : routeMarkers
  const runName = run ? `${run.family ? 'KTX ' : ''}${run.trainNo}번` : ''
  const title = run ? `${run.boarding.name} → ${run.alighting.name}` : route ? `${route.legs[0].from.name} → ${route.legs.at(-1)!.to.name}` : `${journey.originName} → ${journey.destinationName}`
  return (
    <DetailScaffold eyebrow={`${getModeLabel(journey.mode)} · ${dateLabel}`} title={title} subtitle={run ? `${runName} · ${run.mainLine}` : route?.lineName ?? '노선 미확인'} onBack={onBack}
      mapContent={<TimelineMap paletteId={settings.palette} segments={[journey]} markers={markers} isDark={isDark} mapStyle={settings.mapStyle} dimUnselected={false} />}>
      {run && <Panel>
        <SectionHeader title="열차 운행 정보" trailing="한국철도공사" />
        <div className="flex gap-4">
          <DataField label="열차번호" value={runName} valueClassName="text-[18px]" />
          <DataField label="운행 노선" value={run.mainLine || '-'} valueClassName="text-[15px]" />
          <DataField label="시각표" value={`${run.boarding.time}–${run.alighting.time}`} valueClassName="text-[15px]" />
        </div>
        <div className="mt-4">
          {run.stops.map((stop, index) => (
            <div key={`${stop.name}-${index}`} className="flex items-baseline justify-between gap-3 py-2" style={{ borderTop: index > 0 ? '1px solid var(--wt-border)' : undefined }}>
              <span className={`text-[14px] ${index === 0 || index === run.stops.length - 1 ? 'font-bold' : ''}`}>{stop.name}{index === 0 ? ' · 승차' : index === run.stops.length - 1 ? ' · 하차' : ''}</span>
              <span className="text-[13px] tabular-nums" style={{ color: 'var(--wt-text-secondary)' }}>{[stop.arrivalTime, stop.departureTime].filter(Boolean).join(' → ')}</span>
            </div>
          ))}
        </div>
        <p className="mt-3 text-[12px] leading-relaxed" style={{ color: 'var(--wt-text-secondary)' }}>기록한 출발·도착 시각에 맞는 열차가 시간표에 하나뿐일 때만 표시합니다. 시각표의 계획 시각이며 실제 운행과 다를 수 있습니다.</p>
        <a href="https://www.data.go.kr/data/15125762/openapi.do" target="_blank" rel="noreferrer" className="mt-2 block text-[12px] underline" style={{ color: 'var(--wt-text-secondary)' }}>한국철도공사 열차운행정보</a>
      </Panel>}
      <Panel>
        <SectionHeader title={confirmed ? '확인한 노선' : route ? '추정 노선' : '노선 미확인'} trailing={confirmed ? '본인 확인' : journey.transitReview?.provider === 'codex' ? 'Codex 검토' : undefined} />
        {service && <span className="mode-badge mb-2 inline-flex rounded-lg px-2.5 py-1 text-[13px] font-bold" style={{ '--mode-color': color } as React.CSSProperties}>{service}</span>}
        {route ? route.legs.map((leg, index) => (
          <div key={`${leg.lineId}-${index}`} className="py-3" style={{ borderBottom: '1px solid var(--wt-border)' }}>
            <div className="flex items-center gap-2 font-semibold text-[16px]" style={{ color }}><TrainFront size={17} />{leg.lineName}</div>
            <div className="mt-1 text-[14px]">{leg.from.name} → {leg.to.name}</div>
            <div className="mt-1 text-[12px]" style={{ color: 'var(--wt-text-secondary)' }}>{leg.region}{index > 0 ? confirmed ? ' · 환승' : ' · 환승 후보' : confirmed ? ' · 승차·하차역' : ' · 승차·하차역 후보'}</div>
          </div>
        )) : <p className="text-[14px] leading-relaxed" style={{ color: 'var(--wt-text-secondary)' }}>이동 기록 근처의 역과 연결 가능한 노선을 비교합니다.</p>}
        {confirmed && <p className="mt-4 flex items-center gap-2 text-[14px]" style={{ color }}><CheckCircle2 size={16} />본인이 확인한 탑승 기록입니다.</p>}
        {journey.transitReview && (
          <details className="mt-4 text-[13px] leading-relaxed" style={{ color: 'var(--wt-text-secondary)' }}>
            <summary className="cursor-pointer font-semibold">{confirmed ? '이전 Codex 추정 근거' : 'Codex 판단 근거'}</summary>
            <p className="mt-2 text-[14px]">{journey.transitReview.reason}</p>
          </details>
        )}
        {route && !journey.userCorrected && <button type="button" disabled={confirming || railEstimation.progress.isRunning} onClick={() => void confirm()} className="mt-4 mr-5 inline-flex cursor-pointer items-center gap-2 text-[14px] font-semibold disabled:opacity-50" style={{ color }}><CheckCircle2 size={16} />{confirming ? '저장 중' : '이 노선 탑승 확인'}</button>}
        {!journey.userCorrected && <button type="button" disabled={railEstimation.progress.isRunning} onClick={() => void railEstimation.estimateJourney(date, journey)} className="mt-4 inline-flex items-center gap-2 text-[14px] font-semibold cursor-pointer disabled:opacity-50" style={{ color }}>
          {railEstimation.progress.isRunning ? <Loader2 className="h-4 w-4 animate-spin" /> : <TrainFront size={16} />}{railEstimation.progress.isRunning ? '여러 구간 함께 검토 중' : 'Codex로 노선 검토'}
        </button>}
      </Panel>
      {hasRailGeometry && <Panel>
        <SectionHeader title="선로 기반 이동 경로" trailing={`${formatDistance(railDistance, settings.distanceUnit)} · 점선`} />
        {displayJourney.geometry!.routed ? (
          <p className="text-[13px] leading-relaxed" style={{ color: 'var(--wt-text-secondary)' }}>
            기록된 위치는 듬성듬성해서 직선으로 이어져 있었습니다. 위치 사이 {displayJourney.geometry!.routed!.stretches}곳은 OpenStreetMap의 철도 선로를 따라가는 경로로 바꿨고
            {displayJourney.geometry!.routed!.straight > 0 ? ` 맞는 선로를 찾지 못한 ${displayJourney.geometry!.routed!.straight}곳은 직선으로 남겼습니다.` : ' 모든 구간을 찾았습니다.'} 실제로 탄 선로와 같다고 확인한 것은 아닙니다.
          </p>
        ) : (
          <p className="text-[13px] leading-relaxed" style={{ color: 'var(--wt-text-secondary)' }}>원본에는 중간 위치 기록이 없어 공개된 수서·경부고속선 선로 데이터로 보완했습니다. 실제 탑승 선로와 당시 정차역을 확인한 기록은 아닙니다.</p>
        )}
      </Panel>}
      {missingPath && <Panel>
        <SectionHeader title="이동 경로 미복원" />
        <p className="text-[13px] leading-relaxed" style={{ color: 'var(--wt-text-secondary)' }}>{route ? `${service ?? '노선'} ${confirmed ? '탑승은 확인됐습니다.' : '노선은 추정됐습니다.'} ` : ''}원본에 중간 위치 기록이 없어 지도에는 승차·하차 위치를 표시합니다.</p>
      </Panel>}
      {journey.mode === 'subway' && <SubwayTimetablePanel journey={journey} date={date} color={color} />}
      <Panel>
        <div className="flex flex-wrap gap-x-4 gap-y-3">
          <DataField label="기록 시각" value={`${journey.startTime}–${journey.endTime}`} valueClassName="text-[15px]" />
          <DataField label="이동 시간" value={formatDuration(journey.durationMinutes)} valueClassName="text-[15px]" />
          <DataField label="이동 거리" value={formatDistance(journey.distanceKm, settings.distanceUnit)} valueClassName="text-[15px]" />
          {journey.recordedDistanceKm !== undefined && <DataField label="원본 기록 거리" value={formatDistance(journey.recordedDistanceKm, settings.distanceUnit)} valueClassName="text-[15px]" />}
        </div>
      </Panel>
      {Boolean(journey.transitCandidates?.length) && <Panel>
        <SectionHeader title="비교한 후보" />
        {journey.transitCandidates!.map(candidate => <div key={candidate.id} className="py-3" style={{ borderBottom: '1px solid var(--wt-border)' }}>
          <div className="text-[14px] font-semibold" style={{ color: route?.id === candidate.id ? color : undefined }}>{candidate.lineName}{route?.id === candidate.id ? ' · 선택된 후보' : ''}</div>
          <div className="mt-1 text-[12px]" style={{ color: 'var(--wt-text-secondary)' }}>{candidate.legs[0].from.name} → {candidate.legs.at(-1)!.to.name} · 역까지 {candidate.boardingDistanceMeters}m / {candidate.alightingDistanceMeters}m</div>
        </div>)}
      </Panel>}
      <Panel>
        <div className="flex items-center gap-2 font-semibold text-[14px]"><HelpCircle size={16} />추정 범위</div>
        <p className="mt-2 text-[13px] leading-relaxed" style={{ color: 'var(--wt-text-secondary)' }}>{confirmed ? '본인이 확인한 노선입니다.' : '역과 노선의 연결 정보로 비교한 결과입니다.'} 열차번호·차량·정확한 정차역은 운행 이력이 필요합니다. {hasRailGeometry ? '지도 점선은 공개 선로 데이터로 보완한 추정 경로입니다.' : '지도에는 원본 위치 기록을 표시합니다.'}</p>
        <p className="mt-2 text-[12px] leading-relaxed" style={{ color: 'var(--wt-text-secondary)' }}>한국 전철과 경부 고속철도 주요역, 일본 간토 일부를 포함합니다. 한국 전철역 자료는 2026-04-29 기준에 일부 보정을 더했으며 과거 운행 여부를 보증하지 않습니다.</p>
        <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer" className="mt-2 block text-[12px] underline" style={{ color: 'var(--wt-text-secondary)' }}>일부 역 좌표 © OpenStreetMap contributors</a>
        {hasRailGeometry && <a href="https://brouter.de/brouter/" target="_blank" rel="noreferrer" className="mt-2 block text-[12px] underline" style={{ color }}>선로 형상: © OpenStreetMap contributors · BRouter</a>}
        {[...new Set(route?.legs.map(l => l.source) ?? [])].map(url => <a key={url} href={url} target="_blank" rel="noreferrer" className="mt-2 block text-[12px] underline" style={{ color }}>노선 자료 출처</a>)}
      </Panel>
    </DetailScaffold>
  )
}
