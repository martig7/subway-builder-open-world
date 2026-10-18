import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { loadWorldDefinition } from '../../../../open-world-platform/src/contracts/load-world-definition.js';
import { IntercityDemandModel, INTERCITY_DEMAND_VERSION } from '../../../../open-world-platform/src/runtime/intercity-demand-model.js';

test('Japan enables centrally preprocessed city catchments including same-prefecture commutes', async () => {
  const worldRoot = fileURLToPath(new URL('../../../../worlds/japan/', import.meta.url));
  const world = await loadWorldDefinition(worldRoot);
  assert.equal(world.definition.identity.manifestId, 'local.japan-open-world');
  const policy = JSON.parse(await readFile(world.resolveContained(world.definition.demand.intercityMap), 'utf8'));
  assert.deepEqual(policy.labelLayers, ['city_labels']);
  assert.equal(policy.maxCatchmentKm, 50);
  const model = new IntercityDemandModel({ schemaVersion: 1, version: INTERCITY_DEMAND_VERSION,
    clusters: [['tokyo', 'Tokyo', 139.76, 35.68], ['hachioji', 'Hachioji', 139.34, 35.66]], pointClusters: [0, 1],
    points: [['home', 139.75, 35.68, 'JP_TOKYO_MAINLAND', 12, 0], ['work', 139.35, 35.66, 'JP_TOKYO_MAINLAND', 0, 12]],
    pops: [['local', 12, 0, 1, null]], gateways: [] });
  assert.equal(model.pointDetails('tokyo', 'residents').population, 12);
  assert.deepEqual(model.connections('tokyo', 'residents').features[0].geometry.coordinates,
    [[139.75, 35.68], [139.35, 35.66]]);
});
