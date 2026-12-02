import { useRef, useState } from 'react'
import { AlertCircle, Bus, CheckCircle2, FileJson, Loader2, Sparkles, Upload, X } from 'lucide-react'
import { useWaytrace } from '../../context/WaytraceContext'
import { pendingBusTargets } from '../../context/useBusRouteEstimation'
import { formatDistance } from '../../data/geoUtils'
import {
  ImportError,
  parseTimelineText,
  summarizeImportedDays,
  type ImportAnalysisResult,
} from '../../data/googleTimelineParser'
import { IMPORTED_GOOGLE_DAY } from '../../data/mockData'
import { DataField } from '../ui/DataField'
import { Dialog } from '../ui/Dialog'
import type { OriginalTimelineFile } from '../../data/serverApi'

type ImportStage = 'select' | 'analyzing' | 'result' | 'saving' | 'merged'

const SUPPORTED_FORMATS = [
  { title: 'iOS 기기 내보내기 (Timeline.json)', desc: 'Google 지도 › 설정 › 개인 콘텐츠 › 타임라인 데이터 내보내기' },
  { title: 'Google Takeout (Records.json)', desc: '원시 GPS 좌표를 30분 이내 간격으로 이어 이동 구간으로 복원' },
  { title: 'Semantic Location History (YYYY_MONTH.json)', desc: '월별 방문 장소와 이동 구간' },
]

