interface SegmentedProps<T extends string> {
  options: { id: T; label: string }[]
  value: T
  onChange: (value: T) => void
}

/** Segmented control with a raised selected option. */
export function Segmented<T extends string>({ options, value, onChange }: SegmentedProps<T>) {
  return (
    <div
      className="grid p-1 rounded-xl"
      style={{ backgroundColor: 'var(--wt-bg-secondary)', gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` }}
    >
      {options.map((option) => {
        const isSelected = option.id === value
        return (
          <button
            key={option.id}
            type="button"
            onClick={() => onChange(option.id)}
            aria-pressed={isSelected}
            className={`py-1.5 rounded-[9px] text-[13px] cursor-pointer transition-colors ${isSelected ? 'segment-selected font-semibold' : 'font-medium'}`}
            style={{ color: isSelected ? 'var(--wt-control-active-fg, var(--wt-text-primary))' : 'var(--wt-control-fg, var(--wt-text-secondary))' }}
          >
            {option.label}
          </button>
        )
      })}
    </div>
  )
}
