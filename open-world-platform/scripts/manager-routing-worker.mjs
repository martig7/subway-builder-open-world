import { parentPort, workerData } from 'node:worker_threads';
import { prepareCrossTileModeShares, createBoundedCrossTileRoutingCache } from '../src/runtime/cross-tile-mode-choice.js';
import { NATIVE_DEMAND_WORKER_CACHE_LIMITS } from '../src/runtime/native-demand-worker-job.js';

const routingCache = createBoundedCrossTileRoutingCache(NATIVE_DEMAND_WORKER_CACHE_LIMITS);
try {
  const { entries, fareRequests, stations, routingStats } = prepareCrossTileModeShares({ ...workerData, routingCache });
  parentPort.postMessage({ ok: true, batch: { entries, fareRequests, stations, routingStats } });
} catch (error) { parentPort.postMessage({ ok: false, error: error.message }); }
finally { routingCache.clear(); }
