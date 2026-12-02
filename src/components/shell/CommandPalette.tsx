import { useEffect, useMemo, useRef, useState } from 'react'
import { BarChart3, CalendarDays, FileJson, ListChecks, Map, MapPin, Moon, Search, Settings, Sun } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { useWaytrace } from '../../context/WaytraceContext'
import { formatDateKorean } from '../../data/geoUtils'
import { searchableText } from '../../data/searchDays'
import { Dialog } from '../ui/Dialog'
import { useMapPlaceSearch } from './useMapPlaceSearch'

interface PaletteItem {
  id: string
  group: string
  label: string
  hint?: string
  icon: LucideIcon
  keywords: string
  run: () => void
}

const MAX_SHOWN_DAYS = 8

interface CommandPaletteProps {
  open: boolean
  onClose: () => void
}

/** Search across pages, recorded days and actions. Opens with Ctrl K or Cmd K. */
export function CommandPalette({ open, onClose }: CommandPaletteProps) {
  const { days, setActiveTab, navigateToDayOnTimeline, openImporter, settings, updateSettings, mapServices, focusMapPlace } = useWaytrace()
  const [query, setQuery] = useState('')
  const [highlighted, setHighlighted] = useState(0)
  const listRef = useRef<HTMLDivElement | null>(null)
  const isDark = settings.theme === 'dark'
  const mapSearch = useMapPlaceSearch(query, open && mapServices.search)

  useEffect(() => {
    if (open) {
      setQuery('')
      setHighlighted(0)
    }
  }, [open])

  const pageItems: PaletteItem[] = useMemo(
    () => [
      { id: 'go-timeline', group: '이동', label: '타임라인', icon: Map, keywords: 'timeline 지도 일별', run: () => setActiveTab('timeline') },
      { id: 'go-explore', group: '이동', label: '기록', icon: CalendarDays, keywords: 'explore 기록 탐색 검색', run: () => setActiveTab('explore') },
      { id: 'go-stats', group: '이동', label: '통계', icon: BarChart3, keywords: 'stats 통계 passport', run: () => setActiveTab('stats') },
      { id: 'go-settings', group: '이동', label: '설정', icon: Settings, keywords: 'settings 설정 인증키 api', run: () => setActiveTab('settings') },
      { id: 'go-review', group: '이동', label: '확인이 필요한 이동', icon: ListChecks, keywords: 'review 확인 노선 미확인 기록 이상', run: () => setActiveTab('review') },
      { id: 'act-import', group: '동작', label: 'Google Timeline 가져오기', icon: FileJson, keywords: 'import 가져오기 json 타임라인', run: openImporter },
      {
        id: 'act-theme',
        group: '동작',
        label: isDark ? '라이트 모드로 전환' : '다크 모드로 전환',
        icon: isDark ? Sun : Moon,
        keywords: 'theme dark light 테마 다크 라이트',
        run: () => updateSettings({ theme: isDark ? 'light' : 'dark', surfaceMode: 'standard', mapStyle: isDark ? 'minimal' : 'dark' }),
      },
    ],
    [isDark, openImporter, setActiveTab, updateSettings]
  )

  const items = useMemo(() => {
    const needle = query.trim().toLowerCase()
    const pages = pageItems.filter((item) => needle === '' || `${item.label} ${item.keywords}`.toLowerCase().includes(needle))
    const matchingDays: PaletteItem[] =
      needle === ''
        ? []
        : [...days]
            .sort((a, b) => b.date.localeCompare(a.date))
            .filter((day) => searchableText(day).includes(needle))
            .slice(0, MAX_SHOWN_DAYS)
            .map((day) => ({
              id: `day-${day.date}`,
              group: '기록일',
              label: `${formatDateKorean(day.date)} · ${day.title}`,
              hint: day.summaryRoute,
              icon: CalendarDays,
              keywords: '',
              run: () => navigateToDayOnTimeline(day.date),
            }))
    const places: PaletteItem[] = mapSearch.places.map(place => ({ id: `map-${place.id}`, group: '지도 장소 · 브이월드', label: place.title, hint: place.address, icon: MapPin, keywords: '', run: () => focusMapPlace(place) }))
    return [...matchingDays, ...places, ...pages]
  }, [days, navigateToDayOnTimeline, pageItems, query, mapSearch.places, focusMapPlace])

  useEffect(() => {
    setHighlighted(0)
  }, [query])

  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>(`[data-index="${highlighted}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [highlighted])

  const choose = (item: PaletteItem | undefined) => {
    if (!item) return
    onClose()
    item.run()
  }

  const handleKey = (event: React.KeyboardEvent) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      setHighlighted((index) => Math.max(0, Math.min(index + 1, items.length - 1)))
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      setHighlighted((index) => Math.max(index - 1, 0))
    } else if (event.key === 'Enter') {
      event.preventDefault()
      choose(items[highlighted])
    }
  }

  let lastGroup = ''
  return (
    <Dialog open={open} onClose={onClose} width={640} label="검색 및 명령" alignTop>
      <div className="flex items-center gap-3 px-5 py-4 focus-within:[box-shadow:inset_0_-2px_0_var(--wt-accent)]" style={{ borderBottom: '1px solid var(--wt-border)' }}>
        <Search className="w-5 h-5 shrink-0" style={{ color: 'var(--wt-text-tertiary)' }} />
        <input
          autoFocus
          role="combobox"
          aria-expanded="true"
          aria-controls="palette-list"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={handleKey}
          placeholder={mapServices.search ? '기록일, 장소, 주소, 노선 검색' : '기록일, 장소, 노선 검색'}
          className="bare-input w-full bg-transparent text-[16px]"
        />
        <kbd className="rounded-md px-1.5 py-0.5 font-mono text-[12px]" style={{ backgroundColor: 'var(--wt-bg-secondary)', color: 'var(--wt-text-tertiary)' }}>
          Esc
        </kbd>
      </div>
      <div id="palette-list" role="listbox" ref={listRef} className="max-h-[52vh] overflow-y-auto no-scrollbar p-2">
        {items.length === 0 && !mapSearch.loading && !mapSearch.error && (
          <p className="px-4 py-10 text-center text-[14px]" style={{ color: 'var(--wt-text-secondary)' }}>
            일치하는 결과가 없습니다.
          </p>
        )}
        {items.map((item, index) => {
          const showGroup = item.group !== lastGroup
          lastGroup = item.group
          const Icon = item.icon
          return (
            <div key={item.id}>
              {showGroup && (
                <div className="px-3 pt-3 pb-1 text-[12px] font-semibold" style={{ color: 'var(--wt-text-tertiary)' }}>
                  {item.group}
                </div>
              )}
              <button
                type="button"
                role="option"
                aria-selected={index === highlighted}
                data-index={index}
                onMouseMove={() => setHighlighted(index)}
                onClick={() => choose(item)}
                className="w-full flex items-center gap-3 rounded-xl px-3 py-2.5 text-left cursor-pointer"
                style={{ backgroundColor: index === highlighted ? 'var(--wt-accent-soft)' : 'transparent' }}
              >
                <Icon className="w-[18px] h-[18px] shrink-0" style={{ color: index === highlighted ? 'var(--wt-accent)' : 'var(--wt-text-secondary)' }} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[14.5px] font-medium">{item.label}</span>
                  {item.hint && (
                    <span className="block truncate text-[12px]" style={{ color: 'var(--wt-text-secondary)' }}>
                      {item.hint}
                    </span>
                  )}
                </span>
              </button>
            </div>
          )
        })}
        {(mapSearch.loading || mapSearch.error) && <p role="status" className="px-4 py-3 text-[12px]" style={{ color: 'var(--wt-text-secondary)' }}>{mapSearch.loading ? '지도 장소 찾는 중…' : mapSearch.error}</p>}
      </div>
    </Dialog>
  )
}
