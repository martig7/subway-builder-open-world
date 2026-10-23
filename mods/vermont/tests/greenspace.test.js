import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, copyFile, cp, readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import vm from 'node:vm';
import { buildStandaloneMapMod } from '../../../open-world-platform/src/mod-builder/build-standalone-map-mod.js';

let modRoot, bundle;
before(async () => {
  modRoot = await mkdtemp(path.join(tmpdir(), 'vermont-green-'));
  const source = path.resolve(import.meta.dirname, '..');
  for (const name of ['manifest.json', 'map.json', 'README.txt']) await copyFile(path.join(source, name), path.join(modRoot, name));
  await cp(path.join(source, 'assets'), path.join(modRoot, 'assets'), { recursive: true });
  const built = await buildStandaloneMapMod({ repositoryRoot: path.resolve(source, '..', '..'), modRoot });
  bundle = await readFile(path.join(built.distPath, 'index.js'), 'utf8');
});
after(async () => { if (modRoot) await rm(modRoot, { recursive: true, force: true }); });

// Native 1.7 park styles and the feature schema served by Burlington tile
// NEC_CP01_RP04/12/1215/1481.mvt: landuse kind=park, with no area property.
function nativeStyle() {
  return [
    { id: 'background', type: 'background', paint: { 'background-color': '#cccccc' } },
    { id: 'water', type: 'fill-extrusion', source: 'general-tiles', 'source-layer': 'water' },
    ...['large', 'small'].map(size => ({ id: `parks-${size}`, type: 'fill-extrusion', source: 'general-tiles',
      'source-layer': 'parks', filter: [size === 'large' ? '>=' : '<', ['get', 'area'], 100000],
      paint: { 'fill-extrusion-color': '#117733', 'fill-extrusion-opacity': .8 }, layout: { visibility: 'visible' },
    })),
  ];
}

function host() {
  const hooks = new Map(), listeners = new Map(), cities = [], sources = new Map();
  let layers = nativeStyle();
  const state = { cityCode: 'VERMONT' };
  sources.set('general-tiles', { tiles: ['http://127.0.0.1:8799/NEC_CP01_RP04/{z}/{x}/{y}.mvt'] });
  const emit = event => { for (const fn of [...(listeners.get(event) ?? [])]) fn(); };
  const map = {
    style: { _loaded: true }, isStyleLoaded: () => true,
    getStyle: () => ({ layers: structuredClone(layers) }), getLayer: id => layers.find(layer => layer.id === id),
    getSource: id => sources.get(id),
    addSource(id, source) { sources.set(id, { ...source, setData(data) { this.data = data; } }); emit('styledata'); },
    removeSource(id) { sources.delete(id); emit('styledata'); },
    addLayer(layer, beforeId) { const at = layers.findIndex(candidate => candidate.id === beforeId); layers.splice(at < 0 ? layers.length : at, 0, structuredClone(layer)); emit('styledata'); },
    removeLayer(id) { layers = layers.filter(layer => layer.id !== id); emit('styledata'); },
    moveLayer(id, beforeId) { const layer = map.getLayer(id); layers = layers.filter(layer => layer.id !== id); const at = layers.findIndex(candidate => candidate.id === beforeId); layers.splice(at < 0 ? layers.length : at, 0, layer); },
    getPaintProperty: (id, key) => map.getLayer(id)?.paint?.[key],
    setPaintProperty(id, key, value) { map.getLayer(id).paint[key] = value; emit('styledata'); },
    on(event, fn) { if (!listeners.has(event)) listeners.set(event, new Set()); listeners.get(event).add(fn); },
    off(event, fn) { listeners.get(event)?.delete(fn); },
  };
  const api = {
    registerCity: city => cities.push(city), cities: { setCityDataFiles() {} },
    utils: { getCities: () => cities, getMap: () => map, getCityCode: () => state.cityCode },
    map: { setTileURLOverride() {}, setDefaultLayerVisibility() {}, setLayerOverride() { assert.fail('No global layer overrides'); } },
    hooks: Object.fromEntries(['onMapReady', 'onCityLoad', 'onGameEnd'].map(event => [event, fn => {
      if (!hooks.has(event)) hooks.set(event, new Set()); hooks.get(event).add(fn);
      return () => hooks.get(event)?.delete(fn);
    }])),
  };
  const sandbox = { SubwayBuilderAPI: api, console: { info() {}, error(...args) { assert.fail(args.map(String).join(' ')); } }, __subwayBuilder_storeCallbacks__: { getState: () => state },
    setTimeout() { assert.fail('No timers'); }, setInterval() { assert.fail('No polling'); },
    fetch() { assert.fail('No additional downloads'); }, Worker() { assert.fail('No workers'); },
  };
  const context = vm.createContext(sandbox);
  const run = () => { vm.runInContext(bundle, context); for (const fn of [...(hooks.get('onMapReady') ?? [])]) fn(map); };
  return { map, sources, state, run, emit, hooks, listeners, sandbox,
    controller: () => vm.runInContext("globalThis[Symbol.for('subway-builder.standalone-map-style.VERMONT')]", context),
    replaceStyle() { layers = nativeStyle(); for (const id of [...sources.keys()]) if (id !== 'general-tiles') sources.delete(id); emit('style.load'); emit('styledata'); } };
}

