import test from 'node:test';
import assert from 'node:assert/strict';
import { createManagerProcessing, readManagerDemandResponse } from '../src/runtime/manager-processing.js';
import { calculationProgressView, CalculationProgress } from '../src/runtime/ui/calculation-progress.js';
import { UltraSpeedControl } from '../src/runtime/ui/ultra-speed-control.js';

const tick = () => new Promise(resolve => setTimeout(resolve, 0));
const frame = data => new TextEncoder().encode(JSON.stringify(data) + '\n');

function fixture(options = {}) {
  let controller, begun, replied;
  const started = new Promise(resolve => { begun = resolve; });
  const firstReply = new Promise(resolve => { replied = resolve; });
  const client = createManagerProcessing({ baseUrl: 'http://127.0.0.1:8799', fetchFn: async (url, options) => {
    const route = new URL(url).pathname;
    if (route.endsWith('/begin')) return Response.json({ id: 'a'.repeat(32) });
    if (route.endsWith('/reply')) replied();
    if (route.endsWith('/run')) return new Response(new ReadableStream({ start(c) {
      controller = c; options.signal.addEventListener('abort', () => c.error(options.signal.reason), { once: true }); begun();
    } }));
    return Response.json({});
  }, ...options });
  return { client, started, firstReply, send: data => controller.enqueue(frame(data)), close: () => controller.close() };
}

test('live stream exposes routing totals, fare counts and completion without retaining result data', async () => {
  const f = fixture(), notifications = [];
  const unsubscribe = f.client.subscribe(() => notifications.push(f.client.progress()));
  const task = f.client.evaluateCross({ crossDemand: { pops: [] }, journeyFare: () => ({ total: 2 }) });
  await f.started;
  f.send({ type: 'progress', phase: 'routing', completed: 3, total: 10 }); await tick();
  assert.equal(f.client.progress().jobs[0].phase, 'routing');
  assert.equal(f.client.progress().jobs[0].total, 10);
  f.send({ type: 'fare-stations', stations: [] });
  f.send({ type: 'fare-requests', sequence: 0, total: 5, requests: [{ key: 'one', stationRoutes: [] }, { key: 'two', stationRoutes: [] }] });
  await f.firstReply;
  const snapshot = f.client.progress();
  assert.equal(snapshot.jobs[0].phase, 'fares'); assert.equal(snapshot.jobs[0].completed, 2); assert.equal(snapshot.jobs[0].total, 5);
  snapshot.jobs[0].completed = 999; assert.equal(f.client.progress().jobs[0].completed, 2);
  f.send({ type: 'value', path: [], value: { secretHeavyResult: ['path', 'population'] } });
  f.send({ type: 'complete', version: 'manager-processing-helper-v1' }); f.close();
  await task;
  assert.equal(f.client.progress().jobs.length, 0); assert.equal(f.client.progress().last.status, 'completed');
  assert.equal(JSON.stringify(f.client.progress()).includes('secretHeavyResult'), false);
  assert.ok(notifications.length); unsubscribe(); f.client.dispose();
});

test('fare bursts update counters immediately but coalesce settings notifications', async () => {
  let time = 0, scheduled, notifications = 0;
  const f = fixture({ now: () => time, setTimer: callback => { scheduled = callback; return 1; }, clearTimer: () => { scheduled = null; } });
  f.client.subscribe(() => { notifications++; });
  const task = f.client.evaluateCross({ crossDemand: { pops: [] }, journeyFare: () => ({ total: 2 }) });
  await f.started;
  f.send({ type: 'fare-stations', stations: [] });
  f.send({ type: 'fare-requests', sequence: 0, total: 64, requests: Array.from({ length: 64 }, (_, key) => ({ key: String(key), stationRoutes: [] })) });
  // The frame budget may yield between quotes. The first reply is sent
  // only after all 64 quotes, while the simulated notification clock is frozen.
  await f.firstReply;
  assert.equal(f.client.progress().jobs[0].completed, 64);
  assert.equal(notifications, 1);
  assert.equal(typeof scheduled, 'function');
  time = 250; scheduled();
  assert.equal(notifications, 2);
  f.send({ type: 'value', path: [], value: {} });
  f.send({ type: 'complete', version: 'manager-processing-helper-v1' }); f.close();
  await task; f.client.dispose();
});

