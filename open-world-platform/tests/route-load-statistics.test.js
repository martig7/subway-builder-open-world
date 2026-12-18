import test from 'node:test';
import assert from 'node:assert/strict';
import { routeLoadStatisticsSteps, routeLoadStatisticsView, validRouteLoadStatistics } from '../src/runtime/route-load-statistics.js';
import { createTransitCapacityLedger } from '../src/runtime/transit-capacity.js';
import { compactRevenueProfile, createCompactDemandForecast } from '../src/runtime/compact-demand-forecast.js';
import { cachedSimulationPosting } from '../src/runtime/cached-simulation-posting.js';
import { attachUltraRoutePanel, routeStatisticDirections, UltraRouteStatistics } from '../src/runtime/ui/ultra-route-statistics.js';
import { nativeRoutePanelBindings } from '../src/runtime/adapters/subway-builder-game-adapter.js';
import { WorldTileRuntime } from '../src/runtime/world-tile-runtime.js';
import { checkpointSavedDemandForecast, bootstrapSavedDemandForecast } from '../src/runtime/saved-demand-forecast.js';

const service = { id: 'r', stNodeIds: ['a', 'b', 'c'], capacityPerTrain: 100, serviceCount: 1,
  stComboTimings: [{ stNodeIndex: 0, departureTime: 0 }, { stNodeIndex: 1, departureTime: 60 }, { stNodeIndex: 2, departureTime: 600 }],
  timetableSchedule: { mode: 'timetable', periods: [{ startHour: 0, endHour: 24, headwaySeconds: 600 }] } };
const route = { id: 'r', stCombos: [{ startStNodeId: 'a', endStNodeId: 'b' }, { startStNodeId: 'b', endStNodeId: 'c' }] };
function collect(reservations, routes = [service]) {
  const g = routeLoadStatisticsSteps({ capacityReservations: reservations }, { A: { routes } });
  let n; do { n = g.next(); } while (!n.done); return n.value;
}
const profile = () => ({ hourly: Array.from({ length: 24 }, () => ({ revenue: 100, revenueByRoute: { r: 100 },
  completedCommutes: [{ size: 30, origin: 'home', stationRoutes: [{ routeId: 'r', stationIds: [] }] }] })) });

test('seat reservations supply directed section load and utilization even when compact commutes have no endpoints', () => {
  const stats = collect([['r', 7 * 3600, 0, 30], ['r', 7 * 3600, 1, 20], ['r', 8 * 3600, 0, 50]]);
  const all = routeLoadStatisticsView(stats, route);
  assert.deepEqual(all.segments.map(s => s.passengers), [80, 20]);
  assert.equal(all.segments[0].seatCapacity, 14400);
  assert.equal(all.segments[0].utilizationPercent, 80 / 14400 * 100);
  assert.deepEqual(routeLoadStatisticsView(stats, route, { start: 7, end: 8 }).segments.map(s => s.passengers), [30, 20]);
  assert.equal(routeLoadStatisticsView(stats, route, { start: 8, end: 9 }).segments[0].seatCapacity, 600);
});

test('statistics use section departure hour, overnight phases, closures and changes in frequency', () => {
  const overnight = collect([['r', 86350, 1, 12]]);
  assert.equal(overnight.rows[0][3], 0);
  const scheduled = { ...service, timetableSchedule: { mode: 'timetable', periods: [
    { startHour: 0, endHour: 7, headwaySeconds: 0 }, { startHour: 7, endHour: 8, headwaySeconds: 600 },
    { startHour: 8, endHour: 24, headwaySeconds: 1200 }] } };
  const stats = collect([], [scheduled]);
  assert.equal(routeLoadStatisticsView(stats, route, { start: 0, end: 7 }).segments[0].seatCapacity, 0);
  assert.equal(routeLoadStatisticsView(stats, route, { start: 7, end: 9 }).segments[0].seatCapacity, 900);
  assert.equal(routeLoadStatisticsView(stats, route, { start: 7, end: 9 }).segments[1].seatCapacity, 900);
});

test('active, inactive and cross passenger claims sum once and offered seats remain one shared service', () => {
  const steps = routeLoadStatisticsSteps([10, 20, 30].map(n => ({ capacityReservations: [['r', 25200, 0, n]] })), { A: { routes: [service] } });
  let next; do { next = steps.next(); } while (!next.done); const loads = next.value;
  const result = routeLoadStatisticsView(loads, route, { start: 7, end: 8 });
  assert.equal(result.segments[0].passengers, 60);
  assert.equal(result.segments[0].seatCapacity, 600);
  assert.equal(result.segments[0].utilizationPercent, 10);
  assert.equal(loads.complete, true);
  assert.equal(routeLoadStatisticsView(loads, route, { peak: true }).segments[0].utilizationPercent, 60 / 1800 * 100);
});

