import test from 'node:test';
import assert from 'node:assert/strict';
import { routeLoadStatisticsSteps, routeLoadStatisticsView } from '../src/runtime/route-load-statistics.js';
import { UltraRouteStatistics } from '../src/runtime/ui/ultra-route-statistics.js';

const service = { id: 'r', stNodeIds: ['a', 'b', 'c'], capacityPerTrain: 100, serviceCount: 1,
  stComboTimings: [{ stNodeIndex: 0, departureTime: 0 }, { stNodeIndex: 1, departureTime: 900 }, { stNodeIndex: 2, departureTime: 1200 }],
  timetableSchedule: { mode: 'timetable', periods: [{ startHour: 0, endHour: 8, headwaySeconds: 600 },
    { startHour: 8, endHour: 24, headwaySeconds: 1200 }] } };
const route = { id: 'r', stCombos: [{ startStNodeId: 'a', endStNodeId: 'b' }, { startStNodeId: 'b', endStNodeId: 'c' }] };
function collect(profiles) {
  const steps = routeLoadStatisticsSteps(profiles, { T: { routes: [service] } });
  for (;;) { const next = steps.next(); if (next.done) return next.value; }
}

test('occupied through departures across a frequency change add capacity exactly once across sources', () => {
  // The 07:50 departure continues through B at 08:05 on the old phase.
  // The current phase also offers 08:15, 08:35 and 08:55 at B.
  const profiles = [
    { capacityReservations: [['r', 28200, 1, 40], ['r', 28800, 1, 100], ['r', 30000, 1, 100], ['r', 31200, 1, 100]] },
    { capacityReservations: [['r', 28200, 1, 60]] },
  ];
  const before = structuredClone(profiles), statistics = collect({ capacityReservations: profiles.flatMap(p => p.capacityReservations) });
  const section = routeLoadStatisticsView(statistics, route, { start: 8, end: 9 }).segments[1];
  assert.equal(section.passengers, 400);
  assert.equal(section.seatCapacity, 400);
  assert.equal(section.utilizationPercent, 100);
  assert.deepEqual(profiles, before);
});

test('Peak combines all sources before comparing the average in each time-of-day period', () => {
  const statistics = collect([
    { capacityReservations: [['r', 25200, 0, 60], ['r', 28800, 0, 30], ['r', 28200, 1, 40]] },
    { capacityReservations: [['r', 25200, 0, 40], ['r', 28800, 0, 70], ['r', 28200, 1, 60]] },
  ]);
  const disk = JSON.parse(JSON.stringify(statistics));
  const periods = [{ key: 'seven', start: 7, end: 8 }, { key: 'eight', start: 8, end: 9 }];
  const result = routeLoadStatisticsView(disk, route, { peak: true, periods });
  assert.deepEqual(result.segments.map(s => s.utilizationPercent), [100 / 300 * 100, 25]);
  assert.deepEqual(result.segments.map(s => s.peakPeriod), [periods[1], periods[1]]);
  assert.equal(JSON.stringify(disk).includes('capacityReservations'), false);
});

test('through passengers retain counted capacity during a closure, and repeated section visits each offer seats', () => {
  const closed = { ...service, timetableSchedule: { mode: 'timetable', periods: [
    { startHour: 0, endHour: 8, headwaySeconds: 600 }, { startHour: 8, endHour: 24, headwaySeconds: 0 }] } };
  const reduce = (routes, reservations) => {
    const steps = routeLoadStatisticsSteps({ capacityReservations: reservations }, { T: { routes } });
    for (;;) { const next = steps.next(); if (next.done) return next.value; }
  };
  const through = reduce([closed], [['r', 28200, 1, 100]]);
  const section = routeLoadStatisticsView(through, route, { start: 8, end: 9 }).segments[1];
  assert.equal(section.seatCapacity, 100); assert.equal(section.utilizationPercent, 100);
  const repeated = { ...service, stNodeIds: ['a', 'b', 'a', 'b'],
    stComboTimings: [0, 300, 600, 1200].map((departureTime, stNodeIndex) => ({ departureTime, stNodeIndex })) };
  const result = routeLoadStatisticsView(reduce([repeated], [['r', 25200, 0, 100], ['r', 25200, 2, 50]]), route, { start: 7, end: 8 });
  assert.equal(result.segments[0].passengers, 150); assert.equal(result.segments[0].seatCapacity, 1200);
});

test('Peak UI exposes the option and puts each peak period in parentheses beside its station pair', () => {
  const statistics = collect({ capacityReservations: [['r', 25200, 0, 100], ['r', 28200, 1, 100]] });
  const changes = [], React = { createElement: (type, props, ...children) => ({ type, props, children }) };
  const bindings = { useRoutes: () => [route], useStations: () => ['a', 'b', 'c'].map(id => ({ id, name: id.toUpperCase(), stNodeIds: [id] })),
    usePanelNavState: () => ({ navState: { utilizationPeriod: 'peak' }, groupId: 'route' }),
    useUi: () => ({ pushNavStateInGroup: (...args) => changes.push(args) }), getTimeOfDayRanges: () => [{ key: 'morning', start: 7, end: 10 }] };
  const node = UltraRouteStatistics({ React, bindings, getStatistics: () => statistics, view: 'utilization', route });
  const text = JSON.stringify(node);
  const content = node => Array.isArray(node) ? node.map(content).join('') : node && typeof node === 'object' ? content(node.children) : node == null ? '' : String(node);
  assert.match(text, /"value":"peak"/);
  assert.match(content(node), /A → B \(07:00–10:00\)/);
  assert.match(content(node), /B → C \(07:00–10:00\)/);
  assert.match(text, /8.3%/);
  assert.match(text, /7.7%/);
  assert.match(content(node), /Peak average utilization/);
});
