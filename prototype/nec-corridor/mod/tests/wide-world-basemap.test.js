import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import test from 'node:test';
import { loadWorldDefinition } from '../../../../open-world-platform/src/contracts/load-world-definition.js';
import { createOpenWorldCityRegistration } from '../../../../open-world-platform/src/runtime/open-world-city-registration.js';

const modRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const prototypeRoot = path.resolve(modRoot, '..');
test('NEC uses a unified overview archive even when the active city has no world land', async () => {
  const { definition } = await loadWorldDefinition(path.resolve(modRoot, '../../../worlds/nec-corridor'));
  const tileId = definition.map.worldContextTileId;
  assert.equal(tileId, 'NEC_CM01_RP02');
  const { tileUrl } = createOpenWorldCityRegistration({ definition });
  assert.equal(tileUrl({ tileId }, 'http://localhost').replace('{z}/{x}/{y}', '0/0/0'),
    `http://localhost/${definition.runtime.healthTile}`);
});

const planScript = path.join(prototypeRoot, 'tools', 'build-unified-basemaps.ps1');
const buildScript = path.join(prototypeRoot, 'build-nec.ps1');

test('NEC PMTiles build preserves world geography at wide zooms', {
  skip: process.platform !== 'win32' && 'Legacy basemap planning runs on the Windows regression job',
}, () => {
  const stdout = execFileSync(
    'powershell.exe',
    ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', planScript, '-PlanOnly'],
    { cwd: prototypeRoot, encoding: 'utf8' },
  );
  const plan = JSON.parse(stdout);

  assert.equal(plan.tileCount, 164);
  assert.deepEqual(plan.worldZooms, [0, 9]);
  assert.deepEqual(plan.cityZooms, [10, 15]);
  assert.deepEqual(plan.worldLayers, ['world_land', 'water', 'world_boundaries']);
  assert.equal(plan.containerPathProbe, '/work/generated/maps/tiles');
  assert.deepEqual(plan.worldProbes, [
    { zoom: 2, x: 2, y: 2 },
    { zoom: 8, x: 128, y: 128 },
  ]);
  assert.match(
    readFileSync(buildScript, 'utf8'),
    /tools\\build-unified-basemaps\.ps1/,
    'the normal NEC build must run the unified basemap stage',
  );
});
