// Disposable calculation receipts: numeric tuples keep every cross-demand
// cohort explainable without retaining worker graphs or seat ledgers.
export const CROSS_MODE_CHOICE_CALCULATION_VERSION = 'cross-mode-choice-calculation-v1';
const finiteOrNull = value => Number.isFinite(value) ? value : null;

function packLeg(leg) {
  return leg ? [Boolean(leg.available), leg.reason ?? null, leg.networkTileId ?? null,
    leg.originStationId ?? null, leg.destinationStationId ?? null,
    leg.accessWalkSeconds ?? 0, leg.accessDriveSeconds ?? 0, leg.egressWalkSeconds ?? 0,
    leg.transferWalkSeconds ?? 0, leg.waitSeconds ?? 0, leg.departureShiftSeconds ?? 0,
    leg.networkSeconds ?? 0, finiteOrNull(leg.totalClockSeconds), finiteOrNull(leg.totalSeconds),
    (leg.routes ?? []).map(route => route.routeId), Boolean(leg.usesNetworkConnection)] : null;
}

export function packCalculationPath(path) {
  return [Boolean(path.available), path.reason ?? null, Boolean(path.continuous),
    finiteOrNull(path.totalClockSeconds), finiteOrNull(path.totalSeconds),
    packLeg(path.continuousLeg), packLeg(path.homeLeg), packLeg(path.intermediateLeg), packLeg(path.workLeg),
    finiteOrNull(path.homeSegmentSeconds), finiteOrNull(path.intermediateSegmentSeconds), finiteOrNull(path.workSegmentSeconds)];
}

export function unpackCalculationPath(row, networkProfiles) {
  const stations = new Map(), routes = new Map();
  for (const profile of Object.values(networkProfiles ?? {})) {
    for (const station of profile.stations ?? []) stations.set(station.id, station);
    for (const route of profile.routes ?? []) routes.set(route.id, route);
  }
  const leg = r => r ? { available: r[0], reason: r[1], networkTileId: r[2],
    originStationId: r[3], destinationStationId: r[4],
    originStationName: stations.get(r[3])?.name ?? null, destinationStationName: stations.get(r[4])?.name ?? null,
    accessWalkSeconds: r[5], accessDriveSeconds: r[6], egressWalkSeconds: r[7], transferWalkSeconds: r[8],
    waitSeconds: r[9], departureShiftSeconds: r[10], networkSeconds: r[11], totalClockSeconds: r[12], totalSeconds: r[13],
    routes: r[14].map(id => { const route = routes.get(id), name = route?.fullName ?? route?.name, bullet = route?.bullet;
      return { routeId: id, name: name ?? null, bullet: bullet ?? null, label: bullet && name && bullet !== name ? `${bullet} — ${name}` : name ?? bullet ?? id }; }),
    usesNetworkConnection: r[15] } : null;
  return { available: row[0], reason: row[1], continuous: row[2], totalClockSeconds: row[3], totalSeconds: row[4],
    continuousLeg: leg(row[5]), homeLeg: leg(row[6]), intermediateLeg: leg(row[7]), workLeg: leg(row[8]),
    homeSegmentSeconds: row[9], intermediateSegmentSeconds: row[10], workSegmentSeconds: row[11] };
}

export function recordModeChoiceCalculation(calculations, prepared, quote, outcome, alternative) {
  const raw = prepared.rawInputs, served = outcome.modes.transit;
  const assigned = new Map();
  let queue = 0, perceived = 0, clock = 0, fare = 0;
  for (const portion of outcome.portions) {
    const selected = portion.excludedRouteId ? alternative(portion.excludedRouteId) : prepared;
    const selectedQuote = portion.excludedRouteId ? selected.fareQuote : quote;
    queue += portion.mass * portion.queueSeconds;
    perceived += portion.mass * (selected.rawInputs.transitTime + portion.queueSeconds * raw.pathfindingRules.PERCEIVED_TIME.WAIT_MULTIPLIER);
    clock += portion.mass * (selected.transitPath.totalClockSeconds + portion.queueSeconds);
    fare += portion.mass * (selectedQuote?.total ?? selected.rawInputs.transitCost);
    const key = selected.excludedRouteId ?? '';
    const path = assigned.get(key) ?? [0, selected.calculationPath ?? packCalculationPath(selected.transitPath), 0, 0, 0, 0];
    path[0] += portion.mass;
    path[2] += portion.mass * portion.queueSeconds;
    path[3] += portion.mass * (selected.transitPath.totalClockSeconds + portion.queueSeconds);
    path[4] += portion.mass * (selected.rawInputs.transitTime + portion.queueSeconds * raw.pathfindingRules.PERCEIVED_TIME.WAIT_MULTIPLIER);
    path[5] += portion.mass * (selectedQuote?.total ?? selected.rawInputs.transitCost);
    assigned.set(key, path);
  }
  const estimator = prepared.drivingEstimator;
  let estimatorIndex = calculations.estimators.indexOf(estimator);
  if (estimatorIndex < 0) { estimatorIndex = calculations.estimators.length; calculations.estimators.push(estimator); }
  // departure, driving seconds/metres/multiplier, walking seconds, scheduled
  // transit perceived seconds/fare, path, baseline transit, served, mean queue,
  // rejected queue/reason, served perceived/clock/fare, estimator index.
  calculations.entries[prepared.popId] = [prepared.requestedDepartureSeconds,
    raw.drivingTime, raw.drivingDistance, raw.drivingTimeMultiplier, raw.walkTime,
    finiteOrNull(raw.transitTime), quote?.total ?? raw.transitCost,
    prepared.calculationPath ?? packCalculationPath(prepared.transitPath),
    outcome.baselineTransit, served, served ? queue / served : 0,
    outcome.rejectedQueueSeconds ?? null, outcome.rejectionReason ?? null,
    served ? perceived / served : null, served ? clock / served : null, served ? fare / served : null, estimatorIndex, prepared.population,
    [...assigned.values()].map(row => [row[0], row[1], ...row.slice(2).map(value => value / row[0])])];
}
