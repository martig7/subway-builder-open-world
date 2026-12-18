export const NATIVE_RELIABILITY_SNAPSHOT_VERSION = 'native-reliability-snapshot-v2';

/** Native 1.7.2 stores reliability as numeric tuples, not its live history
 * objects. Refresh only this field when reusing a save's schema; generating
 * another full save would also compress the entire Tile View's demand. */
export function serializeNativeReliabilityHistory(history) {
  return serializeHistory(history, 1, sample => sample.count === 0, sample =>
    [sample.count, sample.onTime, Math.round(sample.delaySum), Math.round(sample.addedSum)]);
}

// 1.8 records platform wait and excess ride time independently.
export function serializeNativeRiderWaitHistory(history) {
  if (history?.v === 1) return history;
  return serializeHistory(history, 2, sample => sample.riders === 0 && sample.rideRiders === 0, sample =>
    [sample.riders, Math.round(sample.excessSum), sample.delayedRiders,
      sample.rideRiders, Math.round(sample.rideExcessSum), sample.rideDelayedRiders]);
}

function serializeHistory(history, version, empty, tuple) {
  if (history == null) return undefined;
  if (history.v === version) return history;
  const currentHour = {}, byRoute = {};
  for (const [routeId, sections] of Object.entries(history.currentHour ?? {})) {
    const saved = {};
    for (const [sectionId, sample] of Object.entries(sections)) {
      if (empty(sample)) continue;
      saved[sectionId] = tuple(sample);
    }
    if (Object.keys(saved).length) currentHour[routeId] = saved;
  }
  for (const [routeId, sections] of Object.entries(history.byRoute ?? {})) {
    const saved = {};
    for (const [sectionId, samples] of Object.entries(sections)) {
      if (!samples.length) continue;
      const tuples = [];
      for (const sample of samples) {
        tuples.push(sample.timestamp, ...tuple(sample));
      }
      saved[sectionId] = tuples;
    }
    if (Object.keys(saved).length) byRoute[routeId] = saved;
  }
  if (!Object.keys(currentHour).length && !Object.keys(byRoute).length) return undefined;
  return { v: version, lastHourTimestamp: history.lastHourTimestamp, currentHour, byRoute };
}
