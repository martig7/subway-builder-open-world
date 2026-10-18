import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { IntercityDemandModel, INTERCITY_DEMAND_VERSION } from '../src/runtime/intercity-demand-model.js';
import { CrossDemandOverlayController } from '../src/runtime/ui/cross-demand-viewer.js';
import { assertIntercityDemandSources } from '../src/mod-builder/intercity-demand-artifact.js';
import { NativeDemandDeckOverlay } from '../src/runtime/ui/native-demand-deck.js';

function fixture() {
  return { schemaVersion: 1, version: INTERCITY_DEMAND_VERSION,
    clusters: [['city-a', 'Alpha', 139, 35], ['city-b', 'Beta', 139.3, 35]], pointClusters: [0, 0, 1],
    points: [['a', 139.01, 35, 'same-prefecture', 10, 0], ['a2', 139.02, 35, 'same-prefecture', 20, 0],
      ['b', 139.29, 35, 'same-prefecture', 0, 30]],
    pops: [['one', 10, 0, 2, null], ['two', 20, 1, 2, null]], gateways: [], report: {} };
}

test('city selection aggregates demand while individual lines retain original endpoints', () => {
  const model = new IntercityDemandModel(fixture(), {}, { one: { transit: 10 }, two: { driving: 20 } });
  assert.equal(model.pointFeatures('residents').features.length, 1);
  assert.equal(model.pointFeatures('workers').features[0].properties.population, 30);
  assert.equal(model.summary('residents', 'city-a').population, 30);
  assert.deepEqual(model.summary('residents', 'city-a').modeChoice, { driving: 20, transit: 10, walking: 0 });
  assert.deepEqual(model.pointDetails('city-a', 'residents', 1, 1).pops.map(p => p.id), ['two']);
  const lines = model.connections('city-a', 'residents').features;
  assert.deepEqual(lines.map(f => f.geometry.coordinates), [
    [[139.01, 35], [139.29, 35]], [[139.02, 35], [139.29, 35]],
  ]);
  assert.equal(lines.length, model.connections('city-b', 'workers').features.length);
  assert.deepEqual(model.popSelection(1).features[0].geometry.coordinates, lines[1].geometry.coordinates);
  assert.equal(model.popDetails(1).work.clusterName, 'Beta');
});

function mapStub() {
  const sources = new Map(), layers = new Map();
  return { style: {}, on() {}, off() {}, isStyleLoaded: () => true, getCanvas: () => ({ style: {} }),
    getSource: id => sources.get(id), addSource: (id, source) => sources.set(id, { ...source, setData(data) { this.data = data; } }),
    getLayer: id => layers.get(id), addLayer: layer => layers.set(layer.id, layer),
    setLayoutProperty(id, key, value) { layers.get(id).layout[key] = value; },
    setLayerZoomRange(id, min, max) { Object.assign(layers.get(id), { minzoom: min, maxzoom: max }); },
  };
}

test('intercity controller shows low-zoom global clusters and straight commutes without a road lookup', async () => {
  let roadLookups = 0, inspections = 0;
  const controller = new CrossDemandOverlayController({ api: {},
    runtime: { getActiveTileId: () => 'same-prefecture', view: () => ({}),
      inspectCrossTileModeChoice() { inspections++; } },
    tilePackages: { hasIntercityDemand: () => true, loadIntercityDemand: async () => fixture() },
    routePaths: { resolve() { roadLookups++; } },
    rendererVirtualization: { getRendererVirtualization: () => ({ presentation: () => null }) },
  });
  const map = mapStub(); controller.attachMap(map);
  controller.setAggregation('cities');
  // Open again to await readiness; an earlier request must not overwrite it.
  await controller.open();
  assert.equal(controller.snapshot().intercityVersion, INTERCITY_DEMAND_VERSION);
  assert.deepEqual(controller.availableViewModes(), ['residents', 'workers']);
  assert.equal(map.getLayer('kc-cross-demand-connections').minzoom, 0);
  assert.equal(map.getSource('kc-cross-demand-points-source').data.features.length, 1);
  controller.selectPoint('city-a');
  assert.equal(controller.pointDetails().population, 30);
  assert.equal(map.getSource('kc-cross-demand-details-source').data.features.length, 2);
  controller.selectPop(0);
  assert.equal(controller.snapshot().routeStatus, 'straight-line');
  assert.equal(controller.popDetails().id, 'one');
  assert.equal(roadLookups + inspections, 0);
  controller.backToPoint();
  assert.equal(controller.snapshot().selectedPointId, 'city-a');
  controller.dispose();
});

test('a delayed intercity load cannot reopen a closed demand viewer', async () => {
  let finish;
  const controller = new CrossDemandOverlayController({ api: {}, runtime: { getActiveTileId: () => 'a', view: () => ({}) },
    tilePackages: { hasIntercityDemand: () => true, loadIntercityDemand: () => new Promise(resolve => { finish = resolve; }) } });
  controller.setAggregation('cities'); controller.close(); finish(fixture());
  await Promise.resolve();
  assert.equal(controller.snapshot().status, 'closed');
  assert.equal(controller.model, null);
});

test('consumer builds reject clusters from different demand inputs or settings', () => {
  const config = Buffer.from('{}'), hash = createHash('sha256').update(config).digest('hex');
  const sources = { config: hash, crossDemand: 'cross', nativeByTile: { a: 'native' } };
  const data = { ...fixture(), sources };
  assertIntercityDemandSources(data, config, sources);
  assert.throws(() => assertIntercityDemandSources(data, Buffer.from('{"changed":true}'), sources), /stale/);
  assert.throws(() => assertIntercityDemandSources(data, config, { ...sources, nativeByTile: { a: 'new' } }), /stale/);
  assert.throws(() => assertIntercityDemandSources(data, config, { ...sources, crossDemand: 'new' }), /stale/);
});

test('city bubbles remain visible in the native deck screen pass at regional zoom', () => {
  const overlay = new NativeDemandDeckOverlay({ api: {} });
  const map = { style: {}, getZoom: () => 6, isStyleLoaded: () => true, getLayer: () => null, __deck: {} };
  const native = { id: 'demand-points', props: {}, clone: props => ({ props }) };
  overlay.attachMap(map);
  const data = new IntercityDemandModel(fixture()).pointFeatures('residents');
  overlay.update({ data, active: true, viewMode: 'residents', faded: false, minZoom: 0 });
  assert.equal(overlay.layerFor([native]).props.visible, true);
  overlay.update({ data, active: true, viewMode: 'residents', faded: false });
  assert.equal(overlay.layerFor([native]).props.visible, false);
  overlay.detachMap();
});