test('the World forecast publishes all three sources without modifying its financial timeline', async () => {
  const a = { ...profile(), capacityReservations: [['r', 25200, 0, 10]] };
  const b = { ...profile(), capacityReservations: [['r', 25200, 0, 20]] };
  const world = { worldId: 'world', wallet: 12345, worldTime: 0, gatewayLedger: {}, gatewayCatalog: {}, farePolicy: {},
    tiles: { A: { networkProfile: { routes: [service] } }, B: { networkProfile: { routes: [service] } } },
    backgroundNativeFinance: { tileRevenueProfiles: { A: a, B: b } },
    crossModeShare: { capacityReservations: [['r', 25200, 0, 30]] } };
  const runtime = new WorldTileRuntime({ game: {}, tilePackages: {}, worldState: {}, tileIds: ['A', 'B'] });
  runtime.world = world;
  const before = structuredClone(world), snapshot = await runtime.compactForecastSnapshot();
  assert.deepEqual(world, before);
  const statistics = snapshot.routeLoads;
  assert.equal(statistics.complete, true);
  assert.equal(routeLoadStatisticsView(statistics, route).segments[0].passengers, 60);
  assert.equal(routeLoadStatisticsView(statistics, route).segments[0].seatCapacity, 14400);
});

test('collecting statistics never consumes seats, changes assignments, or changes accounting through disk compaction', async () => {
  const ledger = createTransitCapacityLedger({ networkProfiles: { A: { routes: [service] } } });
  const leg = [{ routeId: 'r', capacitySegmentIndex: 0, serviceOffsetSeconds: 0, departureTime: 25200, arrivalTime: 25260 }];
  ledger.commit(ledger.nextOffer(leg), 40);
  const before = structuredClone(ledger.reservations()), next = structuredClone(ledger.nextOffer(leg));
  const p = profile(); p.routeLoads = collect(before);
  assert.deepEqual(ledger.reservations(), before); assert.deepEqual(ledger.nextOffer(leg), next);
  const input = { expenses: {}, from: 25000, to: 87000, sessionId: 'same-save' };
  assert.deepEqual(cachedSimulationPosting({ ...input, profile: compactRevenueProfile(p) }), cachedSimulationPosting({ ...input, profile: p }));
  const disk = new Map(), state = { cityCode: 'A', gameSessionId: 'save', timeConfig: { elapsedSeconds: 0 } };
  const options = { cache: { read: async k => disk.get(k), write: async (k, v) => { disk.set(k, structuredClone(v)); return true; } },
    context: () => ({ worldId: 'world' }), getState: () => state, post: () => ({ applied: true }) };
  const forecast = createCompactDemandForecast(options);
  await forecast.replace({ tiles: { A: p }, cross: profile(), routeLoads: p.routeLoads });
  const restored = createCompactDemandForecast(options); assert.equal(await restored.restore(), true);
  assert.equal(routeLoadStatisticsView(restored.routeLoadStatistics(), route).segments[0].passengers, 40);
  state.gameSessionId = 'other'; assert.equal(restored.routeLoadStatistics(), null);
});

test('missing, malformed and unknown-capacity statistics do not become invented zero loads', () => {
  assert.equal(routeLoadStatisticsView(null, route), null);
  assert.equal(routeLoadStatisticsView(collect([], [{ ...service, capacityPerTrain: null }]), route), null);
  assert.equal(validRouteLoadStatistics({ ...collect([]), rows: [['r', 'a', 'b', 0, NaN]] }), false);
  assert.equal(compactRevenueProfile({ ...profile(), routeLoads: { broken: true } }).routeLoads, undefined);
  const missing = routeLoadStatisticsSteps({}, {}); assert.equal(missing.next().value, null);
  assert.equal(collect([['missing', 0, 0, 5]]).complete, false);
});

test('the active Native Save forecast bootstraps section totals without detailed journeys', async () => {
  const statistics = collect([['r', 25200, 0, 40]]), state = { gameSessionId: 'save', cityCode: 'A', financialHistory: {}, money: 123 };
  assert.equal(checkpointSavedDemandForecast(state, 'world', { ...profile(), routeLoads: statistics }), true);
  const saved = JSON.parse(JSON.stringify(state));
  const restored = await bootstrapSavedDemandForecast(saved, 'world');
  assert.equal(restored.source, 'native-save-forecast');
  assert.deepEqual(restored.profile.routeLoads, statistics);
  assert.equal(routeLoadStatisticsView(restored.profile.routeLoads, route).segments[0].passengers, 40);
  assert.equal(saved.money, 123);
  assert.equal(JSON.stringify(restored.profile).includes('capacityReservations'), false);
});

