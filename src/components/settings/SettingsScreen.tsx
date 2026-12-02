import { useState } from 'react'
import { Bus, ChevronRight, Cloud, Download, FileJson, LogOut, Plane, RotateCcw, Trash2 } from 'lucide-react'
import { useWaytrace } from '../../context/WaytraceContext'
import { exportAllAsJSON, exportDayAsGPX } from '../../data/geoUtils'
import { PageHeader } from '../ui/PageHeader'
import { Segmented } from '../ui/Segmented'
import { ThemePicker } from './ThemePicker'
import { useAccount } from '../../context/AccountContext'
import { serverRequest } from '../../data/serverApi'
import { useEnrichment } from '../../context/useEnrichment'
import { Group, Row, SectionTitle } from './SettingsParts'
import { MyPlacesSection } from './MyPlacesSection'

function OptionPicker<T extends string>({ options, value, onChange }: { options: { id: T; label: string }[]; value: T; onChange: (next: T) => void }) {
  return (
    <div className="w-[168px] shrink-0">
      <Segmented options={options} value={value} onChange={onChange} />
    </div>
  )
}

const ENRICHMENT_PHASE_LABELS = { idle: '서버가 자동으로 채웁니다', modes: '이동 수단 확인 중', lines: '철도 노선 추정 중', dwells: '머문 시간 확인 중', names: '장소 이름 찾는 중', routes: '이동 경로 계산 중', trains: '열차 운행 확인 중', rails: '선로에 맞추는 중' }