function evaluate(expression, properties) {
  if (!Array.isArray(expression)) return expression;
  const [op, ...args] = expression;
  if (op === 'get') return properties[args[0]];
  if (op === 'literal') return args[0];
  if (op === '==') return evaluate(args[0], properties) === evaluate(args[1], properties);
  if (op === '>=') return evaluate(args[0], properties) >= evaluate(args[1], properties);
  if (op === '<') return evaluate(args[0], properties) < evaluate(args[1], properties);
  throw new Error(`Unsupported test expression ${op}`);
}

test('the exported Vermont bundle renders the existing tile park features exactly once', () => {
  const h = host(); h.run();
  const features = [{ sourceLayer: 'landuse', properties: { kind: 'park', sort_rank: 189 } },
    { sourceLayer: 'landuse', properties: { kind: 'aerodrome', sort_rank: 189 } }];
  const rendered = features.flatMap(feature => h.map.getStyle().layers.filter(layer => layer.id.startsWith('parks-')
    && layer['source-layer'] === feature.sourceLayer && evaluate(layer.filter, feature.properties)).map(layer => ({ layer, feature })));
  assert.equal(rendered.length, 1, 'Vermont must display the existing park polygons without painting airports or duplicating parks');
  assert.equal(rendered[0].feature.properties.kind, 'park');
});

test('the exported Vermont bundle supplies vegetation shading inside its cell at its starting zoom', () => {
  const h = host(); h.run();
  const vegetation = h.map.getStyle().layers.filter(layer => layer.type === 'fill' && h.sources.get(layer.source)?.type === 'geojson');
  assert.equal(vegetation.length, 1, 'Vermont must have one vegetation shading layer');
  const data = h.sources.get(vegetation[0].source).data;
  assert.equal(data.type, 'FeatureCollection'); assert.ok(data.features.length > 0);
  assert.ok((vegetation[0].minzoom ?? 0) <= 9 && (vegetation[0].maxzoom ?? 24) > 9);
  assert.equal(vegetation[0].maxzoom, 10, 'coarse shading yields to native detail on zooming in');
  assert.ok(h.map.getStyle().layers.findIndex(layer => layer.id === vegetation[0].id) < h.map.getStyle().layers.findIndex(layer => layer.id === 'water'));
});

test('greenspace follows themes, survives native style replacement and cleans up when leaving Vermont', () => {
  const h = host(); h.run();
  const vegetation = h.map.getStyle().layers.find(layer => layer.type === 'fill');
  h.map.setPaintProperty('parks-large', 'fill-extrusion-color', '#558822');
  assert.equal(h.map.getPaintProperty(vegetation.id, 'fill-color'), '#558822');
  const source = h.map.getSource(vegetation.source);
  h.emit('styledata'); assert.equal(h.map.getSource(vegetation.source), source);
  h.replaceStyle();
  assert.equal(h.map.getLayer('parks-large')['source-layer'], 'landuse');
  assert.ok(h.map.getSource(vegetation.source));
  h.state.cityCode = 'NYC'; h.emit('styledata');
  assert.equal(h.map.getLayer('parks-large')['source-layer'], 'parks');
  assert.equal(h.map.getSource(vegetation.source), undefined);
  assert.equal(h.listeners.get('styledata').size, 0);
});

test('unchanged style notifications do not keep moving the vegetation layer', () => {
  const h = host(); let moves = 0;
  const move = h.map.moveLayer;
  h.map.moveLayer = (...args) => { moves++; move(...args); };
  h.run(); moves = 0;
  for (let i = 0; i < 10; i++) h.emit('styledata');
  assert.equal(moves, 0, 'unchanged styles must not schedule another style update');
});

test('foreign cities retain their own park adapter and hot reload replaces the previous standalone controller', () => {
  const foreign = host(); foreign.state.cityCode = 'NEC_CP01_RP04';
  foreign.map.__openWorldVegetation = { focusWorld: 'nec-corridor-world' };
  foreign.run();
  assert.equal(foreign.map.getLayer('parks-large')['source-layer'], 'parks');
  assert.equal(foreign.map.__openWorldVegetation.focusWorld, 'nec-corridor-world');
  const h = host(); h.run();
  const previous = h.controller();
  assert.ok(previous);
  h.run();
  assert.notEqual(h.controller(), previous);
  assert.equal(h.hooks.get('onMapReady').size, 1);
  assert.equal(h.listeners.get('styledata').size, 1);
  assert.equal(h.map.getStyle().layers.filter(layer => layer.type === 'fill').length, 1);
});
