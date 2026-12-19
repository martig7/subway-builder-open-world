import test from 'node:test';
import assert from 'node:assert/strict';
import { compactRoadLabelData, createNativeRoadLabelSourceGuard, NATIVE_ROAD_LABEL_SOURCE_VERSION } from '../src/runtime/native-road-label-source.js';

const road = (id, name) => ({ type: 'Feature', id, properties: { name, roadClass: 'primary' },
  geometry: { type: 'LineString', coordinates: [[139, 35], [140, 36]] } });
const collection = (...features) => ({ type: 'FeatureCollection', features });
function fixture() {
  class Map {
    constructor() { this.sources = {}; this.layers = []; this.loads = []; }
    getStyle() { return { layers: this.layers }; }
    getSource(id) { return this.sources[id]; }
    addSource(id, spec) {
      this.loads.push(spec.data);
      this.sources[id] = { type: spec.type, map: this, _data: spec.data,
        onRemove() { this._removed = true; },
        setData(data) { this._data = data; this.map.loads.push(data); return this; } };
      return this;
    }
  }
  return Map;
}

test('drops only invisible names, preserving exact named feature identity, order and geometry', () => {
  const named = [road(1, '国道'), road(2, ' '), road(3, 0)];
  const input = collection(road(4, null), named[0], road(5, ''), named[1], road(6), named[2]);
  const output = compactRoadLabelData(input);
  assert.deepEqual(output.features, named);
  named.forEach((feature, index) => assert.equal(output.features[index], feature));
  assert.equal(input.features.length, 6);
  assert.equal(compactRoadLabelData(output), output);
  assert.equal(compactRoadLabelData('roads.json'), 'roads.json');
});

test('compacts the initial worker load and later setData without altering native data', () => {
  const Map = fixture(), first = new Map(), next = new Map();
  const reports = [];
  const guard = createNativeRoadLabelSourceGuard({ isEnabled: () => true, onReport: r => reports.push(r) });
  guard.attach(first);
  const input = collection(road(1), road(2, 'A'));
  assert.equal(next.addSource('roads-source', { type: 'geojson', data: input }), next);
  assert.deepEqual(next.loads.map(data => data.features.length), [1]);
  const source = next.getSource('roads-source');
  assert.equal(source.setData(input), source);
  assert.deepEqual(next.loads.map(data => data.features.length), [1, 1]);
  assert.equal(input.features.length, 2);
  assert.equal(reports.at(-1).version, NATIVE_ROAD_LABEL_SOURCE_VERSION);
  guard.dispose();
  source.setData(input);
  assert.equal(source._data, input);
});

test('attaches to an existing source and handles replacement maps without retaining their data', () => {
  const Map = fixture(), map = new Map();
  const data = collection(road(1), road(2, 'A'));
  map.addSource('roads-source', { type: 'geojson', data });
  const guard = createNativeRoadLabelSourceGuard({ isEnabled: () => true });
  guard.attach(map);
  guard.attach(map);
  assert.deepEqual(map.loads.map(value => value.features.length), [2, 1]);
  guard.dispose();
});

test('leaves unrelated sources, worlds, and non-label consumers untouched', () => {
  const Map = fixture(), map = new Map();
  let enabled = false;
  const guard = createNativeRoadLabelSourceGuard({ isEnabled: () => enabled });
  guard.attach(map);
  const data = collection(road(1));
  map.addSource('roads-source', { type: 'geojson', data });
  assert.equal(map.loads.at(-1), data);
  enabled = true;
  map.addSource('other-roads', { type: 'geojson', data });
  assert.equal(map.loads.at(-1), data);
  map.layers.push({ id: 'road-lines', type: 'line', source: 'roads-source' });
  map.getSource('roads-source').setData(data);
  assert.equal(map.loads.at(-1), data);
  guard.dispose();
});

test('1.8 flat labels use matching named roads and terrain restores the full native URL', () => {
  const Map = fixture(), map = new Map();
  const layer = { id: 'roads-draped-minor', source: 'roads-source', layout: { visibility: 'none' } };
  map.layers.push(layer);
  const listeners = new Set();
  map.on = (_, callback) => listeners.add(callback);
  map.off = (_, callback) => listeners.delete(callback);
  map.getLayer = id => map.layers.find(l => l.id === id);
  map.getLayoutProperty = id => map.getLayer(id).layout.visibility;
  const state = { roadsGeojsonUrl: 'city/roads.geojson.gz', roadsGeojson: collection(road(1), road(2, 'A')) };
  const guard = createNativeRoadLabelSourceGuard({ isEnabled: () => true, getState: () => state });
  guard.attach(map);
  map.addSource('roads-source', { type: 'geojson', data: state.roadsGeojsonUrl });
  const source = map.getSource('roads-source');
  assert.deepEqual(source._data.features, [state.roadsGeojson.features[1]]);
  assert.equal(listeners.size, 1);
  layer.layout.visibility = 'visible';
  listeners.forEach(fn => fn());
  assert.equal(source._data, state.roadsGeojsonUrl);
  layer.layout.visibility = 'none';
  listeners.forEach(fn => fn());
  listeners.forEach(fn => fn());
  assert.equal(map.loads.length, 3);
  assert.equal(source._data.features.length, 1);
  source.setData('another-city');
  assert.equal(source._data, 'another-city');
  source.setData(state.roadsGeojsonUrl);
  assert.equal(source._data.features.length, 1);
  assert.equal(state.roadsGeojson.features.length, 2);
  source.onRemove();
  assert.equal(listeners.size, 0);
  guard.dispose();
});