export function SettingsScreen() {
  const { days, currentDay, reviewCount, setActiveTab, settings, updateSettings, openImporter, clearAllData, restoreDemoData, showToast, busEstimation, railEstimation, syncSaving, syncError, lastSavedAt, hasSource, refreshTimeline } = useWaytrace()
  const { session, logout } = useAccount()
  const [confirmClear, setConfirmClear] = useState(false)
  const [connectionResult, setConnectionResult] = useState<{ ok: boolean; message: string } | null>(null)
  const [flightResult, setFlightResult] = useState<string | null>(null)
  const [testingFlight, setTestingFlight] = useState(false)
  const [testingCodex, setTestingCodex] = useState(false)
  const [codexResult, setCodexResult] = useState<string | null>(null)
  const [isTestingConnection, setIsTestingConnection] = useState(false)
  const { progress, pendingCount, unreviewedCount, estimatedCount } = busEstimation
  const enrichment = useEnrichment()

  const testConnection = async () => {
    setIsTestingConnection(true)
    setConnectionResult(null)
    setConnectionResult(await busEstimation.testConnection())
    setIsTestingConnection(false)
  }

  const exportCurrentDayAsGpx = () => {
    const target = currentDay ?? days[0]
    if (!target) {
      showToast('내보낼 기록이 없습니다.')
      return
    }
    exportDayAsGPX(target)
    showToast(`${target.date} GPX 파일이 다운로드되었습니다.`)
  }

  const exportEverythingAsJson = () => {
    if (days.length === 0) {
      showToast('내보낼 기록이 없습니다.')
      return
    }
    exportAllAsJSON(days)
    showToast('전체 이동 기록 JSON이 다운로드되었습니다.')
  }

  return (
    <div>
      <PageHeader title="설정" subtitle="이동 기록은 서버에 보관됩니다. 테마와 화면 설정은 기기마다 다르게 고를 수 있어요." />

      <ThemePicker />

      <div className="grid items-start gap-6 xl:grid-cols-2">
          <section>
            <SectionTitle>확인이 필요한 이동</SectionTitle>
            <Group>
              <Row
                label={reviewCount > 0 ? `${reviewCount}건 확인하기` : '확인할 이동이 없습니다'}
                detail="노선을 알 수 없거나 기록이 이상한 이동을 모아 보여줍니다."
                trailing={<ChevronRight className="h-4 w-4" style={{ color: 'var(--wt-text-tertiary)' }} />}
                onClick={() => setActiveTab('review')}
                showDivider={false}
              />
            </Group>
          </section>
          <MyPlacesSection />
        <div className="space-y-6">
          <section>
            <SectionTitle>보기</SectionTitle>
            <Group>
              <Row
                label="지도 스타일"
                trailing={
                  <OptionPicker
                    options={[
                      { id: 'minimal', label: '미니멀' },
                      { id: 'standard', label: '표준' },
                      { id: 'dark', label: '다크' },
                    ]}
                    value={settings.mapStyle}
                    onChange={(mapStyle) => updateSettings({ mapStyle })}
                  />
                }
              />
              <Row
                label="거리 단위"
                trailing={
                  <OptionPicker
                    options={[
                      { id: 'km', label: 'km' },
                      { id: 'mi', label: 'mi' },
                    ]}
                    value={settings.distanceUnit}
                    onChange={(distanceUnit) => updateSettings({ distanceUnit })}
                  />
                }
              />
              <Row
                label="기본 타임라인 보기"
                showDivider={false}
                trailing={
                  <OptionPicker
                    options={[
                      { id: 'day', label: '일별' },
                      { id: 'month', label: '월별' },
                    ]}
                    value={settings.defaultTimelineView}
                    onChange={(defaultTimelineView) => updateSettings({ defaultTimelineView })}
                  />
                }
              />
            </Group>
          </section>
          <section>
            <SectionTitle>데이터</SectionTitle>
            <Group>
              <Row
                icon={<FileJson className="w-[18px] h-[18px]" style={{ color: 'var(--wt-accent)' }} />}
                label="Google Timeline 가져오기"
                trailing={<ChevronRight className="w-4 h-4" style={{ color: 'var(--wt-text-tertiary)' }} />}
                onClick={openImporter}
              />
              <Row
                icon={<Cloud className="w-[18px] h-[18px]" style={{ color: 'var(--wt-accent)' }} />}
                label="서버 보관"
                detail={lastSavedAt ? `마지막 저장 · ${new Date(lastSavedAt).toLocaleString('ko-KR')}` : '올린 기록을 모든 기기에서 함께 사용합니다.'}
                trailing={
                  <span className="text-[12.5px]" style={{ color: 'var(--wt-text-secondary)' }}>
                    {syncSaving ? '저장 중' : syncError ? '연결 확인 필요' : '연결됨'}
                  </span>
                }
              />
              <Row label="다른 기기의 최신 기록 불러오기" onClick={() => void refreshTimeline()} />
              {hasSource && <Row icon={<Download className="h-[18px] w-[18px]" />} label="업로드한 원본 JSON 내려받기" onClick={() => { window.location.href = '/api/timeline/source' }} />}
              <Row
                icon={<Download className="w-[18px] h-[18px]" style={{ color: 'var(--wt-text-secondary)' }} />}
                label="GPX 내보내기"
                trailing={
                  <span className="text-[12px]" style={{ color: 'var(--wt-text-secondary)' }}>
                    선택 날짜
                  </span>
                }
                onClick={exportCurrentDayAsGpx}
              />
              <Row
                icon={<Download className="w-[18px] h-[18px]" style={{ color: 'var(--wt-text-secondary)' }} />}
                label="JSON 내보내기"
                trailing={
                  <span className="text-[12px] tabular-nums" style={{ color: 'var(--wt-text-secondary)' }}>
                    {days.length}일
                  </span>
                }
                onClick={exportEverythingAsJson}
              />
              <Row
                icon={<RotateCcw className="w-[18px] h-[18px]" style={{ color: 'var(--wt-accent)' }} />}
                label="시연 기록 추가"
                color="var(--wt-accent)"
                onClick={() => void restoreDemoData().catch(() => undefined)}
              />
              <Row
                icon={<Trash2 className="w-[18px] h-[18px] text-[rgb(var(--danger))]" />}
                label="전체 기록 삭제"
                color="rgb(var(--danger))"
                showDivider={false}
                onClick={() => setConfirmClear(true)}
              />
            </Group>
            <p className="px-2 mt-2 text-[12px] leading-relaxed" style={{ color: 'var(--wt-text-secondary)' }}>
              원본 JSON, 이동 기록과 노선 수정 내용은 서버에 저장됩니다. 같은 비밀번호로 로그인하면 다른 기기에서도 이어서 볼 수 있어요.
            </p>
          </section>
        </div>
        <div className="space-y-6">
          <section>
            <SectionTitle>버스 노선 추정</SectionTitle>
            <Group>
              <div className="relative px-4 py-3 space-y-3">
                <div>
                  <p className="text-[15px] font-medium">공공데이터포털 · TAGO</p>
                  <p className="mt-1 text-[14px]" style={{ color: 'var(--wt-text-secondary)' }}>{session?.providers.tago ? '서버에 연결 정보가 설정되어 있어요. 별도 입력 없이 노선을 추정할 수 있습니다.' : '서버의 API 설정을 확인해 주세요.'}</p>
                </div>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={testConnection}
                    disabled={isTestingConnection || !session?.providers.tago}
                    className="flex-1 py-2.5 rounded-xl text-[14px] font-semibold cursor-pointer disabled:opacity-40"
                    style={{ backgroundColor: 'var(--wt-accent-soft)', color: 'var(--wt-accent-ink)' }}
                  >
                    {isTestingConnection ? '확인 중' : '연결 테스트'}
                  </button>
                </div>
                {connectionResult && (
                  <p className="text-[12px]" style={{ color: connectionResult.ok ? 'var(--wt-emerald)' : 'rgb(var(--danger))' }}>
                    {connectionResult.message}
                  </p>
                )}
                <span className="absolute bottom-0 right-0 left-4 h-px" style={{ backgroundColor: 'var(--wt-border)' }} />
              </div>
              <Row icon={<Cloud className="h-[18px] w-[18px]" />} label="Codex 노선 검토"
                detail={session?.providers.codex ? '서버의 Codex 계정 · 여러 구간을 함께 검토' : '서버의 Codex 연결을 확인해 주세요.'}
                trailing={<button type="button" disabled={testingCodex || !session?.providers.codex} className="shrink-0 cursor-pointer text-[13px] font-semibold disabled:opacity-40" style={{ color: 'var(--wt-accent)' }} onClick={() => {
                  setTestingCodex(true); setCodexResult(null)
                  void serverRequest<{ message: string }>('/api/providers/codex/check', { method: 'POST', body: '{}' }).then(result => setCodexResult(result.message)).catch(error => setCodexResult(error instanceof Error ? error.message : '연결을 확인하지 못했습니다.')).finally(() => setTestingCodex(false))
                }}>{testingCodex ? '확인 중' : '연결 확인'}</button>} />
              {codexResult && <p role="status" className="px-4 pb-3 text-[13px]" style={{ color: 'var(--wt-text-secondary)' }}>{codexResult}</p>}
              <Row
                icon={<Bus className="w-[18px] h-[18px]" style={{ color: 'var(--wt-mode-bus)' }} />}
                label="버스 구간"
                trailing={
                  <span className="text-[12.5px] tabular-nums" style={{ color: 'var(--wt-text-secondary)' }}>
                    추정 {estimatedCount}건 · 대기 {pendingCount}건
                  </span>
                }
                showDivider={progress.isRunning || pendingCount > 0}
              />
              {progress.isRunning ? (
                <div className="px-4 py-3 space-y-2">
                  <div className="flex items-center justify-between text-[13px]">
                    <span className="font-medium tabular-nums">
                      {progress.label} {progress.done}/{progress.total}
                    </span>
                    <button type="button" onClick={busEstimation.stop} className="font-semibold cursor-pointer" style={{ color: 'rgb(var(--danger))' }}>
                      중지
                    </button>
                  </div>
                  <div className="h-1.5 rounded-full overflow-hidden" style={{ backgroundColor: 'color-mix(in srgb, var(--wt-text-primary) 10%, transparent)' }}>
                    <div className="h-full rounded-full transition-all" style={{ width: `${(progress.done / Math.max(1, progress.total)) * 100}%`, backgroundColor: 'var(--wt-accent)' }} />
                  </div>
                </div>
              ) : (
                pendingCount > 0 && <Row label="모든 버스 구간 노선 추정" color="var(--wt-accent)" onClick={busEstimation.estimateAll} showDivider={false} />
              )}
              {!progress.isRunning && session?.providers.codex && unreviewedCount > 0 && (
                <Row label="기존 추정 결과 Codex로 검토" detail={`${unreviewedCount}건 · 근거가 부족한 추정은 미확인으로 되돌려요.`} color="var(--wt-accent)" onClick={busEstimation.reviewExisting} showDivider={false} />
              )}
            </Group>
            <p className="px-2 mt-2 text-[12px] leading-relaxed" style={{ color: 'var(--wt-text-secondary)' }}>
              정류소·진행 방향·중간 GPS·운행 시간으로 후보를 찾고 Codex에 여러 구간을 묶어서 검토합니다. 같은 기록과 후보의 검토 결과는 다시 요청하지 않습니다. 근거가 부족하면 미확인으로 남기고, 결과는 서버에 함께 저장합니다.
            </p>
          </section>
          {enrichment.status?.enabled && (
            <section>
              <SectionTitle>장소 이름·이동 경로</SectionTitle>
              <Group>
                <Row
                  label={enrichment.status.running ? ENRICHMENT_PHASE_LABELS[enrichment.status.phase ?? 'names'] : '서버가 자동으로 채웁니다'}
                  detail={
                    enrichment.status.running
                      ? `${enrichment.status.done ?? 0} / ${enrichment.status.total ?? 0}`
                      : `이름이 없는 장소 ${enrichment.status.remaining?.names ?? 0}곳 · 선이 없는 이동 ${enrichment.status.remaining?.routes ?? 0}건 · 열차 확인 대기 ${enrichment.status.remaining?.trains ?? 0}건 · 이동 수단 확인 ${enrichment.status.remaining?.modes ?? 0}건 · 노선 추정 ${enrichment.status.remaining?.lines ?? 0}건 · 머문 시간 확인 ${enrichment.status.remaining?.dwells ?? 0}건 · 선로 맞추기 ${enrichment.status.remaining?.rails ?? 0}건`
                  }
                  showDivider={Boolean(enrichment.status.error) || enrichment.status.running || (enrichment.status.remaining?.names ?? 0) + (enrichment.status.remaining?.routes ?? 0) + (enrichment.status.remaining?.trains ?? 0) + (enrichment.status.remaining?.modes ?? 0) + (enrichment.status.remaining?.lines ?? 0) + (enrichment.status.remaining?.dwells ?? 0) + (enrichment.status.remaining?.rails ?? 0) > 0}
                />
                {enrichment.status.error && <p role="alert" className="px-4 py-3 text-[13px]" style={{ color: 'rgb(var(--danger))' }}>{enrichment.status.error}</p>}
                {enrichment.status.running ? (
                  <Row label="중지" color="var(--wt-accent)" onClick={enrichment.stop} showDivider={false} />
                ) : (
                  (enrichment.status.remaining?.names ?? 0) + (enrichment.status.remaining?.routes ?? 0) + (enrichment.status.remaining?.trains ?? 0) + (enrichment.status.remaining?.modes ?? 0) + (enrichment.status.remaining?.lines ?? 0) + (enrichment.status.remaining?.dwells ?? 0) + (enrichment.status.remaining?.rails ?? 0) > 0 && <Row label="지금 채우기" color="var(--wt-accent)" onClick={enrichment.start} showDivider={false} />
                )}
              </Group>
              <p className="mt-2 px-2 text-[12.5px] leading-relaxed" style={{ color: 'var(--wt-text-secondary)' }}>
                가져온 기록에는 좌표만 있어서 서버가 OpenStreetMap으로 장소 이름을 찾고, 선이 없는 도보·자동차·버스 이동은 도로 경로로 보완하고, 최근 철도 이동은 한국철도공사 열차운행정보로 열차번호와 정차역을 찾습니다. 걷는 데 필요한 시간보다 훨씬 오래 걸린 것으로 기록된 도보는 길찾기의 도보 시간만 도보로 남기고 나머지를 머문 시간으로 나누며, 철도·지하철 이동은 듬성듬성한 위치 사이를 OpenStreetMap 선로를 따라가는 경로로 이어 줍니다. 이동은 초당 1건 이하로 처리하고 결과는 서버에 보관해 같은 장소를 다시 묻지 않습니다. 가져오기를 하면 자동으로 시작합니다.
              </p>
            </section>
          )}
          <section>
            <SectionTitle>철도·지하철 노선</SectionTitle>
            <Group>
              <Row label="Codex 묶음 검토" detail={`노선 미확인 ${railEstimation.pendingCount}개 · 연결된 역과 노선으로 비교합니다.`} />
              {railEstimation.progress.isRunning ? <div className="flex items-center justify-between gap-3 px-4 py-3 text-[14px]" role="status">
                <span>{railEstimation.progress.label} · {railEstimation.progress.done}/{railEstimation.progress.total}</span>
                <button type="button" onClick={railEstimation.stop} className="cursor-pointer font-semibold">중지</button>
              </div> : railEstimation.pendingCount > 0 && <Row label="철도·지하철 노선 함께 추정" color="var(--wt-accent)" onClick={railEstimation.estimateAll} showDivider={false} />}
            </Group>
            <p className="mt-2 px-2 text-[12px] leading-relaxed" style={{ color: 'var(--wt-text-secondary)' }}>최대 64개 구간을 한 요청에 묶고 같은 근거의 결과는 재사용합니다. 구분할 근거가 없으면 미확인으로 남깁니다. 열차번호는 별도 운행 이력이 필요합니다.</p>
          </section>
          <section>
            <SectionTitle>항공 API</SectionTitle>
            <Group>
              <Row icon={<Plane className="h-[18px] w-[18px]" />} label="OpenSky" detail={session?.providers.opensky ? '서버에 연결 정보가 설정되어 있어요.' : '연결 설정이 필요합니다.'} />
              <Row label={testingFlight ? '연결 확인 중' : '항공 API 연결 확인'} onClick={() => {
                if (testingFlight) return
                setTestingFlight(true)
                void serverRequest<{ message: string }>('/api/providers/opensky/check', { method: 'POST', body: '{}' })
                  .then(result => setFlightResult(result.message)).catch(error => setFlightResult(error.message))
                  .finally(() => setTestingFlight(false))
              }} showDivider={false} />
            </Group>
            {flightResult && <p role="status" className="mt-2 px-2 text-[14px]" style={{ color: 'var(--wt-text-secondary)' }}>{flightResult}</p>}
          </section>
          <section>
            <SectionTitle>접속</SectionTitle>
            <Group>
              <Row label="로그인 비밀번호" detail="이 서버에 설정한 비밀번호를 사용합니다." />
              <div className="px-4 py-3"><button type="button" disabled={syncSaving || progress.isRunning} onClick={() => void logout().catch(error => showToast(error.message))} className="flex cursor-pointer items-center gap-3 text-[15px] font-medium disabled:opacity-40"><LogOut size={18} />이 기기에서 로그아웃</button></div>
            </Group>
          </section>
        </div>
      </div>

      {confirmClear && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center p-6 bg-black/30" onClick={() => setConfirmClear(false)}>
          <div className="w-full max-w-[420px] space-y-2" onClick={(e) => e.stopPropagation()}>
            <div className="glass-strong overflow-hidden text-center">
              <p className="p-4 text-[12.5px]" style={{ color: 'var(--wt-text-secondary)' }}>
                서버에 저장된 이동 기록 {days.length}일분과 원본 파일이 삭제됩니다. 다른 기기에서도 함께 삭제됩니다.
              </p>
              <button
                type="button"
                disabled={syncSaving}
                onClick={async () => {
                  try { await clearAllData(); setConfirmClear(false) } catch { /* Keep the confirmation visible until the user retries. */ }
                }}
                className="w-full py-3.5 text-[16px] font-bold text-[rgb(var(--danger))] cursor-pointer"
                style={{ borderTop: '0.5px solid var(--wt-border-strong)' }}
              >
                전체 기록 삭제
              </button>
            </div>
            <button type="button" onClick={() => setConfirmClear(false)} className="glass-strong w-full py-3.5 text-[16px] font-bold cursor-pointer">
              취소
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
