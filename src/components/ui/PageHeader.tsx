import { ArrowLeft } from 'lucide-react'

interface PageHeaderProps {
  title: React.ReactNode
  subtitle?: React.ReactNode
  /** Small accent line above the title. */
  eyebrow?: React.ReactNode
  /** Right-aligned buttons. */
  actions?: React.ReactNode
  back?: { label: string; onClick: () => void }
}

/** Title block of a page. It is compact on a phone, where the tab bar already names the page. */
export function PageHeader({ title, subtitle, eyebrow, actions, back }: PageHeaderProps) {
  return (
    <header data-page-header className="mb-4 flex flex-wrap items-end justify-between gap-x-6 gap-y-3 sm:mb-6 sm:gap-y-4">
      <div className="min-w-0 flex-1 basis-72">
        {back && (
          <button type="button" onClick={back.onClick} className="mb-3 inline-flex min-h-[28px] items-center gap-1 text-[13px] font-medium cursor-pointer" style={{ color: 'var(--wt-text-secondary)' }}>
            <ArrowLeft className="w-4 h-4" />
            {back.label}
          </button>
        )}
        {eyebrow && (
          <p className="mb-1.5 text-[13px] font-semibold" style={{ color: 'var(--wt-accent)' }}>
            {eyebrow}
          </p>
        )}
        <h1 className="text-balance text-[24px] font-bold leading-tight tracking-tight sm:text-[34px]">{title}</h1>
        {subtitle && (
          <p className="mt-1 max-w-3xl text-[13.5px] sm:mt-2 sm:text-[15px]" style={{ color: 'var(--wt-text-secondary)' }}>
            {subtitle}
          </p>
        )}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </header>
  )
}

/** Glass button for the actions of a page header. */
export function HeaderButton({ children, onClick, label, active = false }: { children: React.ReactNode; onClick: () => void; label?: string; active?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      aria-pressed={active || undefined}
      className="map-chip press inline-flex h-11 items-center gap-2 px-4 text-[14px] font-semibold cursor-pointer"
      style={{ '--r': '999px', color: active ? 'var(--wt-accent)' : undefined } as React.CSSProperties}
    >
      {children}
    </button>
  )
}
