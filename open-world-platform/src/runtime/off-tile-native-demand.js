import { createTransitCapacityLedger, TRANSIT_CAPACITY_VERSION, beginCapacityEvaluation } from './transit-capacity.js';
import { calculateCrossTileModeShares, crossTileModeShareSteps, createBoundedCrossTileRoutingCache, createRoutingSnapshot, CROSS_ROUTING_CACHE_VERSION } from './cross-tile-mode-choice.js';
import { aggregateCompletedCommutes } from './completed-commute-aggregation.js';
import { fareSegmentsFromStationRoutes, quoteJourneyFare, createJourneyFareQuote } from './journey-fare.js';
import { createIncrementalNativeDemandProfileMerger } from './incremental-commute-aggregation.js';
import { mergeDemandExtensions } from './demand-extension-state.js';
import { createNativeRoutingIntermediates } from './native-routing-intermediates.js';
import {
  calculateNativeRevenueProfile,
  createNativeTopologyFinancePolicy,
  deterministicNativeDepartureTimes,
  NATIVE_RIDERSHIP_RECORDING_VERSION,
} from './native-finance-model.js';

export const OFF_TILE_NATIVE_DEMAND_SCHEMA_VERSION = 8;
const EVALUATOR_SCHEMA_VERSION = OFF_TILE_NATIVE_DEMAND_SCHEMA_VERSION;
const POP_FIELDS = Object.freeze([
  'id', 'mass', 'homeIndex', 'workIndex', 'gatewayIndex',
  'drivingSeconds', 'drivingDistance', 'homeDepartureTime', 'workDepartureTime',
]);

/**
 * Project evaluator input to the smallest structured-clone payload that keeps
 * fare calculation behavior identical. Native Ledger and topology fields are
 * deliberately excluded from this off-tile estimation seam.
 */
export function projectOffTileNativeDemandTransferInput(input) {
  const nativeState = input?.globalNativeState;
  if (!nativeState) return input;
  return {
    ...input,
    globalNativeState: {
      routes: (nativeState.routes ?? []).map((route) => ({
        id: route.id,
        tempParentId: route.tempParentId ?? null,
      })),
      fareGroups: (nativeState.fareGroups ?? []).map((group) => ({
        id: group.id,
        fareSystem: group.fareSystem,
        flatFare: group.flatFare,
        routeFares: group.routeFares,
        routeIds: group.routeIds,
        transferPolicy: group.transferPolicy,
        chargeOnInterGroupTransfer: group.chargeOnInterGroupTransfer,
        boardingCharge: group.boardingCharge,
        perKmRate: group.perKmRate,
        fareCap: group.fareCap,
      })),
    },
  };
}

function stableValue(value) {
  if (Array.isArray(value)) return value.map(stableValue);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map((key) => [key, stableValue(value[key])]));
  }
  return value;
}

