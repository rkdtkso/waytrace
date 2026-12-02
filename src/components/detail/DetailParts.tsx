import { useState } from 'react'
import { ArrowLeft, ChevronDown, Pencil } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { MapLayout, type SheetSnap } from '../ui/MapLayout'

interface DetailScaffoldProps {
  eyebrow: string
  title: string
  subtitle?: string
  onBack: () => void
  onEdit?: () => void
  mapContent: React.ReactNode
  children: React.ReactNode
}

/** Shared layout of the bus, train, flight and rail pages. The map fills the window and the cards sit in the sheet. */
export function DetailScaffold({ eyebrow, title, subtitle, onBack, onEdit, mapContent, children }: DetailScaffoldProps) {
  const [snap, setSnap] = useState<SheetSnap>('half')
  const chip = 'map-chip press flex h-[52px] items-center gap-2 px-4 text-[14px] font-semibold cursor-pointer'

  return (
    <MapLayout
      snap={snap}
      onSnapChange={setSnap}
      collapsedLabel={title}
      map={mapContent}
      topBar={
        <div className="flex items-center justify-between gap-2">
          <button type="button" onClick={onBack} className={chip}>
            <ArrowLeft className="h-4 w-4" />
            타임라인
          </button>
          {onEdit && (
            <button type="button" onClick={onEdit} className={chip}>
              <Pencil className="h-4 w-4" />
              수정
            </button>
          )}
        </div>
      }
      sheetHeader={
        <div className="px-4 pb-3 pr-12">
          <p className="truncate text-[12.5px] font-semibold" style={{ color: 'var(--wt-accent)' }}>
            {eyebrow}
          </p>
          <h1 className="mt-0.5 text-[22px] font-bold leading-tight tracking-tight">{title}</h1>
          {subtitle && (
            <p className="mt-1 truncate text-[13px]" style={{ color: 'var(--wt-text-secondary)' }}>
              {subtitle}
            </p>
          )}
        </div>
      }
    >
      <div className="space-y-3 pt-1">{children}</div>
    </MapLayout>
  )
}

interface DetailBannerProps {
  eyebrow: string
  title: string
  status: string
  statusIcon: LucideIcon
  color: string
  /** The reasoning behind the status. It stays hidden until the status is pressed. */
  reasoning?: { label: string; text: string }
}

/** Frosted banner with a small amount of the route's palette tone. */
export function DetailBanner({ eyebrow, title, status, statusIcon: StatusIcon, color, reasoning }: DetailBannerProps) {
  const [open, setOpen] = useState(false)
  return (
    <div className="card rounded-[22px] p-5" style={{ backgroundColor: `color-mix(in srgb, ${color} 8%, rgb(var(--surface) / var(--card-alpha)))`, borderColor: `color-mix(in srgb, ${color} 28%, transparent)` }}>
      <div className="text-[13px] font-semibold" style={{ color: 'var(--wt-text-secondary)' }}>
        {eyebrow}
      </div>
      {reasoning ? (
        <button type="button" onClick={() => setOpen((on) => !on)} aria-expanded={open} className="mt-1.5 flex min-h-[32px] w-full cursor-pointer items-center gap-1.5 text-left text-[22px] font-bold leading-snug">
          {title}
          <ChevronDown className={`h-5 w-5 shrink-0 transition-transform ${open ? 'rotate-180' : ''}`} aria-hidden="true" style={{ color: 'var(--wt-text-secondary)' }} />
        </button>
      ) : (
        <div className="mt-1.5 text-[22px] font-bold leading-snug">{title}</div>
      )}
      {reasoning && open && (
        <p className="mt-2 text-[14px] leading-relaxed" style={{ color: 'var(--wt-text-secondary)' }}>
          <span className="font-semibold">{reasoning.label}</span> · {reasoning.text}
        </p>
      )}
      <div className="mt-1.5 flex items-center gap-1.5 text-[14px] font-semibold" style={{ color }}>
        <StatusIcon className="w-4 h-4" />
        {status}
      </div>
    </div>
  )
}

export interface ItineraryEndpoint {
  code?: string
  name: string
  detail?: string
  time: string
  zone?: string
  status: string
}

interface ItineraryProps {
  origin: ItineraryEndpoint
  destination: ItineraryEndpoint
  connectorText: string
  color: string
  statusColor: string
  vehicle: React.ReactNode
  /** Position of the vehicle along the line from 0 to 1. */
  progress?: number
}

function EndpointBlock({ endpoint, statusColor }: { endpoint: ItineraryEndpoint; statusColor: string }) {
  return (
    <div>
      <div className="flex items-baseline gap-2 text-[12.5px]" style={{ color: 'var(--wt-text-secondary)' }}>
        {endpoint.code && <b className="text-[13px]" style={{ color: 'var(--wt-text-primary)' }}>{endpoint.code}</b>}
        <span className="truncate">
          {endpoint.name}
          {endpoint.detail && ` · ${endpoint.detail}`}
        </span>
      </div>
      <div className="mt-1 flex items-baseline gap-1.5">
        <span className="text-[42px] font-semibold tabular-nums leading-none">{endpoint.time}</span>
        {endpoint.zone && (
          <span className="text-[13px] font-medium" style={{ color: 'var(--wt-text-secondary)' }}>
            {endpoint.zone}
          </span>
        )}
      </div>
      <div className="mt-1.5 inline-flex items-center gap-[5px] text-[12px] font-semibold" style={{ color: statusColor }}>
        <span className="w-[7px] h-[7px] rounded-full" style={{ backgroundColor: statusColor }} />
        {endpoint.status}
      </div>
    </div>
  )
}

/** Origin and destination as large times on a vertical line, with a vehicle marker that travels along the line. */
export function JourneyItinerary({ origin, destination, connectorText, color, statusColor, vehicle, progress = 0.5 }: ItineraryProps) {
  const clamped = Math.max(0, Math.min(1, progress))

  return (
    <section className="card p-5">
      <div className="grid grid-cols-[14px_1fr] gap-x-4" style={{ gridTemplateRows: 'auto 84px auto' }}>
        <div className="relative" style={{ gridRow: '1 / 3' }}>
          <span className="absolute left-0 top-[3px] w-[14px] h-[14px] rounded-full" style={{ backgroundColor: color }} />
          <div className="absolute left-[5.5px] w-[3px] rounded-full" style={{ top: 10, bottom: -10, backgroundColor: 'color-mix(in srgb, var(--wt-text-tertiary) 40%, transparent)' }} />
          <div className="absolute left-[5.5px] w-[3px] rounded-full" style={{ top: 10, height: `calc((100% - 0px) * ${clamped})`, backgroundColor: color }} />
          <span
            className="absolute -left-[6px] w-[26px] h-[26px] rounded-full flex items-center justify-center"
            style={{ top: `calc(10px + 100% * ${clamped})`, transform: 'translateY(-50%)', backgroundColor: `color-mix(in srgb, ${color} 14%, var(--wt-bg-card))`, color, border: `1px solid color-mix(in srgb, ${color} 28%, transparent)` }}
          >
            {vehicle}
          </span>
        </div>
        <EndpointBlock endpoint={origin} statusColor={statusColor} />

        <div className="flex items-center text-[13px] font-medium tabular-nums" style={{ color: 'var(--wt-text-secondary)' }}>
          {connectorText}
        </div>

        <div className="relative">
          <span className="absolute left-0 top-[3px] w-[14px] h-[14px] rounded-full bg-transparent" style={{ border: `3px solid ${color}` }} />
        </div>
        <EndpointBlock endpoint={destination} statusColor={statusColor} />
      </div>
    </section>
  )
}