export function GoogleTimelineImporter() {
  const { days, importerOpen, closeImporter, mergeImportedDays, navigateToDayOnTimeline, settings, busEstimation, setActiveTab } = useWaytrace()

  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const [stage, setStage] = useState<ImportStage>('select')
  const [result, setResult] = useState<ImportAnalysisResult | null>(null)
  const [source, setSource] = useState<OriginalTimelineFile | undefined>()
  const [isSampleData, setIsSampleData] = useState(false)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)
  const [mergedSummary, setMergedSummary] = useState<{ mergedCount: number; keptCount: number } | null>(null)

  const reset = () => {
    setStage('select')
    setResult(null)
    setSource(undefined)
    setIsSampleData(false)
    setErrorMessage(null)
    setMergedSummary(null)
  }

  const close = () => {
    if (stage === 'saving') return
    closeImporter()
    reset()
  }

  const readFile = async (file: File) => {
    setErrorMessage(null)
    setStage('analyzing')
    try {
      const text = await file.text()
      const analysis = parseTimelineText(text, file.name)
      setResult(analysis)
      setSource({ name: file.name, text })
      setIsSampleData(false)
      setStage('result')
    } catch (error) {
      setErrorMessage(error instanceof ImportError ? error.message : '파일을 읽는 중 문제가 생겼습니다. 파일 크기와 형식을 확인해 주세요.')
      setStage('select')
    }
  }

  const previewSample = () => {
    setSource(undefined)
    setResult(summarizeImportedDays([IMPORTED_GOOGLE_DAY], '시연용 기록'))
    setIsSampleData(true)
    setStage('result')
  }

  const merge = async () => {
    if (!result) return
    setStage('saving')
    setErrorMessage(null)
    try {
      setMergedSummary(await mergeImportedDays(result.parsedDays, source))
      setStage('merged')
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : '서버에 저장하지 못했습니다. 다시 시도해 주세요.')
      setStage('result')
    }
  }

  const firstDay = result?.parsedDays[0]
  const importedDates = result ? result.parsedDays.map((day) => day.date) : []
  const busCount = pendingBusTargets(days.filter((day) => importedDates.includes(day.date))).length

  return (
    <Dialog open={importerOpen} onClose={close} width={680} label="Google Timeline 가져오기">
          <div className="flex items-center justify-between px-6 pt-6 pb-4">
            <div>
              <p className="text-[13px] font-semibold" style={{ color: 'var(--wt-accent)' }}>
                가져오기
              </p>
              <h2 className="text-[22px] font-bold">Google Timeline 가져오기</h2>
            </div>
            <button type="button" onClick={close} aria-label="가져오기 닫기" className="glass press w-9 h-9 flex items-center justify-center cursor-pointer" style={{ '--r': '999px' } as React.CSSProperties}>
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="px-6 pb-6 space-y-4">
            {errorMessage && stage !== 'select' && <p role="alert" className="text-[14px]" style={{ color: 'rgb(var(--danger))' }}>{errorMessage}</p>}
            {stage === 'select' && (
              <>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".json,application/json"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0]
                    if (file) void readFile(file)
                    e.target.value = ''
                  }}
                />

                <div className="card rounded-[22px] p-6 text-center">
                  <div className="w-12 h-12 mx-auto rounded-2xl flex items-center justify-center mb-3" style={{ backgroundColor: 'var(--wt-accent-soft)', color: 'var(--wt-accent-ink)' }}>
                    <FileJson className="w-6 h-6" />
                  </div>
                  <h3 className="text-[19px] font-bold">내보낸 타임라인 파일 선택</h3>
                  <p className="mt-1.5 text-[13px] leading-relaxed" style={{ color: 'var(--wt-text-secondary)' }}>
                    iPhone Google 지도 앱이나 Google Takeout에서 내보낸 JSON 파일을 고르면 방문 장소와 이동 구간을 복원합니다. 저장한 기록과 원본은 로그인한 다른 기기에서도 불러올 수 있어요.
                  </p>

                  {errorMessage && (
                    <div className="mt-4 flex items-start gap-2 rounded-xl p-3 text-left text-[12.5px] text-[rgb(var(--danger))]" style={{ backgroundColor: 'rgb(var(--danger) / 0.1)' }}>
                      <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                      <span>{errorMessage}</span>
                    </div>
                  )}

                  <div className="mt-5 flex flex-col gap-2.5">
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="w-full py-3.5 rounded-2xl text-[15px] font-bold text-white flex items-center justify-center gap-2 cursor-pointer active:scale-[0.99]"
                      style={{ backgroundColor: 'var(--wt-accent)', color: 'var(--wt-on-accent)' }}
                    >
                      <Upload className="w-4 h-4" />
                      JSON 파일 선택
                    </button>
                    <button
                      type="button"
                      onClick={previewSample}
                      className="w-full py-3.5 rounded-2xl text-[15px] font-semibold flex items-center justify-center gap-2 cursor-pointer"
                      style={{ backgroundColor: 'var(--wt-accent-soft)', color: 'var(--wt-accent-ink)' }}
                    >
                      <Sparkles className="w-4 h-4" />
                      시연 데이터로 미리 보기
                    </button>
                  </div>
                </div>

                <div className="card p-5">
                  <h3 className="text-[17px] font-bold mb-3">지원 파일 형식</h3>
                  {SUPPORTED_FORMATS.map((format, index) => (
                    <div key={format.title} className="relative py-3">
                      <div className="text-[14px] font-semibold">{format.title}</div>
                      <div className="text-[12px]" style={{ color: 'var(--wt-text-secondary)' }}>
                        {format.desc}
                      </div>
                      {index < SUPPORTED_FORMATS.length - 1 && <div className="absolute bottom-0 inset-x-0 h-px" style={{ backgroundColor: 'var(--wt-border)' }} />}
                    </div>
                  ))}
                </div>
              </>
            )}

            {(stage === 'analyzing' || stage === 'saving') && (
              <div className="card rounded-[22px] p-10 text-center">
                <Loader2 className="w-8 h-8 mx-auto animate-spin" style={{ color: 'var(--wt-accent)' }} />
                <div className="mt-4 text-[16px] font-bold">{stage === 'saving' ? '서버에 저장 중' : '파일 분석 중'}</div>
                <div className="mt-1 text-[12.5px]" style={{ color: 'var(--wt-text-secondary)' }}>
                  큰 파일은 몇 초 걸릴 수 있습니다.
                </div>
              </div>
            )}

            {stage === 'result' && result && firstDay && (
              <>
                <div className="card rounded-[22px] p-5">
                  <div className="flex items-center gap-2">
                    <CheckCircle2 className="w-5 h-5" style={{ color: 'var(--wt-emerald)' }} />
                    <div className="text-[17px] font-bold">분석이 완료되었습니다</div>
                  </div>
                  <div className="mt-1 text-[12px] truncate" style={{ color: 'var(--wt-text-secondary)' }}>
                    {result.fileName} · {result.periodLabel}
                  </div>
                  {isSampleData && (
                    <div className="mt-3 rounded-xl p-3 text-[12.5px]" style={{ backgroundColor: 'var(--wt-accent-soft)', color: 'var(--wt-accent-ink)' }}>
                      선택한 파일이 아니라 앱에 들어 있는 시연용 하루 기록입니다.
                    </div>
                  )}
                  <div className="mt-5 flex gap-3">
                    <DataField label="날짜" value={`${result.analyzedDays.toLocaleString()}일`} />
                    <DataField label="방문 장소" value={`${result.visitedPlaces.toLocaleString()}곳`} />
                    <DataField label="이동 구간" value={`${result.discoveredSegments.toLocaleString()}개`} />
                  </div>
                  <div className="mt-4 flex gap-3">
                    <DataField label="버스" value={`${result.busCount.toLocaleString()}건`} valueClassName="text-[15px]" />
                    <DataField label="철도" value={`${result.trainCount.toLocaleString()}건`} valueClassName="text-[15px]" />
                    <DataField label="항공" value={`${result.flightCount.toLocaleString()}건`} valueClassName="text-[15px]" />
                    <DataField label="확인 필요" value={`${result.needsReviewCount.toLocaleString()}건`} valueClassName="text-[15px]" />
                  </div>
                </div>

                <div className="card p-5">
                  <div className="field-label" style={{ color: 'var(--wt-accent)' }}>
                    타임라인에 추가될 첫 기록일
                  </div>
                  <div className="mt-1.5 text-[16px] font-bold">
                    {firstDay.title}
                  </div>
                  <div className="mt-0.5 text-[12.5px]" style={{ color: 'var(--wt-text-secondary)' }}>
                    {firstDay.summaryRoute} · {formatDistance(firstDay.totalDistanceKm, settings.distanceUnit)}
                  </div>
                </div>

                <button type="button" onClick={merge} className="w-full py-3.5 rounded-2xl text-[15px] font-bold cursor-pointer active:scale-[0.99]" style={{ backgroundColor: 'var(--wt-accent)', color: 'var(--wt-on-accent)' }}>
                  기존 타임라인에 병합
                </button>
                <button type="button" onClick={reset} className="w-full py-3 text-[14px] font-semibold cursor-pointer" style={{ color: 'var(--wt-text-secondary)' }}>
                  다른 파일 선택
                </button>
              </>
            )}

            {stage === 'merged' && result && (
              <div className="card rounded-[22px] p-8 text-center">
                <CheckCircle2 className="w-10 h-10 mx-auto" style={{ color: 'var(--wt-emerald)' }} />
                <div className="mt-3 text-[19px] font-bold">타임라인에 병합했습니다</div>
                <div className="mt-1.5 text-[13px]" style={{ color: 'var(--wt-text-secondary)' }}>
                  {mergedSummary?.mergedCount ?? 0}일 기록을 추가했습니다.
                  {mergedSummary && mergedSummary.keptCount > 0 && ` 직접 만든 기록이 있는 ${mergedSummary.keptCount}일은 그대로 두었습니다.`}
                </div>
                {busCount > 0 && (
                  <div className="mt-5 rounded-2xl p-4 text-left" style={{ backgroundColor: 'var(--wt-bg-secondary)' }}>
                    <div className="flex items-center gap-2 text-[14px] font-semibold">
                      <Bus className="w-4 h-4" style={{ color: 'var(--wt-mode-bus)' }} />
                      버스 {busCount}건의 노선을 찾을 수 있습니다
                    </div>
                    <p className="mt-1 text-[12px]" style={{ color: 'var(--wt-text-secondary)' }}>
                      {busEstimation.hasKey ? '출발·도착 근처 정류소를 지나는 노선으로 어떤 버스를 탔는지 추정합니다. 결과도 서버에 보관됩니다.' : '설정에서 서버의 버스 API 연결을 확인해 주세요.'}
                    </p>
                    {busEstimation.progress.isRunning ? (
                      <div className="mt-3 text-[13px] font-medium tabular-nums">
                        {busEstimation.progress.label} {busEstimation.progress.done}/{busEstimation.progress.total}
                      </div>
                    ) : busEstimation.hasKey ? (
                      <button
                        type="button"
                        onClick={() => void busEstimation.estimateDays(importedDates)}
                        className="mt-3 w-full py-3 rounded-xl text-[14px] font-bold text-white cursor-pointer"
                        style={{ backgroundColor: 'var(--wt-mode-bus)', color: 'var(--wt-mode-bus-on)' }}
                      >
                        버스 노선 추정 시작
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          close()
                          setActiveTab('settings')
                        }}
                        className="mt-3 w-full py-3 rounded-xl text-[14px] font-bold cursor-pointer"
                        style={{ backgroundColor: 'var(--wt-accent-soft)', color: 'var(--wt-accent-ink)' }}
                      >
                        API 연결 확인하러 가기
                      </button>
                    )}
                  </div>
                )}

                <button
                  type="button"
                  onClick={() => {
                    const target = result.parsedDays[0].date
                    close()
                    navigateToDayOnTimeline(target)
                  }}
                  className="mt-6 w-full py-3.5 rounded-2xl text-[15px] font-bold text-white cursor-pointer"
                  style={{ backgroundColor: 'var(--wt-accent)', color: 'var(--wt-on-accent)' }}
                >
                  타임라인에서 보기
                </button>
              </div>
            )}
          </div>
    </Dialog>
  )
}
