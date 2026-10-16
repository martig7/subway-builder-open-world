import { Worker } from 'node:worker_threads';
import { availableParallelism, freemem } from 'node:os';
import { prepareCrossTileModeShares } from '../src/runtime/cross-tile-mode-choice.js';

export const MANAGER_ROUTING_POOL_VERSION = 'manager-routing-pool-v1';

/** Only independent candidate preparation is parallel. Seat allocation stays ordered. */
export async function prepareManagerRoutes(input, { workers = 2, WorkerClass = Worker } = {}) {
  const memoryWorkers = Math.max(1, Math.floor((freemem() - 2 * 1024 ** 3) / (1.25 * 1024 ** 3)));
  const count = Math.max(1, Math.min(4, Math.floor(workers) || 1, input.crossDemand.pops.length,
    Math.max(1, availableParallelism() - 2), memoryWorkers));
  if (count === 1) return prepareCrossTileModeShares(input);
  const filename = new URL(`./manager-routing-worker.${import.meta.url.endsWith('.cjs') ? 'cjs' : 'mjs'}`, import.meta.url);
  const { pops, ...demand } = input.crossDemand;
  const width = Math.ceil(pops.length / count), running = [];
  try {
    const batches = await Promise.all(Array.from({ length: count }, (_, index) => new Promise((resolve, reject) => {
      const worker = new WorkerClass(filename, { workerData: { ...input,
        capacityBudget: undefined,
        crossDemand: { ...demand, pops: pops.slice(index * width, (index + 1) * width) } },
      resourceLimits: { maxOldGenerationSizeMb: 768 } });
      running.push(worker);
      let received = false;
      worker.once('message', message => { received = true; message.ok ? resolve(message.batch) : reject(Error(message.error)); });
      worker.once('error', reject);
      worker.once('exit', code => { if (!received) reject(Error(`Routing worker exited before returning candidates (${code})`)); });
    })));
    const entries = batches.flatMap(batch => batch.entries);
    entries.sort((a, b) => a.requestedDepartureSeconds - b.requestedDepartureSeconds || String(a.popId).localeCompare(String(b.popId)));
    const requests = new Map(), stations = new Map(), routingStats = {};
    for (const batch of batches) {
      for (const request of batch.fareRequests) if (!requests.has(request.key)) requests.set(request.key, request);
      for (const [id, station] of batch.stations) if (!stations.has(id)) stations.set(id, station);
      for (const [key, value] of Object.entries(batch.routingStats ?? {})) if (typeof value === 'number') routingStats[key] = (routingStats[key] ?? 0) + value;
    }
    return { entries, networkProfiles: input.networkProfiles, capacityBudget: input.capacityBudget,
      fareRequests: [...requests.values()], stations: [...stations], routingStats };
  } finally { await Promise.all(running.map(worker => worker.terminate())); }
}
