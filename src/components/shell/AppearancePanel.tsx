import { useRef } from 'react'
import { Check, ChevronRight, X } from 'lucide-react'
import { useWaytrace } from '../../context/WaytraceContext'
import { DAYLINE_ACCENTS } from '../../data/daylineTheme'
import { AppearanceModeControl } from '../settings/AppearanceModeControl'

/** Dayline's appearance popover becomes a compact sheet on phones. */
export function AppearancePanel() {
  const panel = useRef<HTMLDivElement>(null)
  const { settings, updateSettings, setActiveTab } = useWaytrace()
  return (
    <div ref={panel} id="waytrace-appearance" popover="auto" role="dialog" aria-labelledby="appearance-title" className="dayline-appearance-panel" data-liquid-glass>
      <div className="flex items-center justify-between gap-3">
        <h2 id="appearance-title" className="text-[18px] font-semibold">화면 설정</h2>
        <button type="button" popoverTarget="waytrace-appearance" popoverTargetAction="hide" className="dayline-icon-button" aria-label="화면 설정 닫기"><X size={18} /></button>
      </div>
      <AppearanceModeControl className="dayline-appearance-modes" />
      <fieldset className="dayline-appearance-accents">
        <legend>강조색</legend>
        <div className="flex flex-wrap gap-3">
          {DAYLINE_ACCENTS.map(accent => <label key={accent.id} className="dayline-accent-choice" style={{ '--choice-color': accent[settings.theme] } as React.CSSProperties}>
            <input type="radio" name="quick-appearance-accent" aria-label={accent.name} checked={settings.accent === accent.id} onChange={() => updateSettings({ accent: accent.id })} />
            <span aria-hidden="true">{settings.accent === accent.id && <Check size={18} strokeWidth={2.5} />}</span>
          </label>)}
        </div>
      </fieldset>
      <button type="button" className="dayline-appearance-more" onClick={() => { panel.current?.hidePopover(); setActiveTab('settings') }}>전체 화면·교통수단 설정<ChevronRight size={16} /></button>
    </div>
  )
}
