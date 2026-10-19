import test from 'node:test';
import assert from 'node:assert/strict';
import * as routing from '../src/runtime/cross-tile-mode-choice.js';
import { createBoundedTransitSearch } from '../src/runtime/transit-search/index.js';
import { beginCapacityEvaluation, TRANSIT_CAPACITY_VERSION } from '../src/runtime/transit-capacity.js';
import { registerCrossDemandViewer } from '../src/runtime/ui/cross-demand-viewer.js';

test('hot reload discards reservations made with the previous forecast timing convention', () => {
  const key = Symbol.for('open-world.transit-capacity-budget'), previous = globalThis[key];
  const old = { version: 'scheduled-segment-capacity-v2-stop-occurrence-service', scope: 'same-save', epoch: 1,
    sources: new Map([['cross', { versions: {}, reservations: [['OC', 123, 0, 100]] }]]) };
  globalThis[key] = old;
  try {
    const transaction = beginCapacityEvaluation({ tileId: 'A', capacityScope: 'same-save', networkProfiles: {} });
    assert.notEqual(globalThis[key], old); assert.equal(globalThis[key].version, TRANSIT_CAPACITY_VERSION);
    assert.deepEqual(transaction.input.capacityBudget.reservations, []);
  } finally { if (previous) globalThis[key] = previous; else delete globalThis[key]; }
});

function fixture() {
  const route = { id: 'OC', stNodeIds: ['a-node', 'b-node', 'a-node'],
    stComboTimings: [{ stNodeIndex: 0, arrivalTime: 0, departureTime: 0 },
      { stNodeIndex: 1, arrivalTime: 480, departureTime: 520 },
      { stNodeIndex: 2, arrivalTime: 35000, departureTime: 36000 }],
    serviceCount: 120, configuredServiceCount: 120, capacityPerTrain: 848,
    departureAnchorsByNode: { 'a-node': [1000], 'b-node': [1480] },
    timetableSchedule: { mode: 'timetable', periods: [{ startHour: 0, endHour: 24, headwaySeconds: 300 }] } };
  const stations = [{ id: 'a', name: 'Origin', coords: [139, 35], stNodeIds: ['a-node'], nearbyStations: [] },
    { id: 'b', name: 'Destination', coords: [139.08, 35], stNodeIds: ['b-node'], nearbyStations: [] }];
  const profile = r => ({ stations, routes: [r], activeRouteIds: ['OC'], pathfindingRules: {} });
  return { worldId: 'forecast-choice', recordModeChoiceCalculations: true, requestedDepartureSeconds: 481639440,
    networkProfiles: { A: profile(route), B: profile({ ...route, capacityPerTrain: null }) },
    crossDemand: { schemaVersion: 1, points: [['h', 139, 35, 'A'], ['w', 139.08, 35, 'B']], gateways: ['direct'],
      popFields: ['id', 'mass', 'homePoint', 'workPoint', 'gateway', 'homeDepartureTime', 'workDepartureTime', 'drivingSeconds', 'drivingDistance'],
      pops: [['commute', 200, 0, 1, 0, '07:30', '17:30', 862, 9130]] }, fare: 2.95 };
}

test('incomplete duplicate profiles cannot reintroduce live train phases into daily forecasts', () => {
  const input = fixture(), before = structuredClone(input);
  const single = routing.calculateCrossTileModeShares({ ...input, networkProfiles: { A: input.networkProfiles.A } });
  const kernel = createBoundedTransitSearch();
  try {
    for (const routingCache of [routing.createCrossTileRoutingCache(), routing.createCrossTileRoutingCache({ searchKernel: kernel })]) {
      const actual = routing.calculateCrossTileModeShares({ ...input, routingCache });
      assert.deepEqual(actual.popModeChoices, single.popModeChoices);
      assert.equal(actual.popModeChoices.commute.transit, 200);
      assert.equal(actual.capacityStats.queuedPeople, 0);
      assert.deepEqual(actual.transitJourneys, single.transitJourneys);
    }
    const quoted = routing.finishCrossTileModeShares(routing.prepareCrossTileModeShares(input));
    assert.deepEqual(quoted.popModeChoices, single.popModeChoices);
    assert.deepEqual(quoted.transitJourneys, single.transitJourneys);
    assert.ok(kernel.stats.searches > 0); assert.equal(kernel.stats.fallbacks, 0);
    assert.deepEqual(input, before, 'normalization must not mutate live profiles');
  } finally { kernel.dispose(); }
});

test('recorded panel inputs survive transport and ignore later live phases and fare changes', () => {
  const input = fixture();
  const result = routing.finishCrossTileModeShares(routing.prepareCrossTileModeShares(input));
  const recorded = JSON.parse(JSON.stringify(result.modeChoiceCalculations));
  const inspect = () => routing.inspectRecordedCrossTileModeChoice({ ...input, popIndex: 0,
    calculations: recorded, modes: result.popModeChoices.commute });
  const panel = inspect();
  assert.equal(panel.calculationVersion, 'cross-mode-choice-calculation-v1');
  assert.deepEqual(panel.modes, result.popModeChoices.commute);
  assert.equal(panel.transit.moneyCost, 2.95);
  assert.equal(panel.requestedDepartureSeconds, 27000);
  assert.equal(panel.transit.clockSeconds, [...result.transitJourneys.values()].flat()[0].totalClockSeconds);
  input.requestedDepartureSeconds += 10000000; input.fare = 999;
  for (const p of Object.values(input.networkProfiles)) for (const r of p.routes) r.departureAnchorsByNode = { 'a-node': [17000] };
  assert.deepEqual(inspect(), panel);
  assert.ok(!JSON.stringify(recorded).includes('capacitySegments'), 'receipts exclude routing graphs and reservation tables');
  assert.ok(!JSON.stringify(recorded).includes('stComboTimings'));
});