test('failed and cancelled jobs retire their live progress and disposal clears subscribers and delayed notifications', async () => {
  const f = fixture(); let notifications = 0;
  f.client.subscribe(() => { notifications++; });
  const task = f.client.evaluateCross({ crossDemand: { pops: [] } });
  await f.started; f.send({ type: 'error', message: 'Routing worker failed' });
  await assert.rejects(task, /Routing worker failed/);
  assert.equal(f.client.progress().jobs.length, 0); assert.equal(f.client.progress().last.status, 'failed');
  assert.equal(f.client.progress().last.error, 'Routing worker failed'); f.client.dispose();
  const g = fixture(); g.client.subscribe(() => { notifications++; });
  const cancelled = g.client.evaluateCross({ crossDemand: { pops: [] } }); await g.started;
  const rejected = assert.rejects(cancelled); g.client.dispose(); await rejected;
  assert.deepEqual(g.client.progress().jobs, []); assert.equal(g.client.progress().last, null);
  const count = notifications; await new Promise(resolve => setTimeout(resolve, 270)); assert.equal(notifications, count);
});

test('legacy fare streams show counts without inventing a total, and malformed totals fail', async () => {
  const updates = [], body = [
    { type: 'fare-stations', stations: [] }, { type: 'fare-requests', sequence: 0, requests: [{ key: 'one', stationRoutes: [] }] },
    { type: 'value', path: [], value: {} }, { type: 'complete', version: 'manager-processing-helper-v1' },
  ];
  await readManagerDemandResponse(new Response(body.map(v => JSON.stringify(v)).join('\n') + '\n'), {
    quoteFares: () => ({ total: 2 }), onProgress: (...args) => updates.push(args),
  });
  assert.ok(updates.some(([phase, n, details]) => phase === 'fares' && n === 1 && details.total === undefined));
  await assert.rejects(readManagerDemandResponse(new Response(JSON.stringify({ type: 'progress', phase: 'routing', completed: 10, total: 9 }) + '\n')), /Invalid manager progress total/);
});

const job = { id: 1, kind: 'cross-mode-share', phase: 'fares', completed: 640, total: 1000, startedAt: 1000, updatedAt: 64000 };
const React = { createElement: (type, props, ...children) => ({ type, props, children }),
  useState: initial => [typeof initial === 'function' ? initial() : initial, () => {}], useEffect: () => {} };
const text = node => Array.isArray(node) ? node.map(text).join(' ') : node && typeof node === 'object' ? text(node.children) : String(node ?? '');
function nodes(node) { return !node || typeof node !== 'object' ? [] : Array.isArray(node) ? node.flatMap(nodes) : [node, ...nodes(node.children)]; }

test('settings show the real stage denominator and keep forecast availability separate from completed journeys', () => {
  const progress = { jobs: [job], forecastOnly: true };
  const view = calculationProgressView(progress, 66000);
  assert.equal(view.jobs[0].stage, 'Calculating fares'); assert.equal(view.jobs[0].count, '640 / 1,000 fares');
  assert.equal(view.jobs[0].elapsed, '1 min 5 s'); assert.equal(view.jobs[0].activityAge, '2 s');
  const tree = CalculationProgress({ React, progress });
  assert.match(text(tree), /Detailed routes will appear when journey preparation finishes/);
  const bar = nodes(tree).find(n => n.type === 'progress'); assert.equal(bar.props.max, 1000); assert.equal(bar.props.value, 640);
  const unknown = CalculationProgress({ React, progress: { jobs: [{ ...job, total: null }] } });
  assert.equal(nodes(unknown).some(n => n.type === 'progress'), false); assert.match(text(unknown), /640 fares/);
  const ultra = UltraSpeedControl({ React, simulation: { snapshot: () => ({ calculationProgress: progress }) } });
  assert.equal(nodes(ultra).find(n => n.type === CalculationProgress).props.progress, progress);
});

test('current work wins over a stale prior error and unfinished publication does not claim completion', () => {
  assert.equal(calculationProgressView({ jobs: [job], error: 'old pass failed' }, 66000).status, 'running');
  assert.equal(calculationProgressView({ jobs: [], preparing: true, last: { status: 'completed' } }).title, 'Preparing journey results');
  assert.equal(calculationProgressView({ jobs: [], status: 'waiting-for-memory', preparing: true }).title, 'Waiting for memory');
  assert.equal(calculationProgressView({ jobs: [], error: 'Network unavailable' }).detail, 'Network unavailable');
  assert.equal(calculationProgressView({ jobs: [], last: { status: 'completed' } }).title, 'Calculation complete');
});
