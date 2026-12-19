import test from 'node:test';
import assert from 'node:assert/strict';
import { createOpenWorldCityRegistration } from '../src/runtime/open-world-city-registration.js';

test('native reload routes use the installed NEC publisher ID while retaining the development fallback', () => {
  const manifestId = 'local.nec-corridor-open-world';
  const registration = createOpenWorldCityRegistration({
    definition: { runtime: {}, map: {}, identity: { name: 'NEC', manifestId } },
    tileCatalog: { tiles: [{ id: 'NEC_CP00_RP00' }] },
  });
  for (const modId of ['northeast-corridor-open-world', manifestId, undefined]) {
    const cities = [{ code: 'NYC', modId: 'other' }];
    const api = { utils: { getCities: () => cities }, registerCity: city => cities.push({ ...city, modId }),
      cities: { setCityDataFiles() {} }, map: { setTileURLOverride() {}, setDefaultLayerVisibility() {} } };
    assert.equal(registration.registerPilotCities(api).registeredModId, modId ?? manifestId);
  }
});

test('explicit tile navigation recenters an overview camera but ordinary repair preserves it', () => {
  const registration = createOpenWorldCityRegistration({ definition: { runtime: { tileServerPort: 8799 }, map: {}, identity: { name: 'Test' } },
    tileCatalog: { tiles: [{ id: 'B', bounds: [10, 10, 20, 20], initialViewState: { longitude: 15, latitude: 15, zoom: 11 } }] } });
  const moves = [];
  const map = { getZoom: () => 4, getCenter: () => ({ lng: 0, lat: 0 }), jumpTo: camera => moves.push(camera) };
  assert.equal(registration.repairPilotMapCamera(map, 'B').status, 'world-view');
  assert.equal(registration.repairPilotMapCamera(map, 'B', { force: true }).status, 'recentered');
  assert.deepEqual(moves[0].center, [15, 15]);
});
