import { useEffect, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { BarChart3, CalendarDays, FileJson, Map, Palette, Pin, PinOff, Search, Settings } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { useWaytrace } from '../../context/WaytraceContext'
import type { AppTab } from '../../types/waytrace'
import { CommandPalette } from './CommandPalette'
import { WaytraceMark } from './WaytraceMark'
import { AppearancePanel } from './AppearancePanel'

const DESTINATIONS: { id: AppTab; label: string; icon: LucideIcon }[] = [
  { id: 'timeline', label: '타임라인', icon: Map },
  { id: 'explore', label: '기록', icon: CalendarDays },
  { id: 'stats', label: '통계', icon: BarChart3 },
  { id: 'settings', label: '설정', icon: Settings },
]

const DOCK_PIN_STORAGE_KEY = 'waytrace.dock-pinned'

const clock = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Seoul', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' })

function KstClock() {
  const [text, setText] = useState('')
  useEffect(() => {
    const tick = () => setText(clock.format(new Date()))
    tick()
    const timer = window.setInterval(tick, 1000)
    return () => window.clearInterval(timer)
  }, [])
  return (
    <span className="font-mono text-[12.5px]" style={{ color: 'var(--wt-text-secondary)' }} role="timer" aria-label="한국 표준시">
      <span className="mr-1.5" style={{ color: 'var(--wt-text-tertiary)' }}>
        KST
      </span>
      <span className="tabular-nums">{text || '--:--:--'}</span>
    </span>
  )
}

/** Floating dock. It shows icons and opens to labels on hover, focus or when pinned. */
function Dock({ pinned, onTogglePin }: { pinned: boolean; onTogglePin: () => void }) {
  const { activeTab, setActiveTab } = useWaytrace()
  const [hovered, setHovered] = useState(false)
  const [focused, setFocused] = useState(false)
  const expanded = pinned || hovered || focused

  return (
    <div className="pointer-events-none fixed bottom-4 left-4 top-4 z-40 hidden items-center lg:flex">
      <nav
        data-liquid-glass
        aria-label="주 메뉴"
        data-expanded={expanded}
        onPointerEnter={(event) => event.pointerType === 'mouse' && setHovered(true)}
        onPointerLeave={() => setHovered(false)}
        onFocus={(event) => event.target.matches(':focus-visible') && setFocused(true)}
        onBlur={(event) => !event.currentTarget.contains(event.relatedTarget as Node | null) && setFocused(false)}
        className="map-chip pointer-events-auto group flex flex-col gap-1 overflow-hidden p-3 transition-[width] duration-300"
        style={{ width: expanded ? 176 : 72, transitionTimingFunction: 'var(--ease-out)', '--r': '28px' } as React.CSSProperties}
      >
        <button type="button" onClick={() => setActiveTab('timeline')} aria-label="Waytrace 타임라인" className="relative flex h-12 w-full items-center gap-3.5 rounded-[18px] px-3 cursor-pointer">
          <WaytraceMark className="w-6 h-6 shrink-0" />
          <span className="numeral min-w-0 truncate text-[17px] transition-opacity duration-200" style={{ opacity: expanded ? 1 : 0 }}>
            Waytrace
          </span>
        </button>
        <span aria-hidden="true" className="mx-2 mb-1 h-px shrink-0" style={{ backgroundColor: 'var(--wt-border)' }} />
        {DESTINATIONS.map((item) => {
          const active = activeTab === item.id
          const Icon = item.icon
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setActiveTab(item.id)}
              aria-current={active ? 'page' : undefined}
              title={item.label}
              className="press relative flex h-12 w-full items-center gap-3.5 rounded-[18px] px-3 cursor-pointer"
              style={{
                color: active ? 'var(--wt-text-primary)' : 'var(--wt-text-secondary)',
                backgroundColor: active ? 'var(--wt-accent-soft)' : 'transparent',
                boxShadow: active ? 'inset 0 0 0 1px rgb(var(--accent) / 0.3)' : undefined,
              }}
            >
              <Icon className="w-[22px] h-[22px] shrink-0" strokeWidth={active ? 2.3 : 1.9} style={{ color: active ? 'var(--wt-accent)' : undefined }} />
              <span className="min-w-0 truncate text-[14.5px] font-semibold transition-opacity duration-200" style={{ opacity: expanded ? 1 : 0 }}>
                {item.label}
              </span>
            </button>
          )
        })}
        <span aria-hidden="true" className="mx-2 my-1 h-px shrink-0" style={{ backgroundColor: 'var(--wt-border)' }} />
        <button
          type="button"
          onClick={onTogglePin}
          aria-pressed={pinned}
          title={pinned ? '메뉴 고정 해제' : '메뉴 고정'}
          className="press flex h-12 w-full items-center gap-3.5 rounded-[18px] px-3 cursor-pointer"
          style={{ color: 'var(--wt-text-secondary)' }}
        >
          {pinned ? <PinOff className="w-[20px] h-[20px] shrink-0" /> : <Pin className="w-[20px] h-[20px] shrink-0" />}
          <span className="min-w-0 truncate text-[14px] font-semibold transition-opacity duration-200" style={{ opacity: expanded ? 1 : 0 }}>
            {pinned ? '고정 해제' : '메뉴 고정'}
          </span>
        </button>
      </nav>
    </div>
  )
}

