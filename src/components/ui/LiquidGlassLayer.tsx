import { useEffect, useRef } from 'react'
import { WebGLGlass } from '../../lib/liquid-glass/WebGLGlass'
import type { LensSpec } from '../../lib/liquid-glass/types'
import { LIQUID_MAP_FRAME, type LiquidMapFrame } from './liquidMapFrame'

const TARGETS = '[data-liquid-glass], .workspace-shell .workspace-date, .workspace-shell .workspace-date-controls > .map-chip, .workspace-shell .map-tools > .map-chip, .workspace-shell .map-sheet, .workspace-shell .map-floating .map-chip'

/** One instanced GPU pass refracts the actual map behind every floating surface. */
export function LiquidGlassLayer() {
  const canvasRef = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const canvas = canvasRef.current
    const root = canvas?.closest<HTMLElement>('.workspace-shell')
    if (!canvas || !root) return
    const transparency = window.matchMedia('(prefers-reduced-transparency: reduce)')
    let renderer: WebGLGlass | null = null
    let source: HTMLCanvasElement | null = null
    let ready = false, alive = true, pending = 0, lastUpload = -Infinity, frameCount = 0
    let width = 0, height = 0, dpr = 0
    let lenses: LensSpec[] = []
    const observed = new Set<Element>()
    let pointer = { x: -1000, y: -1000 }

    const fallback = () => {
      ready = false
      root.dataset.liquidEngine = 'solid'
      canvas.dataset.liquidReady = 'false'
      if (renderer) { renderer.setLenses([]); renderer.render() }
    }
    const initialize = () => {
      if (transparency.matches) { fallback(); return }
      try { renderer ??= new WebGLGlass(canvas); root.dataset.liquidEngine = 'pending' }
      catch (error) { console.warn('Liquid glass renderer unavailable.', error); fallback() }
    }
    const render = () => {
      if (!alive || !renderer || !ready || renderer.gl.isContextLost() || transparency.matches) return
      renderer.setLenses(lenses.map(lens => {
        const near = Math.max(0, 1 - Math.hypot(pointer.x - lens.x - lens.w / 2, pointer.y - lens.y - lens.h / 2) / Math.max(lens.w, lens.h, 180))
        return { ...lens, specular: (lens.specular ?? 0.14) + near * 0.10 }
      }))
      renderer.render()
      canvas.dataset.liquidLenses = String(lenses.length)
    }
    const measure = () => {
      pending = 0
      if (!alive) return
      // Some production CSS optimizers retain only the prefixed declaration.
      // Set both native properties so legacy blur never stacks on the optical pass.
      root.querySelectorAll<HTMLElement>('.map-chip, .map-sheet, .card, .glass, .glass-strong, .frosted').forEach(element => {
        element.style.setProperty('backdrop-filter', 'none', 'important')
        element.style.setProperty('-webkit-backdrop-filter', 'none', 'important')
      })
      if (!renderer) return
      if (source && !source.isConnected) { fallback(); return }
      const bounds = canvas.parentElement!.getBoundingClientRect()
      const nextDpr = Math.min(window.devicePixelRatio || 1, 1.5)
      if (width !== bounds.width || height !== bounds.height || dpr !== nextDpr) {
        width = bounds.width; height = bounds.height; dpr = nextDpr
        renderer.resize(width, height, dpr)
      }
      const current = new Set<Element>()
      lenses = []
      root.querySelectorAll<HTMLElement>(TARGETS).forEach(element => {
        if (element.parentElement?.closest('[data-liquid-glass]')) return
        const style = getComputedStyle(element)
        if (style.display === 'none' || style.visibility === 'hidden') return
        const rect = element.getBoundingClientRect()
        if (rect.width < 8 || rect.height < 8 || rect.bottom < 0 || rect.top > innerHeight) return
        // Avoid applying the same lens twice when a selector and an explicit marker match.
        current.add(element)
        if (!observed.has(element)) { resize.observe(element); observed.add(element) }
        const radius = Math.min(parseFloat(style.borderTopLeftRadius) || 24, rect.width / 2, rect.height / 2)
        const small = rect.height < 90
        lenses.push({ x: rect.left - bounds.left, y: rect.top - bounds.top, w: rect.width, h: rect.height, radius, depth: small ? 12 : 18, scale: small ? 18 : 28, chroma: 0.24, specular: 0.14 })
      })
      observed.forEach(element => { if (!current.has(element)) { resize.unobserve(element); observed.delete(element) } })
      render()
    }
    const schedule = () => { if (!pending && alive) pending = requestAnimationFrame(measure) }
    const resize = new ResizeObserver(schedule)
    resize.observe(canvas.parentElement!)
    const mutation = new MutationObserver(schedule)
    mutation.observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'data-snap', 'data-collapsed'] })
    const onFrame = (event: Event) => {
      if (!renderer || !alive || renderer.gl.isContextLost() || transparency.matches) return
      const frame = (event as CustomEvent<LiquidMapFrame>).detail
      const next = frame.canvas
      if (!next.isConnected || !next.width || !next.height) return
      const now = performance.now()
      if (now - lastUpload < 1000 / 30 && ready && !frame.force) return
      try {
        source = next
        if (!width || !lenses.length) measure()
        renderer.setSource(next)
        lastUpload = now; ready = true
        root.dataset.liquidEngine = 'webgl2'
        canvas.dataset.liquidReady = 'true'
        canvas.dataset.liquidFrames = String(++frameCount)
        render()
      } catch (error) { console.warn('Map refraction could not sample its live source.', error); fallback() }
    }
    const onPointer = (event: PointerEvent) => { pointer = { x: event.clientX, y: event.clientY }; schedule() }
    const onTransparency = () => { if (transparency.matches) fallback(); else { initialize(); window.dispatchEvent(new Event('resize')) } }
    const onContextLost = (event: Event) => { event.preventDefault(); if (alive) { ready = false; root.dataset.liquidEngine = 'solid'; canvas.dataset.liquidReady = 'false' } }
    initialize()
    schedule()
    window.addEventListener(LIQUID_MAP_FRAME, onFrame)
    window.addEventListener('resize', schedule)
    window.addEventListener('scroll', schedule, true)
    root.addEventListener('toggle', schedule, true)
    window.addEventListener('pointermove', onPointer, { passive: true })
    transparency.addEventListener('change', onTransparency)
    canvas.addEventListener('webglcontextlost', onContextLost)
    return () => {
      alive = false
      cancelAnimationFrame(pending)
      mutation.disconnect(); resize.disconnect()
      window.removeEventListener(LIQUID_MAP_FRAME, onFrame)
      window.removeEventListener('resize', schedule)
      window.removeEventListener('scroll', schedule, true)
      root.removeEventListener('toggle', schedule, true)
      window.removeEventListener('pointermove', onPointer)
      transparency.removeEventListener('change', onTransparency)
      canvas.removeEventListener('webglcontextlost', onContextLost)
      renderer?.destroy()
      delete root.dataset.liquidEngine
    }
  }, [])

  return <canvas ref={canvasRef} className="liquid-glass-canvas" aria-hidden="true" />
}
