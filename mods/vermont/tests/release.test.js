import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, copyFile, cp, readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { crc32, inflateRawSync } from 'node:zlib';
import vm from 'node:vm';
import { buildStandaloneMapMod } from '../../../open-world-platform/src/mod-builder/build-standalone-map-mod.js';

const repositoryRoot = path.resolve(import.meta.dirname, '..', '..', '..');
const sourceModRoot = path.resolve(import.meta.dirname, '..');

test('the forwardable ZIP registers only Vermont and reuses existing NEC files and tile service', async () => {
  const modRoot = await mkdtemp(path.join(tmpdir(), 'vermont-release-'));
  try {
    for (const name of ['manifest.json', 'map.json', 'README.txt']) await copyFile(path.join(sourceModRoot, name), path.join(modRoot, name));
    await cp(path.join(sourceModRoot, 'assets'), path.join(modRoot, 'assets'), { recursive: true });
    const built = await buildStandaloneMapMod({ repositoryRoot, modRoot });
    assert.equal(built.inputs.length, 6, 'only native city registration and map presentation may be bundled');
    assert.ok(!built.inputs.some(file => /start-open-world|worker|simulation|geographic-context-overlay|tile-package-adapter/.test(file)));
    const zip = await readFile(built.archivePath), files = new Map(); let offset = 0;
    while (zip.readUInt32LE(offset) === 0x04034b50) {
      const length = zip.readUInt32LE(offset + 18), nameLength = zip.readUInt16LE(offset + 26), extra = zip.readUInt16LE(offset + 28);
      const name = zip.subarray(offset + 30, offset + 30 + nameLength).toString();
      const start = offset + 30 + nameLength + extra;
      const bytes = inflateRawSync(zip.subarray(start, start + length));
      assert.equal(crc32(bytes), zip.readUInt32LE(offset + 14));
      files.set(name, bytes); offset = start + length;
    }
    assert.deepEqual([...files.keys()].sort(), ['README.txt', 'index.js', 'manifest.json']);
    assert.equal(JSON.parse(files.get('manifest.json')).id, 'gcm.vermont');
    assert.deepEqual(files.get('index.js'), await readFile(path.join(built.distPath, 'index.js')));
    const nativeCity = { code: 'NYC', name: 'New York' }, necCity = { code: 'NEC_CP01_RP04', name: 'Grid 1, 4 Open World' };
    const cities = [nativeCity, necCity], data = [], tiles = [], visibility = [], logs = [];
    const api = new Proxy({
      registerCity(city) { cities.push(city); }, utils: { getCities: () => cities }, hooks: {},
      cities: { setCityDataFiles: (...args) => data.push(args) },
      map: { setTileURLOverride: options => tiles.push(options), setDefaultLayerVisibility: (...args) => visibility.push(args) },
    }, { get(target, key) { assert.ok(key in target, `Unexpected API use: ${String(key)}`); return target[key]; } });
    const sandbox = {
      SubwayBuilderAPI: api, console: { info: (...args) => logs.push(args), error: (...args) => assert.fail(JSON.stringify(args)) },
      fetch() { assert.fail('No network request may be initiated by the map mod'); },
      setTimeout() { assert.fail('No timers'); }, setInterval() { assert.fail('No polling'); },
      Worker() { assert.fail('No workers'); }, localStorage: { setItem() { assert.fail('No save or World storage'); } },
    };
    const bundle = files.get('index.js').toString();
    vm.runInNewContext(bundle, sandbox);
    assert.deepEqual(cities.map(city => city.code), ['NYC', 'NEC_CP01_RP04', 'VERMONT']);
    assert.equal(cities[2].name, 'Vermont');
    assert.deepEqual(JSON.parse(JSON.stringify(cities[2].initialViewState)), { bearing: 0, latitude: 44.42372045, longitude: -72.86491818, zoom: 9 });
    assert.deepEqual(JSON.parse(JSON.stringify(data[0])), ['VERMONT', {
      demandData: '/data/NEC_CP01_RP04/demand_data.json.gz',
      buildingsIndex: '/data/NEC_CP01_RP04/buildings_index.bin.gz',
      roads: '/data/NEC_CP01_RP04/roads.geojson.gz',
      runwaysTaxiways: '/data/NEC_CP01_RP04/runways_taxiways.geojson.gz',
    }]);
    assert.equal(tiles[0].cityCode, 'VERMONT');
    assert.equal(tiles[0].tilesUrl, 'http://127.0.0.1:8799/NEC_CP01_RP04/{z}/{x}/{y}.mvt?v=nec-corridor-z0-z9-v2');
    assert.equal(tiles[0].maxZoom, 15);
    assert.equal(visibility[0][0], 'VERMONT');
    assert.equal(logs[0][1], 'vermont-map-only-v2-greenspace');
    assert.equal(logs[0][2].version, 'standalone-map-registration-v1');
    vm.runInNewContext(bundle, sandbox);
    assert.equal(cities.length, 3, 'reload must not duplicate the city');
    assert.equal(cities[0], nativeCity); assert.equal(cities[1], necCity);
    assert.deepEqual(Object.keys(sandbox).sort(), ['SubwayBuilderAPI', 'Worker', 'console', 'fetch', 'localStorage', 'setInterval', 'setTimeout']);
  } finally { await rm(modRoot, { recursive: true, force: true }); }
});