function TopCluster({ onSearch }: { onSearch: () => void }) {
  const { openImporter } = useWaytrace()
  const button = 'press flex h-10 items-center gap-2 rounded-full px-3.5 text-[13.5px] font-medium cursor-pointer'

  return (
    <header className="app-top-cluster fixed right-6 top-4 z-40 hidden lg:block">
      <div className="map-chip flex items-center gap-1 p-1.5 pl-4" data-liquid-glass>
        <KstClock />
        <span aria-hidden="true" className="mx-2 h-5 w-px" style={{ backgroundColor: 'var(--wt-border-strong)' }} />
        <button type="button" onClick={onSearch} aria-keyshortcuts="Control+K Meta+K" className={button} style={{ color: 'var(--wt-text-secondary)' }}>
          <Search className="w-[18px] h-[18px]" />
          검색
          <kbd className="rounded-md px-1.5 py-0.5 font-mono text-[12px]" style={{ backgroundColor: 'var(--wt-bg-secondary)', color: 'var(--wt-text-tertiary)' }}>
            ⌘K
          </kbd>
        </button>
        <button type="button" onClick={openImporter} aria-label="Google Timeline 가져오기" title="Google Timeline 가져오기" className={`${button} w-10 justify-center !px-0`} style={{ color: 'var(--wt-text-secondary)' }}>
          <FileJson className="w-[18px] h-[18px]" />
        </button>
        <button
          type="button"
          popoverTarget="waytrace-appearance"
          aria-haspopup="dialog"
          aria-label="화면 설정"
          title="화면 설정"
          className={`${button} w-10 justify-center !px-0`}
          style={{ color: 'var(--wt-text-secondary)' }}
        >
          <Palette className="w-[18px] h-[18px]" />
        </button>
      </div>
    </header>
  )
}

/** Dayline keeps the section title and global actions in the same mobile header. */
function MobileTitleBar({ onSearch }: { onSearch: () => void }) {
  const { activeTab, activeDetailSegment } = useWaytrace()
  const title = activeDetailSegment ? '이동 상세' : DESTINATIONS.find(item => item.id === activeTab)?.label ?? '기록 검토'
  return (
    <header className="dayline-mobile-title map-chip lg:hidden" data-liquid-glass>
      <h1>{title}</h1>
      <div className="flex items-center">
        <button type="button" onClick={onSearch} aria-label="검색"><Search size={20} /></button>
        <button type="button" popoverTarget="waytrace-appearance" aria-haspopup="dialog" aria-label="화면 설정"><Palette size={20} /></button>
      </div>
    </header>
  )
}

