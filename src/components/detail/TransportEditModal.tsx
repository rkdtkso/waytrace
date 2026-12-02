import { useState } from 'react'
import { Dialog } from '../ui/Dialog'
import { Check, X } from 'lucide-react'
import type { JourneySegment, TrainType } from '../../types/waytrace'

interface TransportEditModalProps {
  open: boolean
  journey: JourneySegment | null
  onClose: () => void
  onSave: (updated: JourneySegment) => Promise<void>
}

const TRAIN_TYPES: TrainType[] = [
  'KTX',
  'KTX-산천',
  'KTX-이음',
  'KTX-청룡',
  'SRT',
  'AREX 직통',
  '난카이 라피트',
]

export function TransportEditModal({
  open,
  journey,
  onClose,
  onSave,
}: TransportEditModalProps) {
  const [busRoute, setBusRoute] = useState(journey?.bus?.routeNumber ?? '')
  const [busType, setBusType] = useState<string>(journey?.bus?.busType ?? '급행')
  const [vehiclePlate, setVehiclePlate] = useState(journey?.bus?.vehiclePlate ?? '')

  const [trainType, setTrainType] = useState<TrainType>(
    journey?.train?.trainType ?? 'KTX-산천'
  )
  const [trainNumber, setTrainNumber] = useState(journey?.train?.trainNumber ?? '')
  const [rollingStockModel, setRollingStockModel] = useState(
    journey?.train?.rollingStockModel ?? ''
  )
  const [rollingConfirmed, setRollingConfirmed] = useState(
    journey?.train?.rollingStockConfirmed ?? false
  )

  const [airlineName, setAirlineName] = useState(journey?.flight?.airlineName ?? '')
  const [flightNumber, setFlightNumber] = useState(journey?.flight?.flightNumber ?? '')
  const [aircraftModel, setAircraftModel] = useState(journey?.flight?.aircraftModel ?? '')
  const [aircraftConfirmed, setAircraftConfirmed] = useState(
    journey?.flight?.aircraftConfirmed ?? false
  )

  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)
  if (!journey) return null

  const handleSave = async () => {
    if (saving) return
    setSaving(true)
    setSaveError(null)
    try {
      if (journey.mode === 'bus' && journey.bus) {
        await onSave({
          ...journey,
          confidence: 'confirmed',
          userCorrected: true,
          bus: {
            ...journey.bus,
            routeNumber: busRoute.trim() || journey.bus.routeNumber,
            busType,
            vehiclePlate: vehiclePlate.trim() || undefined,
          },
        })
      } else if (journey.mode === 'train' && journey.train) {
        await onSave({
          ...journey,
          confidence: 'confirmed',
          userCorrected: true,
          train: {
            ...journey.train,
            trainType,
            trainNumber: trainNumber.trim() || journey.train.trainNumber,
            rollingStockModel: rollingStockModel.trim() || undefined,
            rollingStockConfirmed: rollingConfirmed,
          },
        })
      } else if (journey.mode === 'flight' && journey.flight) {
        await onSave({
          ...journey,
          confidence: 'confirmed',
          userCorrected: true,
          flight: {
            ...journey.flight,
            airlineName: airlineName.trim() || journey.flight.airlineName,
            flightNumber: flightNumber.trim() || journey.flight.flightNumber,
            aircraftModel: aircraftModel.trim() || journey.flight.aircraftModel,
            aircraftConfirmed,
          },
        })
      }
      onClose()
    } catch (error) { setSaveError(error instanceof Error ? error.message : '저장하지 못했습니다.') }
    finally { setSaving(false) }
  }

  return (
    <Dialog open={open} onClose={onClose} width={600} label="운행편 수정">
          <div className="p-6">
            <div className="flex items-center justify-between mb-4">
              <div>
                <h3 className="text-[17px] font-bold tracking-tight">
                  {journey.mode === 'bus'
                    ? '운행편 수정 (버스)'
                    : journey.mode === 'train'
                    ? '열차 운행편 수정'
                    : '항공편 정보 수정'}
                </h3>
                <p className="text-[12px]" style={{ color: 'var(--wt-text-secondary)' }}>
                  자동 식별된 정보가 다를 경우 직접 수정할 수 있습니다
                </p>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="닫기"
                className="w-8 h-8 rounded-full flex items-center justify-center cursor-pointer"
                style={{ backgroundColor: 'var(--wt-bg-secondary)' }}
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {journey.mode === 'bus' && journey.bus && (
              <div className="space-y-4">
                <div>
                  <div className="text-[12px] font-semibold mb-2" style={{ color: 'var(--wt-text-secondary)' }}>
                    GPS 기반 후보 노선 선택
                  </div>
                  <div className="space-y-2">
                    {journey.bus.candidateRoutes.map((cand) => {
                      const active = busRoute === cand.routeNumber
                      return (
                        <button
                          key={cand.routeNumber}
                          type="button"
                          onClick={() => {
                            setBusRoute(cand.routeNumber)
                            setBusType(cand.busType)
                          }}
                          className="w-full text-left rounded-xl p-3 flex items-center justify-between gap-2 cursor-pointer transition-colors"
                          style={{
                            backgroundColor: active
                              ? 'var(--wt-accent-soft)'
                              : 'var(--wt-bg-secondary)',
                            border: active
                              ? '1.5px solid var(--wt-accent)'
                              : '0.5px solid var(--wt-border)',
                          }}
                        >
                          <div className="min-w-0">
                            <div className="flex items-center gap-2">
                              <span className="text-[14px] font-bold tabular-nums">
                                {cand.routeNumber}번
                              </span>
                              <span className="text-[12px]" style={{ color: 'var(--wt-text-secondary)' }}>
                                {cand.busType}
                              </span>
                              <span className="text-[12px] font-semibold tabular-nums" style={{ color: 'var(--wt-accent)' }}>
                                일치 {cand.matchScore}%
                              </span>
                            </div>
                            <div className="text-[12px] mt-0.5 truncate" style={{ color: 'var(--wt-text-tertiary)' }}>
                              {cand.description}
                            </div>
                          </div>
                          {active && <Check className="w-4 h-4 shrink-0" style={{ color: 'var(--wt-accent)' }} />}
                        </button>
                      )
                    })}
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  <label className="block">
                    <span className="text-[12px] font-semibold" style={{ color: 'var(--wt-text-secondary)' }}>
                      직접 노선번호 입력
                    </span>
                    <input
                      type="text"
                      value={busRoute}
                      onChange={(e) => setBusRoute(e.target.value)}
                      className="mt-1 w-full px-3 py-2 rounded-xl text-[14px] font-semibold outline-none tabular-nums"
                      style={{
                        backgroundColor: 'var(--wt-bg-secondary)',
                        border: '0.5px solid var(--wt-border-strong)',
                      }}
                    />
                  </label>
                  <label className="block">
                    <span className="text-[12px] font-semibold" style={{ color: 'var(--wt-text-secondary)' }}>
                      차량번호 (선택)
                    </span>
                    <input
                      type="text"
                      value={vehiclePlate}
                      onChange={(e) => setVehiclePlate(e.target.value)}
                      placeholder="예: 울산 70자 5412"
                      className="mt-1 w-full px-3 py-2 rounded-xl text-[13px] outline-none"
                      style={{
                        backgroundColor: 'var(--wt-bg-secondary)',
                        border: '0.5px solid var(--wt-border-strong)',
                      }}
                    />
                  </label>
                </div>
              </div>
            )}

            {journey.mode === 'train' && journey.train && (
              <div className="space-y-3.5">
                <div>
                  <span className="text-[12px] font-semibold" style={{ color: 'var(--wt-text-secondary)' }}>
                    열차 종류
                  </span>
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    {TRAIN_TYPES.map((t) => {
                      const active = trainType === t
                      return (
                        <button
                          key={t}
                          type="button"
                          onClick={() => setTrainType(t)}
                          className="px-2.5 py-1.5 rounded-lg text-[12px] font-semibold cursor-pointer"
                          style={{
                            backgroundColor: active ? 'var(--wt-mode-train)' : 'var(--wt-bg-secondary)',
                            color: active ? 'var(--wt-mode-train-on)' : 'var(--wt-text-primary)',
                          }}
                        >
                          {t}
                        </button>
                      )
                    })}
                  </div>
                </div>

                <label className="block">
                  <span className="text-[12px] font-semibold" style={{ color: 'var(--wt-text-secondary)' }}>
                    열차번호
                  </span>
                  <input
                    type="text"
                    value={trainNumber}
                    onChange={(e) => setTrainNumber(e.target.value)}
                    className="mt-1 w-full px-3 py-2 rounded-xl text-[14px] font-semibold outline-none tabular-nums"
                    style={{
                      backgroundColor: 'var(--wt-bg-secondary)',
                      border: '0.5px solid var(--wt-border-strong)',
                    }}
                  />
                </label>

                <label className="block">
                  <span className="text-[12px] font-semibold" style={{ color: 'var(--wt-text-secondary)' }}>
                    차량 편성명
                  </span>
                  <input
                    type="text"
                    value={rollingStockModel}
                    onChange={(e) => setRollingStockModel(e.target.value)}
                    placeholder="예: KTX-산천 110000호대"
                    className="mt-1 w-full px-3 py-2 rounded-xl text-[13px] outline-none"
                    style={{
                      backgroundColor: 'var(--wt-bg-secondary)',
                      border: '0.5px solid var(--wt-border-strong)',
                    }}
                  />
                </label>

                <label className="flex items-center justify-between p-3 rounded-xl cursor-pointer" style={{ backgroundColor: 'var(--wt-bg-secondary)' }}>
                  <span className="text-[13px] font-medium">실제 차량 종류 확인됨</span>
                  <input
                    type="checkbox"
                    checked={rollingConfirmed}
                    onChange={(e) => setRollingConfirmed(e.target.checked)}
                    className="w-4 h-4"
                    style={{ accentColor: 'var(--wt-mode-train)' }}
                  />
                </label>
              </div>
            )}

            {journey.mode === 'flight' && journey.flight && (
              <div className="space-y-3.5">
                <div className="grid grid-cols-2 gap-2.5">
                  <label className="block">
                    <span className="text-[12px] font-semibold" style={{ color: 'var(--wt-text-secondary)' }}>
                      항공사
                    </span>
                    <input
                      type="text"
                      value={airlineName}
                      onChange={(e) => setAirlineName(e.target.value)}
                      className="mt-1 w-full px-3 py-2 rounded-xl text-[14px] font-semibold outline-none"
                      style={{
                        backgroundColor: 'var(--wt-bg-secondary)',
                        border: '0.5px solid var(--wt-border-strong)',
                      }}
                    />
                  </label>
                  <label className="block">
                    <span className="text-[12px] font-semibold" style={{ color: 'var(--wt-text-secondary)' }}>
                      항공편명
                    </span>
                    <input
                      type="text"
                      value={flightNumber}
                      onChange={(e) => setFlightNumber(e.target.value)}
                      className="mt-1 w-full px-3 py-2 rounded-xl text-[14px] font-semibold outline-none tabular-nums"
                      style={{
                        backgroundColor: 'var(--wt-bg-secondary)',
                        border: '0.5px solid var(--wt-border-strong)',
                      }}
                    />
                  </label>
                </div>

                <label className="block">
                  <span className="text-[12px] font-semibold" style={{ color: 'var(--wt-text-secondary)' }}>
                    항공기 기종
                  </span>
                  <input
                    type="text"
                    value={aircraftModel}
                    onChange={(e) => setAircraftModel(e.target.value)}
                    className="mt-1 w-full px-3 py-2 rounded-xl text-[13px] outline-none"
                    style={{
                      backgroundColor: 'var(--wt-bg-secondary)',
                      border: '0.5px solid var(--wt-border-strong)',
                    }}
                  />
                </label>

                <label className="flex items-center justify-between p-3 rounded-xl cursor-pointer" style={{ backgroundColor: 'var(--wt-bg-secondary)' }}>
                  <span className="text-[13px] font-medium">실제 기체 정보 확인됨</span>
                  <input
                    type="checkbox"
                    checked={aircraftConfirmed}
                    onChange={(e) => setAircraftConfirmed(e.target.checked)}
                    className="w-4 h-4"
                    style={{ accentColor: 'var(--wt-mode-flight)' }}
                  />
                </label>
              </div>
            )}

            {saveError && <p role="alert" className="mt-4 text-[14px]" style={{ color: 'rgb(var(--danger))' }}>{saveError}</p>}
            <button
              type="button"
              onClick={handleSave}
              disabled={saving}
              className="mt-5 w-full py-3 rounded-2xl text-[14.5px] font-bold text-white cursor-pointer active:scale-[0.99]"
              style={{ backgroundColor: 'var(--wt-accent)', color: 'var(--wt-on-accent)' }}
            >
              {saving ? '서버에 저장 중' : '변경 사항 저장'}
            </button>
          </div>
    </Dialog>
  )
}
