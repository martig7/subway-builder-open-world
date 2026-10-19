import { RoutingLRU, indexRoutingGraph, compileRoutingCorridors } from './routing-graph-index.js';

import { createBoundedModeChooser } from './bounded-mode-choice.js';
import { createBoundedTransitSearch } from './transit-search/index.js';
import { demandDepartureSeconds } from './demand-departure-time.js';
import { trainCountTimetable, serviceHeadway, nextServiceDeparture } from './scheduled-transit-service.js';
import { createTransitCapacityLedger, TRANSIT_CAPACITY_VERSION } from './transit-capacity.js';
import { CROSS_MODE_CHOICE_CALCULATION_VERSION, packCalculationPath, unpackCalculationPath, recordModeChoiceCalculation } from './cross-mode-choice-calculation.js';
export const CROSS_ROUTING_CACHE_VERSION = 'cross-network-graph-cache-v9-all-path-route-alternatives';
const EARTH_RADIUS_M = 6_371_000;
// Subway Builder's straight-line station catchment uses RULES.WALKING_SPEED
// (1 m/s), not WALKING_SPEED_ACCURATE_PATH (1.5 m/s).
const WALK_SPEED_MPS = 1;
const TRAIN_SPEED_MPS = 12.5;
const ROAD_CIRCUITY = 1.3;
const DRIVE_SPEED_MPS = 40 / 3.6;
const DEFAULT_WAIT_SECONDS = 5 * 60;

const DEFAULT_RULES = Object.freeze({
  MAX_WALK_TO_FROM_STATION: 30 * 60,
  MAX_DRIVE_TO_FROM_STATION: 7 * 60,
  DRIVE_TO_STATION_ACCESS: false,
  DRIVING_COST_PER_KM: 0.65,
  MIN_SENSIBLE_DRIVING_DISTANCE: 1_000,
  PARKING_TIME: 180,
  PARKING_COST: 5,
  INCOME_MEAN: 60_000,
  INCOME_STD_DEV: 25_000,
  MINIMUM_INCOME: 15_000,
  MAXIMUM_INCOME: 200_000,
  HOURS_WORKED_PER_YEAR: 1_860,
  MIN_TRANSIT_CHOICE: 10,
  ARRIVAL_GAP: 50,
  DRIVING_TIMES: {
    VERY_LOW_DEMAND: 0.8,
    LOW_DEMAND: 0.9,
    LOW_MEDIUM_DEMAND: 1,
    MEDIUM_DEMAND: 1.25,
    HIGH_DEMAND: 1.5,
  },
  PERCEIVED_TIME: {
    WALK_MULTIPLIER: 1.39,
    WAIT_MULTIPLIER: 1.37,
    DEPARTURE_SHIFT_MULTIPLIER: 0.4,
    CONGESTED_DRIVING_MULTIPLIER: 1.33,
    CONGESTION_FULL_AT_MULTIPLIER: 2,
    PARKING_SEARCH_MULTIPLIER: 1.6,
  },
});

function finite(value, fallback) { return Number.isFinite(value) ? value : fallback; }

function rulesWithDefaults(raw = {}) {
  return {
    ...DEFAULT_RULES,
    ...raw,
    DRIVING_TIMES: { ...DEFAULT_RULES.DRIVING_TIMES, ...(raw.DRIVING_TIMES ?? {}) },
    PERCEIVED_TIME: { ...DEFAULT_RULES.PERCEIVED_TIME, ...(raw.PERCEIVED_TIME ?? {}) },
  };
}

const DAY_SECONDS = 86_400;

function popFields(raw) {
  return new Map((raw ?? []).map((name, index) => [name, index]));
}

function popDepartureSeconds(pop, fields, worldSeconds) {
  if (!pop) return worldSeconds;
  const departure = demandDepartureSeconds(pop[fields.get('homeDepartureTime')]);
  if (!Number.isFinite(departure)) return worldSeconds;
  return Math.floor(worldSeconds / DAY_SECONDS) * DAY_SECONDS
    + ((departure % DAY_SECONDS) + DAY_SECONDS) % DAY_SECONDS;
}

// Subway Builder selects the driving multiplier from the home-departure
// demand level. These are the bundled 1.6 default home-demand ranges.
function drivingMultiplierAt(departureSeconds, rules) {
  const hour = ((departureSeconds % DAY_SECONDS) + DAY_SECONDS) % DAY_SECONDS / 3_600;
  if (hour < 3 || hour >= 23) return rules.DRIVING_TIMES.VERY_LOW_DEMAND;
  if (hour < 6) return rules.DRIVING_TIMES.LOW_DEMAND;
  if (hour < 7) return rules.DRIVING_TIMES.MEDIUM_DEMAND;
  if (hour < 10) return rules.DRIVING_TIMES.HIGH_DEMAND;
  if (hour < 11) return rules.DRIVING_TIMES.MEDIUM_DEMAND;
  if (hour < 16) return rules.DRIVING_TIMES.LOW_MEDIUM_DEMAND;
  return rules.DRIVING_TIMES.LOW_DEMAND;
}

export function distanceMetres(left, right) {
  const [lon1, lat1] = left.map((value) => value * Math.PI / 180);
  const [lon2, lat2] = right.map((value) => value * Math.PI / 180);
  const dLat = lat2 - lat1; const dLon = lon2 - lon1;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;
  return EARTH_RADIUS_M * 2 * Math.asin(Math.sqrt(a));
}

