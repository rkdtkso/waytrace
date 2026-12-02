import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from 'react'
import * as maplibregl from 'maplibre-gl'
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url'

maplibregl.setWorkerUrl(workerUrl)
import { Info } from 'lucide-react'
import type { Coordinate } from '../../types/waytrace'
import { ESRI_IMAGERY_ENABLED, imageryTileTemplate } from '../../data/mapServices'
import { getModeColor } from '../../data/geoUtils'
import { getMapModeColor, resolveMapColor } from '../../data/palettes'
import { distanceMeters, journeyPaths, journeyMapCoordinates, roadExtentKey, routeLineWidth } from '../../data/journeyGeometry'
import { useJourneyGeometry } from '../../context/useJourneyGeometry'
import { isRailConfirmed, railServiceMark } from '../../data/railReview'
import { useMapInsets } from '../ui/MapLayout'
import { workspaceMapStyle } from './workspaceMapStyle'
import { publishLiquidMapFrame } from '../ui/liquidMapFrame'
import { connectMapPreloading } from './preloadMapTiles'
import { connectVworldBuildings, type Real3dStatus } from './connectVworldBuildings'
import {
  FallbackMap,
  type TimelineMapHandle,
  type TimelineMapProps,
  type MapMarkerPin,
} from './FallbackMap'

const STYLE_URLS = {
  minimal: 'https://basemaps.cartocdn.com/gl/positron-gl-style/style.json',
  standard: 'https://basemaps.cartocdn.com/gl/voyager-gl-style/style.json',
  dark: 'https://basemaps.cartocdn.com/gl/dark-matter-gl-style/style.json',
}

function supportsWebGL(): boolean {
  try {
    const canvas = document.createElement('canvas')
    return Boolean(
      window.WebGL2RenderingContext && canvas.getContext('webgl2')
    )
  } catch {
    return false
  }
}

const NOTICE_SECONDS = 6
/** A named start or end marker this close to a ride's own end stands for it. */
const NAMED_END_METERS = 800

interface MapNoticeProps {
  text: string
  detail: string
  /** Stays open while something is still loading. */
  persistent: boolean
  /** Overview maps start folded into the small button so they stay clear. */
  startFolded?: boolean
}

function placeMarker(label: string, active: boolean) {
  const element = document.createElement('div')
  element.className = 'landscape-place-marker'; element.dataset.active = String(active)
  const caption = document.createElement('span'); caption.className = 'landscape-place-caption'
  const dot = document.createElement('span'); dot.className = 'landscape-place-caption-dot'
  caption.append(dot, document.createTextNode(label))
  const stem = document.createElement('span'); stem.className = 'landscape-place-stem'
  const point = document.createElement('span'); point.className = 'landscape-place-point'
  element.append(caption, stem, point)
  return element
}

/** A short note about how the lines were drawn. It folds into a small button after a few seconds so the map stays clear. */
function MapNotice({ text, detail, persistent, startFolded = false }: MapNoticeProps) {
  const [open, setOpen] = useState(!startFolded)
  useEffect(() => {
    setOpen(!startFolded)
    const timer = window.setTimeout(() => setOpen(false), NOTICE_SECONDS * 1000)
    return () => window.clearTimeout(timer)
  }, [text, detail, startFolded])

  if (!text) return null
  const style = { '--r': '16px', left: 'var(--map-left, 12px)', top: 'var(--map-top, 12px)' } as React.CSSProperties
  if (open || persistent) {
    return (
      <div role="status" className="absolute z-10" style={{ ...style, maxWidth: 'calc(100% - var(--map-left, 12px) - 76px)' }}>
        <button type="button" onClick={() => setOpen(false)} className="map-chip map-notice px-3 py-1.5 text-left text-[12px] leading-snug" style={{ '--r': '16px' } as React.CSSProperties}>
          {text}
          {detail && <span className="block" style={{ color: 'var(--wt-text-secondary)' }}>{detail}</span>}
        </button>
      </div>
    )
  }
  return (
    <button type="button" onClick={() => setOpen(true)} aria-label={`지도 안내: ${text}`} className="map-chip map-notice press absolute z-10 flex h-9 w-9 items-center justify-center" style={{ ...style, '--r': '999px' } as React.CSSProperties}>
      <Info className="h-4 w-4" />
    </button>
  )
}

