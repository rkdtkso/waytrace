interface PanelProps {
  children: React.ReactNode
  strong?: boolean
  className?: string
}

/** Readable content block (layer L1). */
export function Panel({ children, strong = false, className = '' }: PanelProps) {
  return <section className={`card ${strong ? 'p-6' : 'p-5'} ${className}`}>{children}</section>
}

/** Heading above the content of a panel. */
export function SectionHeader({ title, trailing }: { title: string; trailing?: string }) {
  return (
    <div className="flex items-baseline justify-between mb-3.5">
      <h2 className="text-[18px] font-bold">{title}</h2>
      {trailing && (
        <span className="text-[12px]" style={{ color: 'var(--wt-text-secondary)' }}>
          {trailing}
        </span>
      )}
    </div>
  )
}
