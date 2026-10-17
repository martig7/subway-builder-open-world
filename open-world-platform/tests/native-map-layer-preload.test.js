import test from 'node:test';
import assert from 'node:assert/strict';
import * as preload from '../src/runtime/native-map-layer-preload.js';

function fixture() {
  class NativeMap {
    constructor() {
      this.style = { _order: ['tracks', 'anchor'], _layers: { tracks: {}, anchor: {} } };
      this.dirty = false;
    }
    getLayer(id) { return this.style._layers[id]; }
    addLayer(layer, before) {
      this.dirty = true;
      const i = before ? this.style._order.indexOf(before) : this.style._order.length;
      if (i < 0) return this;
      this.style._order.splice(i, 0, layer.id);
      this.style._layers[layer.id] = layer;
      return this;
    }
    moveLayer(id, before) {
      this.dirty = true;
      if (!this.getLayer(id)) return this;
      this.style._order.splice(this.style._order.indexOf(id), 1);
      const i = before ? this.style._order.indexOf(before) : this.style._order.length;
      if (i >= 0) this.style._order.splice(i, 0, id);
      return this;
    }
  }
  const root = { document: { scripts: [{ src: 'file:///game/public/index-NqqqjH9_.js' }] } };
  return { NativeMap, root };
}

test('protects the first map before onMapReady, preserving render order and allowing first load', async () => {
  const { NativeMap, root } = fixture();
  const controller = preload.installEarlyNativeMapLayerGuard({ root, loadModule: async () => ({ m: { Map: NativeMap } }) });
  await controller.ready;
  const map = new NativeMap();
  // Deck tries an add with an unavailable anchor, then moves using that failed
  // addition as its next anchor. Native move removes the real layer first.
  map.addLayer({ id: 'track-arrows-path' }, 'not-yet-added');
  map.moveLayer('tracks', 'track-arrows-path');
  map.moveLayer('track-arrows-path');
  assert.deepEqual(map.style._order, ['tracks', 'anchor']);
  assert.equal(map.dirty, false, 'impossible retries must not keep first load dirty');
  assert.equal(controller.snapshot().installed, true);
  map.addLayer({ id: 'track-arrows-path' }, 'anchor');
  map.moveLayer('tracks', 'track-arrows-path');
  assert.deepEqual(map.style._order, ['tracks', 'track-arrows-path', 'anchor']);
  assert.equal(map.dirty, true, 'valid native operations must still run');
});

test('reload shares the in-flight preload and does not stack class wrappers', async () => {
  const { NativeMap, root } = fixture();
  let imports = 0, importedUrl;
  const loadModule = async url => { imports++; importedUrl = url; return { m: { Map: NativeMap } }; };
  const first = preload.installEarlyNativeMapLayerGuard({ root, loadModule });
  assert.equal(preload.installEarlyNativeMapLayerGuard({ root, loadModule }), first);
  await first.ready;
  const move = NativeMap.prototype.moveLayer;
  assert.equal(preload.installEarlyNativeMapLayerGuard({ root, loadModule }), first);
  assert.equal(NativeMap.prototype.moveLayer, move);
  assert.equal(imports, 1);
  assert.equal(importedUrl, 'file:///game/public/maplibre-gl-C8ShNP7z.js');
});

test('unverified game builds remain native and failed imports can retry', async () => {
  let imports = 0;
  const root = { document: { scripts: [{ src: 'https://example.com/public/index-NqqqjH9_.js' }] } };
  const unknown = preload.installEarlyNativeMapLayerGuard({ root, loadModule: async () => { imports++; } });
  await unknown.ready;
  assert.equal(unknown.snapshot().installed, false);
  assert.equal(imports, 0);
  const f = fixture();
  const failed = preload.installEarlyNativeMapLayerGuard({ root: f.root, loadModule: async () => { throw Error('unavailable'); } });
  await failed.ready;
  assert.equal(failed.snapshot().installed, false);
  const retried = preload.installEarlyNativeMapLayerGuard({ root: f.root, loadModule: async () => ({ m: { Map: f.NativeMap } }) });
  await retried.ready;
  assert.equal(retried.snapshot().installed, true);
});
