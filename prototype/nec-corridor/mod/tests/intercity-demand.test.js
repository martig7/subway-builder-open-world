import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { loadWorldDefinition } from '../../../../open-world-platform/src/contracts/load-world-definition.js';
import { IntercityDemandModel, INTERCITY_DEMAND_VERSION } from '../../../../open-world-platform/src/runtime/intercity-demand-model.js';
import { assertIntercityDemandSources } from '../../../../open-world-platform/src/mod-builder/intercity-demand-artifact.js';

test('NEC intercity overlay combines city connections within and across Tile Views', async () => {
  const world = await loadWorldDefinition(fileURLToPath(new URL('../../../../worlds/nec-corridor/', import.meta.url)));
  assert.equal(world.definition.identity.manifestId, 'local.nec-corridor-open-world');
  const policy = JSON.parse(await readFile(world.resolveContained(world.definition.demand.intercityMap), 'utf8'));
  const japanPolicy = JSON.parse(await readFile(new URL('../../../../worlds/japan/intercity-map.json', import.meta.url), 'utf8'));
  assert.deepEqual(policy, japanPolicy);
  const model = new IntercityDemandModel({ schemaVersion: 1, version: INTERCITY_DEMAND_VERSION, policy,
    clusters: [['new-york', 'New York', -74.006, 40.713], ['newark', 'Newark', -74.172, 40.736],
      ['philadelphia', 'Philadelphia', -75.165, 39.953]],
    pointClusters: [0, 1, 2, 2],
    points: [['home', -74, 40.71, 'NEC_CP00_RP00', 42, 0],
      ['same-tile-work', -74.17, 40.73, 'NEC_CP00_RP00', 0, 12],
      ['cross-work-a', -75.16, 39.95, 'NEC_CM01_RM01', 0, 20],
      ['cross-work-b', -75.15, 39.96, 'NEC_CM01_RM01', 0, 10]],
    pops: [['native', 12, 0, 1, null], ['cross-a', 20, 0, 2, null], ['cross-b', 10, 0, 3, null]],
    gateways: [] });

  assert.equal(model.summary('residents').population, 42);
  assert.equal(model.pointFeatures('residents').features.length, 1);
  assert.equal(model.pointFeatures('workers').features.length, 2);
  const outbound = model.connections('new-york', 'residents').features.filter(f => f.properties.kind === 'connection');
  assert.equal(outbound.length, 2);
  assert.deepEqual(outbound.map(f => f.properties.mass), [12, 30]);
  assert.deepEqual(outbound[0].geometry.coordinates, [[-74.006, 40.713], [-74.172, 40.736]]);
  assert.equal(outbound[1].properties.popCount, 2);
  assert.equal(model.pointDetails('philadelphia', 'workers').population, 30);
  const inbound = model.connections('philadelphia', 'workers').features[0];
  assert.deepEqual(inbound.geometry.coordinates, [[-74.006, 40.713], [-75.165, 39.953]]);
  assert.deepEqual(model.popSelection(2).features[0].geometry.coordinates, [[-74, 40.71], [-75.15, 39.96]]);
});

test('published NEC intercity artifact matches every selected demand package and conserves commuters', async () => {
  const world = await loadWorldDefinition(fileURLToPath(new URL('../../../../worlds/nec-corridor/', import.meta.url)));
  const demandRoot = new URL('../../generated/demand/', import.meta.url);
  const hash = bytes => createHash('sha256').update(bytes).digest('hex');
  const data = JSON.parse(gunzipSync(await readFile(new URL('world/intercity_demand.json.gz', demandRoot))));
  const nativeByTile = Object.fromEntries(await Promise.all(world.selectedTiles.map(async tile => [tile.id,
    hash(await readFile(new URL(`tiles/${tile.id}/demand_data.json.gz`, demandRoot)))])));
  assertIntercityDemandSources(data, await readFile(world.resolveContained(world.definition.demand.intercityMap)), {
    nativeByTile, crossDemand: hash(await readFile(new URL('world/cross_demand.json.gz', demandRoot))),
  });
  assert.equal(data.report.inputCommuters,
    data.report.intercityCommuters + data.report.withinClusterCommuters + data.report.unassignedCommuters);
  assert.equal(data.pops.reduce((total, pop) => total + pop[1], 0), data.report.intercityCommuters);
  assert.equal(data.pops.length, data.report.intercityPops);
  assert.equal(data.points.length, data.pointClusters.length);
  assert.ok(data.pops.some(pop => data.points[pop[2]][3] === data.points[pop[3]][3]), 'includes same-tile intercity commutes');
  assert.ok(data.pops.some(pop => data.points[pop[2]][3] !== data.points[pop[3]][3]), 'includes cross-tile intercity commutes');
  assert.ok(data.pops.every(pop => data.pointClusters[pop[2]] !== data.pointClusters[pop[3]]));
  assert.ok(data.clusters.some(([, name, lon, lat]) => name === 'Madison' && Math.abs(lon + 89.4) < 0.2 && Math.abs(lat - 43.07) < 0.2));
});
