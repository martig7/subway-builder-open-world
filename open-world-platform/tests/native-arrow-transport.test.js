import test from 'node:test';
import assert from 'node:assert/strict';
import { createOpenWorldArrowTransport } from '../src/runtime/native-arrow-transport.js';

function fixture() {
  const feature = (id, coordinates) => ({ type: 'Feature', properties: { trackId: id, color: '#abc', custom: 'keep' }, geometry: { type: 'LineString', coordinates } });
  return { type: 'compute-arrows', payload: {
    tracks: [{ id: 't', type: 'track', coords: [[1, 2], [3, 4]], ignored: { expensive: [1, 2] } }],
    trackGroups: [{ id: 'g', type: 'station', trackIds: ['t'], trackLanesType: 'single', ignored: 'unused' }],
    routes: [{ id: 'r', stCombos: [{ path: [{ trackId: 't', reversed: true, unused: [1, 2] }] }], trainSchedule: new Array(1000).fill('unused') }],
    tracksGeojson: { type: 'FeatureCollection', features: [feature('t', [[1, 2], [3, 4]])] },
    routesGeojson: { type: 'FeatureCollection', features: [feature('r', [[1, 2], [3, 4]])] },
  } };
}
test('arrow transport reuses unchanged records, detects in-place edits and preserves order/deletion', () => {
  const sender = createOpenWorldArrowTransport(), worker = createOpenWorldArrowTransport(), identity = {};
  const request = fixture(), first = sender.request(request, identity);
  const restored = worker.restoreRequest(structuredClone(first));
  assert.deepEqual(restored.payload.tracks[0].coords, request.payload.tracks[0].coords);
  assert.equal(restored.payload.routes[0].trainSchedule, undefined);
  assert.equal(restored.payload.routes[0].stCombos[0].path[0].unused, undefined);
  assert.deepEqual(restored.payload.tracksGeojson, request.payload.tracksGeojson);
  const same = sender.request(request, identity);
  assert.ok(Object.values(same.fields).every(field => field.changes.length === 0));
  worker.restoreRequest(structuredClone(same));
  request.payload.tracks[0].coords[1][0] = 10;
  request.payload.tracksGeojson.features[0].properties.custom = 'changed';
  const changed = sender.request(request, identity);
  assert.equal(changed.fields.tracks.changes.length, 1);
  assert.equal(changed.fields.trackFeatures.changes.length, 1);
  assert.equal(changed.fields.routeFeatures.changes.length, 0);
  const next = worker.restoreRequest(structuredClone(changed));
  assert.deepEqual(next.payload.tracks[0].coords, [[1, 2], [10, 4]]);
  assert.deepEqual(next.payload.tracksGeojson, request.payload.tracksGeojson);
  request.payload.tracks.length = 0;
  const deleted = worker.restoreRequest(structuredClone(sender.request(request, identity)));
  assert.deepEqual(deleted.payload.tracks, []);
  assert.equal(sender.diagnostic.reusedRecords > 0, true);
  sender.reset(identity);
  const retry = sender.request(request, identity);
  assert.equal(retry.reset, true);
  assert.equal(worker.restoreRequest(structuredClone(retry)).payload.tracks.length, 0);
});
test('oversized arrow caches reset the worker instead of retaining an unbounded second snapshot', () => {
  const sender = createOpenWorldArrowTransport({ budgetBytes: 1 }), worker = createOpenWorldArrowTransport(), identity = {};
  for (let i = 0; i < 3; i++) {
    const request = sender.request(fixture(), identity);
    assert.equal(request.reset, true);
    assert.equal(sender.diagnostic.retainedBytes, 0);
    assert.equal(worker.restoreRequest(structuredClone(request)).payload.tracks.length, 1);
  }
  assert.throws(() => worker.restoreRequest({ ...sender.request(fixture(), identity), reset: false, revision: 100 }), /revision/);
});

test('arrow responses transfer exact numeric geometry and yield in order before native publication', async () => {
  let clock = 0, yielded = 0;
  const transport = createOpenWorldArrowTransport({ now: () => clock += 5,
    yieldTask: async () => { yielded++; await new Promise(resolve => setImmediate(resolve)); } });
  const original = { trackArrowsData: { filteredFeatures: [{ geometry: { coordinates:
    Array.from({ length: 2000 }, (_, index) => [index / 7, index === 0 ? -0 : index / 13, NaN]) }, properties: { id: 'preserved' } }],
  trackIdToTrackGroupType: new Map([['track', 'quad']]) }, routeArrowsData: null };
  const prepared = transport.response({ type: 'arrows-computed', payload: original });
  assert.equal(prepared.transfers.length, 2);
  const message = structuredClone(prepared.message, { transfer: prepared.transfers });
  assert.equal(prepared.transfers[0].byteLength, 0);
  const published = [];
  const first = transport.receive(message).then(value => { published.push('first'); return value; });
  const second = transport.receive({ type: 'arrows-computed', payload: { marker: 2 } }).then(value => { published.push('second'); return value; });
  assert.deepEqual(await first, original);
  assert.deepEqual(await second, { marker: 2 });
  assert.deepEqual(published, ['first', 'second']);
  assert.ok(yielded > 0);
  assert.equal(original.trackArrowsData.filteredFeatures[0].geometry.coordinates[0].length, 3);
});

test('native arrow request preparation yields between record batches before posting', async () => {
  let clock = 0, yields = 0;
  const sender = createOpenWorldArrowTransport({ now: () => clock += 5, yieldTask: async () => { yields++; } });
  const worker = createOpenWorldArrowTransport(), input = fixture();
  input.payload.tracks = Array.from({ length: 200 }, (_, index) => ({ id: String(index), type: 'track', coords: [[0, 0], [index, 1]] }));
  const message = await sender.requestAsync(input, {});
  assert.ok(yields > 1);
  assert.ok(sender.diagnostic.requestYields > 1);
  assert.deepEqual(worker.restoreRequest(structuredClone(message)).payload.tracks, input.payload.tracks);
});
