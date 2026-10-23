import { syncNativeParkLanduse, releaseNativeParkLanduse } from './native-park-landuse.js';
import { ensureWorldVegetation, releaseWorldVegetation, WORLD_VEGETATION_LAYER, WORLD_VEGETATION_SOURCE } from './vegetation-layer.js';
import { readWorldContextTheme } from './world-context-theme.js';

export const STANDALONE_MAP_STYLE_VERSION = 'standalone-map-greenspace-v1';

export function attachStandaloneMapStyle(api, definition, vegetation, globalObject = globalThis) {
  const key = Symbol.for(`subway-builder.standalone-map-style.${definition.code}`);
  globalObject[key]?.dispose?.();
  const focusWorld = `standalone-map:${definition.code}`;
  const data = vegetation ? { ...vegetation, focusWorld } : null;
  let map = null, busy = false, disposed = false, applied = false;
  const subscriptions = [];
  const ownsMap = () => {
    const city = globalObject.__subwayBuilder_storeCallbacks__?.getState?.()?.cityCode ?? api.utils.getCityCode?.();
    const source = map?.getSource?.('general-tiles');
    return (city === definition.code || city === `${definition.manifestId}:${definition.code}`)
      && (source?.tiles ?? source?._options?.tiles ?? []).some(url => url.includes(`/${definition.sourceTileId}/`));
  };
  function detach() {
    if (!map) return;
    map.off?.('style.load', refresh); map.off?.('styledata', refresh);
    if (applied) {
      releaseNativeParkLanduse(map);
      if (map.__openWorldVegetation?.focusWorld === focusWorld) releaseWorldVegetation(map);
      delete map.__standaloneMapStyle;
    }
    applied = false;
    map = null;
  }
  function refresh() {
    if (!map || busy || disposed) return;
    busy = true;
    try {
      if (!ownsMap()) { detach(); return; }
      if (!(map.style?._loaded ?? map.isStyleLoaded?.())) return;
      applied = true;
      if (definition.nativeParkSourceLayer === 'landuse') syncNativeParkLanduse(map);
      if (data) {
        const layers = map.getStyle?.()?.layers ?? [];
        const before = map.getLayer?.('water') ? 'water' : layers.find(layer => layer.type !== 'background' && layer.id !== WORLD_VEGETATION_LAYER)?.id;
        const current = map.getLayer?.(WORLD_VEGETATION_LAYER);
        const outOfOrder = before && layers.findIndex(layer => layer.id === WORLD_VEGETATION_LAYER) > layers.findIndex(layer => layer.id === before);
        if (!current || !map.getSource?.(WORLD_VEGETATION_SOURCE) || current.maxzoom !== 10
          || map.__openWorldVegetation?.focusWorld !== focusWorld || outOfOrder) {
          // Match the World map's overview/detail transition without importing
          // its land backing, navigation or runtime controller.
          ensureWorldVegetation(map, data, before, { maxzoom: 10 });
        }
        const color = readWorldContextTheme(map).vegetation;
        if (map.getPaintProperty?.(WORLD_VEGETATION_LAYER, 'fill-color') !== color) {
          map.setPaintProperty?.(WORLD_VEGETATION_LAYER, 'fill-color', color);
        }
      }
      map.__standaloneMapStyle = { version: STANDALONE_MAP_STYLE_VERSION, cityCode: definition.code,
        parkSourceLayer: definition.nativeParkSourceLayer, vegetationFeatures: data?.features.length ?? 0 };
    } finally { busy = false; }
  }
  function attach(next = api.utils.getMap?.()) {
    if (disposed) return;
    if (next !== map) {
      detach(); map = next ?? null;
      map?.on?.('style.load', refresh); map?.on?.('styledata', refresh);
    }
    refresh();
  }
  const controller = { version: STANDALONE_MAP_STYLE_VERSION, dispose() {
    if (disposed) return;
    disposed = true;
    for (const unsubscribe of subscriptions) unsubscribe?.();
    detach();
    if (globalObject[key] === controller) delete globalObject[key];
  } };
  for (const [event, callback] of [['onMapReady', attach], ['onCityLoad', () => attach()], ['onGameEnd', detach]]) {
    const unsubscribe = api.hooks?.[event]?.(callback);
    if (typeof unsubscribe === 'function') subscriptions.push(unsubscribe);
  }
  globalObject[key] = controller;
  attach();
  return controller;
}
