// Native service periods, shared by routing and the seat ledger.
export const NATIVE_SERVICE_PERIODS = Object.freeze([
  [0, 3, 'veryLowDemand'], [3, 6, 'lowDemand'], [6, 7, 'mediumDemand'],
  [7, 10, 'highDemand'], [10, 16, 'mediumDemand'], [16, 19, 'highDemand'],
  [19, 20, 'mediumDemand'], [20, 23, 'lowDemand'], [23, 24, 'veryLowDemand'],
]);
export function trainCountTimetable(schedule, idealCount, cycle) {
  if (!schedule || !(cycle > 0)) return null;
  return { mode: 'timetable', periods: NATIVE_SERVICE_PERIODS.map(([startHour, endHour, key]) => {
    const count = Math.max(0, Number.isFinite(schedule[key]) ? schedule[key] : idealCount);
    return { startHour, endHour, headwaySeconds: count > 0 ? cycle / count : 0 };
  }) };
}
export function serviceHeadway(route, time) {
  const cycle = route.cycleTimeSeconds ?? route.stComboTimings?.at(-1)?.departureTime;
  if (route.timetableSchedule?.mode === 'timetable') {
    const hour = ((time % 86400) + 86400) % 86400 / 3600;
    const p = route.timetableSchedule.periods?.find(p => p.startHour <= p.endHour
      ? hour >= p.startHour && hour < p.endHour : hour >= p.startHour || hour < p.endHour);
    return Math.max(0, p?.headwaySeconds ?? 0);
  }
  return cycle > 0 && route.serviceCount > 0 ? cycle / route.serviceCount : 0;
}
function nextServiceBoundary(route, ready) {
  if (route.timetableSchedule?.mode !== 'timetable') return Infinity;
  const day = Math.floor(ready / 86400) * 86400;
  let next = Infinity;
  for (const period of route.timetableSchedule.periods ?? []) for (let end = 0; end < 2; end++) {
    const hour = end ? period.endHour : period.startHour;
    if (!Number.isFinite(hour)) continue;
    let boundary = day + ((hour % 24 + 24) % 24) * 3600;
    if (boundary <= ready + 1e-7) boundary += 86400;
    next = Math.min(next, boundary);
  }
  return next;
}

// Headways apply at the actual boarding time. Check each intervening service
// boundary so a new frequency cannot skip its first usable departure. A closure
// ends this boarding opportunity; onboard continuations never call this helper.
// The Wasm kernel ports this same calculation and is checked against it.
export function nextServiceDeparture(route, offset, ready, departureNodeId = null) {
  const cycle = route.cycleTimeSeconds ?? route.stComboTimings?.at(-1)?.departureTime;
  const phases = route.departureAnchorsByNode?.[departureNodeId];
  const checks = (route.timetableSchedule?.periods?.length ?? 0) * 2 + 2;
  for (let i = 0; i < checks; i++) {
    const headway = serviceHeadway(route, ready);
    if (!(headway > 0)) return null;
    const departure = phases?.length && cycle > 0
      ? phases.reduce((next, phase) => Math.min(next, phase + Math.max(0, Math.ceil((ready - phase - 1e-7) / cycle)) * cycle), Infinity)
      : offset + Math.ceil((ready - offset - 1e-7) / headway) * headway;
    const boundary = nextServiceBoundary(route, ready);
    if (departure < boundary) return Math.max(ready, departure);
    ready = boundary;
  }
  return null;
}
