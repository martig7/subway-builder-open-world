import { Worker } from 'node:worker_threads';
import { availableParallelism, freemem } from 'node:os';

export const MANAGER_ROUTING_POOL_VERSION = 'manager-routing-pool-v2-small-batches';

/** Only independent candidate preparation is parallel. Seat allocation stays ordered. */
export async function prepareManagerRoutes(input, { workers = 2, WorkerClass = Worker, batchSize = 16,
  stallMs = 120_000, onProgress = async () => {} } = {}) {
  const memoryWorkers = Math.max(1, Math.floor((freemem() - 2 * 1024 ** 3) / (1.25 * 1024 ** 3)));
  const count = Math.max(1, Math.min(4, Math.floor(workers) || 1, input.crossDemand.pops.length,
    Math.max(1, availableParallelism() - 2), memoryWorkers));
  const filename = new URL(`./manager-routing-worker.${import.meta.url.endsWith('.cjs') ? 'cjs' : 'mjs'}`, import.meta.url);
  const { pops, ...demand } = input.crossDemand;
  const width = Math.max(1, Math.min(128, Math.floor(batchSize) || 16)), running = [], timers = new Set();
  let next = 0, completed = 0, routed = 0, published = 0, nextReportAt = 0, stopped = false;
  let reports = Promise.resolve();
  const report = (force, batch) => {
    if (routed <= published || (!force && performance.now() < nextReportAt)) return reports;
    published = routed; nextReportAt = performance.now() + 250;
    const value = { phase: 'routing', completed: routed, total: pops.length, batch };
    reports = reports.then(() => onProgress(value));return reports;
  };
  const totalBatches = Math.ceil(pops.length / width), batches = new Array(totalBatches);
  try {
    await new Promise((resolve, reject) => {
      const fail = error => { stopped = true; reject(error); };
      if (!pops.length) { resolve(); return; }
      for (let index = 0; index < count; index++) {
        const worker = new WorkerClass(filename, { workerData: { ...input, capacityBudget: undefined,
          crossDemand: { ...demand, pops: [] } }, resourceLimits: { maxOldGenerationSizeMb: 768 } });
        running.push(worker);
        let task = null, timer = null, lastProgress = 0;
        const disarm = () => { if (timer != null) { clearTimeout(timer); timers.delete(timer); timer = null; } };
        const arm = () => { disarm(); timer = setTimeout(() => fail(Error(
          `Routing batch ${task ?? 'initialization'} stalled for ${stallMs} ms (worker ${index}, completed ${lastProgress}, pop ${task == null ? 'initialization' : pops[task * width + lastProgress]?.[0] ?? 'complete'}).`)), stallMs); timers.add(timer); };
        const assign = () => {
          disarm(); if (stopped || next >= totalBatches) { task = null; return; }
          task = next++; lastProgress = 0; arm();
          worker.postMessage({ id: task, pops: pops.slice(task * width, (task + 1) * width) });
        };
        arm();
        worker.on('message', message => { void (async () => {
          if (stopped) return;
          if (message.type === 'ready') { assign(); return; }
          if (message.id !== task || task == null) throw Error('Unexpected routing batch response');
          if (message.type === 'progress') {
            if (Number.isInteger(message.completed) && message.completed > lastProgress) {
              routed += message.completed - lastProgress; lastProgress = message.completed; arm();
              await report(false, task);
            }
            return;
          }
          if (message.type !== 'batch' || !message.ok) throw Error(message.error ?? 'Routing worker failed');
          disarm(); batches[task] = message.batch;
          completed += Math.min(width, pops.length - task * width);
          await report(true, task);
          if (completed === pops.length) { stopped = true; resolve(); } else assign();
        })().catch(fail); });
        worker.once('error', fail);
        worker.once('exit', code => { if (!stopped && completed !== pops.length) fail(Error(`Routing worker exited before completion (${code})`)); });
      }
    });
    const entries = batches.flatMap(batch => batch.entries);
    entries.sort((a, b) => a.requestedDepartureSeconds - b.requestedDepartureSeconds || String(a.popId).localeCompare(String(b.popId)));
    const requests = new Map(), stations = new Map(), routingStats = {};
    for (const batch of batches) {
      for (const request of batch.fareRequests) if (!requests.has(request.key)) requests.set(request.key, request);
      for (const [id, station] of batch.stations) if (!stations.has(id)) stations.set(id, station);
      for (const [key, value] of Object.entries(batch.routingStats ?? {})) if (typeof value === 'number') routingStats[key] = (routingStats[key] ?? 0) + value;
    }
    return { entries, networkProfiles: input.networkProfiles, capacityBudget: input.capacityBudget,
      recordModeChoiceCalculations: input.recordModeChoiceCalculations,
      fareRequests: [...requests.values()], stations: [...stations], routingStats };
  } finally { stopped = true;for (const timer of timers) clearTimeout(timer); await Promise.all(running.map(worker => worker.terminate())); }
}