test('local route facade maps global section nodes and direction filters by occurrence', () => {
  const stats = collect([['r', 25200, 1, 20]]);
  assert.equal(routeLoadStatisticsView(stats, { ...route, stCombos: [route.stCombos[1]] }).segments[0].passengers, 20);
  const loop = { stCombos: [{ startStNodeId: 'a', endStNodeId: 'b' }, { startStNodeId: 'b', endStNodeId: 'c' },
    { startStNodeId: 'c', endStNodeId: 'b' }, { startStNodeId: 'b', endStNodeId: 'a' }] };
  const directions = routeStatisticDirections(loop, ['a', 'b', 'c'].map(id => ({ id, name: id, stNodeIds: [id] })));
  assert.deepEqual(directions.map(d => [d.id, d.indices]), [['c', [0, 1]], ['a', [2, 3]]]);
});

test('mod panel attachment replaces the previous generation and disposal restores both factories', async () => {
  const jsx = (type, props, key) => ({ type, props, key }), jsxs = (...args) => jsx(...args);
  const runtime = { jsx, jsxs }, owner = Symbol.for('open-world.ultra-route-panel');
  let retired = 0;
  runtime.jsx = Object.assign(() => {}, { [owner]: { version: 'ultra-route-panel-v4-visible-peak-times', dispose() { retired++; runtime.jsx = jsx; runtime.jsxs = jsxs; } } });
  const bindings = { jsxRuntime: runtime }, React = { createElement: jsx };
  const panel = attachUltraRoutePanel({ React, bindings, simulation: {}, getStatistics: () => null });
  assert.equal(retired, 1); assert.notEqual(runtime.jsx, jsx); assert.notEqual(runtime.jsxs, jsxs);
  function RouteLoadView() {} function RouteUtilizationView() {} function RouteReliabilityView() {} function Unrelated() {}
  for (const type of [RouteLoadView, RouteUtilizationView, RouteReliabilityView]) {
    assert.notEqual(runtime.jsx(type, {}).type, type); assert.equal(runtime.jsx(type, {}).type, runtime.jsxs(type, {}).type);
  }
  assert.deepEqual(runtime.jsx(Unrelated, { hello: true }, 'key'), jsx(Unrelated, { hello: true }, 'key'));
  const installed = runtime.jsx;
  const second = attachUltraRoutePanel({ React, bindings, simulation: {}, getStatistics: () => null });
  assert.notEqual(runtime.jsx, installed); panel.dispose(); assert.notEqual(runtime.jsx, jsx);
  second.dispose(); assert.equal(runtime.jsx, jsx); assert.equal(runtime.jsxs, jsxs);
  function useUi() {} function usePanelNavState() {} function useRoutes() {} function useStations() {} function getTimeOfDayRanges() {}
  const resolved = await nativeRoutePanelBindings({ scripts: [{ src: 'file:///game/index-newhash.js' }] }, async () => ({ x: runtime, y: useUi, z: usePanelNavState, a: useRoutes, b: useStations, c: getTimeOfDayRanges }));
  assert.equal(resolved.jsxRuntime, runtime); assert.equal(resolved.usePanelNavState, usePanelNavState);
});

test('1.8 route panel resolves hooks and JSX across the renderer and sibling preload', async () => {
  const root = 'file:///game/public/';
  const main = root + 'main-D_a6uesY.js', shared = root + 'manualTrainOps-HcqrpplN.js';
  const runtime = { jsx() {}, jsxs() {} };
  const hooks = { useUi() {}, useRoutes() {}, useStations() {}, usePanelNavState() {} };
  function getTimeOfDayRanges() {}
  const scripts = [{ src: main }], loaded = [];
  const load = async url => {
    loaded.push(url);
    return url === main ? hooks : { j: runtime, e5: getTimeOfDayRanges };
  };
  const links = [{ href: 'https://example.org/manualTrainOps-unrelated.js' }];
  const document = { scripts, querySelectorAll: () => links };
  assert.equal(await nativeRoutePanelBindings(document, load), null);
  links.push({ href: shared });
  const bindings = await nativeRoutePanelBindings(document, load);
  assert.deepEqual(loaded, [main, main, shared]);
  assert.deepEqual(bindings, { ...hooks, getTimeOfDayRanges, jsxRuntime: runtime });
});

test('Ultra reliability stays unavailable without manufacturing or replacing native samples', () => {
  const original = { byRoute: { r: { samples: [123] } } }, before = structuredClone(original);
  const React = { createElement: (type, props, ...children) => ({ type, props, children }) };
  const bindings = { useRoutes: () => [route], useStations: () => [], usePanelNavState: () => ({}), useUi: () => ({}) };
  const node = UltraRouteStatistics({ React, bindings, getStatistics: () => { throw Error('Reliability must not consume load statistics'); }, view: 'reliability', route });
  assert.match(JSON.stringify(node), /Unavailable in Ultra/); assert.deepEqual(original, before);
});
