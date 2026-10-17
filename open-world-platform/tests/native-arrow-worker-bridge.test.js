import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { installNativeArrowWorkerBridge, NATIVE_ARROW_BRIDGE_VERSION } from '../src/runtime/native-arrow-worker-bridge.js';

function request(id = 1) {
  return { type: 'compute-arrows', payload: { tracks: [{ id, type: 'track', coords: [[-0, 2], [id, 4]] }], trackGroups: [], routes: [],
    tracksGeojson: { type: 'FeatureCollection', features: [] }, routesGeojson: null } };
}

function nativeListener(face, receive = () => {}) {
  const resolve = receive;
  let inFlight$1 = true, pendingCompute = null;
  face.addEventListener('message', function handleMessage(e3) {
    if (e3.data.type === "arrows-computed") {
      inFlight$1 = false; resolve(e3.data.payload); if (pendingCompute) pendingCompute();
    }
  });
}

function harness({ failImport = false } = {}) {
  const workers = [], blobs = new Map(); let next = 0;
  class Worker extends EventTarget {
    constructor(url, options) {
      super(); this.url = url; this.options = options; this.raw = []; workers.push(this);
      if (options?.name !== NATIVE_ARROW_BRIDGE_VERSION) return;
      queueMicrotask(async () => {
        if (failImport) { this.onerror?.(new Error('CSP import denied')); return; }
        const source = await blobs.get(url).text();
        const self = {
          onmessage: event => { const { tracks, routesGeojson } = event.data.payload;
            self.postMessage({ type: 'arrows-computed', payload: { coords: tracks[0]?.coords, route: routesGeojson,
              metadata: new Map([['id', tracks[0]?.id]]) } }); },
          postMessage: (data, transfer) => { const copied = structuredClone(data, transfer ? { transfer } : undefined);
            queueMicrotask(() => this.onmessage?.({ data: copied })); },
        };
        vm.runInNewContext(source.replace(/^import [^\n]+;\n/, ''), { self, Map, performance, Uint32Array, Float64Array, MessageChannel, setTimeout });
        this.self = self;
      });
    }
    postMessage(data, transfer) {
      const copy = structuredClone(data, transfer ? { transfer } : undefined); this.raw.push(copy);
      if (this.self) queueMicrotask(() => { try { this.self.onmessage({ data: copy }); } catch (error) { this.onerror?.(error); } });
    }
    terminate() { this.terminated = true; }
  }
  class Url extends URL {}
  Url.createObjectURL = blob => { const url = `blob:mod/${++next}`; blobs.set(url, blob); return url; };
  Url.revokeObjectURL = url => blobs.delete(url);
  const root = { Worker, URL: Url, Blob, Event, MessageEvent, setTimeout, clearTimeout,
    document: { scripts: [{ src: 'file:///game/public/index-NqqqjH9_.js' }] } };
  const options = { root, yieldTask: () => new Promise(resolve => setImmediate(resolve)) };
  const nativePost = Worker.prototype.postMessage, nativeTerminate = Worker.prototype.terminate;
  const bridge = installNativeArrowWorkerBridge(options);
  const waitFor = async condition => { for (let i = 0; i < 100; i++) { if (condition()) return; await new Promise(resolve => setTimeout(resolve, 2)); } throw Error('Bridge test timed out'); };
  return { root, bridge, options, workers, blobs, nativePost, nativeTerminate, waitFor };
}