test('terrain keeps crossing and unnamed roads, refreshes on pan and zoom, and releases listeners', () => {
  const Map = fixture(), map = new Map();
  const layer = { id: 'roads-draped-minor', source: 'roads-source', minzoom: 14, layout: { visibility: 'visible' } };
  map.layers.push(layer, { id: 'road-labels', type: 'symbol', source: 'roads-source', minzoom: 15.75 });
  const events = {};
  map.on = (name, fn) => { events[name] = fn; };
  map.off = (name, fn) => { if (events[name] === fn) delete events[name]; };
  map.getLayer = id => map.layers.find(l => l.id === id);
  map.getLayoutProperty = id => map.getLayer(id).layout.visibility;
  let x = 139.5, zoom = 16;
  map.getZoom = () => zoom;
  map.getBounds = () => ({ getWest: () => x - .01, getEast: () => x + .01,
    getSouth: () => 35.49, getNorth: () => 35.51 });
  const crossing = road(1), far = road(2, 'B');
  crossing.properties.roadClass = far.properties.roadClass = 'minor';
  far.geometry.coordinates = [[141, 35], [142, 36]];
  const state = { roadsGeojsonUrl: 'roads', roadsGeojson: collection(crossing, far) };
  const guard = createNativeRoadLabelSourceGuard({ isEnabled: () => true, getState: () => state });
  guard.attach(map);
  map.addSource('roads-source', { type: 'geojson', data: 'roads' });
  const source = map.getSource('roads-source');
  assert.deepEqual(source._data.features, [crossing]);
  x += .001;
  events.moveend();
  assert.equal(map.loads.length, 1);
  x = 141.5;
  events.moveend();
  assert.deepEqual(source._data.features, [far]);
  zoom = 10;
  events.moveend();
  assert.deepEqual(source._data.features, []);
  layer.layout.visibility = 'none';
  events.styledata();
  assert.deepEqual(source._data.features, []);
  zoom = 16;
  events.moveend();
  assert.deepEqual(source._data.features, [far]);
  x = 139.5;
  events.moveend();
  assert.deepEqual(source._data.features, []);
  layer.layout.visibility = 'visible';
  events.styledata();
  assert.deepEqual(source._data.features, [crossing]);
  source.setData('unknown');
  assert.equal(source._data, 'unknown');
  source.setData('roads');
  guard.dispose();
  events.moveend();
  assert.equal(source._data, 'roads');
  assert.deepEqual(events, {});
  source.onRemove();
  assert.deepEqual(events, {});
  assert.equal(state.roadsGeojson.features.length, 2);
});

test('drops the filtered array only after native source removal', () => {
  const Map = fixture(), map = new Map();
  const guard = createNativeRoadLabelSourceGuard({ isEnabled: () => true });
  guard.attach(map);
  const data = collection(road(1), road(2, 'A'));
  map.addSource('roads-source', { type: 'geojson', data });
  const source = map.getSource('roads-source');
  assert.equal(source._data.features.length, 1);
  source.onRemove();
  assert.equal(source._removed, true);
  assert.equal(source._data.features.length, 0);
  assert.equal(data.features.length, 2);
  guard.dispose();
});

test('replaces the previous patch generation and native wrapper, then restores the original', () => {
  const Map = fixture(), map = new Map(), native = Map.prototype.addSource;
  let disposed = false;
  const oldWrapper = function (...args) { return native.apply(this, args); };
  const previous = { version: 'native-road-label-source-v4', wrapper: oldWrapper,
    dispose() { disposed = true; Map.prototype.addSource = native; delete Map.prototype.__openWorldNativeRoadLabelSource; } };
  Map.prototype.addSource = oldWrapper;
  Map.prototype.__openWorldNativeRoadLabelSource = previous;
  const guard = createNativeRoadLabelSourceGuard({ isEnabled: () => true });
  guard.attach(map);
  assert.equal(disposed, true);
  assert.notEqual(Map.prototype.__openWorldNativeRoadLabelSource, previous);
  assert.notEqual(Map.prototype.addSource, oldWrapper);
  guard.dispose();
  assert.equal(Map.prototype.addSource, native);
});
