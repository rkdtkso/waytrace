interface DataFieldProps {
  label: string
  value: string
  align?: 'left' | 'right'
  valueClassName?: string
}

/** Small grey label above a value, as in the field captions of Flighty. */
export function DataField({ label, value, align = 'left', valueClassName = 'text-[17px]' }: DataFieldProps) {
  return (
    <div className={`flex-1 min-w-0 ${align === 'right' ? 'text-right' : 'text-left'}`}>
      <div className="field-label">{label}</div>
      <div className={`mt-[3px] font-semibold tabular-nums truncate ${valueClassName}`}>{value}</div>
    </div>
  )
}