test('an existing native arrow face receives identical decoded results in order while only chunks reach the bridge', async () => {
  const f = harness(), face = new f.root.Worker('file:///game/public/arrowCompute.worker-CItiZSAE.js'), results = [];
  nativeListener(face);
  face.addEventListener('message', event => results.push(event.data));
  face.postMessage(request(1)); face.postMessage(request(2));
  await f.waitFor(() => results.length === 2);
  assert.equal(results[0].type, 'arrows-computed');
  assert.deepEqual(results[0].payload, { coords: [[-0, 2], [1, 4]], route: null, metadata: new Map([['id', 1]]) });
  assert.deepEqual(results[1].payload.coords, [[-0, 2], [2, 4]]);
  assert.equal(face.raw.length, 0); assert.equal(face.terminated, true, 'the old idle native heap should be retired');
  assert.equal(f.workers.length, 2);
  assert.ok(f.workers[1].raw.every(message => ['begin', 'chunk', 'end'].includes(message.openWorldStream)));
  assert.equal(f.bridge.snapshot().completed, 2);
  face.postMessage(request(2)); await f.waitFor(() => results.length === 3);
  assert.ok(f.bridge.snapshot().reusedRecords > 0);
  assert.equal(f.bridge.snapshot().changedRecords, 0);
  assert.equal(installNativeArrowWorkerBridge(f.options), f.bridge);
  face.terminate(); assert.equal(f.workers[1].terminated, true); assert.equal(f.blobs.size, 0);
  f.bridge.dispose(); assert.equal(f.root.Worker.prototype.postMessage, f.nativePost);
  assert.equal(f.root.Worker.prototype.terminate, f.nativeTerminate);
});

test('an unavailable bridge falls back to the still-live native face without dropping the job', async () => {
  const f = harness({ failImport: true }), face = new f.root.Worker('native');
  nativeListener(face);
  face.postMessage(request()); await f.waitFor(() => face.raw.length === 1);
  assert.deepEqual(face.raw[0], request()); assert.equal(face.terminated, undefined);
  assert.equal(f.bridge.snapshot().fallback, 1);
  face.postMessage(request(2)); assert.equal(face.raw.length, 2);
  face.terminate(); f.bridge.dispose();
});

test('an upgraded bridge replaces a retired native face adapter without retaining its old worker', async () => {
  const f = harness(), face = new f.root.Worker('native'), results = [];
  nativeListener(face);
  face.addEventListener('message', event => results.push(event.data));
  face.postMessage(request()); await f.waitFor(() => results.length === 1 && f.bridge.snapshot().busy === 0);
  const oldPhysical = f.workers[1], oldWrapper = f.root.Worker.prototype.postMessage;
  f.bridge.version = 'previous';
  const fresh = installNativeArrowWorkerBridge(f.options);
  assert.notEqual(f.root.Worker.prototype.postMessage, oldWrapper);
  assert.notEqual(fresh, f.bridge);
  face.postMessage(request(3)); await f.waitFor(() => results.length === 2);
  assert.deepEqual(results[1].payload.coords, [[-0, 2], [3, 4]]);
  assert.equal(oldPhysical.terminated, true); assert.equal(f.bridge.snapshot().workers, 0);
  assert.equal(fresh.snapshot().workers, 1); assert.equal(fresh.snapshot().completed, 1);
  face.terminate(); fresh.dispose(); assert.equal(f.blobs.size, 0);
  assert.equal(f.root.Worker.prototype.postMessage, f.nativePost);
});

test('unrelated native workers and unsupported builds pass through; prior wrappers are restored before upgrade', () => {
  const f = harness(), face = new f.root.Worker('other');
  face.postMessage(request());
  face.postMessage({ type: 'unknown' }); assert.equal(face.raw.length, 2); assert.equal(f.workers.length, 1);
  const old = f.root.Worker.prototype.postMessage;
  f.bridge.version = 'previous';
  const fresh = installNativeArrowWorkerBridge(f.options);
  assert.notEqual(fresh, f.bridge); assert.notEqual(f.root.Worker.prototype.postMessage, old);
  face.postMessage({ type: 'unknown' }); assert.equal(face.raw.length, 3);
  fresh.dispose(); assert.equal(f.root.Worker.prototype.postMessage, f.nativePost);
  assert.equal(installNativeArrowWorkerBridge({ root: { ...f.root, document: { scripts: [] } } }), null);
});
