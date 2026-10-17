import { serviceHeadway } from './scheduled-transit-service.js';

export const ROUTE_LOAD_STATISTICS_VERSION = 'ultra-route-load-statistics-v1';
const daySecond = t => ((t % 86400) + 86400) % 86400;
const sectionKey = (route, from, to) => JSON.stringify([route, from, to]);

export function validRouteLoadStatistics(value) {
  return value?.version === ROUTE_LOAD_STATISTICS_VERSION && Array.isArray(value.rows) && Array.isArray(value.services)
    && value.rows.every(row => Array.isArray(row) && row.length === 5 && row.slice(0, 3).every(id => typeof id === 'string')
      && Number.isInteger(row[3]) && row[3] >= 0 && row[3] < 24 && Number.isFinite(row[4]) && row[4] >= 0)
    && value.services.every(r => typeof r?.id === 'string' && Array.isArray(r.stNodeIds) && Array.isArray(r.stComboTimings));
}

/** Reduce existing seat reservations, never route again or retain a journey.
 * Each row is [routeId, fromNode, toNode, departureHour, passengers]. */
export function* routeLoadStatisticsSteps(profile, networkProfiles = {}) {
  if (!Array.isArray(profile?.capacityReservations)) return null;
  const routes = new Map();
  for (const p of Object.values(networkProfiles)) for (const r of p?.routes ?? []) {
    if (!routes.has(r.id) || r.stNodeIds.length > routes.get(r.id).stNodeIds.length) routes.set(r.id, r);
  }
  const offsets = new Map([...routes].map(([id, r]) => [id, new Map(r.stComboTimings?.map(t => [t.stNodeIndex, t.departureTime]))]));
  const groups = new Map();
  let unmapped = 0;
  for (const [id, origin, index, people] of profile.capacityReservations) {
    const route = routes.get(id), from = route?.stNodeIds[index], to = route?.stNodeIds[index + 1];
    const offset = offsets.get(id)?.get(index);
    if (from != null && to != null && Number.isFinite(offset) && Number.isFinite(people) && people > 0) {
      const hour = Math.floor(daySecond(origin + offset) / 3600), key = JSON.stringify([id, from, to, hour]);
      const prior = groups.get(key);
      if (prior) prior[4] += people;
      else groups.set(key, [id, from, to, hour, people]);
    } else unmapped++;
    yield;
  }
  // Service metadata is topology/schedule only, with no vehicle or pop objects.
  return { version: ROUTE_LOAD_STATISTICS_VERSION, complete: unmapped === 0, rows: [...groups.values()], services: [...routes.values()].map(r => ({
    id: r.id, stNodeIds: r.stNodeIds, stComboTimings: r.stComboTimings,
    capacityPerTrain: r.capacityPerTrain, serviceCount: r.configuredServiceCount ?? r.serviceCount,
    timetableSchedule: r.timetableSchedule,
  })) };
}

export function combineRouteLoadStatistics(profiles) {
  const entries = profiles.map(p => p?.routeLoads).filter(validRouteLoadStatistics);
  if (!entries.length) return null;
  const rows = new Map(), services = new Map();
  for (const entry of entries) {
    for (const row of entry.rows) {
      const key = JSON.stringify(row.slice(0, 4)), previous = rows.get(key);
      if (previous) previous[4] += row[4]; else rows.set(key, [...row]);
    }
    for (const r of entry.services) if (!services.has(r.id) || r.stNodeIds.length > services.get(r.id).stNodeIds.length) services.set(r.id, r);
  }
  return { version: ROUTE_LOAD_STATISTICS_VERSION, rows: [...rows.values()], services: [...services.values()],
    complete: entries.length === profiles.length && entries.every(e => e.complete !== false) };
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
export function routeLoadStatisticsView(statistics, route, { start = 0, end = 24 } = {}) {
  if (!statistics || statistics.version !== ROUTE_LOAD_STATISTICS_VERSION || !route) return null;
  const service = statistics.services.find(r => r.id === (route.tempParentId ?? route.id));
  if (!service || !(service.capacityPerTrain > 0)) return null;
  const loads = new Map();
  for (const [id, from, to, hour, people] of statistics.rows) if (id === service.id && hour >= start && hour < end) {
    const key = sectionKey(id, from, to); loads.set(key, (loads.get(key) ?? 0) + people);
  }
  const segments = (route.stCombos ?? []).map((combo, comboIdx) => {
    const index = service.stNodeIds.findIndex((node, i) => node === combo.startStNodeId && service.stNodeIds[i + 1] === combo.endStNodeId);
    const offset = service.stComboTimings?.find(t => t.stNodeIndex === index)?.departureTime;
    const capacity = index >= 0 && Number.isFinite(offset) ? offeredSeats(service, offset, start, end) : null;
    const passengers = loads.get(sectionKey(service.id, combo.startStNodeId, combo.endStNodeId)) ?? 0;
    return { comboIdx, fromNode: combo.startStNodeId, toNode: combo.endStNodeId, passengers,
      seatCapacity: capacity, utilizationPercent: capacity > 0 ? passengers / capacity * 100 : null };
  });
  return { segments, maxLoad: Math.max(0, ...segments.map(s => s.passengers)),
    peakUtilizationPercent: segments.reduce((n, s) => s.utilizationPercent == null ? n : Math.max(n ?? 0, s.utilizationPercent), null),
    complete: statistics.complete !== false };
}
