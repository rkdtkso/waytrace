import type { StyleSpecification } from 'maplibre-gl'
import { ESRI_IMAGERY_ENABLED, imageryTileTemplate } from '../../data/mapServices'

/** Aerial imagery and terrain form the base; photographed 3D meshes are added separately. */
export function workspaceMapStyle(dark: boolean, imagery: 'esri' | 'vworld' = 'esri'): StyleSpecification {
  const origin = window.location.origin
  return {
    version: 8,
    name: 'Waytrace landscape',
    glyphs: 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf',
    sources: {
      imagery: {
        type: 'raster',
        tiles: [imageryTileTemplate(origin, imagery)],
        tileSize: 256,
        maxzoom: 19,
        attribution: !ESRI_IMAGERY_ENABLED ? 'Imagery © VWorld' : imagery === 'vworld' ? 'Imagery © VWorld / Esri (outside coverage)' : 'Imagery © Esri, Vantor, Earthstar Geographics, GIS User Community',
      },
      elevation: {
        type: 'raster-dem',
        tiles: [`${origin}/api/map/tiles/ground/{z}/{x}/{y}`],
        tileSize: 512,
        maxzoom: 12,
        encoding: 'terrarium',
        attribution: '<a href="https://doi.org/10.5523/bris.s5hqmjcdj8yo2ibzi9b4ew3sn">Korean ground © Hawker et al., FABDEM V1-2, CC BY-NC-SA 4.0; reprojected/resampled</a> · <a href="https://mapterhorn.com/attribution/">Other terrain © Mapterhorn · source attributions</a> · Contains modified Copernicus DEM data © DLR e.V. (2010–2014), Airbus Defence and Space GmbH (2014–2018), provided under COPERNICUS by the EU and ESA; all rights reserved',
      },
    },
    terrain: { source: 'elevation', exaggeration: 1 },
    light: { anchor: 'map', color: '#fff4df', intensity: 0.48, position: [1.5, 210, 38] },
    layers: [
      { id: 'landscape-base', type: 'background', paint: { 'background-color': '#35412b' } },
      {
        id: 'landscape-imagery', type: 'raster', source: 'imagery',
        paint: {
          'raster-saturation': -0.18,
          'raster-contrast': 0.08,
          'raster-brightness-min': dark ? 0.04 : 0.12,
          'raster-brightness-max': dark ? 0.92 : 0.98,
          'raster-fade-duration': 250,
        },
      },
    ],
  }
}
