import { parentPort, workerData } from 'node:worker_threads';
import { createCrossTileModeSharePreparation, createBoundedCrossTileRoutingCache } from '../src/runtime/cross-tile-mode-choice.js';
import { NATIVE_DEMAND_WORKER_CACHE_LIMITS } from '../src/runtime/native-demand-worker-job.js';

const routingCache = createBoundedCrossTileRoutingCache(NATIVE_DEMAND_WORKER_CACHE_LIMITS);
const prepare = createCrossTileModeSharePreparation({ ...workerData, routingCache });
parentPort.on('message', ({ id, pops }) => {
  try {
    const batch = prepare(pops, ({ completed, popId }) => parentPort.postMessage({ type: 'progress', id, completed, popId }));
    // The parent already owns this immutable graph. Sending it with every
    // small result would retain one graph copy per batch in its heap.
    const { networkProfiles, capacityBudget, ...candidates } = batch;
    parentPort.postMessage({ type: 'batch', id, ok: true, batch: candidates });
  } catch (error) { parentPort.postMessage({ type: 'batch', id, ok: false, error: error.message }); }
});
parentPort.postMessage({ type: 'ready' });
