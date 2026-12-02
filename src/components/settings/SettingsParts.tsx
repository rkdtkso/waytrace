export function SectionTitle({ children }: { children: React.ReactNode }) {
  return (
    <h2 className="px-2 mb-2 text-[14px] font-semibold" style={{ color: 'var(--wt-text-secondary)' }}>
      {children}
    </h2>
  )
}

export function Group({ children }: { children: React.ReactNode }) {
  return <div className="card overflow-hidden">{children}</div>
}

interface RowProps {
  icon?: React.ReactNode
  label: string
  detail?: string
  trailing?: React.ReactNode
  color?: string
  onClick?: () => void
  showDivider?: boolean
}

export function Row({ icon, label, detail, trailing, color, onClick, showDivider = true }: RowProps) {
  const content = (
    <>
      {icon && <span className="w-6 flex justify-center shrink-0">{icon}</span>}
      <span className="flex-1 min-w-0 text-left">
        <span className="block text-[15px] font-medium" style={{ color }}>
          {label}
        </span>
        {detail && (
          <span className="block text-[13px]" style={{ color: 'var(--wt-text-secondary)' }}>
            {detail}
          </span>
        )}
      </span>
      {trailing}
    </>
  )
  const className = 'relative w-full px-4 py-3 flex items-center gap-3'
  const divider = showDivider && <span className="absolute bottom-0 right-0 left-4 h-px" style={{ backgroundColor: 'var(--wt-border)' }} />

  return onClick ? (
    <button type="button" onClick={onClick} className={`${className} cursor-pointer`}>
      {content}
      {divider}
    </button>
  ) : (
    <div className={className}>
      {content}
      {divider}
    </div>
  )
}
