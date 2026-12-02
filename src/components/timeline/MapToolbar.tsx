import { Map as MapIcon, Satellite } from 'lucide-react'

export function BasemapPicker({ satellite, onChange }: { satellite: boolean; onChange: (satellite: boolean) => void }) {
  return (
    <div className="basemap-picker" role="group" aria-label="지도 종류">
      {([{ satellite: false, label: '일반 지도', icon: MapIcon }, { satellite: true, label: '위성 지도', icon: Satellite }]).map(option => (
        <button key={option.label} type="button" aria-pressed={satellite === option.satellite} onClick={() => onChange(option.satellite)}>
          <option.icon size={16} aria-hidden="true" />{option.label}
        </button>
      ))}
    </div>
  )
}

interface MapToolButtonProps {
  label: string
  onClick: () => void
  isActive?: boolean
  children: React.ReactNode
}

export function MapToolButton({ label, onClick, isActive, children }: MapToolButtonProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      aria-pressed={isActive}
      title={label}
      className="map-tool-button press flex h-11 w-11 items-center justify-center rounded-full cursor-pointer lg:h-10 lg:w-10"
    >
      {children}
    </button>
  )
}

interface MapToolGroup {
  key: string
  /** Zoom buttons are redundant on a touch screen, which pinches instead. */
  desktopOnly?: boolean
  content: React.ReactNode
}

/** Vertical groups of round buttons that float over the map. */
export function MapToolbar({ groups }: { groups: MapToolGroup[] }) {
  return (
    <>
      {groups.map((group) => (
        <div key={group.key} className={`map-chip flex-col p-0.5 ${group.desktopOnly ? 'hidden lg:flex' : 'flex'}`} style={{ '--r': '24px' } as React.CSSProperties}>
          {group.content}
        </div>
      ))}
    </>
  )
}
