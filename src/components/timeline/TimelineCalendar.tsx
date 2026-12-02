import { useEffect, useState } from 'react'
import { ChevronLeft, ChevronRight, X } from 'lucide-react'
import type { DayTimeline } from '../../types/waytrace'
import { getDayJourneys, getModeColor } from '../../data/geoUtils'
import { Dialog } from '../ui/Dialog'

interface TimelineCalendarProps {
  open: boolean
  onClose: () => void
  days: DayTimeline[]
  selectedDate: string
  isDark: boolean
  onSelectDate: (date: string) => void
}

const WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토']

interface MonthCursor {
  year: number
  month: number // 1-12
}

function monthOf(date: string): MonthCursor {
  const [year, month] = date.split('-').map(Number)
  return { year, month }
}

function shiftMonth(cursor: MonthCursor, delta: number): MonthCursor {
  const index = cursor.year * 12 + (cursor.month - 1) + delta
  return { year: Math.floor(index / 12), month: (index % 12) + 1 }
}

export function TimelineCalendar({ open, onClose, days, selectedDate, isDark, onSelectDate }: TimelineCalendarProps) {
  const [cursor, setCursor] = useState<MonthCursor>(() => monthOf(selectedDate))

  useEffect(() => {
    if (open) setCursor(monthOf(selectedDate))
  }, [open, selectedDate])

  const firstWeekday = new Date(cursor.year, cursor.month - 1, 1).getDay()
  const dayCount = new Date(cursor.year, cursor.month, 0).getDate()
  const cells: (number | null)[] = [...Array.from({ length: firstWeekday }, () => null), ...Array.from({ length: dayCount }, (_, i) => i + 1)]
  const dayByDate = new Map(days.map((d) => [d.date, d]))
  const navigationButton = 'glass press w-9 h-9 flex items-center justify-center cursor-pointer'

  return (
    <Dialog open={open} onClose={onClose} width={440} label="날짜 선택">
      <div className="p-6">
        <div className="flex items-center gap-2 mb-5">
          <button type="button" onClick={() => setCursor((c) => shiftMonth(c, -1))} aria-label="이전 달" className={navigationButton} style={{ '--r': '999px' } as React.CSSProperties}>
            <ChevronLeft className="w-4 h-4" />
          </button>
          <h3 className="flex-1 text-center text-[18px] font-bold tabular-nums">
            {cursor.year}년 {cursor.month}월
          </h3>
          <button type="button" onClick={() => setCursor((c) => shiftMonth(c, 1))} aria-label="다음 달" className={navigationButton} style={{ '--r': '999px' } as React.CSSProperties}>
            <ChevronRight className="w-4 h-4" />
          </button>
          <button type="button" onClick={onClose} aria-label="캘린더 닫기" className={navigationButton} style={{ '--r': '999px' } as React.CSSProperties}>
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="grid grid-cols-7 text-center mb-2">
          {WEEKDAYS.map((w) => (
            <div key={w} className="field-label py-1">
              {w}
            </div>
          ))}
        </div>

        <div className="grid grid-cols-7 gap-y-1.5 text-center">
          {cells.map((dayNumber, index) => {
            if (dayNumber === null) return <div key={`blank-${index}`} />

            const dateStr = `${cursor.year}-${String(cursor.month).padStart(2, '0')}-${String(dayNumber).padStart(2, '0')}`
            const record = dayByDate.get(dateStr)
            const isSelected = selectedDate === dateStr
            const modes = record ? Array.from(new Set(getDayJourneys(record).map((j) => j.mode))).slice(0, 3) : []

            return (
              <button
                key={dateStr}
                type="button"
                disabled={!record}
                onClick={() => {
                  onSelectDate(dateStr)
                  onClose()
                }}
                className={`flex flex-col items-center justify-center h-12 rounded-xl transition-colors ${record ? 'cursor-pointer' : 'cursor-default opacity-35'}`}
                style={{
                  backgroundColor: isSelected ? 'var(--wt-accent)' : record ? 'var(--wt-bg-secondary)' : 'transparent',
                  color: isSelected ? 'var(--wt-on-accent)' : 'var(--wt-text-primary)',
                }}
              >
                <span className="text-[14px] font-semibold tabular-nums">{dayNumber}</span>
                <div className="h-1.5 mt-0.5 flex items-center gap-0.5">
                  {modes.map((m) => (
                    <span key={m} className="w-1.5 h-1.5 rounded-full" style={{ backgroundColor: isSelected ? 'var(--wt-on-accent)' : getModeColor(m, undefined, isDark) }} />
                  ))}
                </div>
              </button>
            )
          })}
        </div>
      </div>
    </Dialog>
  )
}