test('recorded calculation distinguishes scheduled costs, seat queues and final assigned travel times', () => {
  const input = fixture();
  for (const p of Object.values(input.networkProfiles)) p.routes[0].capacityPerTrain = 100;
  const result = routing.calculateCrossTileModeShares(input);
  const panel = routing.inspectRecordedCrossTileModeChoice({ ...input, popIndex: 0,
    calculations: result.modeChoiceCalculations, modes: result.popModeChoices.commute });
  const journeys = [...result.transitJourneys.values()].flat();
  const weighted = field => journeys.reduce((sum, j) => sum + j[field] * j.transitMass, 0) / panel.modes.transit;
  assert.equal(panel.allocation.baselineTransit, 200);
  assert.equal(panel.allocation.servedTransit, panel.modes.transit);
  assert.ok(panel.allocation.queueSeconds > 0);
  assert.equal(panel.allocation.servedClockSeconds, weighted('totalClockSeconds'));
  assert.ok(panel.allocation.servedPerceivedSeconds > panel.transit.perceivedSeconds);
  assert.equal(panel.assignedTransitPaths.reduce((sum, path) => sum + path.mass, 0), panel.modes.transit);
  assert.equal(panel.assignedTransitPaths[0].path.totalClockSeconds, panel.allocation.servedClockSeconds);
});

test('an initially cheaper transit journey explains rejection after occupied departures', () => {
  const input = fixture();
  input.networkProfiles.A.routes[0].capacityPerTrain = 100;
  input.capacityBudget = { reservations: Array.from({ length: 21 }, (_, i) => ['OC', 27300 + i * 300, 0, 100]) };
  const result = routing.finishCrossTileModeShares(routing.prepareCrossTileModeShares(input));
  const panel = routing.inspectRecordedCrossTileModeChoice({ ...input, popIndex: 0,
    calculations: result.modeChoiceCalculations, modes: result.popModeChoices.commute });
  assert.equal(panel.allocation.baselineTransit, 200);
  assert.equal(panel.modes.transit, 0);
  assert.equal(panel.allocation.unservedTransit, 200);
  assert.equal(panel.allocation.rejectionReason, 'queued-transit-cost');
  assert.equal(panel.allocation.rejectedQueueSeconds, 6300);
  assert.equal(panel.assignedTransitPaths.length, 0);
  assert.ok(panel.representativePerson.generalizedCost.transit < panel.representativePerson.generalizedCost.driving);
});

test('the actual panel renders published costs and seat rejection instead of a fresh route', async () => {
  const input = fixture();
  input.networkProfiles.A.routes[0].capacityPerTrain = 100;
  input.capacityBudget = { reservations: Array.from({ length: 21 }, (_, i) => ['OC', 27300 + i * 300, 0, 100]) };
  const result = routing.calculateCrossTileModeShares(input);
  let panel, hook = 0, available = true;
  const api = { ui: { addToolbarPanel: value => { panel = value; } }, utils: { React: {
    createElement: (tag, props, ...children) => ({ tag, props, children: children.flat() }),
    useState: value => [hook++ === 3 ? true : value, () => {}], useRef: () => ({ current: null }), useEffect() {},
  } } };
  const controller = registerCrossDemandViewer({ api,
    runtime: { getActiveTileId: () => 'A', view: () => ({ crossPopModeChoices: result.popModeChoices }),
      inspectCrossTileModeChoice: () => available ? routing.inspectRecordedCrossTileModeChoice({ ...input, popIndex: 0,
        calculations: result.modeChoiceCalculations, modes: result.popModeChoices.commute }) : null,
      inspectCrossTileTransitPath() { throw Error('The panel must not run a fresh route search'); } },
    tilePackages: { loadCrossDemand: async () => input.crossDemand }, tileCatalog: { tiles: [{ id: 'A' }, { id: 'B' }] } });
  try {
    await controller.open(); controller.selectPop(0);
    const text = node => typeof node === 'string' || typeof node === 'number' ? String(node) : node?.children?.map(text).join(' ') ?? '';
    let visible = text(panel.render());
    assert.match(visible, /Calculated forecast inputs/); assert.match(visible, /Seat allocation/);
    assert.match(visible, /Choose transit before queues 200/); assert.match(visible, /Assigned transit 0/);
    assert.match(visible, /next available seats add 1h 45m/);
    available = false; controller.detailCache = null; hook = 0;
    visible = text(panel.render());
    assert.match(visible, /Forecast calculation details are preparing/);
    assert.doesNotMatch(visible, /No complete transit path found/);
  } finally { controller.dispose(); }
});
