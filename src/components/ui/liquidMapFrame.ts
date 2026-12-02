export const LIQUID_MAP_FRAME = 'waytrace:map-frame'
export interface LiquidMapFrame { canvas: HTMLCanvasElement; force?: boolean }

/** Synchronous: read the live WebGL canvas before its drawing buffer is discarded. */
export function publishLiquidMapFrame(canvas: HTMLCanvasElement, force = false) {
  window.dispatchEvent(new CustomEvent<LiquidMapFrame>(LIQUID_MAP_FRAME, { detail: { canvas, force } }))
}
