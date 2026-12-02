import { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react'
import type { CSSProperties, KeyboardEvent, PointerEvent as ReactPointerEvent, ReactNode } from 'react'
import { ChevronsUpDown } from 'lucide-react'
import { LiquidGlassLayer } from './LiquidGlassLayer'

export type SheetSnap = 'peek' | 'half' | 'full'

/** Space on each side of the map that controls and the sheet cover. */
export interface MapInsets {
  top: number
  bottom: number
  left: number
  right: number
}

const MapInsetsContext = createContext<MapInsets | null>(null)

/** Maps inside a MapLayout fit their routes into the part of the window that stays visible. */
export function useMapInsets(): MapInsets | null {
  return useContext(MapInsetsContext)
}

const DESKTOP_QUERY = '(min-width: 1024px)'
/** A wide window or a phone held sideways shows the list as a panel beside the map. */
const PANEL_QUERY = '(min-width: 1024px), (orientation: landscape) and (max-height: 599.98px)'
const TAB_BAR_HEIGHT = 86
const PEEK_HEIGHT = 112
/** A raised sheet stops below the top bar. */
const SHEET_TOP_RESERVED = 140
/** Routes fit below the top bar and the one-line notice under it. */
const MAP_TOP_INSET = 172
const DRAG_THRESHOLD = 6
const SNAPS: SheetSnap[] = ['peek', 'half', 'full']

function useMediaQuery(queryText: string): boolean {
  const [matches, setMatches] = useState(() => window.matchMedia(queryText).matches)
  useEffect(() => {
    const query = window.matchMedia(queryText)
    const update = () => setMatches(query.matches)
    query.addEventListener('change', update)
    return () => query.removeEventListener('change', update)
  }, [queryText])
  return matches
}

function useViewportSize(): { width: number; height: number } {
  const read = () => ({ width: window.innerWidth, height: window.visualViewport?.height ?? window.innerHeight })
  const [size, setSize] = useState(read)
  useEffect(() => {
    const update = () => setSize(read())
    window.addEventListener('resize', update)
    window.visualViewport?.addEventListener('resize', update)
    return () => {
      window.removeEventListener('resize', update)
      window.visualViewport?.removeEventListener('resize', update)
    }
  }, [])
  return size
}

function sheetHeights(viewportHeight: number): Record<SheetSnap, number> {
  const available = viewportHeight - TAB_BAR_HEIGHT
  const full = Math.max(PEEK_HEIGHT + 120, available - SHEET_TOP_RESERVED)
  const half = Math.min(full - 80, Math.max(PEEK_HEIGHT + 100, Math.round(available * 0.5)))
  return { peek: PEEK_HEIGHT, half, full }
}

function nearestSnap(height: number, heights: Record<SheetSnap, number>): SheetSnap {
  return SNAPS.reduce((best, snap) => (Math.abs(heights[snap] - height) < Math.abs(heights[best] - height) ? snap : best), SNAPS[0])
}

interface MapLayoutProps {
  liveGlass?: boolean
  attribution?: ReactNode
  /** The map fills the whole window behind every control. */
  map: ReactNode
  /** Floating bar at the top, such as the date or the back button. */
  topBar: ReactNode
  /** Round buttons stacked on the right edge. */
  tools?: ReactNode
  /** A card that floats above the sheet, such as playback controls. */
  floating?: ReactNode
  /** Always visible at the top of the sheet. On a phone this is what shows while the sheet is lowered. */
  sheetHeader: ReactNode
  /** Short text on the button that stands in for the panel while it is folded away. */
  collapsedLabel: string
  /** Scrollable content of the sheet. */
  children: ReactNode
  snap: SheetSnap
  onSnapChange: (snap: SheetSnap) => void
}

interface DragState {
  startY: number
  startHeight: number
  lastY: number
  lastTime: number
  velocity: number
  moved: boolean
}

/**
 * Full-window map with controls on top. A phone shows the list in a bottom sheet with three resting
 * heights, a wide window shows it as a panel on the left edge.
 */
export function MapLayout({ map, topBar, tools, floating, sheetHeader, collapsedLabel, children, snap, onSnapChange, liveGlass = false, attribution }: MapLayoutProps) {
  const isDesktop = useMediaQuery(DESKTOP_QUERY)
  const isPanel = useMediaQuery(PANEL_QUERY)
  const viewport = useViewportSize()
  const heights = useMemo(() => sheetHeights(viewport.height), [viewport.height])
  // The panel of a sideways phone is narrower than the one of a wide window. This mirrors the width in the stylesheet.
  const sidewaysPanelWidth = Math.min(344, Math.max(296, viewport.width * 0.4))
  // On a very small sideways screen the panel would cover most of the map, so it starts folded away.
  const [collapsed, setCollapsed] = useState(() => window.innerWidth < 640 && window.matchMedia(PANEL_QUERY).matches)
  const [dragging, setDragging] = useState(false)
  const layoutRef = useRef<HTMLDivElement | null>(null)
  const dragRef = useRef<DragState | null>(null)

  const insets = useMemo<MapInsets>(
    () =>
      isDesktop
        ? { top: 84, bottom: 40, left: collapsed ? 72 : 560, right: 84 }
        : isPanel
        ? { top: 84, bottom: 24, left: collapsed ? 84 : 56 + 8 + sidewaysPanelWidth + 16, right: 72 }
        : { top: MAP_TOP_INSET, bottom: TAB_BAR_HEIGHT + 20 + heights[snap === 'full' ? 'half' : snap], left: 28, right: 64 },
    [isDesktop, isPanel, collapsed, heights, snap, sidewaysPanelWidth]
  )

  const setSheetHeight = (height: number) => layoutRef.current?.style.setProperty('--sheet-h', `${height}px`)

  const startDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (isPanel || (event.target as Element).closest('button, a, input, [data-no-drag]')) return
    event.currentTarget.setPointerCapture(event.pointerId)
    dragRef.current = { startY: event.clientY, startHeight: heights[snap], lastY: event.clientY, lastTime: event.timeStamp, velocity: 0, moved: false }
  }

  const moveDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current
    if (!drag) return
    const distance = drag.startY - event.clientY
    if (!drag.moved && Math.abs(distance) < DRAG_THRESHOLD) return
    if (!drag.moved) setDragging(true)
    drag.moved = true
    const elapsed = Math.max(1, event.timeStamp - drag.lastTime)
    drag.velocity = (drag.lastY - event.clientY) / elapsed
    drag.lastY = event.clientY
    drag.lastTime = event.timeStamp
    setSheetHeight(Math.min(heights.full, Math.max(heights.peek, drag.startHeight + distance)))
  }

  const endDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current
    dragRef.current = null
    if (!drag) return
    setDragging(false)
    if (!drag.moved) {
      onSnapChange(snap === 'peek' ? 'half' : snap === 'half' ? 'peek' : 'half')
      return
    }
    // A quick flick carries the sheet further than where the finger let go.
    const projected = drag.startHeight + (drag.startY - event.clientY) + drag.velocity * 180
    const target = nearestSnap(Math.min(heights.full, Math.max(heights.peek, projected)), heights)
    setSheetHeight(heights[target])
    onSnapChange(target)
  }

  const toggleWithKeyboard = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'Enter' && event.key !== ' ') return
    event.preventDefault()
    onSnapChange(snap === 'peek' ? 'half' : 'peek')
  }

  const layoutStyle = { '--sheet-h': `${heights[snap]}px` } as CSSProperties

  return (
    <MapInsetsContext.Provider value={insets}>
      <div ref={layoutRef} className="map-layout" data-snap={snap} style={layoutStyle}>
        <div className="absolute inset-0">{map}</div>
        {liveGlass && <LiquidGlassLayer />}

        <div className="map-top-bar">{topBar}</div>
        {tools && <div className="map-tools">{tools}</div>}
        {floating && <div className="map-floating">{floating}</div>}

        <section className="map-sheet" data-dragging={dragging} data-collapsed={isPanel && collapsed} aria-label="이동 목록">
          {isPanel && collapsed ? (
            <button
              type="button"
              onClick={() => setCollapsed(false)}
              aria-label="목록 펼치기"
              aria-expanded={false}
              className="press flex h-12 items-center gap-2 px-4 text-[14px] font-semibold cursor-pointer"
            >
              <span className="truncate">{collapsedLabel}</span>
              <ChevronsUpDown className="h-4 w-4 shrink-0" style={{ color: 'var(--wt-text-secondary)' }} />
            </button>
          ) : (
            <>
              <div
                className="map-sheet-handle relative"
                onPointerDown={startDrag}
                onPointerMove={moveDrag}
                onPointerUp={endDrag}
                onPointerCancel={endDrag}
              >
                {isPanel ? (
                  <div className="h-4" />
                ) : (
                  <div
                    role="button"
                    tabIndex={0}
                    aria-label={snap === 'peek' ? '목록 펼치기' : '목록 접기'}
                    aria-expanded={snap !== 'peek'}
                    onKeyDown={toggleWithKeyboard}
                  >
                    <span className="map-sheet-grip" />
                  </div>
                )}
                {sheetHeader}
                {isPanel && (
                  <button
                    type="button"
                    onClick={() => setCollapsed(true)}
                    aria-label="목록 접기"
                    aria-expanded
                    className="press absolute right-3 top-3 flex h-8 w-8 items-center justify-center rounded-full cursor-pointer"
                    style={{ color: 'var(--wt-text-secondary)' }}
                  >
                    <ChevronsUpDown className="h-4 w-4" />
                  </button>
                )}
              </div>
              <div className="map-sheet-body">
                {children}
                <p className="mt-6 text-center text-[12px]" style={{ color: 'var(--wt-text-tertiary)' }}>
                  {attribution ?? '지도 © OpenStreetMap contributors · © CARTO'}
                </p>
              </div>
            </>
          )}
        </section>
      </div>
    </MapInsetsContext.Provider>
  )
}
