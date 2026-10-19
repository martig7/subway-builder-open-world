import test from 'node:test';
import assert from 'node:assert/strict';
import { createTransitCapacityLedger } from '../src/runtime/transit-capacity.js';

test('large shared native claims do not exhaust the cross-demand output reservation budget', () => {
  const routes = Array.from({ length: 54 }, (_, i) => ({ id: `R${i}`, capacityPerTrain: 100,
    cycleTimeSeconds: 100, serviceCount: 1, stNodeIds: Array.from({ length: 69 }, (_, n) => `${i}:${n}`) }));
  // The current Japan request has 504,675 distinct imported claims. Generate
  // just over the old limit without retaining a second large input array.
  function* reservations() {
    for (let i = 0; i < 500001; i++) yield [`R${i % 54}`, Math.floor(i / (54 * 68)) * 100, Math.floor(i / 54) % 68, 1];
  }
  const ledger = createTransitCapacityLedger({ networkProfiles: { Japan: { routes } }, reservations: reservations() });
  const offer = ledger.nextOffer([{ routeId: 'R0', capacitySegmentIndex: 0, serviceOffsetSeconds: 0, departureTime: 0, arrivalTime: 50 }]);
  assert.equal(offer.seats, 99);
  assert.doesNotThrow(() => ledger.commit(offer, 1), 'an existing valid departure still has seats; this allocation produces only one row');
  assert.deepEqual(ledger.reservations(), [['R0', 0, 0, 1]]);
});
