import { serviceHeadway } from './scheduled-transit-service.js';

export const ROUTE_LOAD_STATISTICS_VERSION = 'ultra-route-load-statistics-v2-departure-peaks';
const daySecond = t => ((t % 86400) + 86400) % 86400;
const sectionKey = (route, from, to) => JSON.stringify([route, from, to]);

export function validRouteLoadStatistics(value) {
  return value?.version === ROUTE_LOAD_STATISTICS_VERSION && Array.isArray(value.rows) && Array.isArray(value.services)
    && value.rows.every(row => Array.isArray(row) && row.length === 8 && row.slice(0, 3).every(id => typeof id === 'string')
      && Number.isInteger(row[3]) && row[3] >= 0 && row[3] < 24
      && row.slice(4, 7).every(n => Number.isFinite(n) && n >= 0)
      && Number.isFinite(row[7]) && row[7] >= 0 && row[7] < 86400)
    && value.services.every(r => typeof r?.id === 'string' && Array.isArray(r.stNodeIds) && Array.isArray(r.stComboTimings));
}

/** Combine seat claims BEFORE reducing peaks. Only hourly aggregates survive:
 * [routeId, fromNode, toNode, hour, people, extraSeats, peakPeople, peakSecond].
 * The temporary departure table is released with this frame-budgeted iterator. */
export function* routeLoadStatisticsSteps(profile, networkProfiles = {}) {
  const profiles = Array.isArray(profile) ? profile : [profile];
  if (!profiles.some(p => Array.isArray(p?.capacityReservations))) return null;
  const routes = new Map();
  for (const p of Object.values(networkProfiles)) for (const r of p?.routes ?? []) {
    if (!routes.has(r.id) || r.stNodeIds.length > routes.get(r.id).stNodeIds.length) routes.set(r.id, r);
  }
  const offsets = new Map([...routes].map(([id, r]) => [id, new Map(r.stComboTimings?.map(t => [t.stNodeIndex, t.departureTime]))]));
  const departures = new Map(), groups = new Map();
  let unmapped = 0;
  for (const source of profiles) {
    if (!Array.isArray(source?.capacityReservations)) { unmapped++; continue; }
    for (const [id, origin, index, people] of source.capacityReservations) {
      const route = routes.get(id), from = route?.stNodeIds[index], to = route?.stNodeIds[index + 1];
      const offset = offsets.get(id)?.get(index);
      if (from != null && to != null && Number.isFinite(origin) && Number.isFinite(offset) && Number.isFinite(people) && people > 0) {
        const dailyOrigin = Math.round(daySecond(origin) * 1000) / 1000;
        const key = JSON.stringify([id, dailyOrigin, index]), prior = departures.get(key);
        if (prior) prior[3] += people;
        else departures.set(key, [id, dailyOrigin, index, people]);
      } else unmapped++;
      yield;
    }
  }
  for (const [id, origin, index, people] of departures.values()) {
    const route = routes.get(id), offset = offsets.get(id).get(index);
    const second = daySecond(Math.round((origin + offset) * 1000) / 1000), hour = Math.floor(second / 3600);
    const from = route.stNodeIds[index], to = route.stNodeIds[index + 1], key = JSON.stringify([id, from, to, hour]);
    const row = groups.get(key) ?? [id, from, to, hour, 0, 0, 0, second];
    row[4] += people;
    // Onboard trains retain their original phase across service changes. They
    // can carry passengers through a closed period or between the new lattice's
    // departures. Count that offered train once, even if several sources use it.
    const headway = serviceHeadway(route, second);
    const regular = headway > 0 && Math.abs(second - (offset + Math.round((second - offset) / headway) * headway)) < 0.0006;
    if (!regular && route.capacityPerTrain > 0) row[5] += route.capacityPerTrain;
    if (people > row[6] || (people === row[6] && second < row[7])) { row[6] = people; row[7] = second; }
    groups.set(key, row);
    yield;
  }
  // Service metadata is topology/schedule only, with no vehicle or pop objects.
  return { version: ROUTE_LOAD_STATISTICS_VERSION, complete: unmapped === 0, rows: [...groups.values()], services: [...routes.values()].map(r => ({
    id: r.id, stNodeIds: r.stNodeIds, stComboTimings: r.stComboTimings,
    capacityPerTrain: r.capacityPerTrain, serviceCount: r.configuredServiceCount ?? r.serviceCount,
    timetableSchedule: r.timetableSchedule,
  })) };
}