function hashNetworkValue(value) {
  let hash = 2166136261;
  for (const character of JSON.stringify(value)) {
    hash ^= character.charCodeAt(0);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

function stableNetworkSignature(profile) {
  return hashNetworkValue({
    pathfindingRules: profile.pathfindingRules,
    tileId: profile.tileId,
    stations: profile.stations.map((station) => [station.id, station.coords, station.stNodeIds, station.nearbyStations]),
    routes: profile.routes.map((route) => [route.id, route.stNodeIds, route.serviceCount, route.stComboTimings, route.timetableSchedule, route.capacityPerTrain, route.departureAnchorsByNode]),
    activeRouteIds: profile.activeRouteIds,
  });
}

function structuralNetworkSignature(profile) {
  return hashNetworkValue({
    pathfindingRules: profile.pathfindingRules,
    tileId: profile.tileId,
    stations: profile.stations.map((station) => [station.id, station.coords, station.stNodeIds, station.nearbyStations]),
    routes: profile.routes.map((route) => [
      route.id, route.stNodeIds, route.configuredServiceCount,
      route.stComboTimings, route.timetableSchedule, route.capacityPerTrain,
    ]),
  });
}

// The native API returns an ID-keyed dictionary, while fixtures and other
// hosts can supply an array. Keep dictionary keys: definitions need not have
// their own id, and off-tile capacity must work without rendered trains.
function indexTrainTypeDefinitions(trainTypes) {
  const entries = Array.isArray(trainTypes)
    ? trainTypes.map(type => [type?.id ?? type?.trainType ?? type?.type, type])
    : trainTypes instanceof Map ? [...trainTypes] : Object.entries(trainTypes ?? {});
  return new Map(entries.filter(([id, type]) => id != null && type && typeof type === 'object')
    .map(([id, type]) => [String(id), type]));
}

/** Produce a small serializable graph snapshot for an active native tile. */
export function createNetworkProfile({ tileId, stations = [], routes = [], trains = [], trainTypes = [], pathfindingRules = {} }) {
  const trainTypeById = indexTrainTypeDefinitions(trainTypes);
  const parentByRoute = new Map(routes.map((route) => [route.id, route.tempParentId ?? route.id]));
  const liveTrainCounts = new Map();
  for (const train of trains) {
    const routeId = parentByRoute.get(train.routeId) ?? train.routeId;
    if (routeId) liveTrainCounts.set(routeId, (liveTrainCounts.get(routeId) ?? 0) + 1);
  }
  const normalizedRoutes = routes
    .filter((route) => !route.tempParentId)
    .map((route) => {
      const stNodeIds = (route.stNodes ?? []).map((node) => node.id).filter(Boolean);
      const stComboTimings = (route.stComboTimings ?? [])
        .map((timing) => ({
          stNodeIndex: finite(timing.stNodeIndex, -1),
          arrivalTime: finite(timing.arrivalTime, null),
          departureTime: finite(timing.departureTime, null),
        }))
        .filter((timing) => timing.stNodeIndex >= 0 && timing.arrivalTime != null && timing.departureTime != null)
        .sort((left, right) => left.stNodeIndex - right.stNodeIndex);
      const cycleTimeSeconds = finite(stComboTimings[stComboTimings.length - 1]?.departureTime, 0);
      const anchors = new Map();
      for (const train of trains) {
        if ((parentByRoute.get(train.routeId) ?? train.routeId) !== route.id) continue;
        for (const timing of train.timings ?? []) {
          const nodeId = timing.stNodeId ?? stNodeIds[timing.stNodeIndex];
          if (!nodeId) continue;
          const times = [
            timing.adjustedExpectedDepartureTime,
            timing.expectedDepartureTime,
            ...(timing.futureCycleDepartureTimes ?? []),
          ].filter(Number.isFinite);
          if (!anchors.has(nodeId)) anchors.set(nodeId, new Set());
          for (const time of times) {
            const phase = cycleTimeSeconds > 0 ? ((time % cycleTimeSeconds) + cycleTimeSeconds) % cycleTimeSeconds : time;
            anchors.get(nodeId).add(phase);
          }
        }
      }
      const configuredTrainSchedule = route.openWorldGlobalTrainSchedule ?? route.trainSchedule;
      const configuredIdealTrainCount = route.openWorldGlobalIdealTrainCount ?? route.idealTrainCount;
      const configuredServiceCount = Math.max(
        0,
        ...Object.values(configuredTrainSchedule ?? {}).filter(Number.isFinite),
        finite(configuredIdealTrainCount, 0),
      );
      const type = trainTypeById.get(String(route.trainType));
      const carsPerTrain = Math.max(1, finite(route.carsPerTrain, finite(type?.stats?.carsPerCarSet, 1)));
      const liveTrain = trains.find(t => (parentByRoute.get(t.routeId) ?? t.routeId) === route.id);
      const perCar = finite(type?.stats?.capacityPerCar, finite(liveTrain?.stats?.capacityPerCar, null));
      const capacityPerTrain = perCar > 0 ? carsPerTrain * perCar
        : finite(liveTrain?.stats?.capacity, finite(liveTrain?.capacity, null));
      return {
        id: route.id,
        trainType: route.trainType ?? null, carsPerTrain, capacityPerTrain,
        bullet: route.bullet ?? null,
        name: route.name ?? null,
        fullName: route.fullName ?? null,
        stNodeIds,
        stComboTimings,
        departureAnchorsByNode: Object.fromEntries([...anchors].map(([nodeId, values]) => [nodeId, [...values].sort((a, b) => a - b)])),
        timetableSchedule: route.timetableSchedule?.mode === 'timetable'
        ? {
          mode: 'timetable',
          periods: (route.timetableSchedule.periods ?? []).map((period) => ({
            startHour: finite(period.startHour, 0),
            endHour: finite(period.endHour, 24),
            headwaySeconds: Math.max(0, finite(period.headwaySeconds, 0)),
          })),
        }
        : trainCountTimetable(configuredTrainSchedule, finite(configuredIdealTrainCount, 0), cycleTimeSeconds),
      configuredServiceCount,
      serviceCount: Math.max(
        0,
        liveTrainCounts.get(route.id) ?? 0,
        configuredServiceCount,
      ),
      };
    })
    .sort((a, b) => a.id.localeCompare(b.id));
  const activeRouteIds = normalizedRoutes.filter((route) => route.serviceCount > 0).map((route) => route.id);
  const normalizedStations = stations
    .filter((station) => station.buildType === 'constructed' && Array.isArray(station.coords))
    .map((station) => ({
      id: station.id,
      name: station.name ?? station.customName ?? null,
      coords: station.coords.slice(0, 2),
      stNodeIds: [...(station.stNodeIds ?? [])].sort(),
      nearbyStations: (station.nearbyStations ?? [])
        .map((nearby) => ({ stationId: nearby.stationId, walkingTime: finite(nearby.walkingTime, Infinity) }))
        .filter((nearby) => Number.isFinite(nearby.walkingTime))
        .sort((a, b) => a.stationId.localeCompare(b.stationId)),
    }))
    .sort((a, b) => a.id.localeCompare(b.id));
  const profile = {
    schemaVersion: 2,
    tileId,
    stations: normalizedStations,
    routes: normalizedRoutes,
    activeRouteIds,
    pathfindingRules: rulesWithDefaults(pathfindingRules),
  };
  profile.signature = stableNetworkSignature(profile);
  profile.structuralSignature = structuralNetworkSignature(profile);
  return profile;
}

function addEdge(adjacency, from, edge) {
  if (!adjacency.has(from)) adjacency.set(from, []);
  edge.toStateKey = routeStateKey(edge.to, edge.type === 'ride' ? edge.routeStateId : null);
  adjacency.get(from).push(edge);
}

function periodContains(period, hour) {
  const start = finite(period.startHour, 0); const end = finite(period.endHour, 24);
  return start <= end ? hour >= start && hour < end : hour >= start || hour < end;
}

function nextScheduledDeparture(route, departureNodeId, departureOffsetSeconds, readySeconds) {
  return nextServiceDeparture(route, departureOffsetSeconds, readySeconds, departureNodeId);
}

const STATION_INDEX_CELL_DEGREES = 0.02;

function mergeRoute(existing, candidate) {
  if (!existing) return candidate;
  const score = (route) => (route.stComboTimings?.length ?? 0) * 10_000 + (route.stNodeIds?.length ?? 0);
  const preferred = score(candidate) > score(existing) ? candidate : existing;
  const alternate = preferred === candidate ? existing : candidate;
  const anchors = {};
  for (const route of [existing, candidate]) {
    for (const [nodeId, phases] of Object.entries(route.departureAnchorsByNode ?? {})) {
      anchors[nodeId] = [...new Set([...(anchors[nodeId] ?? []), ...phases])].sort((a, b) => a - b);
    }
  }
  return {
    ...preferred,
    bullet: preferred.bullet ?? alternate.bullet ?? null,
    name: preferred.name ?? alternate.name ?? null,
    fullName: preferred.fullName ?? alternate.fullName ?? null,
    capacityPerTrain: preferred.capacityPerTrain ?? alternate.capacityPerTrain ?? null,
    carsPerTrain: preferred.carsPerTrain ?? alternate.carsPerTrain ?? null,
    trainType: preferred.trainType ?? alternate.trainType ?? null,
    serviceCount: Math.max(existing.serviceCount ?? 0, candidate.serviceCount ?? 0),
    configuredServiceCount: Math.max(existing.configuredServiceCount ?? 0, candidate.configuredServiceCount ?? 0),
    departureAnchorsByNode: anchors,
    ownerTileIds: [...new Set([...(existing.ownerTileIds ?? []), ...(candidate.ownerTileIds ?? [])])].sort(),
  };
}

function routingStats() {
  return { gatewayPathHits: 0, gatewayPathMisses: 0, endpointPathHits: 0, endpointPathMisses: 0,
    catchmentHits: 0, catchmentMisses: 0, driveAccessCandidates: 0,
    graphBuilds: 0, graphHits: 0, spatialIndexHits: 0, connectivityIndexHits: 0,
    connectivityRejects: 0, searches: 0, sourceSearchHits: 0, exactPathHits: 0,
    settledStates: 0, relaxedEdges: 0, createdLabels: 0, corridorEdges: 0, retainedSearchLabels: 0,
    wasmSearches: 0, wasmFallbacks: 0 };
}

/** Session-owned derived data only. World changes discard every cached dependency. */
export function createRoutingSnapshot(profiles) {
  // The caller owns these immutable profiles for one evaluation, including
  // across asynchronous batch transport. This is never a live game-store cache.
  return Object.freeze({ profiles, key: JSON.stringify(Object.entries(profiles ?? {}).filter(([, p]) => p).sort(([a], [b]) => a.localeCompare(b))) });
}

export function createBoundedCrossTileRoutingCache(options = {}) {
  return createCrossTileRoutingCache({ maxSearchLabels: 8000, maxPaths: 1024, maxCatchments: 4096, optimized: true, ...options });
}

export function createCrossTileRoutingCache({ enabled = true, maxSearchLabels = 30_000, maxPaths = 8_192, maxCatchments = 65_536, searchKernel = null, optimized = false } = {}) {
  const kernel = searchKernel ?? (optimized ? createBoundedTransitSearch() : null);
  const modeChooser = newModeChooser();
  let world = null, previous = null, geometryKey = null, topologyKey = null, topologyIndex = null, regionSequence = 0;
  const sourceSearches = new RoutingLRU(maxSearchLabels, tree => tree.labels.size);
  const paths = new RoutingLRU(maxPaths);
  const regions = new RoutingLRU(256);
  const clear = () => { previous = null; geometryKey = topologyKey = topologyIndex = null; sourceSearches.clear(); paths.clear(); regions.clear(); kernel?.clear?.(); modeChooser.clear(); };
  return {
    clear,
    diagnostics: () => ({ backend: kernel?.stats?.version ?? 'javascript',
      kernel: kernel?.stats ? { ...kernel.stats, partition: kernel.stats.partition ? { ...kernel.stats.partition } : null } : null,
      modeChoice: { ...modeChooser.stats } }),
    getRouter(networkProfiles, worldId = 'evaluation-session', snapshot = null) {
      if (world !== worldId) { clear(); world = worldId; }
      // Compare exact serialized inputs, not the legacy 32-bit signature or object
      // identity: worker structured cloning creates fresh objects on every request.
      // Only a job-owned immutable snapshot can reuse its serialization. Normal
      // callers still observe same-object topology/service mutations exactly.
      const key = snapshot?.profiles === networkProfiles && typeof snapshot.key === 'string' ? snapshot.key
        : JSON.stringify(Object.entries(networkProfiles ?? {}).filter(([,p])=>p).sort(([a],[b])=>a.localeCompare(b)));
      if (enabled && previous?.key === key) {
        previous.router.routingStats = { ...routingStats(), graphHits: 1, retainedSearchLabels: sourceSearches.used };
        return previous.router;
      }
      const router = buildGlobalRouter(networkProfiles);
      router.endpointPathCache = new RoutingLRU(maxPaths);
      router.routingStats.graphBuilds++;
      const nextGeometry = JSON.stringify(router.stations.map(s=>[s.id,s.coords]));
      if (enabled && geometryKey === nextGeometry && previous) {
        router.spatialIndex = previous.router.spatialIndex;
        router.catchmentCache = previous.router.catchmentCache;
        router.routingStats.spatialIndexHits++;
      } else router.catchmentCache = new RoutingLRU(maxCatchments);
      const nextTopology = JSON.stringify([...router.adjacency].map(([id,edges])=>[id,edges.map(e=>e.to)]));
      let index;
      if (enabled && topologyKey === nextTopology && topologyIndex) {
        index = { ...topologyIndex, corridors: compileRoutingCorridors(router.adjacency) };
        router.routingStats.connectivityIndexHits++;
      } else index = indexRoutingGraph(router.stations, router.adjacency);
      topologyKey = nextTopology; topologyIndex = index; geometryKey = nextGeometry;
      router.graphIndex = index;
      router.regionVersions = index.regions.map(ids => {
        const routeIds = [...new Set(ids.flatMap(id=>(router.adjacency.get(id) ?? []).filter(e=>e.type==='ride').map(e=>e.route.id)))].sort();
        // Preserve adjacency order too: equal-cost choices determine route fare
        // attribution, so a reordered profile must match an uncached search.
        const signature = JSON.stringify([
          ids.map(id => [router.stationById.get(id), (router.adjacency.get(id) ?? []).map(edge =>
            [edge.type, edge.to, edge.route?.id, edge.routeStateId, edge.departureNodeId])]),
          routeIds.map(id => router.routeById.get(id)),
        ]);
        let version = regions.get(signature);
        if (version == null) { version = ++regionSequence; regions.set(signature,version); }
        return version;
      });
      router.sourceSearches = sourceSearches; router.exactPaths = paths; router.cacheEnabled = enabled;
      router.searchKernel = kernel;
      router.modeChooser = modeChooser;
      router.ruleKeys = new Map(Object.values(router.rulesByTile).concat(router.defaultRules).map(r=>[r,JSON.stringify(r)]));
      previous = {key,router};
      return router;
    },
  };
}

/** Compile all saved tile profiles into one deduplicated route-state graph. */
function buildGlobalRouter(networkProfiles) {
  const profiles = Object.entries(networkProfiles ?? {}).filter(([, profile]) => profile).sort(([left], [right]) => left.localeCompare(right));
  const stationById = new Map();
  const routeById = new Map();
  const rulesByTile = {};
  for (const [tileId, profile] of profiles) {
    rulesByTile[tileId] = rulesWithDefaults(profile.pathfindingRules);
    for (const station of profile.stations ?? []) {
      const existing = stationById.get(station.id);
      if (!existing) {
        stationById.set(station.id, {
          ...station,
          coords: [...station.coords],
          stNodeIds: [...new Set(station.stNodeIds ?? [])],
          nearbyStations: [...(station.nearbyStations ?? [])],
        });
        continue;
      }
      existing.stNodeIds = [...new Set([...existing.stNodeIds, ...(station.stNodeIds ?? [])])];
      if (!existing.name && station.name) existing.name = station.name;
      const nearby = new Map(existing.nearbyStations.map((item) => [item.stationId, item]));
      for (const item of station.nearbyStations ?? []) {
        if (!nearby.has(item.stationId) || item.walkingTime < nearby.get(item.stationId).walkingTime) nearby.set(item.stationId, item);
      }
      existing.nearbyStations = [...nearby.values()];
    }
    const activeRoutes = new Set(profile.activeRouteIds ?? []);
    for (const route of profile.routes ?? []) {
      if (!activeRoutes.has(route.id)) continue;
      routeById.set(route.id, mergeRoute(routeById.get(route.id), { ...route, ownerTileIds: [tileId] }));
    }
  }

  const stations = [...stationById.values()];
  const stationByNode = new Map();
  for (const station of stations) for (const nodeId of station.stNodeIds) stationByNode.set(nodeId, station.id);
  const adjacency = new Map(stations.map((station) => [station.id, []]));
  for (const route of routeById.values()) {
    const stops = (route.stNodeIds ?? []).map((nodeId, routeIndex) => ({
      nodeId, routeIndex, stationId: stationByNode.get(nodeId),
    })).filter(({ stationId }) => stationId);
    const timings = new Map((route.stComboTimings ?? []).map((timing) => [timing.stNodeIndex, timing]));
    const lastTiming = route.stComboTimings?.at(-1);
    const cycleTimeSeconds = finite(lastTiming?.departureTime, 0);
    const compiledRoute = { ...route, cycleTimeSeconds };
    if (cycleTimeSeconds > 0 && timings.size > 1) {
      for (let index = 1; index < stops.length; index++) {
        const left = stops[index - 1]; const right = stops[index];
        const fromTiming = timings.get(left.routeIndex); const toTiming = timings.get(right.routeIndex);
        const inVehicleSeconds = finite(toTiming?.arrivalTime, NaN) - finite(fromTiming?.departureTime, NaN);
        if (!(inVehicleSeconds >= 0)) continue;
        addEdge(adjacency, left.stationId, {
          type: 'ride', to: right.stationId, route: compiledRoute,
          fromRouteStateId: `${route.id}:stop:${left.routeIndex}`,
          routeStateId: `${route.id}:stop:${right.routeIndex}`,
          departureNodeId: left.nodeId,
          departureOffsetSeconds: fromTiming.departureTime,
          capacitySegmentIndex: left.routeIndex,
          dwellSeconds: Math.max(0, finite(fromTiming.departureTime, 0) - finite(fromTiming.arrivalTime, 0)),
          inVehicleSeconds,
        });
      }
      continue;
    }

    let fallbackCycleSeconds = 0;
    const fallbackEdges = [];
    for (let index = 1; index < stops.length; index++) {
      const left = stationById.get(stops[index - 1].stationId); const right = stationById.get(stops[index].stationId);
      if (!left || !right || left.id === right.id) continue;
      const seconds = distanceMetres(left.coords, right.coords) / TRAIN_SPEED_MPS + 60;
      fallbackEdges.push([left.id, right.id, seconds, fallbackCycleSeconds]);
      fallbackCycleSeconds += seconds;
    }
    const fallbackRoute = { ...compiledRoute, cycleTimeSeconds: fallbackCycleSeconds || DEFAULT_WAIT_SECONDS };
    for (const [left, right, seconds, offset] of fallbackEdges) {
      addEdge(adjacency, left, { type: 'ride', to: right, route: fallbackRoute, routeStateId: `${route.id}:forward`, departureNodeId: null, departureOffsetSeconds: offset, dwellSeconds: 0, inVehicleSeconds: seconds });
      addEdge(adjacency, right, { type: 'ride', to: left, route: fallbackRoute, routeStateId: `${route.id}:reverse`, departureNodeId: null, departureOffsetSeconds: offset, dwellSeconds: 0, inVehicleSeconds: seconds });
    }
  }
  for (const station of stations) {
    for (const nearby of station.nearbyStations) {
      if (stationById.has(nearby.stationId)) addEdge(adjacency, station.id, { type: 'walk', to: nearby.stationId, seconds: nearby.walkingTime });
    }
  }
  const spatialIndex = new Map();
  for (const station of stations) {
    const key = `${Math.floor(station.coords[0] / STATION_INDEX_CELL_DEGREES)}:${Math.floor(station.coords[1] / STATION_INDEX_CELL_DEGREES)}`;
    if (!spatialIndex.has(key)) spatialIndex.set(key, []);
    spatialIndex.get(key).push(station);
  }
  return {
    tileIds: profiles.map(([tileId]) => tileId), rulesByTile, stations, stationById, routeById, adjacency, spatialIndex,
    stationOrdinals: new Map(stations.map((station, index) => [station.id, index])),
    defaultRules: rulesByTile[profiles[0]?.[0]] ?? rulesWithDefaults(),
    networkSignature: hashNetworkValue(profiles.map(([tileId, profile]) => [tileId, profile.signature ?? stableNetworkSignature(profile)])),
    gatewayPathCache: new RoutingLRU(2_048),
    endpointPathCache: new RoutingLRU(8_192), catchmentCache: new RoutingLRU(65_536),
    gatewayChains: new RoutingLRU(2_048),
    routingStats: routingStats(),
  };
}

function nearbyStationTimes(router, coords, maxSeconds, speedMps = WALK_SPEED_MPS, onCandidate = null) {
  const maxMetres = maxSeconds * speedMps;
  const latRadius = maxMetres / 111_320;
  const lonRadius = latRadius / Math.max(0.05, Math.cos(coords[1] * Math.PI / 180));
  const minX = Math.floor((coords[0] - lonRadius) / STATION_INDEX_CELL_DEGREES);
  const maxX = Math.floor((coords[0] + lonRadius) / STATION_INDEX_CELL_DEGREES);
  const minY = Math.floor((coords[1] - latRadius) / STATION_INDEX_CELL_DEGREES);
  const maxY = Math.floor((coords[1] + latRadius) / STATION_INDEX_CELL_DEGREES);
  const result = [];
  for (let x = minX; x <= maxX; x++) for (let y = minY; y <= maxY; y++) {
    for (const station of router.spatialIndex.get(`${x}:${y}`) ?? []) {
      onCandidate?.();
      const seconds = distanceMetres(coords, station.coords) / speedMps;
      if (seconds <= maxSeconds) result.push([station.id, seconds]);
    }
  }
  return result;
}

function stationCatchment(router, coords, maxWalkSeconds) {
  const key = `${coords[0]},${coords[1]}|${maxWalkSeconds}`;
  const cached = router.catchmentCache.get(key);
  if (cached) {
    router.routingStats.catchmentHits++;
    return cached;
  }
  const stations = nearbyStationTimes(router, coords, maxWalkSeconds)
    .sort(([leftId], [rightId]) => leftId.localeCompare(rightId));
  const catchment = { stations, signature: stations.map(([id]) => id).join('\u001f') };
  router.catchmentCache.set(key, catchment);
  router.routingStats.catchmentMisses++;
  return catchment;
}

class MinHeap {
  constructor() { this.items = []; }
  push(item) {
    this.items.push(item);
    let index = this.items.length - 1;
    while (index > 0) {
      const parent = Math.floor((index - 1) / 2);
      if (this.items[parent][0] <= item[0]) break;
      this.items[index] = this.items[parent]; index = parent;
    }
    this.items[index] = item;
  }
  pop() {
    if (this.items.length === 0) return null;
    const root = this.items[0]; const tail = this.items.pop();
    if (this.items.length > 0) {
      let index = 0;
      while (true) {
        const left = index * 2 + 1; const right = left + 1;
        if (left >= this.items.length) break;
        const child = right < this.items.length && this.items[right][0] < this.items[left][0] ? right : left;
        if (this.items[child][0] >= tail[0]) break;
        this.items[index] = this.items[child]; index = child;
      }
      this.items[index] = tail;
    }
    return root;
  }
  get size() { return this.items.length; }
  get minimum() { return this.items[0]?.[0] ?? Infinity; }
}

function unavailableLeg(reason, networkTileId = null) { return { available: false, reason, networkTileId, totalSeconds: null }; }

function appendStationRoute(stationRoutes, routeId, fromStationId, toStationId) {
  const next = stationRoutes.map((segment) => ({ ...segment, stationIds: [...segment.stationIds] }));
  const last = next.at(-1);
  if (last?.routeId === routeId) {
    if (last.stationIds.at(-1) !== fromStationId) last.stationIds.push(fromStationId);
    if (last.stationIds.at(-1) !== toStationId) last.stationIds.push(toStationId);
  } else {
    next.push({ routeId, stationIds: [fromStationId, toStationId] });
  }
  return next;
}

function combineStationRoutes(...groups) {
  let combined = [];
  for (const segment of groups.flat()) {
    const stationIds = segment?.stationIds ?? [];
    if (!segment?.routeId || stationIds.length < 2) continue;
    combined = appendStationRoute(combined, segment.routeId, stationIds[0], stationIds.at(-1));
  }
  return combined;
}

function routeStateKey(stationId, routeId) { return `${stationId}\u0000${routeId ?? ''}`; }

function advanceRouteLabel(currentLabel, edge, rules, bestPerceivedSeconds = Infinity) {
  if (edge.type === 'walk') {
    const perceivedSeconds = currentLabel.perceivedSeconds + edge.seconds * rules.PERCEIVED_TIME.WALK_MULTIPLIER;
    if (perceivedSeconds >= bestPerceivedSeconds) return null;
    return {
      stationId: edge.to,
      currentRouteId: null,
      sourceStationId: currentLabel.sourceStationId,
      parent: currentLabel, incomingEdge: edge,
      actualTime: currentLabel.actualTime + edge.seconds,
      perceivedSeconds,
      accessWalkSeconds: currentLabel.accessWalkSeconds,
      accessDriveSeconds: currentLabel.accessDriveSeconds,
      transferWalkSeconds: currentLabel.transferWalkSeconds + edge.seconds,
      waitSeconds: currentLabel.waitSeconds,
      departureShiftSeconds: currentLabel.departureShiftSeconds,
      inVehicleSeconds: currentLabel.inVehicleSeconds,
      boarded: currentLabel.boarded,
      networkTileIds: currentLabel.networkTileIds,
    };
  }
  const continuing = currentLabel.currentRouteId === (edge.fromRouteStateId ?? edge.routeStateId);
  let departure; let departureShiftSeconds; let waitSeconds; let vehicleSeconds;
  if (continuing) {
    departure = currentLabel.actualTime + edge.dwellSeconds;
    departureShiftSeconds = 0; waitSeconds = 0;
    vehicleSeconds = edge.dwellSeconds + edge.inVehicleSeconds;
  } else {
    const arrivalGap = currentLabel.boarded ? 0 : rules.ARRIVAL_GAP;
    departure = nextScheduledDeparture(edge.route, edge.departureNodeId, edge.departureOffsetSeconds, currentLabel.actualTime + arrivalGap);
    if (departure == null) return null;
    departureShiftSeconds = currentLabel.boarded ? 0 : Math.max(0, departure - arrivalGap - currentLabel.actualTime);
    waitSeconds = currentLabel.boarded ? Math.max(0, departure - currentLabel.actualTime) : arrivalGap;
    vehicleSeconds = edge.inVehicleSeconds;
  }
  const perceivedSeconds = currentLabel.perceivedSeconds
    + departureShiftSeconds * rules.PERCEIVED_TIME.DEPARTURE_SHIFT_MULTIPLIER
    + waitSeconds * rules.PERCEIVED_TIME.WAIT_MULTIPLIER
    + vehicleSeconds;
  if (perceivedSeconds >= bestPerceivedSeconds) return null;
  const ownerTileId = edge.route.ownerTileIds?.[0];
  return {
    stationId: edge.to,
    currentRouteId: edge.routeStateId,
    sourceStationId: currentLabel.sourceStationId,
    parent: currentLabel, incomingEdge: edge,
    actualTime: departure + edge.inVehicleSeconds,
    perceivedSeconds,
    accessWalkSeconds: currentLabel.accessWalkSeconds,
    accessDriveSeconds: currentLabel.accessDriveSeconds,
    transferWalkSeconds: currentLabel.transferWalkSeconds,
    waitSeconds: currentLabel.waitSeconds + waitSeconds,
    departureShiftSeconds: currentLabel.departureShiftSeconds + departureShiftSeconds,
    inVehicleSeconds: currentLabel.inVehicleSeconds + vehicleSeconds,
    boarded: true,
    networkTileIds: ownerTileId && !currentLabel.networkTileIds.includes(ownerTileId)
      ? [...currentLabel.networkTileIds, ownerTileId]
      : currentLabel.networkTileIds,
  };
}

function finishRouteLeg(router, bestLabel, egressWalkSeconds, preferredTileId, requestedDepartureSeconds, rules) {
  const edges = [];
  const nativeSegments = [];
  for (let label = bestLabel; label?.incomingEdge; label = label.parent) {
    const edge = label.incomingEdge;
    edges.push(edge);
    nativeSegments.push({
      routeId: edge.type === 'ride' ? edge.route.id : 'walking',
      capacitySegmentIndex: edge.capacitySegmentIndex, serviceOffsetSeconds: edge.departureOffsetSeconds,
      fromStopId: label.parent.stationId, toStopId: label.stationId,
      fromStopCoords: router.stationById.get(label.parent.stationId)?.coords,
      toStopCoords: router.stationById.get(label.stationId)?.coords,
      departureTime: label.actualTime - (edge.type === 'ride' ? edge.inVehicleSeconds : edge.seconds),
      arrivalTime: label.actualTime, isWalking: edge.type === 'walk', isDriving: false,
    });
  }
  nativeSegments.reverse();
  edges.reverse();
  const stationPath = [bestLabel.sourceStationId];
  let stationRoutes = [], from = bestLabel.sourceStationId;
  for (const edge of edges) {
    stationPath.push(edge.to);
    if (edge.type === 'ride') stationRoutes = appendStationRoute(stationRoutes, edge.route.id, from, edge.to);
    from = edge.to;
  }
  const waitSeconds = bestLabel.waitSeconds;
  const departureShiftSeconds = bestLabel.departureShiftSeconds;
  const accessPerceivedSeconds = bestLabel.accessDriveSeconds > 0
    ? bestLabel.accessDriveSeconds
    : bestLabel.accessWalkSeconds * rules.PERCEIVED_TIME.WALK_MULTIPLIER;
  const egressPerceivedSeconds = egressWalkSeconds * rules.PERCEIVED_TIME.WALK_MULTIPLIER;
  const result = {
    available: true,
    reason: null,
    networkTileId: bestLabel.networkTileIds[0] ?? preferredTileId ?? router.tileIds[0],
    networkTileIds: bestLabel.networkTileIds,
    originStationId: bestLabel.sourceStationId,
    originStationName: router.stationById.get(bestLabel.sourceStationId)?.name ?? null,
    destinationStationId: bestLabel.stationId,
    destinationStationName: router.stationById.get(bestLabel.stationId)?.name ?? null,
    stationPath,
    stationRoutes,
    routes: stationRoutes.map(({ routeId }) => {
      const route = router.routeById.get(routeId);
      const bullet = route?.bullet ?? null;
      const name = route?.fullName ?? route?.name ?? null;
      return {
        routeId,
        bullet,
        name,
        label: bullet && name && bullet !== name ? `${bullet} — ${name}` : name ?? bullet ?? routeId,
      };
    }),
    usesNetworkConnection: bestLabel.boarded,
    accessWalkSeconds: bestLabel.accessWalkSeconds,
    accessDriveSeconds: bestLabel.accessDriveSeconds ?? 0,
    accessMode: bestLabel.accessDriveSeconds > 0 ? 'drive' : 'walk',
    egressWalkSeconds,
    transferWalkSeconds: bestLabel.transferWalkSeconds,
    waitSeconds,
    departureShiftSeconds,
    accessPerceivedSeconds,
    egressPerceivedSeconds,
    waitPerceivedSeconds: waitSeconds * rules.PERCEIVED_TIME.WAIT_MULTIPLIER,
    departureShiftPerceivedSeconds: departureShiftSeconds * rules.PERCEIVED_TIME.DEPARTURE_SHIFT_MULTIPLIER,
    networkSeconds: bestLabel.inVehicleSeconds,
    totalClockSeconds: bestLabel.actualTime - requestedDepartureSeconds + egressWalkSeconds,
    totalSeconds: bestLabel.perceivedSeconds + egressPerceivedSeconds,
  };
  Object.defineProperty(result, '_topology', {
    value: { sourceStationId: bestLabel.sourceStationId, destinationStationId: bestLabel.stationId, edges },
  });
  Object.defineProperty(result, '_nativeSegments', { value: nativeSegments });
  return result;
}

function routeLeg(router, origin, destination, preferredTileId, requestedDepartureSeconds = 0, preparedCatchments = null, driveAccessSpeedMps = 0, incumbent = null) {
  if (!router || router.tileIds.length === 0) return unavailableLeg('network-profile-missing');
  if (router.stations.length === 0) return unavailableLeg('no-constructed-stations');
  const rules = router.rulesByTile[preferredTileId] ?? router.defaultRules;
  const maxWalk = rules.MAX_WALK_TO_FROM_STATION;
  const walkWeight = rules.PERCEIVED_TIME.WALK_MULTIPLIER;
  // Driving is access-only: no origin search can rescue an unreachable exit.
  const ends = new Map(preparedCatchments?.destination?.stations ?? stationCatchment(router, destination, maxWalk).stations);
  if (ends.size === 0) return unavailableLeg('destination-outside-walk-range');
  const walkingStarts = preparedCatchments?.origin?.stations ?? stationCatchment(router, origin, maxWalk).stations;
  const startsById = new Map(walkingStarts.map(([id, seconds]) => [id, {seconds, mode:'walk'}]));
  if (driveAccessSpeedMps > 0 && rules.DRIVE_TO_STATION_ACCESS === true) {
    for (const [stationId, seconds] of nearbyStationTimes(
      router, origin, rules.MAX_DRIVE_TO_FROM_STATION, driveAccessSpeedMps,
      () => { router.routingStats.driveAccessCandidates++; },
    ).sort(([left], [right]) => router.stationOrdinals.get(left) - router.stationOrdinals.get(right))) {
      // Native park-and-ride chooses the faster access mode per stop. Driving
      // is allowed only before boarding, never as egress or a gateway transfer.
      if (seconds < (startsById.get(stationId)?.seconds ?? Infinity)) {
        startsById.set(stationId, {seconds, mode:'drive'});
      }
    }
  }
  const starts = [...startsById];
  if (starts.length === 0) return unavailableLeg('origin-outside-walk-range');
  if (router.cacheEnabled && !router.graphIndex.canReach(starts.map(([id])=>id), ends.keys())) {
    router.routingStats.connectivityRejects++;
    return unavailableLeg('stations-disconnected');
  }
  const regionVersions = [...new Set(starts.map(([id])=>router.regionVersions[router.graphIndex.region.get(id)]))].sort((a,b)=>a-b);
  const sourceKey = JSON.stringify([regionVersions,router.ruleKeys.get(rules),requestedDepartureSeconds,starts]);
  const pathKey = JSON.stringify([sourceKey,[...ends],preferredTileId]);
  if (router.cacheEnabled) {
    const cached = router.exactPaths.get(pathKey);
    if (cached) { router.routingStats.exactPathHits++; return cached; }
  }
  if (router.searchKernel) {
    const searched = router.searchKernel.search(router.kernelRouter ?? router, { starts, ends, rules, requestedDepartureSeconds,
      excludedRouteId: router.excludedRouteId,
      bound: incumbent?.available ? incumbent.totalSeconds : Infinity });
    if (searched) {
      router.routingStats.wasmSearches++;
      router.routingStats.searches++;
      for (const [name, count] of Object.entries(searched.stats)) router.routingStats[name] += count;
      let result;
      if (searched.available) {
        const [id, { seconds, mode }] = searched.source;
        let label = { stationId: id, currentRouteId: null, sourceStationId: id,
          actualTime: requestedDepartureSeconds + seconds,
          perceivedSeconds: seconds * (mode === 'drive' ? 1 : walkWeight),
          accessWalkSeconds: mode === 'walk' ? seconds : 0, accessDriveSeconds: mode === 'drive' ? seconds : 0,
          transferWalkSeconds: 0, waitSeconds: 0, departureShiftSeconds: 0, inVehicleSeconds: 0,
          boarded: false, networkTileIds: [], parent: null, incomingEdge: null };
        for (const edge of searched.edges) label = advanceRouteLabel(label, edge, rules);
        result = finishRouteLeg(router, label, searched.egressWalkSeconds, preferredTileId, requestedDepartureSeconds, rules);
      } else result = incumbent?.available ? incumbent : unavailableLeg('stations-disconnected');
      if (router.cacheEnabled) router.exactPaths.set(pathKey, result);
      return result;
    }
    router.routingStats.wasmFallbacks++;
  }
  let tree = router.cacheEnabled ? router.sourceSearches.get(sourceKey) : null;
  if (tree) { router.sourceSearches.delete(sourceKey); router.routingStats.sourceSearchHits++; }
  else { tree = {labels:new Map(),queue:new MinHeap(),settled:new Map()}; router.routingStats.searches++; }
  const {labels,queue,settled} = tree;
  if (labels.size === 0) for (const [id, {seconds, mode}] of starts) {
    const perceivedSeconds = seconds * (mode === 'drive' ? 1 : walkWeight);
    const key = routeStateKey(id, null);
    if (perceivedSeconds >= (labels.get(key)?.perceivedSeconds ?? Infinity)) continue;
    labels.set(key, {
      stationId: id, currentRouteId: null, sourceStationId: id,
      actualTime: requestedDepartureSeconds + seconds,
      perceivedSeconds, accessWalkSeconds: mode === 'walk' ? seconds : 0,
      accessDriveSeconds: mode === 'drive' ? seconds : 0, transferWalkSeconds: 0,
      waitSeconds: 0, departureShiftSeconds: 0, inVehicleSeconds: 0,
      boarded: false, networkTileIds: [], parent: null, incomingEdge: null,
    });
    router.routingStats.createdLabels++;
    queue.push([perceivedSeconds, key]);
  }
  let egressWalkSeconds = null; let best = incumbent?.available ? incumbent.totalSeconds : Infinity; let bestLabel = null;
  const consider = label => {
    const endWalk = ends.get(label.stationId);
    if (endWalk != null && (label.boarded || !(label.accessDriveSeconds > 0))) {
      const candidate = label.perceivedSeconds + endWalk * walkWeight;
      if (candidate < best) { best = candidate; egressWalkSeconds = endWalk; bestLabel = label; }
    }
  };
  for (const label of settled.values()) consider(label);
  while (queue.size > 0 && queue.minimum < best) {
    const [distance, currentKey] = queue.pop();
    const currentLabel = labels.get(currentKey);
    if (!currentLabel || distance !== currentLabel.perceivedSeconds) continue;
    settled.set(currentKey,currentLabel);
    router.routingStats.settledStates++;
    consider(currentLabel);
    for (const edge of router.adjacency.get(currentLabel.stationId) ?? []) {
      if (router.excludedRouteId != null && edge.route?.id === router.excludedRouteId) continue;
      const chain = router.cacheEnabled ? router.graphIndex.corridors.get(edge) ?? [edge] : [edge];
      let previousLabel = currentLabel;
      for (let index = 0; index < chain.length; index++) {
        const candidateKey = chain[index].toStateKey;
        const candidate = advanceRouteLabel(previousLabel, chain[index], rules,
          labels.get(candidateKey)?.perceivedSeconds ?? Infinity);
        router.routingStats.relaxedEdges++;
        if (!candidate) break;
        router.routingStats.createdLabels++;
        labels.set(candidateKey, candidate);
        // Stop contraction at query destinations. Intermediate states remain
        // available to later destinations sharing this source search.
        if (index === chain.length-1 || ends.has(candidate.stationId)) {
          queue.push([candidate.perceivedSeconds,candidateKey]); break;
        }
        settled.set(candidateKey,candidate);
        router.routingStats.corridorEdges++;
        previousLabel = candidate;
      }
    }
  }
  const result = bestLabel
    ? finishRouteLeg(router,bestLabel,egressWalkSeconds,preferredTileId,requestedDepartureSeconds,rules)
    : incumbent?.available ? incumbent : unavailableLeg('stations-disconnected');
  if (router.cacheEnabled) { router.sourceSearches.set(sourceKey,tree); router.exactPaths.set(pathKey,result); }
  router.routingStats.retainedSearchLabels = router.sourceSearches.used;
  return result;
}

function replayRouteTopology(router, topology, origin, destination, preferredTileId, requestedDepartureSeconds) {
  const rules = router.rulesByTile[preferredTileId] ?? router.defaultRules;
  const source = router.stationById.get(topology.sourceStationId);
  const destinationStation = router.stationById.get(topology.destinationStationId);
  if (!source || !destinationStation) return unavailableLeg('cached-station-missing');
  const accessWalkSeconds = distanceMetres(origin, source.coords) / WALK_SPEED_MPS;
  const egressWalkSeconds = distanceMetres(destination, destinationStation.coords) / WALK_SPEED_MPS;
  if (accessWalkSeconds > rules.MAX_WALK_TO_FROM_STATION || egressWalkSeconds > rules.MAX_WALK_TO_FROM_STATION) {
    return unavailableLeg('cached-station-outside-walk-range');
  }
  let label = {
    stationId: source.id, currentRouteId: null, sourceStationId: source.id, parent: null, incomingEdge: null,
    actualTime: requestedDepartureSeconds + accessWalkSeconds,
    perceivedSeconds: accessWalkSeconds * rules.PERCEIVED_TIME.WALK_MULTIPLIER,
    accessWalkSeconds, transferWalkSeconds: 0, waitSeconds: 0, departureShiftSeconds: 0, inVehicleSeconds: 0,
    boarded: false, networkTileIds: [],
  };
  for (const edge of topology.edges) {
    label = advanceRouteLabel(label, edge, rules);
    if (!label) return unavailableLeg('cached-service-unavailable');
  }
  if (label.stationId !== destinationStation.id) return unavailableLeg('cached-path-invalid');
  return finishRouteLeg(router, label, egressWalkSeconds, preferredTileId, requestedDepartureSeconds, rules);
}

function cachedGatewayLeg(router, fromGateway, toGateway, preferredTileId, requestedDepartureSeconds) {
  const key = `${router.networkSignature}|${fromGateway.id}>${toGateway.id}|${preferredTileId ?? ''}`;
  const cached = router.gatewayPathCache.get(key);
  if (cached) {
    const replayed = replayRouteTopology(
      router, cached, fromGateway.location, toGateway.location, preferredTileId, requestedDepartureSeconds,
    );
    if (replayed.available) {
      router.routingStats.gatewayPathHits++;
      const exact = routeLeg(router,fromGateway.location,toGateway.location,preferredTileId,requestedDepartureSeconds,null,0,replayed);
      if (exact._topology) router.gatewayPathCache.set(key,exact._topology);
      return { ...exact, cacheHit: true, fromGatewayId: fromGateway.id, toGatewayId: toGateway.id };
    }
    router.gatewayPathCache.delete(key);
  }
  router.routingStats.gatewayPathMisses++;
  const calculated = routeLeg(router, fromGateway.location, toGateway.location, preferredTileId, requestedDepartureSeconds);
  if (calculated.available && calculated._topology) router.gatewayPathCache.set(key, calculated._topology);
  return { ...calculated, cacheHit: false, fromGatewayId: fromGateway.id, toGatewayId: toGateway.id };
}

function cachedEndpointLeg(router, origin, destination, preferredTileId, requestedDepartureSeconds, { direction, gatewayId }) {
  const rules = router.rulesByTile[preferredTileId] ?? router.defaultRules;
  const maxWalk = rules.MAX_WALK_TO_FROM_STATION;
  const originCatchment = stationCatchment(router, origin, maxWalk);
  const destinationCatchment = stationCatchment(router, destination, maxWalk);
  if (originCatchment.stations.length === 0) return unavailableLeg('origin-outside-walk-range');
  if (destinationCatchment.stations.length === 0) return unavailableLeg('destination-outside-walk-range');
  const key = [
    router.networkSignature, direction, gatewayId, preferredTileId ?? '',
    originCatchment.signature, destinationCatchment.signature,
  ].join('|');
  const cached = router.endpointPathCache.get(key);
  if (cached) {
    const replayed = replayRouteTopology(router, cached, origin, destination, preferredTileId, requestedDepartureSeconds);
    if (replayed.available) {
      router.routingStats.endpointPathHits++;
      const exact = routeLeg(router,origin,destination,preferredTileId,requestedDepartureSeconds,{origin:originCatchment,destination:destinationCatchment},0,replayed);
      if (exact._topology) router.endpointPathCache.set(key,exact._topology);
      return { ...exact, cacheHit: true, endpointCacheDirection: direction, gatewayId, attemptedNetworkTiles: router.tileIds };
    }
    router.endpointPathCache.delete(key);
  }
  router.routingStats.endpointPathMisses++;
  const calculated = routeLeg(router, origin, destination, preferredTileId, requestedDepartureSeconds, {
    origin: originCatchment, destination: destinationCatchment,
  });
  if (calculated.available && calculated._topology) router.endpointPathCache.set(key, calculated._topology);
  return { ...calculated, cacheHit: false, endpointCacheDirection: direction, gatewayId, attemptedNetworkTiles: router.tileIds };
}

function routeLegAcrossNetworks(router, origin, destination, preferredTileId, { requireNetworkConnection = false, requestedDepartureSeconds = 0, driveAccessSpeedMps = 0 } = {}) {
  const leg = routeLeg(router, origin, destination, preferredTileId, requestedDepartureSeconds, null, driveAccessSpeedMps);
  if (leg.available && (!requireNetworkConnection || leg.usesNetworkConnection)) {
    const result = { ...leg, attemptedNetworkTiles: router.tileIds };
    Object.defineProperty(result, '_nativeSegments', { value: leg._nativeSegments });
    Object.defineProperty(result, '_topology', { value: leg._topology });
    return result;
  }
  if (requireNetworkConnection && leg.available) {
    return { ...unavailableLeg('no-through-service'), attemptedNetworkTiles: router.tileIds };
  }
  return { ...leg, networkTileId: null, attemptedNetworkTiles: router.tileIds };
}

function gatewayLocation(gateway) {
  return gateway?.location
    ?? (Number.isFinite(gateway?.longitude) && Number.isFinite(gateway?.latitude)
      ? [gateway.longitude, gateway.latitude]
      : null);
}

function overlappingMidpoint(leftMin, leftMax, rightMin, rightMax) {
  if (leftMax < rightMin) return (leftMax + rightMin) / 2;
  if (rightMax < leftMin) return (rightMax + leftMin) / 2;
  return (Math.max(leftMin, rightMin) + Math.min(leftMax, rightMax)) / 2;
}

function boundsAreAdjacent(left, right) {
  if (!Array.isArray(left?.bounds) || !Array.isArray(right?.bounds)) return false;
  const epsilon = 1e-6;
  const horizontalTouch = Math.abs(left.bounds[2] - right.bounds[0]) <= epsilon
    || Math.abs(right.bounds[2] - left.bounds[0]) <= epsilon;
  const verticalOverlap = Math.min(left.bounds[3], right.bounds[3]) > Math.max(left.bounds[1], right.bounds[1]);
  const verticalTouch = Math.abs(left.bounds[3] - right.bounds[1]) <= epsilon
    || Math.abs(right.bounds[3] - left.bounds[1]) <= epsilon;
  const horizontalOverlap = Math.min(left.bounds[2], right.bounds[2]) > Math.max(left.bounds[0], right.bounds[0]);
  return (horizontalTouch && verticalOverlap) || (verticalTouch && horizontalOverlap);
}

function runtimeGatewayChain(tileCatalog, homeTileId, workTileId) {
  const tiles = new Map((tileCatalog?.tiles ?? []).map((tile) => [tile.id, tile]));
  if (!tiles.has(homeTileId) || !tiles.has(workTileId) || homeTileId === workTileId) return [];
  const neighborsOf = (tile) => {
    const declared = (tile.neighbors ?? []).map((item) => item.tileId).filter((id) => tiles.has(id));
    if (declared.length > 0) return declared.sort();
    return [...tiles.values()].filter((candidate) => candidate.id !== tile.id && boundsAreAdjacent(tile, candidate))
      .map((candidate) => candidate.id).sort();
  };
  const pending = [[homeTileId, [homeTileId]]]; const visited = new Set([homeTileId]);
  let tilePath = null;
  while (pending.length > 0 && !tilePath) {
    const [tileId, path] = pending.shift();
    for (const neighborId of neighborsOf(tiles.get(tileId))) {
      if (visited.has(neighborId)) continue;
      const next = [...path, neighborId];
      if (neighborId === workTileId) { tilePath = next; break; }
      visited.add(neighborId); pending.push([neighborId, next]);
    }
  }
  if (!tilePath) return [];
  return tilePath.slice(1).map((rightId, index) => {
    const leftId = tilePath[index]; const left = tiles.get(leftId); const right = tiles.get(rightId);
    return {
      id: `${leftId}>${rightId}`,
      location: [
        overlappingMidpoint(left.bounds[0], left.bounds[2], right.bounds[0], right.bounds[2]),
        overlappingMidpoint(left.bounds[1], left.bounds[3], right.bounds[1], right.bounds[3]),
      ],
    };
  });
}

function inspectGatewayChain({ popId, gatewayId, home, work, router, tileCatalog, requestedDepartureSeconds }) {
  const key = JSON.stringify([home.tileId,work.tileId]);
  let path = router.gatewayChains.get(key);
  if (!path) { path = runtimeGatewayChain(tileCatalog, home.tileId, work.tileId); router.gatewayChains.set(key,path); }
  if (path.length < 1) return null;
  const pathIds = path.map(({ id }) => id);
  const firstGateway = path[0]; const lastGateway = path.at(-1);
  const homeLeg = cachedEndpointLeg(
    router, home.coords, gatewayLocation(firstGateway), home.tileId, requestedDepartureSeconds,
    { direction: 'outbound', gatewayId: firstGateway.id },
  );
  const intermediateRequestedDeparture = homeLeg.available
    ? requestedDepartureSeconds + homeLeg.totalClockSeconds - homeLeg.egressWalkSeconds
    : requestedDepartureSeconds;
  const intermediateLeg = path.length > 1
    ? (homeLeg.available
      ? cachedGatewayLeg(router, firstGateway, lastGateway, home.tileId, intermediateRequestedDeparture)
      : unavailableLeg('home-leg-unavailable'))
    : null;
  const intermediateAvailable = intermediateLeg == null || intermediateLeg.available;
  const workRequestedDeparture = intermediateLeg?.available
    ? intermediateRequestedDeparture + intermediateLeg.totalClockSeconds - intermediateLeg.egressWalkSeconds
    : intermediateRequestedDeparture;
  const workLeg = homeLeg.available && intermediateAvailable
    ? cachedEndpointLeg(
      router, gatewayLocation(lastGateway), work.coords, work.tileId, workRequestedDeparture,
      { direction: 'inbound', gatewayId: lastGateway.id },
    )
    : unavailableLeg(intermediateLeg ? 'intermediate-leg-unavailable' : 'home-leg-unavailable');
  const available = homeLeg.available && intermediateAvailable && workLeg.available;
  const homeSegmentSeconds = homeLeg.available ? homeLeg.totalSeconds - homeLeg.egressPerceivedSeconds : null;
  const intermediateSegmentSeconds = intermediateLeg?.available
    ? intermediateLeg.totalSeconds - intermediateLeg.accessPerceivedSeconds - intermediateLeg.egressPerceivedSeconds
      - intermediateLeg.waitPerceivedSeconds - intermediateLeg.departureShiftPerceivedSeconds
    : (intermediateLeg ? null : 0);
  const workSegmentSeconds = workLeg.available
    ? workLeg.totalSeconds - workLeg.accessPerceivedSeconds - workLeg.waitPerceivedSeconds - workLeg.departureShiftPerceivedSeconds
    : null;
  return {
    popId, gatewayId, gatewayPathIds: pathIds, available, continuous: false,
    reason: available ? null : 'incomplete-gateway-chain', gatewaySeconds: intermediateSegmentSeconds,
    totalSeconds: available ? homeSegmentSeconds + intermediateSegmentSeconds + workSegmentSeconds : null,
    totalClockSeconds: available
      ? homeLeg.accessWalkSeconds + homeLeg.departureShiftSeconds + homeLeg.waitSeconds
        + homeLeg.transferWalkSeconds + homeLeg.networkSeconds
        + (intermediateLeg?.transferWalkSeconds ?? 0) + (intermediateLeg?.networkSeconds ?? 0)
        + workLeg.transferWalkSeconds + workLeg.networkSeconds + workLeg.egressWalkSeconds
      : null,
    homeSegmentSeconds, intermediateSegmentSeconds, workSegmentSeconds,
    continuousLeg: null, homeLeg, intermediateLeg, workLeg,
  };
}

function inspectPopTransitPath({ pop, popIndex, points, gateways, routers, gatewayCatalog, tileCatalog, requestedDepartureSeconds = 0, driveAccessSpeedMps = 0 }) {
  if (!pop) throw new RangeError(`Unknown cross-demand pop index: ${popIndex}`);
  const [popId, , homeIndex, workIndex, gatewayIndex] = pop;
  const home = points[homeIndex]; const work = points[workIndex]; const gatewayId = gateways[gatewayIndex];
  // Tile gateways divide simulation ownership, not the passenger journey.
  // Search the connected rail network before any geographic gateway fallback:
  // overlapping prefecture bounds can place that waypoint far from the trip.
  const continuousLeg = routeLegAcrossNetworks(routers, home.coords, work.coords, home.tileId, { requireNetworkConnection: true, requestedDepartureSeconds, driveAccessSpeedMps });
  if (continuousLeg.available) {
    return {
      popId, gatewayId, available: true, continuous: true, reason: null,
      gatewaySeconds: 0, totalSeconds: continuousLeg.totalSeconds, totalClockSeconds: continuousLeg.totalClockSeconds,
      continuousLeg,
      // Retain split-leg diagnostics so the panel can still explain which
      // saved profile covers each side of the logical boundary.
      homeLeg: null, workLeg: null,
    };
  }
  const chained = driveAccessSpeedMps > 0 ? null : inspectGatewayChain({
    popId, gatewayId, home, work, router: routers, tileCatalog, requestedDepartureSeconds,
  });
  if (chained?.available) return chained;
  if (chained) return chained;
  const gateway = gatewayCatalog?.[gatewayId];
  const gatewayCoords = gatewayLocation(gateway);
  if (!gatewayCoords) {
    return { popId, gatewayId, available: false, continuous: false, reason: 'gateway-location-missing', gatewaySeconds: 0, totalSeconds: null, continuousLeg, homeLeg: null, workLeg: null };
  }
  // A native save owns the route objects it captured, but a route can extend
  // beyond that tile's geographic boundary. Search every saved profile so a
  // cross-boundary line remains usable from either side of the handoff.
  const homeLeg = routeLegAcrossNetworks(routers, home.coords, gatewayCoords, home.tileId, { requestedDepartureSeconds, driveAccessSpeedMps });
  const workRequestedDeparture = homeLeg.available
    ? requestedDepartureSeconds + homeLeg.totalClockSeconds - homeLeg.egressWalkSeconds
    : requestedDepartureSeconds;
  const workLeg = routeLegAcrossNetworks(routers, gatewayCoords, work.coords, work.tileId, { requestedDepartureSeconds: workRequestedDeparture });
  const available = homeLeg.available && workLeg.available;
  // The gateway divides simulation ownership, not the passenger journey.
  // Exclude the first leg's artificial walk-out, the second leg's walk-in and
  // second wait, and add no fixed transfer penalty: the passenger stays aboard.
  const homeSegmentSeconds = homeLeg.available ? homeLeg.totalSeconds - homeLeg.egressPerceivedSeconds : null;
  const workSegmentSeconds = workLeg.available
    ? workLeg.totalSeconds - workLeg.accessPerceivedSeconds - workLeg.waitPerceivedSeconds - workLeg.departureShiftPerceivedSeconds
    : null;
  return {
    popId,
    gatewayId,
    available,
    continuous: false,
    reason: available ? null : 'incomplete-tile-leg',
    gatewaySeconds: 0,
    totalSeconds: available ? homeSegmentSeconds + workSegmentSeconds : null,
    totalClockSeconds: available
      ? homeLeg.accessWalkSeconds + (homeLeg.accessDriveSeconds ?? 0) + homeLeg.departureShiftSeconds + homeLeg.waitSeconds
        + homeLeg.transferWalkSeconds + homeLeg.networkSeconds
        + workLeg.transferWalkSeconds + workLeg.networkSeconds + workLeg.egressWalkSeconds
      : null,
    homeSegmentSeconds,
    workSegmentSeconds,
    continuousLeg,
    homeLeg,
    workLeg,
  };
}

/** Explain the connected rail journey used by cross-city mode choice. */
export function inspectCrossTileTransitPath({ crossDemand, popIndex, networkProfiles, gatewayCatalog, tileCatalog, requestedDepartureSeconds = 0 }) {
  if (crossDemand?.schemaVersion !== 1) throw new Error('Unsupported cross-demand data');
  const points = crossDemand.points.map(([id, longitude, latitude, tileId]) => ({ id, coords: [longitude, latitude], tileId }));
  const routers = createCrossTileRoutingCache().getRouter(networkProfiles);
  const pop = crossDemand.pops[popIndex];
  if (!pop) throw new RangeError(`Unknown cross-demand pop index: ${popIndex}`);
  const departureSeconds = popDepartureSeconds(pop, popFields(crossDemand.popFields), requestedDepartureSeconds);
  const rules = routers.rulesByTile[points[pop[2]].tileId] ?? routers.defaultRules;
  return inspectPopTransitPath({ pop, popIndex, points, gateways: crossDemand.gateways, routers, gatewayCatalog, tileCatalog, requestedDepartureSeconds: departureSeconds,
    driveAccessSpeedMps: driveAccessSpeed(pop, crossDemand.popFields, rules, departureSeconds) });
}

function driveAccessSpeed(pop, fields, rules, departureSeconds) {
  if (rules.DRIVE_TO_STATION_ACCESS !== true) return 0;
  const index = fields instanceof Map ? fields : new Map((fields ?? []).map((name, i) => [name, i]));
  const seconds = pop[index.get('drivingSeconds')];
  const distance = pop[index.get('drivingDistance')];
  const congestion = drivingMultiplierAt(departureSeconds, rules);
  return Number.isFinite(seconds) && seconds > 0 && Number.isFinite(distance) && distance > 0 && congestion > 0
    ? distance / seconds / congestion : 0;
}

function inverseNormalCDF(value) {
  const p = Math.max(1e-4, Math.min(0.9999, value));
  const a = [-39.69683028665376, 220.9460984245205, -275.9285104469687, 138.357751867269, -30.66479806614716, 2.506628277459239];
  const b = [-54.47609879822406, 161.5858368580409, -155.6989798598866, 66.80131188771972, -13.28068155288572];
  const c = [-0.007784894002430293, -0.3223964580411365, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783];
  const d = [0.007784695709041462, 0.3224671290700398, 2.445134137142996, 3.754408661907416];
  if (p < 0.02425) { const q = Math.sqrt(-2 * Math.log(p)); return (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1); }
  if (p > 0.97575) { const q = Math.sqrt(-2 * Math.log(1 - p)); return -(((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1); }
  const q = p - 0.5; const r = q * q;
  return (((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q / (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
}

function incomeForPerson(index, population, rules) {
  const percentile = index / Math.max(population - 1, 1);
  let income = rules.INCOME_MEAN + inverseNormalCDF(percentile) * rules.INCOME_STD_DEV;
  income = Math.max(rules.MINIMUM_INCOME, Math.min(income, rules.MAXIMUM_INCOME));
  const noise = (index * 362436069 % 1e6) / 1e6;
  if (income <= rules.MINIMUM_INCOME + 5_000) income = rules.INCOME_MEAN + inverseNormalCDF(0.1 + noise * 0.85) * rules.INCOME_STD_DEV;
  else if (noise < 0.1) income += ((index * 123456789 % 1e6) / 1e6) * 100_000;
  return Math.max(rules.MINIMUM_INCOME, Math.min(income, rules.MAXIMUM_INCOME));
}

/** Mirrors Subway Builder 1.6's deterministic income-based mode choice. */
export function chooseModes({ population, drivingTime, drivingDistance, transitTime, walkTime, transitCost, drivingTimeMultiplier, pathfindingRules = {} }) {
  const rules = rulesWithDefaults(pathfindingRules);
  const metrics = modeChoiceMetrics({ drivingTime, drivingDistance, transitTime, walkTime, transitCost, drivingTimeMultiplier, rules });
  return chooseModesFromMetrics(population, rules, metrics);
}

function newModeChooser() {
  return createBoundedModeChooser({ incomeValueAt: (i, n, rules) => incomeForPerson(i, n, rules) / rules.HOURS_WORKED_PER_YEAR / 3600 });
}
const directModeChooser = newModeChooser();
function chooseModesFromMetrics(population, rules, metrics, chooser = directModeChooser) {
  return chooser.choose(population, rules, metrics);
}

function modeChoiceMetrics({ drivingTime, drivingDistance, transitTime, walkTime, transitCost, drivingTimeMultiplier, rules }) {
  const multiplier = finite(drivingTimeMultiplier, rules.DRIVING_TIMES.HIGH_DEMAND);
  const congestedShare = Math.min(1, Math.max(0, (multiplier - 1) / (rules.PERCEIVED_TIME.CONGESTION_FULL_AT_MULTIPLIER - 1)));
  const perceivedDriving = drivingTime * multiplier * (1 + congestedShare * (rules.PERCEIVED_TIME.CONGESTED_DRIVING_MULTIPLIER - 1))
    + rules.PARKING_TIME * 2 * rules.PERCEIVED_TIME.PARKING_SEARCH_MULTIPLIER;
  return {
    driving: {
      clockSeconds: drivingTime,
      timeMultiplier: multiplier,
      congestedClockSeconds: drivingTime * multiplier,
      perceivedSeconds: perceivedDriving,
      distanceMetres: drivingDistance,
      moneyCost: drivingDistance / 1_000 * rules.DRIVING_COST_PER_KM + rules.PARKING_COST,
      shortTripPenalty: drivingDistance < rules.MIN_SENSIBLE_DRIVING_DISTANCE
        ? 1 + (rules.MIN_SENSIBLE_DRIVING_DISTANCE - drivingDistance) / rules.MIN_SENSIBLE_DRIVING_DISTANCE
        : 1,
      estimator: `straight-line ×${ROAD_CIRCUITY} at ${Math.round(DRIVE_SPEED_MPS * 3.6)} km/h`,
    },
    transit: { perceivedSeconds: transitTime, moneyCost: transitCost },
    walking: { clockSeconds: walkTime, perceivedSeconds: walkTime, moneyCost: 0 },
  };
}

function packagedDrivingInputs(pop, directDistance, popFields, drivingModel) {
  const fields = popFields instanceof Map ? popFields : new Map((popFields ?? []).map((name, index) => [name, index]));
  const drivingSeconds = pop[fields.get('drivingSeconds')];
  const drivingDistance = pop[fields.get('drivingDistance')];
  if (Number.isFinite(drivingSeconds) && drivingSeconds > 0 && Number.isFinite(drivingDistance) && drivingDistance > 0) {
    return {
      drivingTime: drivingSeconds,
      drivingDistance,
      estimator: drivingModel?.label ?? drivingModel?.provider ?? 'build-time road router',
    };
  }
  const fallbackDistance = Math.max(1, directDistance * ROAD_CIRCUITY);
  return {
    drivingTime: fallbackDistance / DRIVE_SPEED_MPS,
    drivingDistance: fallbackDistance,
    estimator: 'straight-line ×1.3 at 40 km/h',
  };
}

function stationRoutesForTransitPath(path) {
  if (!path?.available) return [];
  return path.continuous
    ? combineStationRoutes(path.continuousLeg?.stationRoutes ?? [])
    : combineStationRoutes(
      path.homeLeg?.stationRoutes ?? [],
      path.intermediateLeg?.stationRoutes ?? [],
      path.workLeg?.stationRoutes ?? [],
    );
}

function preparePopModeChoice({ pop, popIndex, points, gateways, routers, gatewayCatalog, tileCatalog, fare, journeyFare, requestedDepartureSeconds, popFields, drivingModel, reusedTransitPath = null }) {
  if (!pop) throw new RangeError(`Unknown cross-demand pop index: ${popIndex}`);
  const [popId, mass, homeIndex, workIndex, gatewayIndex] = pop;
  const home = points[homeIndex]; const work = points[workIndex]; const gatewayId = gateways[gatewayIndex];
  const direct = distanceMetres(home.coords, work.coords);
  const rules = routers.rulesByTile?.[home.tileId] ?? routers.rulesByTile?.[work.tileId] ?? routers.defaultRules ?? DEFAULT_RULES;
  const fields = popFields instanceof Map ? popFields : new Map((popFields ?? []).map((name, index) => [name, index]));
  const departureSeconds = popDepartureSeconds(pop, fields, requestedDepartureSeconds);
  const drivingTimeMultiplier = drivingMultiplierAt(departureSeconds, rules);
  const driving = packagedDrivingInputs(pop, direct, fields, drivingModel);
  const transitPath = reusedTransitPath ?? inspectPopTransitPath({ pop, popIndex, points, gateways, routers, gatewayCatalog, tileCatalog, requestedDepartureSeconds: departureSeconds,
    driveAccessSpeedMps: driveAccessSpeed(pop, fields, rules, departureSeconds) });
  const transitTime = transitPath.available ? transitPath.totalSeconds : Infinity;
  const stationRoutes = stationRoutesForTransitPath(transitPath);
  const fareQuote = transitPath.available && stationRoutes.length > 0 && typeof journeyFare === 'function'
    ? journeyFare(stationRoutes, routers.stationById)
    : { total: fare, revenueByRoute: {} };
  const transitFare = Number.isFinite(fareQuote?.total) && fareQuote.total >= 0 ? fareQuote.total : fare;
  const rawInputs = {
    population: mass,
    drivingTime: driving.drivingTime,
    drivingDistance: driving.drivingDistance,
    transitTime,
    walkTime: direct / WALK_SPEED_MPS,
    transitCost: transitFare,
    drivingTimeMultiplier,
    pathfindingRules: rules,
  };
  return {
    popId, population: mass, homeTileId: home.tileId, workTileId: work.tileId, gatewayId,
    requestedDepartureSeconds: departureSeconds, rawInputs, transitPath, stationRoutes,
    fareQuote: { ...fareQuote, total: transitFare }, drivingEstimator: driving.estimator,
  };
}

function inspectPopModeChoice(input) {
  const prepared = preparePopModeChoice(input);
  const rules = prepared.rawInputs.pathfindingRules;
  return describeModeChoice(prepared, chooseModesFromMetrics(prepared.population, rules,
    modeChoiceMetrics({ ...prepared.rawInputs, rules }), input.routers.modeChooser));
}

function describeModeChoice(prepared, modes) {
  const { population: mass, rawInputs, transitPath, drivingEstimator } = prepared;
  const rules = rawInputs.pathfindingRules;
  const metrics = modeChoiceMetrics({ ...rawInputs, rules });
  metrics.driving.estimator = drivingEstimator;
  metrics.transit.clockSeconds = transitPath.available ? transitPath.totalClockSeconds ?? null : null;
  const medianIndex = Math.floor(Math.max(0, mass - 1) / 2);
  const medianIncome = incomeForPerson(medianIndex, mass, rules);
  const valuePerSecond = medianIncome / rules.HOURS_WORKED_PER_YEAR / 3_600;
  const generalizedCost = {
    driving: (metrics.driving.perceivedSeconds * valuePerSecond + metrics.driving.moneyCost) * metrics.driving.shortTripPenalty,
    transit: metrics.transit.perceivedSeconds * valuePerSecond + metrics.transit.moneyCost,
    walking: metrics.walking.perceivedSeconds * valuePerSecond,
  };
  return {
    popId: prepared.popId, population: mass, homeTileId: prepared.homeTileId,
    workTileId: prepared.workTileId, gatewayId: prepared.gatewayId,
    requestedDepartureSeconds: prepared.requestedDepartureSeconds,
    modes, transitPath,
    stationRoutes: prepared.stationRoutes, fareQuote: prepared.fareQuote,
    driving: metrics.driving, transit: metrics.transit, walking: metrics.walking,
    representativePerson: { personIndex: medianIndex, annualIncome: medianIncome, valuePerSecond, generalizedCost },
  };
}

/** Explain the exact published forecast; this performs no new route search. */
export function inspectRecordedCrossTileModeChoice({ crossDemand, popIndex, calculations, modes, networkProfiles }) {
  const pop = crossDemand?.pops?.[popIndex], row = calculations?.entries?.[pop?.[0]];
  if (calculations?.version !== CROSS_MODE_CHOICE_CALCULATION_VERSION || !row || !modes || row[17] !== pop[1]) return null;
  const homeTileId = crossDemand.points[pop[2]][3], workTileId = crossDemand.points[pop[3]][3];
  const rules = calculations.rulesByTile[homeTileId] ?? calculations.rulesByTile[workTileId] ?? calculations.defaultRules;
  const result = describeModeChoice({ popId: pop[0], population: pop[1], homeTileId, workTileId,
    gatewayId: crossDemand.gateways[pop[4]], requestedDepartureSeconds: row[0],
    rawInputs: { population: pop[1], drivingTime: row[1], drivingDistance: row[2], drivingTimeMultiplier: row[3],
      walkTime: row[4], transitTime: row[5] ?? Infinity, transitCost: row[6], pathfindingRules: rules },
    transitPath: unpackCalculationPath(row[7], networkProfiles), drivingEstimator: calculations.estimators[row[16]],
  }, { ...modes });
  const assignedTransitPaths = row[18].map(([mass, packed, queueSeconds, clock, perceived, fare]) => {
    const path = unpackCalculationPath(packed, networkProfiles);
    path.totalClockSeconds = clock; path.totalSeconds = perceived;
    if (path.continuousLeg) path.continuousLeg = { ...path.continuousLeg,
      totalClockSeconds: clock, totalSeconds: perceived, waitSeconds: path.continuousLeg.waitSeconds + queueSeconds };
    return { mass, path, fare, queueSeconds };
  });
  return { ...result, assignedTransitPaths, calculationVersion: calculations.version, allocation: {
    baselineTransit: row[8], servedTransit: row[9], unservedTransit: row[8] - row[9], queueSeconds: row[10],
    rejectedQueueSeconds: row[11], rejectionReason: row[12], servedPerceivedSeconds: row[13], servedClockSeconds: row[14], servedFare: row[15],
  } };
}

/** Explain every input to the bundle-matched mode chooser for one cross-city pop. */
export function inspectCrossTileModeChoice({ crossDemand, popIndex, networkProfiles, gatewayCatalog, tileCatalog, fare = 0, journeyFare = null, requestedDepartureSeconds = 0 }) {
  if (crossDemand?.schemaVersion !== 1) throw new Error('Unsupported cross-demand data');
  const points = crossDemand.points.map(([id, longitude, latitude, tileId]) => ({ id, coords: [longitude, latitude], tileId }));
  const routers = createCrossTileRoutingCache().getRouter(networkProfiles);
  return inspectPopModeChoice({
    pop: crossDemand.pops[popIndex], popIndex, points, gateways: crossDemand.gateways, routers, gatewayCatalog, tileCatalog,
    fare, journeyFare, requestedDepartureSeconds, popFields: popFields(crossDemand.popFields), drivingModel: crossDemand.drivingModel,
  });
}

function batchContext({ crossDemand, networkProfiles, gatewayCatalog, tileCatalog, fare = 0, journeyFare = null, requestedDepartureSeconds = 0, worldId, routingCache = createCrossTileRoutingCache(), routingSnapshot = null }) {
  if (crossDemand?.schemaVersion !== 1) throw new Error('Unsupported cross-demand data');
  const points = crossDemand.points.map(([id, longitude, latitude, tileId]) => ({ id, coords: [longitude, latitude], tileId }));
  // Daily capacity forecasts use configured departures, independent of the
  // positions/phases of trains currently visible in the native simulation.
  const scheduledRouteIds = new Set(Object.values(networkProfiles ?? {}).flatMap(p =>
    (p?.routes ?? []).filter(r => r.capacityPerTrain > 0).map(r => r.id)));
  if (Object.values(networkProfiles ?? {}).some(p => p?.routes?.some(r => scheduledRouteIds.has(r.id) && Object.keys(r.departureAnchorsByNode ?? {}).length))) {
    networkProfiles = Object.fromEntries(Object.entries(networkProfiles).map(([id,p]) => [id, { ...p,
      // Normalize by global route identity: an incomplete duplicate must not
      // reintroduce live phases when all tile copies are merged below.
      routes: p.routes.map(r => scheduledRouteIds.has(r.id) ? { ...r, departureAnchorsByNode: {}, serviceCount: r.configuredServiceCount ?? r.serviceCount } : r) }]));
    routingSnapshot = null;
  }
  if (Object.values(networkProfiles ?? {}).some(p => p?.routes?.some(r => r.capacityPerTrain > 0))) {
    requestedDepartureSeconds = ((requestedDepartureSeconds % DAY_SECONDS) + DAY_SECONDS) % DAY_SECONDS;
  }
  const routers = routingCache.getRouter(networkProfiles,worldId,routingSnapshot);
  const catalogKey = JSON.stringify(tileCatalog?.tiles?.map(t=>[t.id,t.bounds,t.neighbors?.map(n=>n.tileId)]));
  if (routers.catalogKey !== catalogKey) { routers.gatewayChains.clear(); routers.catalogKey = catalogKey; }
  return {
    points, gateways: crossDemand.gateways, routers, gatewayCatalog, tileCatalog,
    fare, journeyFare, requestedDepartureSeconds,
    popFields: popFields(crossDemand.popFields), drivingModel: crossDemand.drivingModel,
  };
}

function emptyModeShareResult() {
  return { totals: new Map(), transitJourneys: new Map(), popModeChoices: {}, evaluatedPops: 0, transitViablePops: 0 };
}

function modeChoiceCalculations(networkProfiles) {
  const rulesByTile = Object.fromEntries(Object.entries(networkProfiles ?? {}).sort(([a], [b]) => a.localeCompare(b))
    .map(([id, p]) => [id, rulesWithDefaults(p.pathfindingRules)]));
  return { version: CROSS_MODE_CHOICE_CALCULATION_VERSION, rulesByTile,
    defaultRules: Object.values(rulesByTile)[0] ?? rulesWithDefaults(), estimators: [], entries: {} };
}

function capacitySegments(path) {
  if (path.capacitySegments) return path.capacitySegments;
  return path.continuousLeg?._nativeSegments
    ?? [path.homeLeg, path.intermediateLeg, path.workLeg].flatMap(l => l?._nativeSegments ?? []);
}
function alternateContext(context, routeId) {
  const root = context.routers;
  root.capacityAlternatives ??= new RoutingLRU(4);
  let routers = root.capacityAlternatives.get(routeId);
  if (!routers) {
    routers = { ...root, cacheEnabled: false, kernelRouter: root, excludedRouteId: routeId,
      networkSignature: `${root.networkSignature}:without:${routeId}`,
      routeById: new Map([...root.routeById].filter(([id]) => id !== routeId)),
      gatewayPathCache: new RoutingLRU(128), endpointPathCache: new RoutingLRU(128),
      gatewayChains: new RoutingLRU(128), exactPaths: new RoutingLRU(128), capacityAlternatives: null,
    };
    root.capacityAlternatives.set(routeId, routers);
  }
  routers.routingStats = root.routingStats;
  return { ...context, routers };
}
function alternativesFor(context, pop, popIndex, prepare = preparePopModeChoice) {
  const cache = new Map();
  const alternative = routeId => {
    if (!routeId || context.routers.routeById.size < 2) return null;
    if (!cache.has(routeId)) {
      const alt = prepare({ ...alternateContext(context, routeId), pop, popIndex });
      alt.excludedRouteId = routeId; cache.set(routeId, alt);
    }
    return cache.get(routeId);
  };
  alternative.all = prepared => [...new Set(capacitySegments(prepared.transitPath).map(s => s.routeId)
    .filter(id => context.routers.routeById.get(id)?.capacityPerTrain > 0))].map(alternative).filter(Boolean);
  return alternative;
}
function allocatePrepared(prepared, fareQuote, ledger, chooser, alternative = () => null) {
  const raw = { ...prepared.rawInputs, transitCost: fareQuote?.total ?? prepared.rawInputs.transitCost };
  const choose = time => chooseModesFromMetrics(prepared.population, raw.pathfindingRules,
    modeChoiceMetrics({ ...raw, transitTime: time, rules: raw.pathfindingRules }), chooser);
  const baseline = choose(raw.transitTime), portions = [];
  const segments = capacitySegments(prepared.transitPath);
  let served = 0, rejectedQueueSeconds = null, rejectionReason = null;
  if (ledger && prepared.transitPath.available && segments.length && baseline.transit > 0) {
    while (served < baseline.transit) {
      let selected = prepared, quote = fareQuote;
      let offer = ledger.nextOffer(segments);
      if (!offer || offer.queueSeconds > 0) {
        const blocked = offer?.blockedRouteId ?? segments.find(s => !s.isWalking && !s.isDriving)?.routeId;
        for (const alt of alternative.all?.(prepared) ?? [alternative(blocked)]) if (alt?.transitPath.available) {
          const altOffer = ledger.nextOffer(capacitySegments(alt.transitPath));
          const value = incomeForPerson(Math.floor((prepared.population - 1) / 2), prepared.population, raw.pathfindingRules)
            / raw.pathfindingRules.HOURS_WORKED_PER_YEAR / 3600;
          const cost = (p,q,o) => o ? (p.rawInputs.transitTime + o.queueSeconds * raw.pathfindingRules.PERCEIVED_TIME.WAIT_MULTIPLIER) * value
            + (q?.total ?? p.rawInputs.transitCost) : Infinity;
          if (cost(alt, alt.fareQuote, altOffer) < cost(selected, quote, offer)) {
            selected = alt; quote = alt.fareQuote; offer = altOffer;
          }
        }
      }
      if (!offer) { rejectionReason = 'service-unavailable'; break; }
      const eligible = chooseModes({ ...selected.rawInputs, transitCost: quote?.total ?? selected.rawInputs.transitCost,
        transitTime: selected.rawInputs.transitTime + offer.queueSeconds * raw.pathfindingRules.PERCEIVED_TIME.WAIT_MULTIPLIER }).transit;
      const mass = Math.min(offer.seats, eligible - served, baseline.transit - served);
      if (!(mass > 0)) { rejectedQueueSeconds = offer.queueSeconds; rejectionReason = 'queued-transit-cost'; break; }
      ledger.commit(offer, mass); served += mass;
      portions.push({ mass, queueSeconds: offer.queueSeconds, departureTimes: offer.departureTimes,
        ...(selected.excludedRouteId ? { excludedRouteId: selected.excludedRouteId } : {}) });
    }
  } else if (baseline.transit > 0) {
    served = baseline.transit; portions.push({ mass: served, queueSeconds: 0 });
  }
  const modes = { ...baseline, transit: served };
  const lost = baseline.transit - served;
  if (lost > 0) {
    const fallback = chooseModes({ ...raw, population: lost, transitTime: Infinity });
    modes.driving += fallback.driving; modes.walking += fallback.walking; modes.unknown += fallback.unknown;
    if (ledger) ledger.stats.unservedPeople += lost;
  }
  return { modes, portions, baselineTransit: baseline.transit, rejectedQueueSeconds, rejectionReason };
}
function queuedLeg(leg, portion, rules) {
  if (!leg) return null;
  const queue = portion.queueSeconds;
  return { ...leg, totalSeconds: leg.totalSeconds + queue * rules.PERCEIVED_TIME.WAIT_MULTIPLIER,
    totalClockSeconds: leg.totalClockSeconds + queue, waitSeconds: leg.waitSeconds + queue,
    segments: (leg._nativeSegments ?? leg.segments ?? []).map((s,i) => {
      const departureTime = portion.departureTimes?.[i] ?? s.departureTime + queue;
      return { ...s, departureTime, arrivalTime: departureTime + s.arrivalTime - s.departureTime };
    }) };
}
function addPreparedModeChoice(result, prepared, fareQuote = prepared.fareQuote, modeChooser = directModeChooser, outcome = null, alternative = () => null) {
  const { rawInputs, stationRoutes } = prepared;
  const transitFare = Number.isFinite(fareQuote?.total) && fareQuote.total >= 0 ? fareQuote.total : rawInputs.transitCost;
  outcome ??= allocatePrepared(prepared, fareQuote, null, modeChooser);
  const modes = outcome.modes;
  result.popModeChoices[prepared.popId] = modes;
  if (result.modeChoiceCalculations) recordModeChoiceCalculation(result.modeChoiceCalculations, prepared, fareQuote, outcome, alternative);
  const key = `${prepared.homeTileId}|${prepared.workTileId}|${prepared.gatewayId}`;
  const total = result.totals.get(key) ?? { driving: 0, walking: 0, transit: 0, unknown: 0 };
  for (const mode of Object.keys(total)) total[mode] += modes[mode];
  result.totals.set(key, total); result.evaluatedPops++;
  if (modes.transit > 0 && prepared.transitPath.available && stationRoutes.length > 0) {
    const journeys = result.transitJourneys.get(key) ?? [];
    for (const portion of outcome.portions) {
      const selected = portion.excludedRouteId ? alternative(portion.excludedRouteId) : prepared;
      const quote = portion.excludedRouteId ? selected.fareQuote : fareQuote;
      journeys.push({ popId: prepared.popId, transitMass: portion.mass, stationRoutes: selected.stationRoutes,
        totalClockSeconds: selected.transitPath.totalClockSeconds + portion.queueSeconds,
        fare: quote?.total ?? transitFare, revenueByRoute: quote?.revenueByRoute, queueSeconds: portion.queueSeconds });
    }
    result.transitJourneys.set(key, journeys);
  }
  if (Number.isFinite(rawInputs.transitTime)) result.transitViablePops++;
}

/** Bulk computation reserves scheduled seats in chronological departure order. */
export function calculateCrossTileModeShares(input) {
  const steps = crossTileModeShareSteps(input);
  for (;;) {
    const next = steps.next();
    if (next.done) return next.value;
  }
}

/** Stable chronological allocation, with bounded progress between cohorts. */
export function* crossTileModeShareSteps(input, batchSize = 16) {
  const context = batchContext(input);
  const prepare = args => {
    const id = `${input.routingIntermediatePrefix ?? ''}${args.pop[0]}`;
    const route = args.routers.excludedRouteId;
    const receipt = input.routingIntermediates?.get(id, route);
    let reusedTransitPath = null;
    if (receipt) {
      reusedTransitPath = { ...receipt, popId: args.pop[0] };
      if (receipt.available) {
        const leg = receipt.continuousLeg;
        const tile = args.points[args.pop[2]].tileId;
        const rules = args.routers.rulesByTile[tile] ?? args.routers.defaultRules;
        const requested = popDepartureSeconds(args.pop, args.popFields, args.requestedDepartureSeconds);
        const seconds = leg.accessDriveSeconds || leg.accessWalkSeconds;
        let label = { stationId: leg.sourceStationId, currentRouteId: null, sourceStationId: leg.sourceStationId,
          actualTime: requested + seconds, perceivedSeconds: seconds * (leg.accessDriveSeconds > 0 ? 1 : rules.PERCEIVED_TIME.WALK_MULTIPLIER),
          accessWalkSeconds: leg.accessWalkSeconds, accessDriveSeconds: leg.accessDriveSeconds,
          transferWalkSeconds: 0, waitSeconds: 0, departureShiftSeconds: 0, inVehicleSeconds: 0,
          boarded: false, networkTileIds: [], parent: null, incomingEdge: null };
        for (const edge of leg.edges) label = advanceRouteLabel(label, edge, rules);
        reusedTransitPath.continuousLeg = finishRouteLeg(args.routers, label, leg.egressWalkSeconds, tile, requested, rules);
      }
    }
    const prepared = preparePopModeChoice({ ...args, reusedTransitPath });
    if (input.capacityOnly) input.routingIntermediates?.set(id, route, prepared.transitPath);
    return prepared;
  };
  const ledger = input.capacityLedger ?? (input.capacityOutcomes ? null : createTransitCapacityLedger({
    networkProfiles: input.networkProfiles, reservations: input.capacityBudget?.reservations }));
  const result = emptyModeShareResult();
  if (input.recordModeChoiceCalculations) result.modeChoiceCalculations = modeChoiceCalculations(input.networkProfiles);
  if (input.capacityOnly) result.capacityOutcomes = {};
  if (input.includeJourneyDetails) { result.journeyDetails = {}; result.choiceInputs = {}; }
  const pops = input.crossDemand.pops.map((pop, popIndex) => ({ pop, popIndex,
    departure: popDepartureSeconds(pop, context.popFields, context.requestedDepartureSeconds) }));
  pops.sort((a,b) => a.departure - b.departure || String(a.pop[0]).localeCompare(String(b.pop[0])));
  let completed = 0;
  for (const { popIndex, pop } of pops) {
    const prepared = prepare({ ...context, pop, popIndex });
    const alternative = alternativesFor(context, pop, popIndex, prepare);
    const outcome = input.capacityOutcomes?.[prepared.popId]
      ?? allocatePrepared(prepared, prepared.fareQuote, ledger, context.routers.modeChooser, alternative);
    if (input.capacityOnly) {
      result.capacityOutcomes[prepared.popId] = outcome;
      if (++completed % batchSize === 0 || completed === pops.length) yield { completed, popId: pop[0] };
      continue;
    }
    addPreparedModeChoice(result, prepared, prepared.fareQuote, context.routers.modeChooser, outcome, alternative);
    if (input.includeJourneyDetails) result.choiceInputs[prepared.popId] = {
      walkingTime: prepared.rawInputs.walkTime, walkingDistance: prepared.rawInputs.walkTime * WALK_SPEED_MPS,
      drivingTimeMultiplier: prepared.rawInputs.drivingTimeMultiplier,
    };
    const leg = prepared.transitPath.continuousLeg;
    if (input.includeJourneyDetails && leg?.available && outcome.portions.length) {
      const portions = outcome.portions.map(p => {
        const selected = p.excludedRouteId ? alternative(p.excludedRouteId) : prepared;
        return { mass: p.mass, ...queuedLeg(selected.transitPath.continuousLeg, p, prepared.rawInputs.pathfindingRules),
          fare: selected.fareQuote?.total ?? prepared.rawInputs.transitCost };
      });
      const weighted = field => portions.reduce((n,p) => n + p[field] * p.mass,0) / outcome.modes.transit;
      result.journeyDetails[prepared.popId] = { ...portions[0], portions,
        totalSeconds: weighted('totalSeconds'), totalClockSeconds: weighted('totalClockSeconds'), waitSeconds: weighted('waitSeconds'), fare: weighted('fare') };
    }
    if (++completed % batchSize === 0 || completed === pops.length) yield { completed, popId: pop[0] };
  }
  return { ...result, capacityVersion: TRANSIT_CAPACITY_VERSION,
    capacityReservations: ledger?.reservations() ?? [], capacityStats: ledger ? { ...ledger.stats } : null,
    routingStats: { ...context.routers.routingStats } };
}

/** Route in the worker first; the host supplies authoritative native fare totals in one batch. */
export function prepareCrossTileModeShares(input) {
  return createCrossTileModeSharePreparation(input)(input.crossDemand.pops);
}

/** One immutable routing context per worker; batches share bounded searches. */
export function createCrossTileModeSharePreparation(input) {
  const context = batchContext({ ...input, journeyFare: null });
  let first = true;
  return (pops, onProgress = () => {}) => {
    const before = first ? {} : { ...context.routers.routingStats };
    first = false;
    const entries = [];
    const requests = new Map();
    const stationIds = new Set();
    for (const [popIndex, pop] of pops.entries()) {
      const prepared = preparePopModeChoice({ ...context, pop, popIndex });
      const alternate = alternativesFor(context, pop, popIndex);
      prepared.alternatives = alternate.all(prepared);
      for (const candidate of [prepared, ...prepared.alternatives]) {
        if (candidate.transitPath.available && candidate.stationRoutes.length > 0) {
          candidate.fareKey = JSON.stringify(candidate.stationRoutes);
          if (!requests.has(candidate.fareKey)) {
            requests.set(candidate.fareKey, { key: candidate.fareKey, stationRoutes: candidate.stationRoutes });
            for (const route of candidate.stationRoutes) {
              stationIds.add(route.stationIds[0]); stationIds.add(route.stationIds.at(-1));
            }
          }
        }
      }
      if (input.recordModeChoiceCalculations) for (const candidate of [prepared, ...prepared.alternatives])
        candidate.calculationPath = packCalculationPath(candidate.transitPath);
      for (const candidate of [prepared, ...prepared.alternatives]) candidate.transitPath = {
        available: candidate.transitPath.available, totalClockSeconds: candidate.transitPath.totalClockSeconds, capacitySegments: capacitySegments(candidate.transitPath) };
      entries.push(prepared);
      onProgress({ completed: popIndex + 1, popId: pop[0] });
    }
    entries.sort((a,b) => a.requestedDepartureSeconds - b.requestedDepartureSeconds || String(a.popId).localeCompare(String(b.popId)));
    const preparedBatch = { entries, networkProfiles: input.networkProfiles, capacityBudget: input.capacityBudget,
      recordModeChoiceCalculations: input.recordModeChoiceCalculations, fareRequests: [...requests.values()],
      stations: [...stationIds].map(id => { const station = context.routers.stationById.get(id); return [id, { id, coords: station.coords }]; }),
      routingStats: Object.fromEntries(Object.entries(context.routers.routingStats).map(([key, value]) =>
        [key, typeof value === 'number' ? value - (Number(before[key]) || 0) : value])),
    };
    Object.defineProperty(preparedBatch, 'modeChooser', { value: context.routers.modeChooser });
    return preparedBatch;
  };
}

export function finishCrossTileModeShares(prepared, fareQuotes = new Map()) {
  const result = emptyModeShareResult();
  if (prepared.recordModeChoiceCalculations) result.modeChoiceCalculations = modeChoiceCalculations(prepared.networkProfiles);
  const ledger = createTransitCapacityLedger({ networkProfiles: prepared.networkProfiles, reservations: prepared.capacityBudget?.reservations });
  for (const entry of prepared.entries) {
    const quote = fareQuotes.get(entry.fareKey) ?? entry.fareQuote;
    for (const alt of entry.alternatives ?? []) alt.fareQuote = fareQuotes.get(alt.fareKey) ?? alt.fareQuote;
    const alternative = id => entry.alternatives?.find(alt => alt.excludedRouteId === id);
    alternative.all = () => entry.alternatives ?? [];
    const outcome = allocatePrepared(entry, quote, ledger, prepared.modeChooser, alternative);
    addPreparedModeChoice(result, entry, quote, prepared.modeChooser, outcome, alternative);
  }
  return { ...result, capacityVersion: TRANSIT_CAPACITY_VERSION, capacityReservations: ledger.reservations(),
    capacityStats: { ...ledger.stats }, routingStats: prepared.routingStats };
}
