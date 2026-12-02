import { useEffect, useRef, useState } from 'react'
import { X } from 'lucide-react'
import { useWaytrace } from '../../context/WaytraceContext'
import { CATEGORY_LABELS, RADIUS_CHOICES, countStaysWithin, type PlaceDraft } from '../../data/myPlaces'
import type { StayCategory } from '../../types/waytrace'
import { Dialog } from '../ui/Dialog'

const CATEGORIES = Object.keys(CATEGORY_LABELS) as StayCategory[]

const fieldStyle = { backgroundColor: 'var(--wt-bg-secondary)', border: '0.5px solid var(--wt-border-strong)' }

/** A window for naming a place. Every stay inside its range then takes the name. */
export function PlaceEditor() {
  const { placeDraft, closePlaceEditor, savePlace, deletePlace, days, showToast } = useWaytrace()
  // The last draft stays while the window fades out.
  const shownDraft = useRef<PlaceDraft | null>(placeDraft)
  if (placeDraft) shownDraft.current = placeDraft
  const draft = shownDraft.current

  const [name, setName] = useState('')
  const [category, setCategory] = useState<StayCategory>('landmark')
  const [radiusMeters, setRadiusMeters] = useState(100)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!placeDraft) return
    setName(placeDraft.name)
    setCategory(placeDraft.category)
    setRadiusMeters(placeDraft.radiusMeters)
    setError(null)
  }, [placeDraft])

  if (!draft) return null
  const isSaved = draft.id !== null
  const trimmedName = name.trim()
  const stayCount = countStaysWithin(days, draft.coordinate, radiusMeters)

  const chooseCategory = (next: StayCategory) => {
    // An empty name or the label of the previous choice follows the new choice.
    if (trimmedName === '' || trimmedName === CATEGORY_LABELS[category]) setName(next === 'landmark' ? '' : CATEGORY_LABELS[next])
    setCategory(next)
  }

  const save = async () => {
    if (busy || trimmedName === '') return
    setBusy(true)
    setError(null)
    try {
      const changed = await savePlace({ id: draft.id ?? crypto.randomUUID(), name: trimmedName, coordinate: draft.coordinate, radiusMeters, category })
      showToast(changed > 0 ? `체류 ${changed}곳의 이름을 "${trimmedName}"(으)로 바꿨습니다.` : `"${trimmedName}" 장소를 저장했습니다.`)
      closePlaceEditor()
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : '저장하지 못했습니다.')
    } finally {
      setBusy(false)
    }
  }

  const remove = async () => {
    if (busy || draft.id === null) return
    setBusy(true)
    setError(null)
    try {
      await deletePlace(draft.id)
      showToast('장소를 지웠습니다. 이름은 지도 정보로 다시 채워집니다.')
      closePlaceEditor()
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : '지우지 못했습니다.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open={placeDraft !== null} onClose={closePlaceEditor} width={460} label={isSaved ? '내 장소 수정' : '장소 이름 정하기'}>
      <form
        className="p-6"
        onSubmit={(event) => {
          event.preventDefault()
          void save()
        }}
      >
        <div className="mb-5 flex items-start justify-between gap-3">
          <div>
            <h3 className="text-[17px] font-bold tracking-tight">{isSaved ? '내 장소 수정' : '장소 이름 정하기'}</h3>
            <p className="mt-0.5 text-[12.5px]" style={{ color: 'var(--wt-text-secondary)' }}>
              같은 곳의 모든 체류와 이동에 이 이름이 붙습니다.
            </p>
          </div>
          <button type="button" onClick={closePlaceEditor} aria-label="닫기" className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full cursor-pointer" style={{ backgroundColor: 'var(--wt-bg-secondary)' }}>
            <X className="h-4 w-4" />
          </button>
        </div>

        <label className="block">
          <span className="text-[12.5px] font-semibold" style={{ color: 'var(--wt-text-secondary)' }}>이름</span>
          <input
            type="text"
            value={name}
            maxLength={40}
            onChange={(event) => setName(event.target.value)}
            className="mt-1.5 w-full rounded-xl px-3.5 py-2.5 text-[16px] font-semibold"
            style={fieldStyle}
          />
        </label>

        <fieldset className="mt-4">
          <legend className="text-[12.5px] font-semibold" style={{ color: 'var(--wt-text-secondary)' }}>종류</legend>
          <div className="mt-1.5 grid grid-cols-3 gap-2 sm:grid-cols-6">
            {CATEGORIES.map((id) => (
              <button
                key={id}
                type="button"
                onClick={() => chooseCategory(id)}
                aria-pressed={category === id}
                className="min-h-[40px] rounded-full px-2 text-[14px] font-semibold cursor-pointer"
                style={category === id ? { backgroundColor: 'var(--wt-accent)', color: 'var(--wt-on-accent)' } : { backgroundColor: 'var(--wt-bg-secondary)' }}
              >
                {CATEGORY_LABELS[id]}
              </button>
            ))}
          </div>
        </fieldset>

        <fieldset className="mt-4">
          <legend className="text-[12.5px] font-semibold" style={{ color: 'var(--wt-text-secondary)' }}>범위</legend>
          <div className="mt-1.5 grid grid-cols-4 gap-2">
            {RADIUS_CHOICES.map((choice) => (
              <button
                key={choice}
                type="button"
                onClick={() => setRadiusMeters(choice)}
                aria-pressed={radiusMeters === choice}
                className="min-h-[40px] rounded-xl text-[14px] font-semibold tabular-nums cursor-pointer"
                style={radiusMeters === choice ? { backgroundColor: 'var(--wt-accent-soft)', boxShadow: 'inset 0 0 0 1.5px var(--wt-accent)' } : { backgroundColor: 'var(--wt-bg-secondary)' }}
              >
                {choice}m
              </button>
            ))}
          </div>
          <p className="mt-2 text-[12.5px]" style={{ color: 'var(--wt-text-secondary)' }} aria-live="polite">
            이 위치에서 {radiusMeters}m 안에 있는 체류 {stayCount}곳에 적용됩니다.
          </p>
        </fieldset>

        {error && <p role="alert" className="mt-3 text-[13px] font-medium" style={{ color: 'rgb(var(--danger))' }}>{error}</p>}

        <div className="mt-6 flex items-center gap-3">
          {isSaved && (
            <button type="button" onClick={() => void remove()} disabled={busy} className="min-h-[44px] px-3 text-[14px] font-semibold cursor-pointer disabled:opacity-50" style={{ color: 'rgb(var(--danger))' }}>
              지우기
            </button>
          )}
          <span className="flex-1" />
          <button type="button" onClick={closePlaceEditor} className="min-h-[44px] px-4 text-[14px] font-semibold cursor-pointer" style={{ color: 'var(--wt-text-secondary)' }}>
            취소
          </button>
          <button type="submit" disabled={busy || trimmedName === ''} className="min-h-[44px] rounded-full px-6 text-[14px] font-semibold cursor-pointer disabled:opacity-50" style={{ backgroundColor: 'var(--wt-accent)', color: 'var(--wt-on-accent)' }}>
            {busy ? '저장 중' : '저장'}
          </button>
        </div>
      </form>
    </Dialog>
  )
}