function hashText(value) {
  let hash = 2_166_136_261;
  for (const character of String(value)) {
    hash ^= character.charCodeAt(0);
    hash = Math.imul(hash, 16_777_619);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

function demandFingerprint(demand) {
  // Feed short rows into the hash; never build a tile-sized concatenated string.
  let hash = 2_166_136_261;
  const append = value => { for (const character of value) {
    hash ^= character.charCodeAt(0); hash = Math.imul(hash, 16_777_619);
  } };
  append(`${demand?.points?.length ?? 0}|${demand?.pops?.length ?? 0}`);
  for (const point of demand?.points ?? []) {
    append(`|${point?.id}:${point?.location?.[0]},${point?.location?.[1]}:${point?.residents ?? 0}:${point?.jobs ?? 0}`);
  }
  for (const pop of demand?.pops ?? []) {
    append(`|${pop?.id}:${pop?.size}:${pop?.residenceId}:${pop?.jobId}:${pop?.drivingSeconds}:${pop?.drivingDistance}`);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

function scopedFarePolicy(farePolicy, network) {
  const routeIds = new Set((network?.routes ?? []).map((route) => String(route?.id)));
  const groups = (farePolicy?.fareGroups ?? []).filter((group) => {
    const groupRoutes = group?.routeIds ?? Object.keys(group?.routeFares ?? {});
    // A global/default group applies to every local route.  Otherwise a fare
    // edit only invalidates tiles carrying one of the group's routes.
    return !groupRoutes.length || groupRoutes.some((id) => routeIds.has(String(id)));
  });
  return {
    fare: farePolicy?.fare ?? 0,
    fareGroups: groups,
  };
}

export function deterministicNetworkProfile(profile) {
  return {
    ...profile,
    routes: (profile?.routes ?? []).map((route) => ({
      ...route,
      serviceCount: route.configuredServiceCount ?? route.serviceCount ?? 0,
      departureAnchorsByNode: {},
    })),
  };
}

export function offTileNativeDemandContextKey({
  tileId,
  networkProfile,
  farePolicy = {},
  financeOwnedRouteIds = [],
  demandRevisionKey = null,
  capacityBudget = null,
}) {
  const network = deterministicNetworkProfile(networkProfile ?? {
    schemaVersion: 1, tileId, stations: [], routes: [], activeRouteIds: [], pathfindingRules: {},
    structuralSignature: `${tileId}:empty`,
  });
  const localRouteIds = new Set((network.routes ?? []).map((route) => String(route?.id)));
  return hashText(JSON.stringify(stableValue({
    routingVersion: CROSS_ROUTING_CACHE_VERSION,
    evaluatorSchemaVersion: EVALUATOR_SCHEMA_VERSION,
    tileId,
    demandRevisionKey,
    capacityBudget,
    network: network.structuralSignature ?? network.signature ?? null,
    pathfindingRules: network.pathfindingRules ?? {},
    farePolicy: scopedFarePolicy(farePolicy, network),
    financeOwnedRouteIds: [...financeOwnedRouteIds]
      .map(String).filter((routeId) => localRouteIds.has(routeId)).sort(),
  })));
}

function normalizeDemand(tileId, demand, preserveDepartures = false, pointData = null) {
  const pointIndex = pointData?.pointIndex ?? new Map();
  const points = pointData?.points ?? [];
  const locations = pointData?.locations ?? new Map();
  for (const point of pointData ? [] : demand?.points ?? []) {
    if (!point?.id || !Array.isArray(point.location) || point.location.length < 2) continue;
    pointIndex.set(String(point.id), points.length);
    locations.set(String(point.id), point.location);
    points.push([
      String(point.id), Number(point.location[0]), Number(point.location[1]), tileId,
      Number(point.residents) || 0, Number(point.jobs) || 0,
    ]);
  }
  const pops = [];
  const sourceById = new Map();
  let skippedPops = 0;
  for (const pop of demand?.pops ?? []) {
    const homeIndex = pointIndex.get(String(pop?.residenceId));
    const workIndex = pointIndex.get(String(pop?.jobId));
    const mass = Number(pop?.size);
    if (!pop?.id || homeIndex == null || workIndex == null || !(mass > 0)) {
      skippedPops++;
      continue;
    }
    const departures = deterministicNativeDepartureTimes(pop.id);
    if (preserveDepartures) {
      for (const key of ['homeDepartureTime', 'workDepartureTime']) {
        if (Number.isFinite(pop[key])) departures[key] = pop[key];
      }
    }
    pops.push([
      String(pop.id), mass, homeIndex, workIndex, 0,
      Number(pop.drivingSeconds), Number(pop.drivingDistance),
      departures.homeDepartureTime, departures.workDepartureTime,
    ]);
    sourceById.set(String(pop.id), departures);
  }
  return {
    demand: {
      schemaVersion: 1,
      tileId,
      gateways: ['local'],
      points,
      pops,
      popFields: POP_FIELDS,
      drivingModel: { provider: 'packaged-native-demand', label: 'build-time road router' },
    },
    sourceById,
    pointData: { pointIndex, points, locations },
    skippedPops,
  };
}

function modeTotals(popModeChoices) {
  const totals = { driving: 0, walking: 0, transit: 0, unknown: 0 };
  for (const modes of Object.values(popModeChoices ?? {})) {
    for (const mode of Object.keys(totals)) totals[mode] += Number(modes?.[mode]) || 0;
  }
  return totals;
}

function fareQuoteFor({ stationRoutes, stationById, farePolicy, globalNativeState }) {
  const segments = fareSegmentsFromStationRoutes(stationRoutes, stationById);
  return quoteJourneyFare({
    segments,
    fareGroups: globalNativeState?.fareGroups?.length
      ? globalNativeState.fareGroups
      : farePolicy?.fareGroups ?? [],
    routes: globalNativeState?.routes ?? [],
    legacyFare: Number(farePolicy?.fare) || 0,
  });
}

function* syntheticNativePops(calculated, sourceById, returnCalculated) {
  for (const [direction, result] of [['homeToWork', calculated], ['workToHome', returnCalculated]]) {
    for (const journeys of result.transitJourneys.values()) for (const journey of journeys) yield {
      id: String(journey.popId), ...sourceById.get(String(journey.popId)), commutes: {
        [direction]: { modeChoice: { transit: journey.transitMass }, transitCost: journey.fare,
          transitTime: journey.totalClockSeconds,
          transitPaths: [{ fareCost: journey.fare, totalTime: journey.totalClockSeconds,
            segments: journey.stationRoutes.map(({ routeId, stationIds }) => ({ routeId, stationIds })) }],
        },
      },
    };
  }
}

function ridershipByRoute(calculated) {
  const result = {};
  for (const journeys of calculated.transitJourneys.values()) for (const journey of journeys) {
    for (const routeId of new Set(journey.stationRoutes.map((entry) => entry.routeId).filter(Boolean))) {
      result[routeId] = (result[routeId] ?? 0) + journey.transitMass;
    }
  }
  return Object.fromEntries(Object.entries(result).map(([routeId, riders]) => [routeId, Math.round(riders)]));
}

/**
 * Evaluate one installed tile's native demand without adopting that tile into
 * Subway Builder's singleton store. The result is compact and cacheable.
 */
function evaluateBatch({
  worldId,
  routingCache = createBoundedCrossTileRoutingCache(),
  tileId,
  demand,
  networkProfile,
  farePolicy = {},
  globalNativeState = null,
  financeOwnedRouteIds = [],
  existingProfile = null,
  includeAssignments = false,
  pointData = null,
  prepared = null,
}) {
  if (!tileId) throw new Error('Off-tile native demand requires a tile id');
  if (!Array.isArray(demand?.points) || !Array.isArray(demand?.pops)) {
    throw new Error(`Invalid native demand package: ${tileId}`);
  }
  const network = prepared?.network ?? deterministicNetworkProfile(networkProfile ?? {
    schemaVersion: 1, tileId, stations: [], routes: [], activeRouteIds: [], pathfindingRules: {},
    structuralSignature: `${tileId}:empty`,
  });
  const contextKey = prepared?.contextKey ?? offTileNativeDemandContextKey({
    tileId, networkProfile: network, farePolicy, financeOwnedRouteIds,
  });
  const evaluationKey = prepared?.evaluationKey ?? hashText(JSON.stringify(stableValue({
    contextKey,
    demand: demandFingerprint(demand),
  })));
  if (!includeAssignments && existingProfile?.source === 'off-tile-estimator'
    && existingProfile?.evaluationKey === evaluationKey) {
    return { status: 'cached', profile: structuredClone(existingProfile) };
  }

  const normalized = normalizeDemand(tileId, demand, includeAssignments, pointData);
  const evaluateDirection = (crossDemand, direction) => calculateCrossTileModeShares({
    routingIntermediates: prepared?.routingIntermediates, routingIntermediatePrefix: `${direction}:`,
    capacityLedger: prepared?.capacityLedger,
    capacityOutcomes: prepared?.capacityOutcomes ? Object.fromEntries(crossDemand.pops.map(p => [p[0], prepared.capacityOutcomes[`${direction}:${p[0]}`]])) : null,
    worldId, routingCache,
    includeJourneyDetails: includeAssignments,
    crossDemand,
    networkProfiles: prepared?.routingSnapshot?.profiles ?? { [tileId]: network },
    routingSnapshot: prepared?.routingSnapshot,
    gatewayCatalog: {},
    fare: Number(farePolicy?.fare) || 0,
    journeyFare: prepared?.routingFareQuote ? (stationRoutes, stationById) => prepared.routingFareQuote({
      segments: fareSegmentsFromStationRoutes(stationRoutes, stationById),
    }) : (stationRoutes, stationById) => fareQuoteFor({
      stationRoutes, stationById, farePolicy, globalNativeState,
    }),
  });
  const calculated = evaluateDirection(normalized.demand, 'out');
  // Native 1.7 permits driving to the first station in either direction but
  // never driving from the final station. Reusing the outward choice for the
  // return journey invents riders when the home is beyond walking catchment.
  const returnCalculated = evaluateDirection({ ...normalized.demand,
    pops: normalized.demand.pops.map(([id,mass,home,work,gateway,seconds,distance,hd,wd]) =>
      [id,mass,work,home,gateway,seconds,distance,wd,hd]),
  }, 'return');
  const revenue = calculateNativeRevenueProfile(
    syntheticNativePops(calculated, normalized.sourceById, returnCalculated),
    {
      financeOwnedRouteIds,
      fareGroups: globalNativeState?.fareGroups ?? farePolicy?.fareGroups ?? [],
      routes: globalNativeState?.routes ?? [],
      legacyFare: Number(farePolicy?.fare) || 0,
      journeyFareQuote: prepared?.financeFareQuote,
    },
  );
  const profile = {
    ...revenue,
    transitPopulation: Object.keys(calculated.popModeChoices).reduce((n,id) => n + Math.max(calculated.popModeChoices[id].transit, returnCalculated.popModeChoices[id]?.transit ?? 0),0),
    capacityVersion: TRANSIT_CAPACITY_VERSION, capacityReservations: [],
    tileId,
    source: 'off-tile-estimator',
    evaluatorSchemaVersion: EVALUATOR_SCHEMA_VERSION,
    contextKey,
    evaluationKey,
    networkSignature: network.structuralSignature ?? network.signature ?? null,
    evaluatedPops: calculated.evaluatedPops,
    skippedPops: normalized.skippedPops,
    transitViablePops: calculated.transitViablePops,
    modeChoicePopulation: modeTotals(calculated.popModeChoices),
    ridershipByRoute: ridershipByRoute(calculated),
    routingStats: calculated.routingStats,
    accountingOwnership: createNativeTopologyFinancePolicy(),
  };
  return { status: 'evaluated', profile,
    ...(includeAssignments ? { assignments: nativeDemandAssignments(demand, normalized.sourceById, calculated, returnCalculated,
      normalized.pointData.locations) } : {}),
  };
}

// Native demand cards and map highlights consume these fields directly. Keep
// both directions, including walking/driving-only pops and access/transfer legs.
function nativeDemandAssignments(demand, sources, outward, homeward, points) {
  return demand.pops.map(pop => {
    const source = sources.get(String(pop.id)) ?? pop;
    const commutes = {};
    for (const [direction, result] of [['homeToWork', outward], ['workToHome', homeward]]) {
      const home = direction === 'homeToWork';
      const origin = points.get(String(home ? pop.residenceId : pop.jobId));
      const destination = points.get(String(home ? pop.jobId : pop.residenceId));
      const leg = result.journeyDetails?.[pop.id];
      const choiceInputs = result.choiceInputs?.[pop.id];
      const departure = source[home ? 'homeDepartureTime' : 'workDepartureTime'] ?? 0;
      const paths = (leg?.portions ?? (leg ? [leg] : [])).map(portion => {
        const segments = [];
        for (const segment of portion?.segments ?? []) {
          const previous = segments.at(-1);
          if (previous && !segment.isWalking && !segment.isDriving && previous.routeId === segment.routeId
            && previous.toStopId === segment.fromStopId) {
            previous.toStopId = segment.toStopId;
            previous.toStopCoords = segment.toStopCoords;
            previous.arrivalTime = segment.arrivalTime;
            previous.stationIds.push(segment.toStopId);
          } else segments.push({ ...segment, stationIds: [segment.fromStopId, segment.toStopId] });
        }
        if (segments.length) {
          const first = segments[0], last = segments.at(-1);
          const access = portion.accessDriveSeconds || portion.accessWalkSeconds;
          segments.unshift({ routeId: portion.accessDriveSeconds ? 'driving' : 'walking',
            fromStopId: 'origin', toStopId: first.fromStopId,
            fromStopCoords: origin, toStopCoords: first.fromStopCoords,
            departureTime: departure, arrivalTime: departure + access,
            isWalking: !portion.accessDriveSeconds, isDriving: Boolean(portion.accessDriveSeconds) });
          segments.push({ routeId: 'walking', fromStopId: last.toStopId, toStopId: 'destination',
            fromStopCoords: last.toStopCoords, toStopCoords: destination,
            departureTime: last.arrivalTime, arrivalTime: last.arrivalTime + portion.egressWalkSeconds,
            isWalking: true, isDriving: false });
        }
        return { segments, population: portion.mass,
          totalTime: portion.totalClockSeconds, perceivedTime: portion.totalSeconds, fareCost: portion.fare,
          transfers: Math.max(0, portion.stationRoutes.length - 1),
          timeBreakdown: { inVehicle: portion.networkSeconds,
            walk: portion.accessWalkSeconds + portion.transferWalkSeconds + portion.egressWalkSeconds,
            drive: portion.accessDriveSeconds, wait: portion.waitSeconds, departureShift: portion.departureShiftSeconds },
        };
      }).filter(path => path.segments.length);
      commutes[direction] = {
        modeChoice: result.popModeChoices[pop.id] ?? { walking: 0, driving: 0, transit: 0, unknown: pop.size },
        walking: { time: choiceInputs?.walkingTime ?? 0, distance: choiceInputs?.walkingDistance ?? 0 },
        transitTime: leg?.totalSeconds ?? null, transitCost: leg?.fare ?? null,
        drivingTimeMultiplier: choiceInputs?.drivingTimeMultiplier ?? 1,
        transitPaths: paths,
      };
    }
    return { id: pop.id, homeDepartureTime: source.homeDepartureTime, workDepartureTime: source.workDepartureTime, commutes };
  });
}

export const NATIVE_DEMAND_BATCH_VERSION = 'native-demand-batches-v2-capacity';
export const NATIVE_DEMAND_BATCH_SIZE = 128;

// One graph and point index, but only one small batch of direction results,
// choice inputs and synthetic finance pops. Consumers may persist each batch
// before requesting the next without retaining all native-shaped assignments.
export function* nativeDemandEvaluationBatches(input) {
  const { tileId } = input;
  const demand = mergeDemandExtensions(input.demand, input.demandExtensions ?? [], input.demandOwnership ?? null);
  if (!Array.isArray(demand?.pops) || !Array.isArray(demand?.points)) throw new Error(`Invalid native demand package: ${tileId}`);
  const size = Math.max(1, Math.min(4096, Math.floor(input.batchSize ?? NATIVE_DEMAND_BATCH_SIZE)));
  const pointById = new Map(demand.points.map(point => [String(point.id), point]));
  const routingCache = input.routingCache ?? createBoundedCrossTileRoutingCache();
  const routingIntermediates = createNativeRoutingIntermediates(input.routingIntermediateOptions);
  try {
    const contextKey = offTileNativeDemandContextKey(input);
    const evaluationKey = hashText(JSON.stringify(stableValue({ contextKey, demand: demandFingerprint(demand), capacityBudget: input.capacityBudget ?? null })));
    const prepared = { contextKey, evaluationKey, routingIntermediates,
      network: input.networkProfile ? deterministicNetworkProfile(input.networkProfile) : null };
    if (prepared.network) prepared.routingSnapshot = createRoutingSnapshot({ [tileId]: prepared.network });
    const routes = input.globalNativeState?.routes ?? [];
    const routingFareGroups = input.globalNativeState?.fareGroups?.length ? input.globalNativeState.fareGroups : input.farePolicy?.fareGroups ?? [];
    const financeFareGroups = input.globalNativeState?.fareGroups ?? input.farePolicy?.fareGroups ?? [];
    const legacyFare = Number(input.farePolicy?.fare) || 0;
    prepared.routingFareQuote = createJourneyFareQuote({ routes, fareGroups: routingFareGroups, legacyFare });
    prepared.financeFareQuote = routingFareGroups === financeFareGroups ? prepared.routingFareQuote
      : createJourneyFareQuote({ routes, fareGroups: financeFareGroups, legacyFare });
    if (!input.includeAssignments && input.existingProfile?.source === 'off-tile-estimator'
      && input.existingProfile.evaluationKey === evaluationKey) {
      yield { status: 'cached', profile: structuredClone(input.existingProfile) };
      return;
    }
    prepared.capacityLedger = createTransitCapacityLedger({ networkProfiles: prepared.routingSnapshot?.profiles,
      reservations: input.capacityBudget?.reservations });
    if (prepared.network?.routes?.some(r => r.capacityPerTrain > 0)) {
      // First pass retains only modes and compact departure times. Both commute
      // directions compete chronologically before bounded assignment batches.
      const normalized = normalizeDemand(tileId, demand, input.includeAssignments);
      const events = normalized.demand.pops.flatMap(p => [
        [`out:${p[0]}`, ...p.slice(1)],
        [`return:${p[0]}`, p[1], p[3], p[2], p[4], p[5], p[6], p[8], p[7]],
      ]);
      const allocationSteps = crossTileModeShareSteps({ worldId: input.worldId, routingCache,
        crossDemand: { ...normalized.demand, pops: events }, networkProfiles: prepared.routingSnapshot.profiles,
        routingSnapshot: prepared.routingSnapshot, capacityLedger: prepared.capacityLedger, capacityOnly: true,
        routingIntermediates,
        fare: legacyFare, journeyFare: (stationRoutes, stationById) => prepared.routingFareQuote({
          segments: fareSegmentsFromStationRoutes(stationRoutes, stationById) }), gatewayCatalog: {} });
      for (;;) {
        const next = allocationSteps.next();
        if (next.done) { prepared.capacityOutcomes = next.value.capacityOutcomes; break; }
        if (input.routingProgress) yield { progress: { phase: 'native-capacity', ...next.value } };
      }
    }
    for (let offset = 0; offset < Math.max(1, demand.pops.length); offset += size) {
      const pops = demand.pops.slice(offset, offset + size);
      const ids = new Set();
      for (const pop of pops) { ids.add(String(pop.residenceId)); ids.add(String(pop.jobId)); }
      const points = [...ids].map(id => pointById.get(id)).filter(Boolean);
      const result = evaluateBatch({ ...input, existingProfile: null, routingCache, prepared,
        demand: { points, pops } });
      result.profile.evaluationKey = evaluationKey;
      result.profile.demandRevisionKey = input.demandRevisionKey ?? null;
      if (offset + size >= demand.pops.length) {
        result.profile.capacityReservations = prepared.capacityLedger.reservations();
        result.profile.capacityStats = { ...prepared.capacityLedger.stats };
      }
      input.onBatch?.(pops.length);
      yield result;
    }
  } finally {
    routingIntermediates.clear();
    if (!input.routingCache) routingCache.clear();
  }
}

export function mergeNativeDemandProfiles(target, profile) {
  if (!target) return profile;
  const add = (a, b) => { for (const [key, value] of Object.entries(b ?? {})) a[key] = (a[key] ?? 0) + value; };
  for (const key of ['transitPopulation', 'dailyRevenue', 'customCrossTileRevenue', 'nativeRevenue',
    'evaluatedPops', 'skippedPops', 'transitViablePops']) target[key] += profile[key];
  if (profile.capacityReservations?.length) target.capacityReservations = [...(target.capacityReservations ?? []), ...profile.capacityReservations];
  if (profile.capacityStats) target.capacityStats = { ...profile.capacityStats };
  add(target.modeChoicePopulation, profile.modeChoicePopulation);
  add(target.ridershipByRoute, profile.ridershipByRoute);
  const retainedSearchLabels = Math.max(target.routingStats.retainedSearchLabels ?? 0, profile.routingStats.retainedSearchLabels ?? 0);
  add(target.routingStats, profile.routingStats);
  target.routingStats.retainedSearchLabels = retainedSearchLabels;
  for (let i = 0; i < 24; i++) {
    const a = target.hourly[i], b = profile.hourly[i];
    a.revenue += b.revenue;
    add(a.revenueByRoute, b.revenueByRoute);
    if (b.financeOwnedRevenue != null) a.financeOwnedRevenue = (a.financeOwnedRevenue ?? 0) + b.financeOwnedRevenue;
    if (b.financeOwnedRevenueByRoute) add(a.financeOwnedRevenueByRoute ??= {}, b.financeOwnedRevenueByRoute);
    if (b.completedCommutes) {
      a.completedCommutes ??= [];
      for (const commute of b.completedCommutes) a.completedCommutes.push(commute);
    }
  }
  // Batches arrive pre-aggregated but share group keys across batch
  // boundaries; re-summarize so the merged profile stays bounded.
  for (let i = 0; i < 24; i++) {
    const bucket = target.hourly[i];
    if (Array.isArray(bucket?.completedCommutes) && bucket.completedCommutes.length > 1) {
      bucket.completedCommutes = aggregateCompletedCommutes(bucket.completedCommutes);
    }
  }
  return target;
}

export function evaluateOffTileNativeDemand(input) {
  const transaction = input.capacityBudget ? null : beginCapacityEvaluation(input);
  input = transaction?.input ?? input;
  const merge = createIncrementalNativeDemandProfileMerger();
  const routingCache = input.routingCache ?? createBoundedCrossTileRoutingCache();
  let profile = null;
  const assignments = input.includeAssignments ? [] : null;
  try {
    for (const batch of nativeDemandEvaluationBatches({ ...input, routingCache })) {
      profile = merge(profile, batch.profile);
      if (assignments) for (const assigned of batch.assignments) assignments.push(assigned);
    }
    const cached = !input.includeAssignments && input.existingProfile?.source === 'off-tile-estimator'
      && input.existingProfile.evaluationKey === profile.evaluationKey;
    const result = { status: cached ? 'cached' : 'evaluated', profile: merge.finalize(profile), ...(assignments ? { assignments } : {}) };
    transaction?.commit(result);
    return result;
  } finally { merge.dispose(); if (!input.routingCache) routingCache.clear(); }
}

export function isCurrentOffTileNativeDemandProfile(profile, { activeTile = false } = {}) {
  return (profile?.source === 'off-tile-estimator' || (activeTile && profile?.source === 'active-tile-prepared'))
    && profile?.evaluatorSchemaVersion === EVALUATOR_SCHEMA_VERSION
    && profile?.ridershipRecording === NATIVE_RIDERSHIP_RECORDING_VERSION
    && typeof profile?.contextKey === 'string'
    && profile.contextKey.length > 0
    && typeof profile?.evaluationKey === 'string'
    && profile.evaluationKey.length > 0;
}