// Count recurring departures on this directed section, including services whose
// route origin falls on the previous day. Routing uses this same phase lattice.
function offeredSeats(route, offset, start, end) {
  if (!(route?.capacityPerTrain > 0)) return null;
  let seats = 0;
  const boundaries = new Set([start * 3600, end * 3600]);
  for (const p of route.timetableSchedule?.periods ?? []) for (const hour of [p.startHour, p.endHour]) {
    if (hour > start && hour < end) boundaries.add(hour * 3600);
  }
  const times = [...boundaries].sort((a, b) => a - b);
  for (let i = 0; i < times.length - 1; i++) {
    const a = times[i], b = times[i + 1], headway = serviceHeadway(route, (a + b) / 2);
    if (headway > 0) seats += Math.max(0, Math.ceil((b - offset - 1e-7) / headway)
      - Math.ceil((a - offset - 1e-7) / headway)) * route.capacityPerTrain;
  }
  return seats;
}

/** A forecast view only. Nothing here posts income, riders or native samples. */
export function routeLoadStatisticsView(statistics, route, { start = 0, end = 24, peak = false } = {}) {
  if (!statistics || statistics.version !== ROUTE_LOAD_STATISTICS_VERSION || !route) return null;
  const service = statistics.services.find(r => r.id === (route.tempParentId ?? route.id));
  if (!service || !(service.capacityPerTrain > 0)) return null;
  const loads = new Map();
  for (const [id, from, to, hour, people, extraSeats, peakPeople, peakSecond] of statistics.rows) if (id === service.id && (peak || (hour >= start && hour < end))) {
    const key = sectionKey(id, from, to), value = loads.get(key) ?? { people: 0, extraSeats: 0, peakPeople: 0, peakTimeSeconds: null };
    value.people += people; value.extraSeats += extraSeats;
    if (peakPeople > value.peakPeople || (peakPeople === value.peakPeople && peakSecond < value.peakTimeSeconds)) {
      value.peakPeople = peakPeople; value.peakTimeSeconds = peakSecond;
    }
    loads.set(key, value);
  }
  const segments = (route.stCombos ?? []).map((combo, comboIdx) => {
    const indices = service.stNodeIds.flatMap((node, i) => node === combo.startStNodeId && service.stNodeIds[i + 1] === combo.endStNodeId ? [i] : []);
    const offsets = indices.map(index => service.stComboTimings?.find(t => t.stNodeIndex === index)?.departureTime);
    const load = loads.get(sectionKey(service.id, combo.startStNodeId, combo.endStNodeId));
    const capacity = !offsets.length || offsets.some(n => !Number.isFinite(n)) ? null
      : peak ? service.capacityPerTrain : offsets.reduce((n, offset) => n + offeredSeats(service, offset, start, end), load?.extraSeats ?? 0);
    const passengers = (peak ? load?.peakPeople : load?.people) ?? 0;
    return { comboIdx, fromNode: combo.startStNodeId, toNode: combo.endStNodeId, passengers,
      seatCapacity: capacity, utilizationPercent: capacity > 0 ? passengers / capacity * 100 : null,
      peakTimeSeconds: peak ? load?.peakTimeSeconds ?? null : null };
  });
  return { segments, maxLoad: Math.max(0, ...segments.map(s => s.passengers)),
    peakUtilizationPercent: segments.reduce((n, s) => s.utilizationPercent == null ? n : Math.max(n ?? 0, s.utilizationPercent), null),
    complete: statistics.complete !== false };
}
