import test from 'node:test';
import assert from 'node:assert/strict';
import { createNetworkProfile, calculateCrossTileModeShares, prepareCrossTileModeShares, finishCrossTileModeShares, createCrossTileRoutingCache } from '../src/runtime/cross-tile-mode-choice.js';
import { createBoundedTransitSearch } from '../src/runtime/transit-search/index.js';

function fixture() {
  const stations = ['a', 'b', 'c', 'd'].map((id, i) => ({ id, buildType: 'constructed', coords: [i * 0.02, 0], stNodeIds: [id] }));
  const makeRoute = (id, from, to, seconds = 100) => ({ id, idealTrainCount: 1, carsPerTrain: 1, trainType: 'test',
    stNodes: [{ id: from }, { id: to }, { id: from }],
    stComboTimings: [{ stNodeIndex: 0, arrivalTime: 0, departureTime: 20 },
      { stNodeIndex: 1, arrivalTime: seconds, departureTime: seconds + 20 },
      { stNodeIndex: 2, arrivalTime: seconds * 2 + 20, departureTime: seconds * 2 + 40 }] });
  const network = createNetworkProfile({ tileId: 'T', stations,
    routes: [makeRoute('first', 'a', 'b'), makeRoute('second', 'b', 'c'), makeRoute('full-third', 'c', 'd'), makeRoute('slower-free', 'c', 'd', 180)],
    trains: [], trainTypes: { test: { stats: { capacityPerCar: 1000 } } },
    pathfindingRules: { MAX_WALK_TO_FROM_STATION: 100 } });
  return { worldId: 'alternatives', networkProfiles: { T: network }, fare: 2, gatewayCatalog: {},
    crossDemand: { schemaVersion: 1, gateways: ['local'], points: [['home', 0, 0, 'T'], ['work', 0.06, 0, 'T']],
      popFields: ['id', 'mass', 'homeIndex', 'workIndex', 'gatewayIndex', 'drivingSeconds', 'drivingDistance', 'homeDepartureTime'],
      pops: [['commuters', 200, 0, 1, 0, 3600, 20000, 27000]] },
    capacityBudget: { reservations: Array.from({ length: 360 }, (_, i) => ['full-third', i * 240, 0, 1000]) } };
}

test('native/direct and fare-quoted worker routing find a slower free alternative to the full third leg', () => {
  const input = fixture();
  input.journeyFare = stationRoutes => ({ total: stationRoutes.some(r => r.routeId === 'slower-free') ? 3 : 2 });
  const direct = calculateCrossTileModeShares(input), prepared = prepareCrossTileModeShares(input);
  const quotes = new Map(prepared.fareRequests.map(q => [q.key, input.journeyFare(q.stationRoutes)]));
  const staged = finishCrossTileModeShares(prepared, quotes);
  assert.equal(direct.popModeChoices.commuters.transit, 200);
  assert.equal(staged.popModeChoices.commuters.transit, 200);
  for (const result of [direct, staged]) {
    const journeys = [...result.transitJourneys.values()].flat();
    assert.ok(journeys.some(j => j.stationRoutes.some(r => r.routeId === 'slower-free')));
    assert.ok(!journeys.some(j => j.stationRoutes.some(r => r.routeId === 'full-third')));
  }
  assert.deepEqual(staged.capacityReservations, direct.capacityReservations);
  const kernel = createBoundedTransitSearch();
  const accelerated = calculateCrossTileModeShares({ ...input, routingCache: createCrossTileRoutingCache({ searchKernel: kernel }) });
  assert.deepEqual(accelerated.popModeChoices, direct.popModeChoices);
  assert.deepEqual(accelerated.capacityReservations, direct.capacityReservations);
  assert.equal(accelerated.routingStats.wasmFallbacks, 0);
  kernel.dispose();
});
