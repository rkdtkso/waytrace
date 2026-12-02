/** Brand mark. A ring with a route that ends in a dot. */
export function WaytraceMark({ className = 'w-6 h-6' }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" className={className} aria-hidden="true">
      <circle cx="16" cy="16" r="13" fill="none" stroke="currentColor" strokeOpacity="0.28" strokeWidth="1.6" />
      <path d="M8.5 21.5 C 11 12, 17 22, 23.5 10.5" fill="none" stroke="rgb(var(--accent))" strokeWidth="2.2" strokeLinecap="round" strokeDasharray="0.1 4.2" />
      <path d="M8.5 21.5 C 11 12, 17 22, 23.5 10.5" fill="none" stroke="rgb(var(--accent))" strokeOpacity="0.55" strokeWidth="1.6" strokeLinecap="round" />
      <circle cx="23.5" cy="10.5" r="3.4" fill="rgb(var(--accent))" />
      <circle cx="8.5" cy="21.5" r="2.2" fill="currentColor" />
    </svg>
  )
}
