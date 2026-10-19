import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateCrossTileModeShares, createNetworkProfile, createCrossTileRoutingCache,
  inspectCrossTileTransitPath, prepareCrossTileModeShares, finishCrossTileModeShares,
} from '../src/runtime/cross-tile-mode-choice.js';
import { createBoundedTransitSearch } from '../src/runtime/transit-search/index.js';
import { nextServiceDeparture } from '../src/runtime/scheduled-transit-service.js';

function inputFor(stops, timings, { departure = 0, timetableSchedule = null, crossTile = false } = {}) {
  const ids = [...new Set(stops)];
  const stations = ids.map((id, i) => ({ id, coords: [i * 0.05, 0], buildType: 'constructed', stNodeIds: [id], nearbyStations: [] }));
  const network = createNetworkProfile({ tileId: 'A', stations,
    routes: [{ id: 'line', stNodes: stops.map(id => ({ id })), stComboTimings: timings.map(([arrivalTime, departureTime], stNodeIndex) => ({ stNodeIndex, arrivalTime, departureTime })),
      idealTrainCount: 1, trainType: 'test', carsPerTrain: 1, timetableSchedule }],
    trainTypes: { test: { stats: { capacityPerCar: 1000 } } },
    pathfindingRules: { MAX_WALK_TO_FROM_STATION: 1, ARRIVAL_GAP: 0,
      PERCEIVED_TIME: { WAIT_MULTIPLIER: 2, DEPARTURE_SHIFT_MULTIPLIER: 1 } } });
  return { worldId: 'routing-accuracy', networkProfiles: { A: network }, gatewayCatalog: {}, includeJourneyDetails: true,
    crossDemand: { schemaVersion: 1, points: [['home', ...stations[0].coords, 'A'], ['work', ...stations.at(-1).coords, crossTile ? 'B' : 'A']],
      gateways: ['local'], popFields: ['id', 'mass', 'home', 'work', 'gateway', 'drivingSeconds', 'drivingDistance', 'homeDepartureTime'],
      pops: [['p', 10, 0, 1, 0, 10000, 50000, departure]] } };
}

function variants(input) {
  const wasm = createBoundedTransitSearch();
  const results = [
    calculateCrossTileModeShares({ ...input, routingCache: createCrossTileRoutingCache({ enabled: false }) }),
    calculateCrossTileModeShares({ ...input, routingCache: createCrossTileRoutingCache() }),
    calculateCrossTileModeShares({ ...input, routingCache: createCrossTileRoutingCache({ searchKernel: wasm }) }),
  ];
  assert.ok(wasm.stats.searches > 0, 'the regression must exercise the actual Wasm kernel');
  assert.equal(wasm.stats.fallbacks, 0);
  const prepared = prepareCrossTileModeShares(input);
  results.push(finishCrossTileModeShares(prepared));
  wasm.dispose();
  return results;
}

for (const crossTile of [false, true]) test(`repeated stops retain onboard occurrence through a reversal (${crossTile ? 'cross tile' : 'in tile'})`, () => {
  const input = inputFor(['a', 'b', 'c', 'b', 'd'], [[0, 0], [100, 110], [200, 210], [300, 310], [400, 1000]], { crossTile });
  const path = inspectCrossTileTransitPath({ ...input, popIndex: 0 });
  assert.equal(path.totalClockSeconds, 400, 'boarding at the first B cannot jump to the later B departure as an onboard continuation');
  assert.deepEqual(path.continuousLeg.stationRoutes[0].stationIds, ['a', 'b', 'c', 'b', 'd']);
  for (const r of variants(input)) {
    assert.equal(r.popModeChoices.p.transit, 10);
    assert.equal(r.capacityStats.queuedPeople, 0, 'empty trains must not repair an impossible route by queueing');
    const journey = [...r.transitJourneys.values()].flat()[0];
    assert.equal(journey.totalClockSeconds, 400);
    assert.equal(journey.stationRoutes[0].routeId, 'line');
    assert.equal(journey.stationRoutes[0].stationIds[0], 'a');
    assert.equal(journey.stationRoutes[0].stationIds.at(-1), 'd');
    const segments = r.journeyDetails?.p.segments;
    if (segments) assert.deepEqual([segments[0].fromStopId, ...segments.map(s => s.toStopId)], ['a', 'b', 'c', 'b', 'd']);
  }
});

test('consecutive occurrences at one physical station preserve the onboard timing', () => {
  const input = inputFor(['a', 'b', 'b', 'c'], [[0, 0], [100, 110], [170, 180], [300, 1000]]);
  for (const r of variants(input)) {
    const leg = r.journeyDetails?.p;
    const journey = [...r.transitJourneys.values()].flat()[0];
    assert.equal(journey.totalClockSeconds, 300);
    if (leg) assert.equal(leg.waitSeconds, 0);
    assert.equal(r.capacityStats.queuedPeople, 0);
  }
});

const boundarySchedule = { mode: 'timetable', periods: [
  { startHour: 0, endHour: 19, headwaySeconds: 100 }, { startHour: 19, endHour: 24, headwaySeconds: 140 },
] };

test('routing, Wasm, quoted workers and capacity board the same train across a frequency boundary', () => {
  const input = inputFor(['a', 'b'], [[0, 17], [117, 1000]], { departure: 68390, timetableSchedule: boundarySchedule });
  const route = input.networkProfiles.A.routes[0];
  assert.equal(nextServiceDeparture(route, 17, 68390), 68477);
  assert.equal(inspectCrossTileTransitPath({ ...input, popIndex: 0 }).totalClockSeconds, 187);
  for (const r of variants(input)) {
    assert.equal(r.popModeChoices.p.transit, 10);
    assert.equal(r.capacityStats.queuedPeople, 0);
    assert.equal([...r.transitJourneys.values()].flat()[0].totalClockSeconds, 187);
  }
});

test('a train already boarded continues across a frequency change without rephasing', () => {
  const input = inputFor(['a', 'b', 'c'], [[0, 0], [190, 200], [400, 1000]], { departure: 68290, timetableSchedule: boundarySchedule });
  for (const r of variants(input)) {
    assert.equal([...r.transitJourneys.values()].flat()[0].totalClockSeconds, 410);
    assert.equal(r.capacityStats.queuedPeople, 0);
  }
});

test('a departure that crosses into a service closure is rejected by both routing and capacity', () => {
  const schedule = structuredClone(boundarySchedule); schedule.periods[1].headwaySeconds = 0;
  const input = inputFor(['a', 'b'], [[0, 17], [117, 1000]], { departure: 68390, timetableSchedule: schedule });
  assert.equal(nextServiceDeparture(input.networkProfiles.A.routes[0], 17, 68390), null);
  assert.equal(inspectCrossTileTransitPath({ ...input, popIndex: 0 }).available, false);
  for (const r of variants(input)) assert.equal(r.popModeChoices.p.transit, 0);
});
