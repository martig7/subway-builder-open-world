// Job-local exact path receipts. Retain graph edges and access/egress scalars,
// never search trees, native assignments, or a second copy of the graph. Bounds
// cover record/edge counts and conservative retained-byte accounting; overflow
// simply leaves that journey to the ordinary router in the materialization pass.
export const NATIVE_ROUTING_INTERMEDIATES_VERSION = 'native-routing-intermediates-v1';
export function createNativeRoutingIntermediates({ maxBytes = 32 * 1024 * 1024, maxRecords = 262144 } = {}) {
  for (const value of [maxBytes, maxRecords]) if (!Number.isSafeInteger(value) || value < 0) throw new RangeError('Invalid routing intermediate limit');
  const records = new Map();
  const stats = { version: NATIVE_ROUTING_INTERMEDIATES_VERSION, bytes: 0, peakBytes: 0, hits: 0, misses: 0, rejected: 0 };
  const keyFor = (id, route) => JSON.stringify([id, route ?? null]);
  return {
    stats,
    get(id, route) {
      const value = records.get(keyFor(id, route));
      if (value) stats.hits++; else stats.misses++;
      return value?.path ?? null;
    },
    set(id, route, path) {
      const key = keyFor(id, route);
      if (records.has(key)) return;
      // Native local demand has no gateway fallback. Leave other path shapes
      // untouched, so callers cannot accidentally reuse an incomplete receipt.
      if (path.available && !path.continuous) return;
      const leg = path.continuousLeg;
      if (path.available && !leg?._topology) return;
      const receipt = path.available ? {
        ...path, continuousLeg: { sourceStationId: leg._topology.sourceStationId,
          accessWalkSeconds: leg.accessWalkSeconds, accessDriveSeconds: leg.accessDriveSeconds,
          egressWalkSeconds: leg.egressWalkSeconds, edges: leg._topology.edges },
      } : path;
      const bytes = 1024 + key.length * 2 + (leg?._topology?.edges.length ?? 0) * 16;
      if (records.size >= maxRecords || stats.bytes + bytes > maxBytes) { stats.rejected++; return; }
      records.set(key, { path: receipt, bytes }); stats.bytes += bytes;
      stats.peakBytes = Math.max(stats.peakBytes, stats.bytes);
    },
    clear() { records.clear(); stats.bytes = 0; },
  };
}