export const TimelineMap = forwardRef<TimelineMapHandle, TimelineMapProps>(function TimelineMap(
  props,
  ref
) {
  const insets = useMapInsets()
  const {
    segments,
    stays = [],
    markers = [],
    extraLines = [],
    selectedSegmentId,
    onSelectSegment,
    onSelectMarker,
    bottomPadding: bottomPaddingProp,
    extraBottomPadding = 0,
    topPadding = insets?.top ?? 56,
    leftPadding = insets?.left ?? 52,
    rightPadding = insets?.right ?? 52,
    playbackMarker,
    highlightedCoordinate,
    focusedPlace,
    imagerySource = 'esri',
    active = true,
    isDark = false,
    paletteId = 'dayline',
    mapStyle = 'minimal',
    workspace = false,
    satellite = false,
    tilted = false,
    dimUnselected = true,
    thinOverviewMode = false,
    interactive = true,
    fitCoordinates,
    fitKey,
  } = props
  const bottomPadding = (bottomPaddingProp ?? insets?.bottom ?? 0) + extraBottomPadding

  const { segments: displaySegments, loading: loadingGeometry } = useJourneyGeometry(segments, selectedSegmentId)
  const missingCount = displaySegments.filter(segment => journeyPaths(segment).length === 0).length
  const hasRoadGeometry = displaySegments.some(segment => segment.geometry?.source === 'road')
  const hasRailGeometry = displaySegments.some(segment => segment.geometry?.source === 'rail')
  const focusedRail = displaySegments.find(segment => segment.id === selectedSegmentId || displaySegments.length === 1)
  const knownRailWithoutPath = focusedRail?.transit && journeyPaths(focusedRail).length === 0 ? focusedRail : null
  const allMarkers = useMemo<MapMarkerPin[]>(() => {
    // Rides without a drawn line show where they began and ended. Only the chosen ride carries labels, and a spot
    // that already has a marker or a stay is not marked twice, so a busy day does not pile up unreadable captions.
    const spotKey = (coordinate: Coordinate) => `${coordinate[0].toFixed(4)},${coordinate[1].toFixed(4)}`
    const taken = new Set([...markers.map(marker => spotKey(marker.coordinate)), ...stays.map(stay => spotKey(stay.coordinate))])
    const pins: MapMarkerPin[] = []
    const addPin = (pin: MapMarkerPin) => {
      const key = spotKey(pin.coordinate)
      if (pin.label === undefined && taken.has(key)) return
      taken.add(key)
      pins.push(pin)
    }
    // A page that names its own start and end, such as the stops of a train, already marks them.
    const hasNamedEnd = (coordinate: Coordinate, kind: MapMarkerPin['kind']) =>
      markers.some(marker => marker.kind === kind && distanceMeters(marker.coordinate, coordinate) <= NAMED_END_METERS)
    for (const segment of displaySegments) {
      const isFocused = segment.id === selectedSegmentId || displaySegments.length === 1
      if (journeyPaths(segment).length || (segments.length > 24 && !isFocused)) continue
      const first = segment.coordinates[0], last = segment.coordinates[segment.coordinates.length - 1]
      if (first && !hasNamedEnd(first, 'origin')) addPin({ id: `${segment.id}-start`, coordinate: first, label: isFocused ? '출발' : undefined, kind: isFocused ? 'origin' : 'stop' })
      if (last && !hasNamedEnd(last, 'destination')) addPin({ id: `${segment.id}-end`, coordinate: last, label: isFocused ? '도착' : undefined, kind: isFocused ? 'destination' : 'stop' })
    }
    return [...markers, ...pins]
  }, [displaySegments, markers, stays, segments.length, selectedSegmentId])

  const markerColor = getModeColor(segments.find(segment => segment.id === selectedSegmentId)?.mode ?? segments[0]?.mode ?? 'unknown')
  const darkMap = isDark || mapStyle === 'dark'
  const appearanceRef = useRef({ workspace, darkMap, satellite, tilted, imagerySource, active })
  appearanceRef.current = { workspace, darkMap, satellite, tilted, imagerySource, active }
  const overviewRef = useRef(false)
  const cameraKeyRef = useRef('')
  const cameraTargetRef = useRef('')
  const cameraTouchedRef = useRef(false)

  const [useFallback, setUseFallback] = useState<boolean>(() => !supportsWebGL())
  const [mapReady, setMapReady] = useState(false)
  const [real3d, setReal3d] = useState<Real3dStatus>('off')
  const [styleSeq, setStyleSeq] = useState(0)
  const containerRef = useRef<HTMLDivElement | null>(null)
  const mapRef = useRef<maplibregl.Map | null>(null)
  const styleLoadedRef = useRef<boolean>(false)
  const lastStyleUrlRef = useRef<string>('')
  const fallbackRef = useRef<TimelineMapHandle | null>(null)
  const domMarkersRef = useRef<maplibregl.Marker[]>([])
  const playbackDomMarkerRef = useRef<maplibregl.Marker | null>(null)
  const highlightDomMarkerRef = useRef<maplibregl.Marker | null>(null)

  const onSelectSegmentRef = useRef(onSelectSegment)
  const onSelectMarkerRef = useRef(onSelectMarker)
  onSelectSegmentRef.current = onSelectSegment
  onSelectMarkerRef.current = onSelectMarker

  const resolvedStyleUrl = useMemo(() => {
    if (darkMap) return STYLE_URLS.dark
    if (mapStyle === 'standard') return STYLE_URLS.standard
    return STYLE_URLS.minimal
  }, [darkMap, mapStyle])
  const resolvedStyle = useMemo(() => workspace && satellite ? workspaceMapStyle(darkMap, imagerySource) : resolvedStyleUrl, [workspace, satellite, darkMap, resolvedStyleUrl, imagerySource])
  const styleKey = workspace && satellite ? 'landscape' : resolvedStyleUrl

  const routesGeoJson = useMemo(
    () => ({
      type: 'FeatureCollection' as const,
      features: displaySegments
        .filter((s) => s.coordinates.length >= 2)
        .flatMap((s) => {
          const isSelected = selectedSegmentId === s.id
          const hasSel = Boolean(selectedSegmentId)
          const opacity = thinOverviewMode
            ? 0.82
            : dimUnselected && hasSel && !isSelected
            ? 0.24
            : 0.96
          const width = routeLineWidth(s.mode, { selected: isSelected, overview: thinOverviewMode })
          return journeyPaths(s).map(coordinates => ({
            type: 'Feature' as const,
            properties: {
              id: s.id,
              color: getMapModeColor(s.mode, paletteId, darkMap),
              width,
              casingWidth: width + 3.2,
              opacity,
              isDashed: s.mode === 'walk' || s.geometry?.source === 'road' || s.geometry?.source === 'rail' ? 1 : 0,
              isWalk: s.mode === 'walk' ? 1 : 0,
              // A train carries a dashed line down its middle, like a railway on a map. A route that was worked out is already dashed.
              hasRailTicks: s.mode === 'train' && s.geometry?.source !== 'road' && s.geometry?.source !== 'rail' ? 1 : 0,
              showCasing: !thinOverviewMode && s.mode !== 'walk' ? 1 : 0,
            },
            geometry: {
              type: 'LineString' as const,
              coordinates,
            },
          }))
        }),
    }),
    [displaySegments, selectedSegmentId, dimUnselected, thinOverviewMode, darkMap, paletteId]
  )

  const extraGeoJson = useMemo(
    () => ({
      type: 'FeatureCollection' as const,
      features: extraLines
        .filter((l) => l.coordinates.length >= 2)
        .map((l) => ({
          type: 'Feature' as const,
          properties: {
            id: l.id,
            color: resolveMapColor(l.color, paletteId, darkMap),
            width: l.width ?? 3,
            opacity: l.opacity ?? 0.9,
            dashed: l.dashed ? 1 : 0,
          },
          geometry: {
            type: 'LineString' as const,
            coordinates: l.coordinates,
          },
        })),
    }),
    [extraLines, paletteId, darkMap]
  )

  const syncSourcesAndLayers = useCallback(
    (map: maplibregl.Map) => {
      if (!styleLoadedRef.current) return

      const routeSource = map.getSource('wt-routes') as maplibregl.GeoJSONSource | undefined
      if (routeSource) {
        routeSource.setData(routesGeoJson)
      } else {
        map.addSource('wt-routes', { type: 'geojson', data: routesGeoJson })

        map.addLayer({
          id: 'wt-routes-casing',
          type: 'line',
          source: 'wt-routes',
          filter: ['==', ['get', 'showCasing'], 1],
          layout: { 'line-cap': 'round', 'line-join': 'round' },
          paint: {
            'line-color': darkMap ? 'rgba(11,12,15,0.88)' : 'rgba(255,255,255,0.92)',
            'line-width': ['get', 'casingWidth'],
            'line-opacity': ['get', 'opacity'],
          },
        })

        map.addLayer({
          id: 'wt-routes-solid',
          type: 'line',
          source: 'wt-routes',
          filter: ['==', ['get', 'isDashed'], 0],
          layout: { 'line-cap': 'round', 'line-join': 'round' },
          paint: {
            'line-color': ['get', 'color'],
            'line-width': ['get', 'width'],
            'line-opacity': ['get', 'opacity'],
          },
        })

        // Walking is drawn as dots and a route inferred from roads or rails as dashes.
        map.addLayer({
          id: 'wt-routes-walk',
          type: 'line',
          source: 'wt-routes',
          filter: ['all', ['==', ['get', 'isDashed'], 1], ['==', ['get', 'isWalk'], 1]],
          layout: { 'line-cap': 'round', 'line-join': 'round' },
          paint: {
            'line-color': ['get', 'color'],
            'line-width': ['get', 'width'],
            'line-opacity': ['get', 'opacity'],
            'line-dasharray': [0.1, 2.2],
          },
        })

        map.addLayer({
          id: 'wt-routes-inferred',
          type: 'line',
          source: 'wt-routes',
          filter: ['all', ['==', ['get', 'isDashed'], 1], ['==', ['get', 'isWalk'], 0]],
          layout: { 'line-cap': 'butt', 'line-join': 'round' },
          paint: {
            'line-color': ['get', 'color'],
            'line-width': ['get', 'width'],
            'line-opacity': ['get', 'opacity'],
            'line-dasharray': [2.4, 1.6],
          },
        })

        map.addLayer({
          id: 'wt-routes-rail-ticks',
          type: 'line',
          source: 'wt-routes',
          filter: ['==', ['get', 'hasRailTicks'], 1],
          layout: { 'line-cap': 'butt', 'line-join': 'round' },
          paint: {
            'line-color': darkMap ? 'rgba(22,24,30,0.9)' : 'rgba(255,255,255,0.9)',
            'line-width': ['*', ['get', 'width'], 0.42],
            'line-opacity': ['get', 'opacity'],
            'line-dasharray': [1.2, 1.2],
          },
        })

        map.addLayer({
          id: 'wt-routes-hit',
          type: 'line',
          source: 'wt-routes',
          layout: { 'line-cap': 'round', 'line-join': 'round' },
          paint: {
            'line-color': '#000000',
            'line-width': 20,
            'line-opacity': 0,
          },
        })

        map.on('click', 'wt-routes-hit', (e) => {
          const id = e.features?.[0]?.properties?.id
          if (typeof id === 'string') {
            onSelectSegmentRef.current?.(id)
          }
        })

        map.on('mouseenter', 'wt-routes-hit', () => {
          if (onSelectSegmentRef.current) {
            map.getCanvas().style.cursor = 'pointer'
          }
        })
        map.on('mouseleave', 'wt-routes-hit', () => {
          map.getCanvas().style.cursor = ''
        })
      }

      // Update casing and railway colours on theme change
      if (map.getLayer('wt-routes-rail-ticks')) {
        map.setPaintProperty('wt-routes-rail-ticks', 'line-color', darkMap ? 'rgba(22,24,30,0.9)' : 'rgba(255,255,255,0.9)')
      }
      if (map.getLayer('wt-routes-casing')) {
        map.setPaintProperty(
          'wt-routes-casing',
          'line-color',
          darkMap ? 'rgba(11,12,15,0.88)' : 'rgba(255,255,255,0.92)'
        )
      }

      const extraSource = map.getSource('wt-extra') as maplibregl.GeoJSONSource | undefined
      if (extraSource) {
        extraSource.setData(extraGeoJson)
      } else {
        map.addSource('wt-extra', { type: 'geojson', data: extraGeoJson })
        map.addLayer({
          id: 'wt-extra-solid',
          type: 'line',
          source: 'wt-extra',
          filter: ['==', ['get', 'dashed'], 0],
          layout: { 'line-cap': 'round', 'line-join': 'round' },
          paint: {
            'line-color': ['get', 'color'],
            'line-width': ['get', 'width'],
            'line-opacity': ['get', 'opacity'],
          },
        })
        map.addLayer({
          id: 'wt-extra-dashed',
          type: 'line',
          source: 'wt-extra',
          filter: ['==', ['get', 'dashed'], 1],
          layout: { 'line-cap': 'round', 'line-join': 'round' },
          paint: {
            'line-color': ['get', 'color'],
            'line-width': ['get', 'width'],
            'line-opacity': ['get', 'opacity'],
            'line-dasharray': [2.2, 1.8],
          },
        })
      }
    },
    [routesGeoJson, extraGeoJson, darkMap]
  )

  const fitMapToPoints = useCallback(
    (pts: Coordinate[], duration = 550, flat = false) => {
      const map = mapRef.current
      if (!map || pts.length === 0) return
      const bounds = new maplibregl.LngLatBounds(pts[0], pts[0])
      for (const p of pts) bounds.extend(p)

      const containerH = containerRef.current?.clientHeight ?? 600
      const containerW = containerRef.current?.clientWidth ?? 800
      const safeBottom = Math.min(Math.max(24, bottomPadding + 20), Math.max(40, containerH * 0.65))
      const safeTop = Math.min(Math.max(24, topPadding + 16), Math.max(40, containerH * 0.25))
      const safeLeft = Math.min(leftPadding, containerW * 0.45)
      const safeRight = Math.min(rightPadding, containerW * 0.45)

      map.fitBounds(bounds, {
        padding: {
          top: safeTop,
          bottom: safeBottom,
          left: safeLeft,
          right: safeRight,
        },
        maxZoom: 14.4,
        duration,
        ...(flat ? { pitch: 0, bearing: 0 } : {}),
      })
    },
    [bottomPadding, topPadding, leftPadding, rightPadding]
  )

  const syncSourcesRef = useRef(syncSourcesAndLayers)
  syncSourcesRef.current = syncSourcesAndLayers

  // Initialize MapLibre instance
  useEffect(() => {
    if (useFallback || !containerRef.current || mapRef.current) return

    let map: maplibregl.Map
    try {
      if (workspace) maplibregl.prewarm()
      map = new maplibregl.Map({
        container: containerRef.current,
        style: resolvedStyle,
        center: workspace && satellite ? stays.at(-1)?.coordinate ?? displaySegments.at(-1)?.coordinates.at(-1) ?? [127.8, 36.4] : [127.8, 36.4],
        zoom: workspace && satellite && (stays.length > 0 || displaySegments.length > 0) ? 14.6 : 6.2,
        pitch: workspace && satellite && tilted ? 52 : 0,
        bearing: workspace && satellite && tilted ? -24 : 0,
        attributionControl: false,
        interactive,
        dragRotate: workspace,
        pitchWithRotate: workspace,
        maxPitch: 65,
      })
    } catch {
      setUseFallback(true)
      return
    }

    lastStyleUrlRef.current = styleKey
    mapRef.current = map
    const disconnectPreloading = workspace ? connectMapPreloading(map, () => appearanceRef.current) : undefined
    if (workspace) map.on('render', () => { if (appearanceRef.current.active) publishLiquidMapFrame(map.getCanvas()) })
    if (workspace) map.addControl(new maplibregl.ScaleControl({ maxWidth: 90, unit: 'metric' }), 'bottom-left')
    map.on('idle', () => {
      if (workspace && appearanceRef.current.active) publishLiquidMapFrame(map.getCanvas(), true)
      containerRef.current?.setAttribute('data-map-loaded', 'true')
      containerRef.current?.setAttribute('data-map-pitch', map.getPitch().toFixed(0))
      containerRef.current?.setAttribute('data-map-zoom', map.getZoom().toFixed(1))
      containerRef.current?.setAttribute('data-map-style', map.getStyle().name ?? 'street-map')
    })
    map.on('movestart', event => {
      containerRef.current?.setAttribute('data-map-loaded', 'false')
      if (event.originalEvent) cameraTouchedRef.current = true
    })

    let hasLoadedStyleOnce = false
    let disconnectReal3d: (() => void) | undefined
    const styleTimeout = window.setTimeout(() => {
      if (!hasLoadedStyleOnce) {
        setUseFallback(true)
      }
    }, 6500)

    map.on('style.load', () => {
      hasLoadedStyleOnce = true
      styleLoadedRef.current = true
      window.clearTimeout(styleTimeout)
      map.resize()
      disconnectReal3d?.(); disconnectReal3d = undefined; setReal3d('off')
      syncSourcesRef.current(map)
      if (appearanceRef.current.workspace && appearanceRef.current.satellite) disconnectReal3d = connectVworldBuildings(map, setReal3d)
      setStyleSeq((n) => n + 1)
      setMapReady(true)
    })

    map.on('load', () => {
      hasLoadedStyleOnce = true
      styleLoadedRef.current = true
      map.resize()
      syncSourcesRef.current(map)
    })

    map.on('error', () => {
      if (!hasLoadedStyleOnce) {
        window.clearTimeout(styleTimeout)
        setUseFallback(true)
      }
    })

    const ro = new ResizeObserver(() => {
      map.resize()
    })
    ro.observe(containerRef.current)

    return () => {
      window.clearTimeout(styleTimeout)
      ro.disconnect()
      disconnectReal3d?.()
      domMarkersRef.current.forEach((m) => m.remove())
      domMarkersRef.current = []
      playbackDomMarkerRef.current?.remove()
      playbackDomMarkerRef.current = null
      highlightDomMarkerRef.current?.remove()
      highlightDomMarkerRef.current = null
      disconnectPreloading?.()
      map.remove()
      mapRef.current = null
      styleLoadedRef.current = false
    }
  }, [useFallback, interactive])

  useEffect(() => {
    const map = mapRef.current
    if (!map || useFallback) return
    map.getCanvas().dataset.mapActive = String(active)
    if (active) { map.resize(); map.triggerRepaint() }
    else { map.stop(); map.triggerRepaint() }
  }, [active, useFallback])

  // Update map style when theme/mapStyle changes
  useEffect(() => {
    const map = mapRef.current
    if (!map || useFallback || !active) return
    if (lastStyleUrlRef.current !== styleKey) {
      lastStyleUrlRef.current = styleKey
      styleLoadedRef.current = false
      containerRef.current?.setAttribute('data-map-loaded', 'false')
      map.setStyle(resolvedStyle)
    }
  }, [resolvedStyle, styleKey, useFallback, active])

  // A theme change only alters imagery paint. Replacing the style destroys loaded 3D meshes.
  useEffect(() => {
    const map = mapRef.current
    if (!map || useFallback || !workspace || !satellite || !map.getLayer('landscape-imagery')) return
    map.setPaintProperty('landscape-imagery', 'raster-brightness-min', darkMap ? 0.04 : 0.12)
    map.setPaintProperty('landscape-imagery', 'raster-brightness-max', darkMap ? 0.92 : 0.98)
  }, [darkMap, workspace, satellite, styleSeq, useFallback])

  useEffect(() => {
    const map = mapRef.current
    if (!map || useFallback || !workspace || !satellite || !styleLoadedRef.current) return
    const source = map.getSource('imagery') as maplibregl.RasterTileSource | undefined
    const url = imageryTileTemplate(window.location.origin, imagerySource)
    // Change just the raster source so loaded 3D meshes and route selections survive.
    if (source && source.tiles?.[0] !== url) {
      source.setTiles([url])
    }
  }, [imagerySource, workspace, satellite, useFallback, styleSeq])

  useEffect(() => {
    if (!workspace || useFallback) return
    mapRef.current?.easeTo({ pitch: tilted ? 52 : 0, bearing: tilted ? -24 : 0, duration: 500 })
  }, [workspace, tilted, useFallback])

  // Sync GeoJSON data whenever segments/selection/theme/styleSeq change
  useEffect(() => {
    const map = mapRef.current
    if (!map || useFallback || !styleLoadedRef.current) return
    syncSourcesAndLayers(map)
  }, [syncSourcesAndLayers, styleSeq, useFallback])

  const boundsTargetKey = useMemo(
    () =>
      [fitKey ?? `${segments.map((s) => s.id).join(',')}|${stays.map((st) => st.id).join(',')}|${selectedSegmentId ?? ''}|${bottomPadding}|${leftPadding}`, roadExtentKey(displaySegments)].join('|'),
    [fitKey, segments, displaySegments, stays, selectedSegmentId, bottomPadding, leftPadding]
  )

  // Sync bounds only when target key changes (never per-frame during flight animation)
  useEffect(() => {
    const map = mapRef.current
    if (!map || useFallback || !active) return

    const target = `${boundsTargetKey}|${focusedPlace?.title ?? ''}|${focusedPlace?.coordinate.join(',') ?? ''}`
    if (cameraTargetRef.current === target) return
    cameraTargetRef.current = target

    const cameraKey = `${segments.map(segment => segment.id).join(',')}|${selectedSegmentId ?? ''}`
    if (cameraKey !== cameraKeyRef.current) { overviewRef.current = false; cameraTouchedRef.current = false }
    cameraKeyRef.current = cameraKey
    if (focusedPlace) {
      map.easeTo({ center: focusedPlace.coordinate, zoom: 16, padding: { top: topPadding, bottom: bottomPadding, left: leftPadding, right: rightPadding }, duration: 600 })
      return
    }
    const focus = stays.at(-1)?.coordinate ?? displaySegments.at(-1)?.coordinates.at(-1)
    if (workspace && satellite && !thinOverviewMode && !selectedSegmentId && !fitCoordinates && focus && !overviewRef.current) {
      if (cameraTouchedRef.current) return
      map.easeTo({ center: focus, zoom: 14.6, pitch: tilted ? 52 : 0, bearing: tilted ? -24 : 0, padding: { top: topPadding, bottom: bottomPadding, left: leftPadding, right: rightPadding }, duration: 700 })
      return
    }

    const pts: Coordinate[] = []
    if (fitCoordinates && fitCoordinates.length > 0) {
      pts.push(...fitCoordinates)
    } else {
      if (selectedSegmentId) {
        const seg = displaySegments.find((s) => s.id === selectedSegmentId)
        if (seg) pts.push(...journeyMapCoordinates(seg))
      }
      if (pts.length === 0) {
        displaySegments.forEach((s) => pts.push(...journeyMapCoordinates(s)))
        stays.forEach((st) => pts.push(st.coordinate))
        markers.forEach((m) => pts.push(m.coordinate))
      }
    }
    if (pts.length > 0) {
      fitMapToPoints(pts, 480)
    }
  }, [boundsTargetKey, useFallback, styleSeq, workspace, satellite, focusedPlace, active])

  // Fly to highlighted coordinate (e.g. clicking a train/bus stop)
  useEffect(() => {
    const map = mapRef.current
    if (!map || useFallback) return
    highlightDomMarkerRef.current?.remove()
    highlightDomMarkerRef.current = null

    if (!highlightedCoordinate) return

    let el = document.createElement('div')
    el.style.width = '18px'
    el.style.height = '18px'
    el.style.borderRadius = '9999px'
    el.style.background = `color-mix(in srgb, ${markerColor} 24%, transparent)`
    el.style.display = 'flex'
    el.style.alignItems = 'center'
    el.style.justifyContent = 'center'
    const inner = document.createElement('div')
    inner.style.width = '9px'
    inner.style.height = '9px'
    inner.style.borderRadius = '9999px'
    inner.style.background = markerColor
    inner.style.border = '2px solid var(--wt-bg-card)'
    el.appendChild(inner)

    if (focusedPlace) {
      el = placeMarker(focusedPlace.title, true)
      el.style.cursor = 'default'
      el.setAttribute('role', 'img'); el.setAttribute('aria-label', `${focusedPlace.title} 위치`)
    }

    highlightDomMarkerRef.current = new maplibregl.Marker({ element: el, anchor: focusedPlace ? 'bottom' : 'center' })
      .setLngLat(highlightedCoordinate)
      .addTo(map)

    if (!focusedPlace) map.easeTo({
      center: highlightedCoordinate,
      zoom: Math.max(map.getZoom(), 11.2),
      duration: 420,
    })
  }, [highlightedCoordinate, markerColor, useFallback, focusedPlace])

  // Sync Stay & Custom Pin Markers
  useEffect(() => {
    const map = mapRef.current
    if (!map || useFallback) return

    domMarkersRef.current.forEach((m) => m.remove())
    domMarkersRef.current = []

    stays.forEach((st, idx) => {
      const isEndpoint = idx === 0 || idx === stays.length - 1
      let el = document.createElement('div')
      el.style.width = isEndpoint ? '12px' : '9px'
      el.style.height = isEndpoint ? '12px' : '9px'
      el.style.borderRadius = '9999px'
      el.style.background = 'rgb(var(--surface) / 0.88)'
      el.style.border = `${isEndpoint ? 2.5 : 2}px solid ${isEndpoint ? markerColor : 'var(--wt-text-tertiary)'}`
      el.style.boxShadow = '0 1px 4px rgba(0,0,0,0.28)'
      el.title = st.placeName

      if (workspace && satellite) {
        el = placeMarker(st.placeName, highlightedCoordinate ? Math.abs(highlightedCoordinate[0] - st.coordinate[0]) < 0.00001 && Math.abs(highlightedCoordinate[1] - st.coordinate[1]) < 0.00001 : idx === stays.length - 1)
        el.tabIndex = 0
        const focus = () => onSelectMarkerRef.current?.(st.id)
        el.addEventListener('click', focus)
        el.addEventListener('keydown', event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); focus() } })
      }

      const marker = new maplibregl.Marker({ element: el, anchor: workspace && satellite ? 'bottom' : 'center' })
        .setLngLat(st.coordinate)
        .addTo(map)
      el.setAttribute('role', workspace && satellite ? 'button' : 'img')
      el.setAttribute('aria-label', workspace && satellite ? `${st.placeName} 위치 보기` : st.placeName)
      domMarkersRef.current.push(marker)
    })

    allMarkers.forEach((m) => {
      const isLive = m.kind === 'live'
      const isSpecial = m.kind === 'origin' || m.kind === 'destination' || m.kind === 'highlight' || isLive
      const wrapper = document.createElement('div')
      wrapper.style.display = 'flex'
      wrapper.style.flexDirection = 'column-reverse'
      wrapper.style.alignItems = 'center'
      wrapper.style.gap = '3px'
      if (onSelectMarkerRef.current) wrapper.style.cursor = 'pointer'

      const dot = document.createElement('div')
      dot.style.width = isSpecial ? '12px' : '8px'
      dot.style.height = isSpecial ? '12px' : '8px'
      dot.style.borderRadius = '9999px'
      dot.style.background = m.kind === 'highlight' || isLive ? m.color || markerColor : 'rgb(var(--surface) / 0.88)'
      dot.style.border = isLive ? '2.5px solid rgb(var(--surface))' : `${isSpecial ? 2.5 : 2}px solid ${m.color || markerColor}`
      dot.style.boxShadow = '0 1px 4px rgba(0,0,0,0.28)'
      wrapper.appendChild(dot)

      if (m.label && isSpecial) {
        const label = document.createElement('span')
        label.textContent = m.label
        label.style.fontSize = '12px'
        label.style.fontWeight = '600'
        label.style.padding = '1px 5px'
        label.style.borderRadius = '6px'
        label.style.whiteSpace = 'nowrap'
        label.style.background = 'rgb(var(--surface) / 0.72)'
        label.style.backdropFilter = 'blur(12px)'
        label.style.color = 'var(--wt-text-primary)'
        label.style.border = '0.5px solid var(--wt-border-strong)'
        wrapper.appendChild(label)
      }

      if (onSelectMarkerRef.current) {
        wrapper.addEventListener('click', (e) => {
          e.stopPropagation()
          onSelectMarkerRef.current?.(m.id)
        })
      }

      const marker = new maplibregl.Marker({
        element: wrapper,
        anchor: 'bottom',
        offset: [0, isSpecial ? 6 : 4],
      })
        .setLngLat(m.coordinate)
        .addTo(map)
      // The map names every marker "Map marker". The visible caption is the name a reader needs, and a name needs a role.
      wrapper.setAttribute('role', onSelectMarkerRef.current ? 'button' : 'img')
      wrapper.setAttribute('aria-label', m.label || '지도 위치')
      domMarkersRef.current.push(marker)
    })
  }, [stays, allMarkers, markerColor, useFallback, workspace, satellite, highlightedCoordinate])

  // Sync Playback Marker (Plane or Beacon)
  useEffect(() => {
    const map = mapRef.current
    if (!map || useFallback) return

    if (!playbackMarker) {
      playbackDomMarkerRef.current?.remove()
      playbackDomMarkerRef.current = null
      return
    }

    if (!playbackDomMarkerRef.current) {
      const el = document.createElement('div')
      el.style.display = 'flex'
      el.style.alignItems = 'center'
      el.style.justifyContent = 'center'
      playbackDomMarkerRef.current = new maplibregl.Marker({ element: el })
        .setLngLat(playbackMarker.coordinate)
        .addTo(map)
    }

    const marker = playbackDomMarkerRef.current
    const el = marker.getElement()
    const playbackColor = getModeColor(playbackMarker.mode ?? (playbackMarker.isFlight ? 'flight' : segments[0]?.mode ?? 'bus'))
    if (playbackMarker.isFlight) {
      el.innerHTML = `<div style="width:28px;height:28px;border-radius:9999px;background:color-mix(in srgb, ${playbackColor} 18%, transparent);display:flex;align-items:center;justify-content:center;transform:rotate(${playbackMarker.bearing}deg)"><svg width="20" height="20" viewBox="-12 -12 24 24"><path d="M0,-10 L2.3,-3 L9.5,1.5 L9.5,3.8 L2.3,1.8 L2.3,7 L4.8,8.8 L4.8,10.4 L0,9.3 L-4.8,10.4 L-4.8,8.8 L-2.3,7 L-2.3,1.8 L-9.5,3.8 L-9.5,1.5 L-2.3,-3 Z" fill="${playbackColor}" stroke="var(--wt-bg-card)" stroke-width="1.2" stroke-linejoin="round"/></svg></div>`
    } else {
      el.innerHTML = `<div style="width:22px;height:22px;border-radius:9999px;background:color-mix(in srgb, ${playbackColor} 24%, transparent);display:flex;align-items:center;justify-content:center;"><div style="width:11px;height:11px;border-radius:9999px;background:${playbackColor};border:2px solid var(--wt-bg-card);box-shadow:0 1px 4px rgba(0,0,0,0.35);"></div></div>`
    }
    marker.setLngLat(playbackMarker.coordinate)
  }, [playbackMarker, segments, useFallback])

  useImperativeHandle(
    ref,
    () => ({
      zoomIn: () => {
        if (useFallback) {
          fallbackRef.current?.zoomIn()
          return
        }
        mapRef.current?.zoomIn({ duration: 280 })
      },
      zoomOut: () => {
        if (useFallback) {
          fallbackRef.current?.zoomOut()
          return
        }
        mapRef.current?.zoomOut({ duration: 280 })
      },
      fitAll: () => {
        overviewRef.current = true
        cameraKeyRef.current = `${segments.map(segment => segment.id).join(',')}|`
        if (useFallback) {
          fallbackRef.current?.fitAll()
          return
        }
        const pts: Coordinate[] = []
        displaySegments.forEach((s) => pts.push(...journeyMapCoordinates(s)))
        stays.forEach((st) => pts.push(st.coordinate))
        fitMapToPoints(pts, 480, true)
      },
      flyToCoordinate: (coord: Coordinate, zoom = 13.5) => {
        overviewRef.current = false
        if (useFallback) {
          fallbackRef.current?.flyToCoordinate(coord, zoom)
          return
        }
        mapRef.current?.flyTo({ center: coord, zoom, duration: 550 })
      },
    }),
    [useFallback, displaySegments, stays, fitMapToPoints]
  )

  const noticeText = !mapReady && !useFallback
    ? '지도 불러오는 중'
    : knownRailWithoutPath
    ? `${railServiceMark(knownRailWithoutPath) ?? '노선'} ${isRailConfirmed(knownRailWithoutPath) ? '탑승 확인' : '노선 추정'} · 이동 경로 미복원`
    : loadingGeometry
    ? '도로 경로 확인 중'
    : hasRoadGeometry && hasRailGeometry
    ? '점선: 도로·선로 기반 추정 경로'
    : hasRailGeometry
    ? '점선: 선로 기반 추정 경로'
    : hasRoadGeometry
    ? '점선: 도로 기반 추정 경로'
    : missingCount > 0
    ? '기록된 위치만 표시'
    : ''
  const noticeDetail = missingCount === 0
    ? ''
    : knownRailWithoutPath
    ? '중간 위치 기록 없음 · 승차·하차 위치 표시'
    : `경로 없음 ${missingCount}개 · ${segments.length > 24 ? '구간을 선택해 위치 확인' : '출발·도착 위치 표시'}`
  const photoNotice = workspace && satellite && !useFallback ? {
    off: '', loading: '실사 3D 건물 불러오는 중', ready: '실제 외벽 사진이 있는 구역을 3D로 표시합니다',
    empty: '이 지역은 제공되는 실사 3D 모델이 없습니다', zoom: '확대하면 실사 3D 건물을 볼 수 있습니다',
    unavailable: '실사 3D 서버에 연결하지 못했습니다',
    unauthorized: '실사 3D를 보려면 다시 로그인해 주세요',
    invalid: '실사 3D 파일을 표시하지 못했습니다',
  }[real3d] : ''
  const photoDetail = real3d === 'empty' ? '현재 영역에 제공되는 실사 건물 자료가 없습니다.'
    : real3d === 'unavailable' ? '통신 오류가 발생했습니다. 잠시 후 지도를 움직이면 다시 시도합니다.'
    : real3d === 'unauthorized' ? '로그인 상태를 확인해 주세요. 위성사진과 지형은 계속 표시합니다.'
    : real3d === 'invalid' ? '제공된 모델 파일을 읽는 중 오류가 발생했습니다. 위성사진과 지형은 계속 표시합니다.'
    : real3d === 'ready' ? '실사 자료가 없는 곳은 위성사진으로 표시합니다.' : ''

  return (
    <div className="relative w-full h-full overflow-hidden">
      {useFallback
        ? <FallbackMap ref={fallbackRef} {...props} topPadding={topPadding} bottomPadding={bottomPadding} segments={displaySegments} markers={allMarkers} />
        : <div ref={containerRef} className="relative h-full w-full" />}
      <MapNotice
        text={noticeText || photoNotice}
        detail={noticeText ? noticeDetail : photoDetail}
        persistent={loadingGeometry || (!mapReady && !useFallback)}
        startFolded={thinOverviewMode}
      />
      <details open={window.matchMedia('(min-width: 1024px)').matches} className="map-attribution absolute right-0 z-10 rounded-tl-lg px-2 py-0.5 text-[11px]" style={{ bottom: 'var(--map-bottom, 0px)', background: 'rgb(var(--surface) / 0.85)', color: 'var(--wt-text-secondary)' }}>
        <summary>지도 출처</summary>
        <div>
        <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">© OpenStreetMap</a>
        {workspace && satellite ? <>{imagerySource === 'vworld' && <>{' · '}<a href="https://www.vworld.kr/" target="_blank" rel="noreferrer">위성 © 브이월드</a></>}{ESRI_IMAGERY_ENABLED && <>{' · '}<a href="https://services.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer" target="_blank" rel="noreferrer" title="Esri, Vantor, Earthstar Geographics, GIS User Community">© Esri, Vantor, Earthstar, GIS community</a></>}{' · '}<a href="https://doi.org/10.5523/bris.s5hqmjcdj8yo2ibzi9b4ew3sn" target="_blank" rel="noreferrer" title="Hawker et al. / University of Bristol, FABDEM V1-2 · CC BY-NC-SA 4.0 · 좌표 변환·재표본화">한국 지면 © FABDEM · 비상업</a>{' · '}<a href="https://mapterhorn.com/attribution/" target="_blank" rel="noreferrer" title="Contains modified Copernicus DEM data © DLR e.V. (2010–2014), Airbus Defence and Space GmbH (2014–2018), provided under COPERNICUS by the EU and ESA; all rights reserved">그 외 지형 © Mapterhorn / Copernicus</a></> : <>{' · '}<a href="https://carto.com/attributions" target="_blank" rel="noreferrer">© CARTO</a></>}
        {focusedPlace && <>{' · '}<a href="https://www.vworld.kr/" target="_blank" rel="noreferrer">장소 © 브이월드</a></>}
        {hasRailGeometry && <>{' · '}<a href="https://brouter.de/brouter/" target="_blank" rel="noreferrer">BRouter</a></>}
        {workspace && satellite && real3d !== 'off' && <>{' · '}<a href="https://www.vworld.kr/" target="_blank" rel="noreferrer">{real3d === 'ready' ? '실사 3D © 브이월드(국토교통부) · 제공 구역만 표시' : real3d === 'loading' ? '실사 3D 건물 불러오는 중' : real3d === 'zoom' ? '확대하면 실사 3D 표시' : real3d === 'empty' ? '실사 3D 자료 없음 · 위성사진·지형 표시' : real3d === 'invalid' ? '실사 3D 파일 오류' : real3d === 'unauthorized' ? '실사 3D 로그인 필요' : '실사 3D 통신 오류'}</a></>}
        {' · '}<a href="https://www.openstreetmap.org/fixthemap" target="_blank" rel="noreferrer">지도 수정</a>
        </div>
      </details>
    </div>
  )
})
