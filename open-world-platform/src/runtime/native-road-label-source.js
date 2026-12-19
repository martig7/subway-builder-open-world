export const NATIVE_ROAD_LABEL_SOURCE_VERSION = 'native-road-label-source-v3';
const PATCH = '__openWorldNativeRoadLabelSource';
const SOURCE_PATCH = '__openWorldNativeRoadLabelData';

// Deck and collision detection read the full native road collection independently.
export function compactRoadLabelData(data) {
  if (data?.type !== 'FeatureCollection' || !Array.isArray(data.features)) return data;
  const features = data.features.filter(feature => {
    const name = feature?.properties?.name;
    return name != null && String(name).length > 0;
  });
  return features.length === data.features.length ? data : { ...data, features };
}

const DRAPED = ['pedestrian', 'minor', 'medium', 'major', 'highway'].map(kind => 'roads-draped-' + kind);

function drapedVisible(map) {
  return DRAPED.some(id => map.getLayer?.(id) && map.getLayoutProperty?.(id, 'visibility') !== 'none');
}

function labelOnly(map, allowDraped) {
  const layers = map?.getStyle?.()?.layers ?? [];
  return layers.every(layer => layer.source !== 'roads-source'
    || (allowDraped && DRAPED.includes(layer.id) && layer.layout?.visibility === 'none')
    || (layer.id === 'road-labels' && layer.type === 'symbol'));
}

/** Intercept source creation before MapLibre serializes/indexes native roads. */
export function createNativeRoadLabelSourceGuard({ isEnabled, getState, onReport = () => {} }) {
  const patches = new Set();
  const owner = { isEnabled, getState, onReport };
  let disposed = false;
  function attach(map) {
    if (disposed || !map || map._removed) return;
    const prototype = Object.getPrototypeOf(map);
    if (typeof prototype?.addSource !== 'function') return;
    let patch = Object.hasOwn(prototype, PATCH) ? prototype[PATCH] : null;
    if (patch && (patch.version !== NATIVE_ROAD_LABEL_SOURCE_VERSION || prototype.addSource !== patch.wrapper)) {
      patch.dispose();
      patch = null;
    }
    if (!patch) {
      const nativeAddSource = prototype.addSource;
      const owners = new Set();
      function compact(map, data) {
        const active = [...owners].filter(entry => entry.isEnabled());
        if (!active.length) return data;
        // 1.8 normally passes a URL. Use the matching live road collection
        // instead of asking MapLibre to decode a second city-wide copy.
        const url = typeof data === 'string';
        let input = data;
        if (url) {
          if (!map?.on || !map.off || !map.getLayer || !map.getLayoutProperty || drapedVisible(map)) return data;
          const state = active[0].getState?.();
          if (state?.roadsGeojsonUrl !== data || !state.roadsGeojson?.features?.length) return data;
          input = state.roadsGeojson;
        }
        if (!labelOnly(map, url)) return data;
        const result = compactRoadLabelData(input);
        if (result !== input) {
          const report = { version: NATIVE_ROAD_LABEL_SOURCE_VERSION,
            inputFeatures: input.features.length, labelFeatures: result.features.length };
          for (const entry of active) entry.onReport(report);
        }
        return result === input ? data : result;
      }
      function wrapSource(map, initial) {
        const source = map.getSource?.('roads-source');
        if (source?.type !== 'geojson' || typeof source.setData !== 'function') return;
        const previous = source[SOURCE_PATCH];
        if (previous?.patch === patch && source.setData === previous.wrapper) return;
        const originalUrl = previous?.originalUrl;
        previous?.detach?.();
        const nativeSetData = previous && source.setData === previous.wrapper ? previous.nativeSetData : source.setData;
        const nativeOnRemove = previous && source.onRemove === previous.removeWrapper ? previous.nativeOnRemove : source.onRemove;
        let url = null, draped = false;
        const detach = () => {
          if (url) map.off('styledata', sync);
          url = null;
        };
        function sync() {
          if (!url || map._removed || source._removed) return;
          const visible = drapedVisible(map);
          if (visible === draped) return;
          draped = visible;
          nativeSetData.call(source, visible ? url : compact(map, url));
        }
        function track(data) {
          detach();
          if (typeof data === 'string' && map.on && map.off && owners.size) {
            url = data;
            draped = drapedVisible(map);
            map.on('styledata', sync);
          }
        }
        const wrapper = function setNativeRoadLabelData(data) {
          track(data);
          return nativeSetData.call(this, compact(map, data));
        };
        const removeWrapper = function retireNativeRoadLabelData(...args) {
          detach();
          const result = nativeOnRemove.apply(this, args);
          // Native onRemove signals the worker before setting no more data.
          // Drop our separate filtered array if a removed source is retained.
          if (this._removed) this._data = { type: 'FeatureCollection', features: [] };
          return result;
        };
        source.setData = wrapper;
        if (typeof nativeOnRemove === 'function') source.onRemove = removeWrapper;
        source[SOURCE_PATCH] = { patch, nativeSetData, wrapper, nativeOnRemove, removeWrapper, detach,
          get originalUrl() { return url; } };
        if (initial !== undefined) { track(initial); return; }
        const original = originalUrl ?? source._data?.url ?? source._data?.geojson ?? source._data;
        track(original);
        const data = compact(map, original);
        if (originalUrl || data !== original) nativeSetData.call(source, data);
      }
      const wrapper = function addNativeRoadLabelSource(id, specification, ...args) {
        const selected = id === 'roads-source' && specification?.type === 'geojson';
        const data = selected ? compact(this, specification.data) : null;
        const input = selected && data !== specification.data ? { ...specification, data } : specification;
        const result = nativeAddSource.call(this, id, input, ...args);
        if (selected) wrapSource(this, specification.data);
        return result;
      };
      patch = { version: NATIVE_ROAD_LABEL_SOURCE_VERSION, owners, wrapper, wrapSource,
        dispose() {
          owners.clear();
          if (prototype.addSource === wrapper) prototype.addSource = nativeAddSource;
          if (prototype[PATCH] === patch) delete prototype[PATCH];
        } };
      prototype.addSource = wrapper;
      Object.defineProperty(prototype, PATCH, { configurable: true, value: patch });
    }
    patch.owners.add(owner);
    patches.add(patch);
    patch.wrapSource(map);
  }
  return { attach, dispose() {
    disposed = true;
    for (const patch of patches) {
      patch.owners.delete(owner);
      if (!patch.owners.size) patch.dispose();
    }
    patches.clear();
  } };
}
