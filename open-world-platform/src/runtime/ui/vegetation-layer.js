import { readWorldContextTheme } from './world-context-theme.js';

export const WORLD_VEGETATION_VERSION = 'world-footprint-vegetation-v3';
export const WORLD_VEGETATION_SOURCE = 'open-world-vegetation-source';
export const WORLD_VEGETATION_LAYER = 'open-world-vegetation';
export const WORLD_VEGETATION_ATTRIBUTION = 'Vegetation: NASA MODIS MCD12Q1 v061 (2023), NASA GIBS / ESDIS; simplified by Open World';

// Static map presentation, shared by World views and standalone native maps.
export function ensureWorldVegetation(map, data, beforeId, { maxzoom = 24 } = {}) {
  if (!data) return;
  const existing = map.getSource?.(WORLD_VEGETATION_SOURCE);
  if (!existing) {
    map.addSource(WORLD_VEGETATION_SOURCE, {
      type: 'geojson', data, maxzoom: 9, tolerance: 2, attribution: WORLD_VEGETATION_ATTRIBUTION,
    });
  } else if (map.__openWorldVegetation?.version !== WORLD_VEGETATION_VERSION
    || map.__openWorldVegetation?.focusWorld !== (data.focusWorld ?? null)) {
    existing.setData(data);
  }
  if (!map.getLayer?.(WORLD_VEGETATION_LAYER)) {
    map.addLayer({
      id: WORLD_VEGETATION_LAYER, type: 'fill', source: WORLD_VEGETATION_SOURCE,
      minzoom: 0, maxzoom,
      paint: { 'fill-color': readWorldContextTheme(map).vegetation, 'fill-opacity': .8, 'fill-antialias': false },
    }, beforeId);
  }
  if (map.getLayer?.(WORLD_VEGETATION_LAYER)?.maxzoom !== maxzoom) map.setLayerZoomRange?.(WORLD_VEGETATION_LAYER, 0, maxzoom);
  map.moveLayer?.(WORLD_VEGETATION_LAYER, beforeId);
  map.__openWorldVegetation = { version: WORLD_VEGETATION_VERSION, features: data.features.length, maxzoom,
    focusWorld: data.focusWorld ?? null, outsideToleranceDegrees: data.outsideToleranceDegrees ?? null };
}

export function releaseWorldVegetation(map) {
  if (!map) return;
  if (map._removed || ('style' in map && !map.style)) {
    delete map.__openWorldVegetation;
    return;
  }
  if (map.getLayer?.(WORLD_VEGETATION_LAYER)) map.removeLayer?.(WORLD_VEGETATION_LAYER);
  if (map.getSource?.(WORLD_VEGETATION_SOURCE)) map.removeSource?.(WORLD_VEGETATION_SOURCE);
  delete map.__openWorldVegetation;
}