/** Tab bar for windows narrower than the desktop layout. It spans the bottom edge, below the map sheet. */
function MobileTabBar() {
  const { activeTab, setActiveTab } = useWaytrace()
  return (
    <nav
      aria-label="하단 내비게이션"
      data-liquid-glass
      className="tab-bar map-chip lg:hidden"
      style={{ '--r': '30px' } as React.CSSProperties}
    >
      <div className="tab-bar-items">
        {DESTINATIONS.map((item) => {
          const active = activeTab === item.id
          const Icon = item.icon
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setActiveTab(item.id)}
              aria-current={active ? 'page' : undefined}
              className="flex flex-col items-center justify-center gap-0.5 cursor-pointer"
              style={{ color: active ? 'var(--wt-accent)' : 'var(--wt-text-secondary)' }}
            >
              <Icon className="h-[24px] w-[24px]" strokeWidth={active ? 2.3 : 1.8} />
              <span className="text-[12px] font-semibold">{item.label}</span>
            </button>
          )
        })}
      </div>
    </nav>
  )
}

function Toast() {
  const { toastMessage } = useWaytrace()
  return (
    <AnimatePresence>
      {toastMessage && (
        <motion.div
          initial={{ opacity: 0, y: 12, scale: 0.97 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: 8, scale: 0.97 }}
          transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
          role="status"
          className="map-chip pointer-events-none fixed left-1/2 top-[calc(env(safe-area-inset-top,0px)+72px)] z-[80] max-w-[min(560px,90vw)] -translate-x-1/2 px-5 py-3 text-center text-[13.5px] font-medium lg:bottom-8 lg:top-auto"
          style={{ '--r': '999px' } as React.CSSProperties}
        >
          {toastMessage}
        </motion.div>
      )}
    </AnimatePresence>
  )
}

function SyncNotice() {
  const { syncError, refreshTimeline } = useWaytrace()
  if (!syncError) return null
  return (
    <div role="alert" className="map-chip fixed left-1/2 top-[calc(env(safe-area-inset-top,0px)+72px)] z-[60] flex w-[min(640px,90vw)] -translate-x-1/2 items-center gap-4 px-5 py-4 text-[14px] lg:bottom-6 lg:top-auto" style={{ '--r': '24px' } as React.CSSProperties}>
      <span className="flex-1">{syncError}</span>
      <button type="button" onClick={() => void refreshTimeline()} className="shrink-0 cursor-pointer font-semibold" style={{ color: 'var(--wt-accent)' }}>다시 연결</button>
    </div>
  )
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const { activeTab, activeDetailSegment, paletteOpen, setPaletteOpen } = useWaytrace()
  const workspace = activeTab === 'timeline' && !activeDetailSegment
  const [pinned, setPinned] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem(DOCK_PIN_STORAGE_KEY) === '1'
    } catch {
      return false
    }
  })

  useEffect(() => {
    const openOnShortcut = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        setPaletteOpen((open) => !open)
      }
    }
    window.addEventListener('keydown', openOnShortcut)
    return () => window.removeEventListener('keydown', openOnShortcut)
  }, [setPaletteOpen])

  const togglePin = () => {
    setPinned((value) => {
      try {
        window.localStorage.setItem(DOCK_PIN_STORAGE_KEY, value ? '0' : '1')
      } catch {
        // The choice lasts for this visit.
      }
      return !value
    })
  }

  return (
    <div className={`dayline-shell${workspace ? ' workspace-shell' : ''}`}>
      <Dock pinned={pinned} onTogglePin={togglePin} />
      <TopCluster onSearch={() => setPaletteOpen(true)} />
      <MobileTitleBar onSearch={() => setPaletteOpen(true)} />
      <MobileTabBar />
      <main className="app-content" data-pinned={pinned} data-bleed={activeTab === 'timeline'}>
        {children}
      </main>
      <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} />
      <AppearancePanel />
      <Toast />
      <SyncNotice />
    </div>
  )
}
