import test from 'node:test';
import assert from 'node:assert/strict';
import { routeLoadStatisticsSteps, routeLoadStatisticsView } from '../src/runtime/route-load-statistics.js';

const service = { id: 'r', stNodeIds: ['a', 'b', 'c'], capacityPerTrain: 100, serviceCount: 1,
  stComboTimings: [0, 60, 1200].map((departureTime, stNodeIndex) => ({ departureTime, stNodeIndex })),
  timetableSchedule: { mode: 'timetable', periods: [{ startHour: 0, endHour: 24, headwaySeconds: 600 }] } };
const route = { id: 'r', stCombos: [{ startStNodeId: 'a', endStNodeId: 'b' }, { startStNodeId: 'b', endStNodeId: 'c' }] };
const periods = [{ key: 'morning', start: 7, end: 10 }, { key: 'lateMorning', start: 10, end: 11 }, { key: 'evening', start: 19, end: 20 }];
function collect(reservations) {
  const steps = routeLoadStatisticsSteps({ capacityReservations: reservations }, { T: { routes: [service] } });
  for (;;) { const next = steps.next(); if (next.done) return next.value; }
}

test('Peak selects each section’s highest time-of-day average rather than a full individual departure', () => {
  const statistics = collect([
    ['r', 7 * 3600, 0, 100],
    ...Array.from({ length: 6 }, (_, i) => ['r', 10 * 3600 + i * 600, 0, 60]),
    ...Array.from({ length: 6 }, (_, i) => ['r', 8 * 3600 + i * 600, 1, 30]),
    ['r', 19 * 3600, 1, 50],
  ]);
  const peak = routeLoadStatisticsView(statistics, route, { peak: true, periods });
  assert.deepEqual(peak.segments.map(s => s.utilizationPercent), [60, 10]);
  assert.deepEqual(peak.segments.map(s => s.peakPeriod), [periods[1], periods[0]]);
  for (const s of peak.segments) {
    const ordinary = routeLoadStatisticsView(statistics, route, s.peakPeriod).segments[s.comboIdx];
    assert.equal(s.passengers, ordinary.passengers);
    assert.equal(s.seatCapacity, ordinary.seatCapacity);
  }
});

test('Peak period averages remain uncapped when recorded passenger loads exceed rated capacity', () => {
  const statistics = collect(Array.from({ length: 6 }, (_, i) => ['r', 10 * 3600 + i * 600, 0, 120]));
  const peak = routeLoadStatisticsView(statistics, route, { peak: true, periods });
  assert.equal(peak.segments[0].utilizationPercent, 120);
  assert.deepEqual(peak.segments[0].peakPeriod, periods[1]);
});

test('equal average utilizations choose the earliest native period and empty service has no invented peak', () => {
  const statistics = collect([
    ...Array.from({ length: 6 }, (_, i) => ['r', 10 * 3600 + i * 600, 0, 60]),
    ...Array.from({ length: 6 }, (_, i) => ['r', 19 * 3600 + i * 600, 0, 60]),
  ]);
  const before = structuredClone(statistics);
  const peak = routeLoadStatisticsView(statistics, route, { peak: true, periods: [...periods].reverse() });
  assert.deepEqual(peak.segments[0].peakPeriod, periods[1]);
  assert.equal(peak.segments[1].peakPeriod, null);
  assert.equal(peak.segments[1].utilizationPercent, 0);
  assert.deepEqual(statistics, before);
});

test('default Peak uses the native named periods, including the separate midday and afternoon ranges', () => {
  const statistics = collect([
    ...Array.from({ length: 6 }, (_, i) => ['r', 15 * 3600 + i * 600, 0, 90]),
    ...Array.from({ length: 6 }, (_, i) => ['r', 23 * 3600 + i * 600, 1, 80]),
  ]);
  const peak = routeLoadStatisticsView(statistics, route, { peak: true });
  assert.deepEqual(peak.segments.map(s => s.peakPeriod), [
    { key: 'EarlyEveningRush', start: 15, end: 16 }, { key: 'Night', start: 23, end: 24 },
  ]);
  assert.deepEqual(peak.segments.map(s => s.averageLoad), [90, 80]);
});
