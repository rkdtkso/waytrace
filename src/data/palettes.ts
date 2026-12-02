import type { PaletteId, ThemeMode, TransportMode } from '../types/waytrace'
import { DAYLINE_SURFACES } from './daylineTheme'

// Palette swatches preserve the supplied references. UI tones adjust contrast for readable text.
function tones(bg: string, surface: string, line: string, ink: string, secondary: string, muted: string, accent: string, onAccent: string, navy: string) {
  const colors = { bg, surface, line, ink, 'ink-2': secondary, 'ink-3': muted, accent, 'on-accent': onAccent, navy }
  return Object.fromEntries(Object.entries(colors).map(([key, hex]) => [
    `--${key}`,
    [1, 3, 5].map((offset) => parseInt(hex.slice(offset, offset + 2), 16)).join(' '),
  ]))
}

export interface ColorPalette {
  id: PaletteId
  name: string
  description: string
  colors: readonly string[]
  appearance: Record<ThemeMode, Record<string, string>>
  modeColors: Record<ThemeMode, Record<TransportMode, string>>
}

const REFERENCE_PALETTES: readonly Omit<ColorPalette, 'modeColors'>[] = [
  {
    id: 'dayline', name: '데이라인', description: '맑은 유리와 뉴트럴 그레이',
    colors: ['#15171F', '#4E5564', '#949BAA', '#D6DBE4', '#E4E8EF', '#FFFFFF'],
    appearance: {
      light: tones('#E4E8EF', '#FFFFFF', '#D6DBE4', '#14171F', '#4E5564', '#646B7A', '#006EDD', '#FFFFFF', '#10243E'),
      dark: tones('#0A0B0F', '#16181E', '#343843', '#EEF1F7', '#ABB2C1', '#888F9E', '#0A84FF', '#051424', '#1D3758'),
    },
  },
  {
    id: 'lagoon', name: '라군', description: '딥 틸과 테라코타',
    colors: ['#0A0F14', '#0F3D3E', '#2E6F73', '#7FB3B8', '#EADCC8', '#C6601F'],
    appearance: {
      light: tones('#D1DEDA', '#F4F5EB', '#ACBFBA', '#0A0F14', '#284B4A', '#476663', '#A64E1A', '#FFFFFF', '#0F3D3E'),
      dark: tones('#0A0F14', '#102F31', '#2A5051', '#EADCC8', '#B8D3D3', '#8EB6B9', '#7FB3B8', '#0A0F14', '#0F3D3E'),
    },
  },
  {
    id: 'rose', name: '로즈 미스트', description: '소프트 핑크와 차분한 민트',
    colors: ['#F7CBCA', '#DDD3D3', '#F1F7F7', '#D5E5E5', '#B0D7D8', '#5D6B6B'],
    appearance: {
      light: tones('#F0DEDE', '#F1F7F7', '#D4C8C8', '#273B3B', '#4B6060', '#596A6A', '#725456', '#FFFFFF', '#3C5555'),
      dark: tones('#182325', '#263336', '#405357', '#F1F7F7', '#D5E5E5', '#AABEBE', '#F7CBCA', '#253638', '#2A4042'),
    },
  },
  {
    id: 'slate', name: '슬레이트', description: '블루 그레이와 실버',
    colors: ['#06141B', '#11212D', '#253745', '#4A5C6A', '#9BA8AB', '#CCD0CF'],
    appearance: {
      light: tones('#CCD0CF', '#F0F3F2', '#A6B1B4', '#06141B', '#253745', '#4A5C6A', '#253745', '#FFFFFF', '#11212D'),
      dark: tones('#06141B', '#11212D', '#2D4352', '#E5EAEB', '#BCC8CC', '#9BA8AB', '#CCD0CF', '#06141B', '#253745'),
    },
  },
  {
    id: 'plum', name: '플럼', description: '딥 플럼과 피치 크림',
    colors: ['#190019', '#2B124C', '#522B5B', '#854F6C', '#DFB6B2', '#FBE4D8'],
    appearance: {
      light: tones('#F0D9D7', '#FFF6F0', '#D9BCBD', '#2B124C', '#522B5B', '#854F6C', '#522B5B', '#FBE4D8', '#2B124C'),
      dark: tones('#190019', '#2B124C', '#522B5B', '#FBE4D8', '#DFB6B2', '#C097AE', '#DFB6B2', '#2B124C', '#2B124C'),
    },
  },
  {
    id: 'ocean', name: '오션', description: '미드나이트 네이비와 아이스 블루',
    colors: ['#021024', '#052659', '#5483B3', '#7DA0CA', '#C1E8FF'],
    appearance: {
      light: tones('#C1DCEE', '#EDF6FC', '#AEC8E1', '#021024', '#1D456E', '#466686', '#052659', '#FFFFFF', '#052659'),
      dark: tones('#021024', '#052045', '#274D74', '#E1F3FF', '#AACAE8', '#7DA0CA', '#C1E8FF', '#052659', '#052659'),
    },
  },
]

/**
 * The colours of the travel modes on the map, chosen for each theme and for a light and a dark map. Every pair is kept far
 * apart in colour (at least 45 in a combined score of normal sight and the two common kinds of red-green colour blindness),
 * and every line is at least 3.2 times as bright or as dark as the map beneath it. Train, subway, bus and car take blue,
 * violet, green and orange. Flight and walking take a quiet tone of the theme, and walking is drawn dotted besides.
 */
