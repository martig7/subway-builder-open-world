export const NATIVE_ROAD_LABEL_SOURCE_VERSION = 'native-road-label-source-v5';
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

function knownLayers(map, allowDraped) {
  const layers = map?.getStyle?.()?.layers ?? [];
  return layers.every(layer => layer.source !== 'roads-source'
    || (allowDraped && DRAPED.includes(layer.id))
    || (layer.id === 'road-labels' && layer.type === 'symbol'));
}

// Index the native collection by reference. Keep whole lines (including those
// crossing the viewport with both endpoints outside) in their original order.
const envelopes = new WeakMap();
function roadBounds(features) {
  let boxes = envelopes.get(features);
  if (boxes) return boxes;
  boxes = new Float64Array(features.length * 4);
  for (let i = 0; i < features.length; i++) {
    const geometry = features[i]?.geometry;
    let west = Infinity, south = Infinity, east = -Infinity, north = -Infinity;
    if (geometry?.type === 'LineString' && geometry.coordinates?.length) {
      for (const point of geometry.coordinates) {
        west = Math.min(west, point[0]);
        east = Math.max(east, point[0]);
        south = Math.min(south, point[1]);
        north = Math.max(north, point[1]);
      }
    } else {
      // Let MapLibre handle unfamiliar geometry without culling it.
      west = south = -Infinity;
      east = north = Infinity;
    }
    const offset = 4 * i;
    boxes[offset] = west;
    boxes[offset + 1] = south;
    boxes[offset + 2] = east;
    boxes[offset + 3] = north;
  }
  envelopes.set(features, boxes);
  return boxes;
}

function roadView(map, previous) {
  const bounds = map.getBounds?.(), zoom = map.getZoom?.();
  if (!bounds || !Number.isFinite(zoom)) return null;
  const w = bounds.getWest(), e = bounds.getEast(), s = bounds.getSouth(), n = bounds.getNorth();
  if (!(w < e && s < n && w >= -180 && e <= 180)) return null;
  // Use the game's actual layer thresholds. Include the next zoom level
  // ahead of time so roads are ready while zooming in.
  const level = Math.ceil(zoom);
  if (previous && previous.level === level && w >= previous.w && e <= previous.e
      && s >= previous.s && n <= previous.n) return previous;
  const dx = Math.max(0.01, (e - w) * 0.5), dy = Math.max(0.01, (n - s) * 0.5);
  return { w: w - dx, e: e + dx, s: s - dy, n: n + dy, level };
}

function visibleRoads(map, input, view, terrain) {
  const minimum = new Map(DRAPED.map(id => [id.slice('roads-draped-'.length), map.getLayer(id)?.minzoom ?? 0]));
  const labels = map.getLayer('road-labels')?.minzoom ?? 0;
  // A new tile opens flat before terrain appears. At overview zoom there
  // are no labels, and building even a temporary city-wide index can exhaust
  // the renderer while the simulation is still preparing the destination.
  if (!terrain && view.level < labels) return { ...input, features: [] };
  const boxes = roadBounds(input.features);
  const features = [];
  for (let i = 0; i < input.features.length; i++) {
    const offset = 4 * i;
    if (boxes[offset] > view.e || boxes[offset + 2] < view.w
        || boxes[offset + 1] > view.n || boxes[offset + 3] < view.s) continue;
    const feature = input.features[i];
    if (terrain) {
      if (view.level < labels && view.level < minimum.get(feature.properties?.roadClass)) continue;
    } else if (!String(feature.properties?.name ?? '').length) continue;
    features.push(feature);
  }
  return { ...input, features };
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
      function compact(map, data, view) {
        const active = [...owners].filter(entry => entry.isEnabled());
        if (!active.length) return data;
        // 1.8 normally passes a URL. Use the matching live road collection
        // instead of asking MapLibre to decode a second city-wide copy.
        const url = typeof data === 'string';
        let input = data;
        if (url) {
          if (!map?.on || !map.off || !map.getLayer || !map.getLayoutProperty) return data;
          if (drapedVisible(map) && !view) return data;
          const state = active[0].getState?.();
          if (state?.roadsGeojsonUrl !== data || !state.roadsGeojson?.features?.length) return data;
          input = state.roadsGeojson;
        }
        if (!knownLayers(map, url)) return data;
        const terrain = url && drapedVisible(map);
        const result = view ? visibleRoads(map, input, view, terrain) : compactRoadLabelData(input);
        if (result !== input) {
          const report = { version: NATIVE_ROAD_LABEL_SOURCE_VERSION,
            inputFeatures: input.features.length, labelFeatures: result.features.length, terrain };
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
        let url = null, draped = false, view = null;
        const detach = () => {
          if (url) map.off('styledata', sync);
          if (url && map.getBounds && map.getZoom) map.off('moveend', move);
          url = null;
          draped = false;
          view = null;
        };
        function move() {
          if (!url || map._removed || source._removed) return;
          // Disabling the last mod must not freeze roads at the old viewport.
          // A replacement generation detaches this hook before taking over.
          if (!owners.size) {
            const original = url;
            detach();
            nativeSetData.call(source, original);
            return;
          }
          const next = roadView(map, view);
          if (next === view) return;
          view = next;
          nativeSetData.call(source, compact(map, url, view));
        }
        function sync() {
          if (!url || map._removed || source._removed) return;
          const visible = drapedVisible(map);
          if (visible === draped) return;
          draped = visible;
          view = roadView(map);
          nativeSetData.call(source, compact(map, url, view));
        }
        function track(data) {
          detach();
          if (typeof data === 'string' && map.on && map.off && owners.size) {
            url = data;
            draped = drapedVisible(map);
            view = roadView(map);
            if (map.getBounds && map.getZoom) map.on('moveend', move);
            map.on('styledata', sync);
          }
        }
        const wrapper = function setNativeRoadLabelData(data) {
          track(data);
          return nativeSetData.call(this, compact(map, data, view));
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
        const data = compact(map, original, view);
        if (originalUrl || data !== original) nativeSetData.call(source, data);
      }
      const wrapper = function addNativeRoadLabelSource(id, specification, ...args) {
        const selected = id === 'roads-source' && specification?.type === 'geojson';
        const data = selected ? compact(this, specification.data,
          typeof specification.data === 'string' ? roadView(this) : null) : null;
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
