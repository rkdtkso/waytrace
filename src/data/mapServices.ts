import type { Coordinate } from '../types/waytrace'

export interface MapPlace { id: string; title: string; address: string; coordinate: Coordinate }
export type ImagerySource = 'esri' | 'vworld'
/** Keep the Esri integration available in source, but inactive in this build. */
export const ESRI_IMAGERY_ENABLED = false
export function imageryTileTemplate(origin: string, source: ImagerySource) {
  const selected = ESRI_IMAGERY_ENABLED ? source : 'vworld'
  return `${origin}/api/map/tiles/${selected === 'vworld' ? 'vworld' : 'imagery'}/{z}/{x}/{y}${ESRI_IMAGERY_ENABLED ? '' : '?vworldOnly=1'}`
}
export interface MapServices { search: boolean; imagery: boolean }
