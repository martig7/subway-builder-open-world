import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import path from 'node:path';
import { INTERCITY_DEMAND_VERSION } from '../runtime/intercity-demand-model.js';

export function assertIntercityDemandSources(data, configBytes, identities) {
  const expected = createHash('sha256').update(configBytes).digest('hex');
  if (data?.schemaVersion !== 1 || data.version !== INTERCITY_DEMAND_VERSION || data.sources?.config !== expected
    || data.sources.crossDemand !== identities.crossDemand
    || Object.keys(data.sources.nativeByTile ?? {}).length !== Object.keys(identities.nativeByTile).length
    || Object.entries(identities.nativeByTile).some(([id, hash]) => data.sources.nativeByTile[id] !== hash)) {
    throw new Error('Intercity demand clusters are stale; run map-creator demand.intercity_map with the selected demand inputs');
  }
}

export async function loadIntercityDemandArtifact({ definition, worldRoot, generatedRoot, identities }) {
  if (!definition.demand.intercityMap) return null;
  const configBytes = await readFile(path.join(worldRoot, definition.demand.intercityMap));
  const artifactPath = path.join(generatedRoot, 'demand', 'world', 'intercity_demand.json.gz');
  let bytes;
  try { bytes = await readFile(artifactPath); } catch (error) {
    throw new Error(`Preprocess intercity demand clusters before building: ${artifactPath}`, { cause: error });
  }
  assertIntercityDemandSources(JSON.parse(gunzipSync(bytes)), configBytes, identities);
  return bytes.toString('base64');
}
