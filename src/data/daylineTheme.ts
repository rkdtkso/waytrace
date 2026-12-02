import type { AccentId, ThemeMode } from '../types/waytrace'

// Match Preon's default mesh, including the companion hues for each accent.
// Source: LectureOS src/styles/liquid/tokens.css and wallpaper.css.
export const DAYLINE_ACCENTS = [
  { id: 'coral', name: '코랄', light: '#D63F2C', dark: '#EF6351', lightSoft: '#FBECEA', darkSoft: '#412728', wallpaper: ['239 99 81', '255 154 92', '192 80 154'] },
  { id: 'blue', name: '블루', light: '#2563D9', dark: '#5B9DFF', lightSoft: '#E9EFFB', darkSoft: '#24334B', wallpaper: ['91 157 255', '70 209 224', '139 107 240'] },
  { id: 'violet', name: '바이올렛', light: '#6B47DC', dark: '#A184FF', lightSoft: '#F0EDFC', darkSoft: '#322E4B', wallpaper: ['161 132 255', '240 107 180', '79 168 255'] },
  { id: 'green', name: '그린', light: '#17855A', dark: '#3FC68A', lightSoft: '#E8F3EF', darkSoft: '#1E3B34', wallpaper: ['63 198 138', '214 194 74', '61 181 214'] },
  { id: 'amber', name: '앰버', light: '#A85F00', dark: '#F2B14A', lightSoft: '#F6EFE6', darkSoft: '#423727', wallpaper: ['242 177 74', '239 99 81', '232 211 106'] },
] as const

export function getDaylineAccent(id: unknown) {
  return DAYLINE_ACCENTS.find(accent => accent.id === id) ?? DAYLINE_ACCENTS[0]
}

export const DAYLINE_SURFACES: Record<ThemeMode, Record<string, string>> = {
  light: { '--bg': '236 239 244', '--surface': '255 255 255', '--surface-2': '242 244 248', '--line': '214 219 228', '--ink': '20 23 31', '--ink-2': '78 85 100', '--ink-3': '92 99 114', '--navy': '16 36 62' },
  dark: { '--bg': '10 11 15', '--surface': '22 24 30', '--surface-2': '33 36 44', '--line': '52 56 67', '--ink': '238 241 247', '--ink-2': '171 178 193', '--ink-3': '150 157 172', '--navy': '29 55 88' },
}

export function applyDaylineAppearance(theme: ThemeMode, accentId: AccentId, surfaceMode: 'standard' | 'liquid' = 'standard') {
  const root = document.documentElement
  const accent = getDaylineAccent(accentId)
  const rgb = (hex: string) => [1, 3, 5].map(offset => parseInt(hex.slice(offset, offset + 2), 16)).join(' ')
  root.setAttribute('data-theme', theme)
  root.setAttribute('data-surface-mode', surfaceMode)
  root.setAttribute('data-accent', accent.id)
  root.setAttribute('data-appearance', 'dayline')
  root.setAttribute('data-wallpaper', 'mesh')
  for (const [name, value] of Object.entries(DAYLINE_SURFACES[theme])) root.style.setProperty(name, value)
  accent.wallpaper.forEach((color, index) => root.style.setProperty(`--wp-${['a', 'b', 'c'][index]}`, color))
  root.style.setProperty('--accent', rgb(accent[theme]))
  root.style.setProperty('--accent-soft', rgb(theme === 'dark' ? accent.darkSoft : accent.lightSoft))
  root.style.setProperty('--on-accent', theme === 'dark' ? '22 12 10' : '255 255 255')
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', `rgb(${DAYLINE_SURFACES[theme]['--bg'].split(' ').join(', ')})`)
}

/** Apply the saved mode before the login screen's first paint, as Dayline does. */
export function initializeDaylineAppearance() {
  try {
    const settings = JSON.parse(localStorage.getItem('waytrace.settings.v2') || 'null')
    applyDaylineAppearance(settings?.theme === 'dark' ? 'dark' : 'light', getDaylineAccent(settings?.accent ?? 'coral').id, settings?.surfaceMode === 'liquid' ? 'liquid' : 'standard')
  } catch { applyDaylineAppearance('light', 'coral') }
}