type ModeSet = Record<'train' | 'subway' | 'bus' | 'car' | 'flight' | 'walk', string>
const MODE_LINE_COLORS: Record<PaletteId, Record<ThemeMode, ModeSet>> = {
  dayline: {
    light: { train: '#004189', subway: '#a558d3', bus: '#127140', car: '#b1640b', flight: '#1a1c20', walk: '#808696' },
    dark: { train: '#348ff7', subway: '#ed93db', bus: '#53c29d', car: '#f88717', flight: '#f4f6fb', walk: '#727c93' },
  },
  lagoon: {
    light: { train: '#0c61bb', subway: '#951175', bus: '#067b3a', car: '#bd7518', flight: '#021f21', walk: '#7c8989' },
    dark: { train: '#5095eb', subway: '#ed9bcf', bus: '#96cd87', car: '#ef8a18', flight: '#eff8f9', walk: '#5e8386' },
  },
  rose: {
    light: { train: '#225fb8', subway: '#8a2872', bus: '#006335', car: '#c26413', flight: '#201a1a', walk: '#a07e80' },
    dark: { train: '#3693fb', subway: '#f160bf', bus: '#7aba69', car: '#e5952a', flight: '#fff4f4', walk: '#947476' },
  },
  slate: {
    light: { train: '#0f61bd', subway: '#872b79', bus: '#005e27', car: '#c4681e', flight: '#051e2c', walk: '#82878b' },
    dark: { train: '#13a3fd', subway: '#f69ddf', bus: '#52cf9d', car: '#ec9243', flight: '#f1f7fc', walk: '#6e7e8c' },
  },
  plum: {
    light: { train: '#14468d', subway: '#9e44db', bus: '#357b47', car: '#bc6d05', flight: '#1f1a1d', walk: '#9a7e8c' },
    dark: { train: '#28a4f8', subway: '#f88ccb', bus: '#88c582', car: '#feae4c', flight: '#fdf4f8', walk: '#8b7781' },
  },
  ocean: {
    light: { train: '#004a98', subway: '#b04be5', bus: '#127743', car: '#a56100', flight: '#161c24', walk: '#7b8798' },
    dark: { train: '#3a8afb', subway: '#f1a4f1', bus: '#49c483', car: '#fcab56', flight: '#f2f7fd', walk: '#6e7e94' },
  },
}

const modeColorsOf = (set: ModeSet): Record<TransportMode, string> => ({ ...set, unknown: set.walk })

export const PALETTES: readonly ColorPalette[] = REFERENCE_PALETTES.map((palette) => ({
  ...palette,
  modeColors: { light: modeColorsOf(MODE_LINE_COLORS[palette.id].light), dark: modeColorsOf(MODE_LINE_COLORS[palette.id].dark) },
}))

export function getPalette(id: unknown): ColorPalette {
  return PALETTES.find((palette) => palette.id === id) ?? PALETTES[0]
}

/** WebGL needs concrete colours. DOM elements use the matching CSS variables below. */
export function getMapModeColor(mode: TransportMode, paletteId: PaletteId, isDark: boolean): string {
  return getPalette(paletteId).modeColors[isDark ? 'dark' : 'light'][mode]
}

function luminance(hex: string): number {
  const channels = [1, 3, 5].map(offset => parseInt(hex.slice(offset, offset + 2), 16) / 255)
    .map(value => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4)
  return channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722
}

export function contrastRatio(first: string, second: string): number {
  const [lighter, darker] = [luminance(first), luminance(second)].sort((a, b) => b - a)
  return (lighter + 0.05) / (darker + 0.05)
}

export function getModeInk(color: string, palette: ColorPalette): string {
  const level = luminance(color)
  const fromRgb = (value: string) => `#${value.split(' ').map(channel => Number(channel).toString(16).padStart(2, '0')).join('')}`
  const candidates = [...palette.colors, fromRgb(palette.appearance.light['--surface']), fromRgb(palette.appearance.dark['--bg'])]
  return candidates.sort((a, b) => {
    const contrast = (candidate: string) => (Math.max(level, luminance(candidate)) + 0.05) / (Math.min(level, luminance(candidate)) + 0.05)
    return contrast(b) - contrast(a)
  })[0]
}

export function resolveMapColor(color: string, paletteId: PaletteId, isDark: boolean): string {
  const palette = getPalette(paletteId)
  const mode = /^var\(--wt-mode-(\w+)\)$/.exec(color)?.[1] as TransportMode | undefined
  if (mode && Object.hasOwn(palette.modeColors.light, mode)) return getMapModeColor(mode, paletteId, isDark)
  const aliases: Record<string, string> = { 'var(--wt-text-tertiary)': '--ink-3', 'var(--wt-text-secondary)': '--ink-2', 'var(--wt-accent)': '--accent' }
  const value = DAYLINE_SURFACES[isDark ? 'dark' : 'light'][aliases[color]]
  return value ? `#${value.split(' ').map(channel => Number(channel).toString(16).padStart(2, '0')).join('')}` : color
}
