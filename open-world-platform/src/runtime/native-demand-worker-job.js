import { nativeDemandEvaluationBatches } from './off-tile-native-demand.js';
import { createBoundedCrossTileRoutingCache } from './cross-tile-mode-choice.js';
import { createIncrementalNativeDemandProfileMerger } from './incremental-commute-aggregation.js';
import { ACTIVE_DEMAND_DISK_CACHE_VERSION } from './active-demand-disk-cache.js';

export const NATIVE_DEMAND_WORKER_MEMORY_VERSION = 'native-demand-worker-memory-v3-bounded';
export const NATIVE_DEMAND_PREPARED_REUSE_VERSION = 'native-demand-prepared-allocation-v1';
export const NATIVE_DEMAND_WORKER_CACHE_LIMITS = Object.freeze({
  maxSearchLabels: 8000, maxPaths: 1024, maxCatchments: 4096,
});
const MAX_DISK_BYTES = 256 * 1024 * 1024;
const MAX_CHUNKS = 4096;

async function decodeDemand(bytes, gzip) {
  const input = new Uint8Array(bytes);
  const text = gzip
    ? await new Response(new Blob([input]).stream().pipeThrough(new DecompressionStream('gzip'))).text()
    : new TextDecoder().decode(input);
  return JSON.parse(text);
}

// Called serially by the client. No raw demand, graph, assignments or search
// labels survive a completed job. Only a small chunk is cloned to IDB at once.
export async function runNativeDemandWorkerJob({ bytes, gzip = false, input, cacheMode = null, preparedCacheKey = null }, {
  store, emitAssignments = () => {}, resetAssignments = () => {}, onProgress = () => {},
  digest = async value => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', value)), byte => byte.toString(16).padStart(2, '0')).join(''),
  evaluateBatches = nativeDemandEvaluationBatches,
} = {}) {
  const routingCache = createBoundedCrossTileRoutingCache(NATIVE_DEMAND_WORKER_CACHE_LIMITS);
  let merge = createIncrementalNativeDemandProfileMerger();
  let disk = Boolean(cacheMode && store), key = null, contextKey = null, cacheError = null;
  try {
    if (disk) {
      try {
        const demandHash = await digest(bytes);
        key = `${ACTIVE_DEMAND_DISK_CACHE_VERSION}:${demandHash}:${await digest(new TextEncoder().encode(JSON.stringify(input)))}`;
        const { capacityBudget, ...context } = input;
        contextKey = `${NATIVE_DEMAND_PREPARED_REUSE_VERSION}:${demandHash}:${await digest(new TextEncoder().encode(JSON.stringify(context)))}`;
        const manifest = await store.read('manifest');
        const matches = manifest?.key === key || (preparedCacheKey && manifest?.key === preparedCacheKey && manifest.contextKey === contextKey);
        if (matches && Number.isInteger(manifest.chunks) && manifest.chunks > 0
          && manifest.chunks <= MAX_CHUNKS && manifest.bytes <= MAX_DISK_BYTES) {
          let cachedProfile = null;
          for (let index = 0; index < manifest.chunks; index++) {
            const chunk = await store.read(index);
            if (!chunk) throw new Error('Incomplete demand disk cache');
            const value = JSON.parse(await new Response(new Blob([chunk]).stream()
              .pipeThrough(new DecompressionStream('gzip'))).text());
            if (!Array.isArray(value.assignments) || value.profile?.hourly?.length !== 24) throw new Error('Invalid demand cache chunk');
            cachedProfile = merge(cachedProfile, value.profile);
            if (cacheMode === 'assignments') await emitAssignments(value.assignments);
            await onProgress({ phase: 'native-cache', completed: index + 1, total: manifest.chunks });
          }
          return { status: 'cached', profile: merge.finalize(cachedProfile), diskCache: 'hit', cacheBytes: manifest.bytes, cacheKey: manifest.key };
        }
        await store.clear();
      } catch (error) {
        cacheError = String(error.message); disk = false; await resetAssignments();
        merge.dispose(); merge = createIncrementalNativeDemandProfileMerger();
      }
    }
    let profile = null, chunks = 0, cacheBytes = 0;
    const demand = await decodeDemand(bytes, gzip);
    for (const batch of evaluateBatches({ ...input, demand, routingCache, routingProgress: true })) {
      if (batch.progress) { await onProgress(batch.progress); continue; }
      profile = merge(profile, batch.profile);
      if (disk) {
        try {
          // Route lists repeat heavily across assignments. Compress only this
          // bounded batch, so a large tile fits on disk without a large buffer.
          const encoded = new Uint8Array(await new Response(new Blob([
            JSON.stringify({ assignments: batch.assignments, profile: batch.profile }),
          ]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer());
          cacheBytes += encoded.byteLength;
          if (cacheBytes > MAX_DISK_BYTES - 1024 || chunks >= MAX_CHUNKS) throw new Error('Demand disk cache size limit reached');
          await store.write(chunks, encoded);
        } catch (error) { disk = false; cacheError = String(error.message); }
      }
      if (cacheMode === 'assignments') await emitAssignments(batch.assignments);
      chunks++;
      await onProgress({ phase: 'native-routing', completed: chunks });
    }
    if (disk) {
      try { await store.write('manifest', { key, contextKey, chunks, bytes: cacheBytes }); }
      catch (error) { disk = false; cacheError = String(error.message); }
    }
    return { status: 'evaluated', profile: merge.finalize(profile), diskCache: cacheMode ? disk ? 'written' : 'unavailable' : 'unused',
      cacheBytes, cacheError, cacheKey: disk ? key : null, batchSize: input.batchSize ?? 128, batches: chunks };
  } finally { merge.dispose(); routingCache.clear(); }
}
