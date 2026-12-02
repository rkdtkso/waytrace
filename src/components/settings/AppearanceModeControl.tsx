import { Droplets, Moon, Sun } from 'lucide-react'
import { useWaytrace } from '../../context/WaytraceContext'

const MODES = [
  { id: 'dark', label: 'Dark', icon: Moon },
  { id: 'light', label: 'Light', icon: Sun },
  { id: 'liquid', label: 'Liquid', icon: Droplets },
] as const

/** Liquid changes surface transparency while retaining the current base colors and loaded map. */
export function AppearanceModeControl({ className }: { className: string }) {
  const { settings, updateSettings } = useWaytrace()
  const selected = settings.surfaceMode === 'liquid' ? 'liquid' : settings.theme
  return (
    <div className={className} role="group" aria-label="화면 모드">
      {MODES.map(({ id, label, icon: Icon }) => <button
        key={id}
        type="button"
        className={`theme-mode-button${selected === id ? ' segment-selected' : ''}`}
        aria-pressed={selected === id}
        onClick={() => updateSettings(id === 'liquid' ? { surfaceMode: 'liquid' } : { theme: id, surfaceMode: 'standard', mapStyle: id === 'dark' ? 'dark' : 'minimal' })}
      ><Icon size={17} aria-hidden="true" />{label}</button>)}
    </div>
  )
}
