import type { CSSProperties } from 'react'
import { Check } from 'lucide-react'
import { PALETTES } from '../../data/palettes'
import { DAYLINE_ACCENTS } from '../../data/daylineTheme'
import { useWaytrace } from '../../context/WaytraceContext'
import './ThemePicker.css'
import { AppearanceModeControl } from './AppearanceModeControl'

export function ThemePicker() {
  const { settings, updateSettings } = useWaytrace()

  return (
    <section aria-labelledby="theme-heading" className="card theme-panel">
      <div className="theme-heading-row">
        <div>
          <h2 id="theme-heading" className="text-[18px] font-semibold tracking-tight">화면</h2>
          <p className="mt-1 text-[14px]" style={{ color: 'var(--wt-text-secondary)' }}>
            Dayline 테마
          </p>
        </div>
        <AppearanceModeControl className="theme-mode-control" />
      </div>

      <fieldset className="theme-options theme-accent-options">
        <legend className="theme-field-label">강조색</legend>
        <div className="theme-accent-row">
          {DAYLINE_ACCENTS.map(accent => (
            <label key={accent.id} title={accent.name} className="theme-accent-choice" data-selected={settings.accent === accent.id} style={{ '--accent-preview': accent[settings.theme] } as CSSProperties}>
              <input type="radio" name="appearance-accent" className="theme-radio" aria-label={accent.name} checked={settings.accent === accent.id} onChange={() => updateSettings({ accent: accent.id })} />
              <span aria-hidden="true" className="theme-accent-swatch" style={{ color: settings.theme === 'dark' ? '#160C0A' : '#FFFFFF' }}>
                {settings.accent === accent.id && <Check size={16} strokeWidth={3} />}
              </span>
            </label>
          ))}
        </div>
      </fieldset>

      <fieldset className="theme-options">
        <legend className="theme-field-label">교통수단 색상</legend>
        <p className="theme-field-help">테마 색조 안에서 색과 명도를 달리하고 선 굵기도 달리해 지도에서 철도·지하철·버스·도보를 구분합니다.</p>
        <div className="theme-grid">
          {PALETTES.map((palette) => {
            const selected = settings.palette === palette.id
            return (
              <label key={palette.id} className="theme-choice" data-selected={selected}>
                <input
                  type="radio"
                  name="color-palette"
                  value={palette.id}
                  checked={selected}
                  aria-label={palette.name}
                  onChange={() => updateSettings({ palette: palette.id })}
                  className="theme-radio"
                />
                <span className="theme-choice-body">
                  <span className="theme-choice-name">{palette.name}</span>
                  <span aria-hidden="true" className="theme-transport-swatches">
                    {(['train', 'subway', 'bus', 'walk'] as const).map(mode => <span key={mode} style={{ background: palette.modeColors[settings.theme][mode] }} />)}
                  </span>
                  {selected && <span aria-hidden="true" className="theme-selected-mark"><Check size={12} strokeWidth={3} /></span>}
                </span>
              </label>
            )
          })}
        </div>
        <div className="mt-3 flex flex-wrap gap-x-4 gap-y-2 text-[12px]" aria-label="교통수단 농도">
          {([['train', '철도'], ['subway', '지하철'], ['bus', '버스'], ['walk', '도보'], ['flight', '항공']] as const).map(([mode, label]) => <span key={mode} className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-full" style={{ background: PALETTES.find(p => p.id === settings.palette)!.modeColors[settings.theme][mode] }} />{label}</span>)}
        </div>
      </fieldset>
    </section>
  )
}
