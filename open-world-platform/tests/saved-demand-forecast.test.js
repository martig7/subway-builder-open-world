import test from 'node:test';import assert from 'node:assert/strict';
import * as saved from '../src/runtime/saved-demand-forecast.js';
import { calculateNativeRevenueProfile } from '../src/runtime/native-finance-model.js';
const state = () => ({ gameSessionId: 'save-session', cityCode: 'A', money: 1000,
  timeConfig: { elapsedSeconds: 90000 }, financialHistory: { marker: 'keep' }, routes: [], fareGroups: [],
  demandData: { popsMap: new Map([['p', { id: 'p',size: 20,homeDepartureTime: 25000,workDepartureTime: 64000,
    commutes: { homeToWork: { modeChoice: { transit: 10 },transitCost: 3 },
      workToHome: { modeChoice: { transit: 15 },transitCost: 4 } } }]]) } });
test('saved directional summaries bootstrap income and both directions of ridership without routing or ledger mutation', async () => {
  const s = state(), before = structuredClone(s), result = await saved.bootstrapSavedDemandForecast(s, 'world');
  const expected = calculateNativeRevenueProfile([...s.demandData.popsMap.values()]);
  assert.equal(result.profile.dailyRevenue, expected.dailyRevenue);
  assert.equal(result.profile.hourly.flatMap(h=>h.completedCommutes).reduce((n,c)=>n+c.size,0),25);
  assert.deepEqual(s,before);assert.equal(result.source,'native-save-demand');
});
test('a compact forecast saved with the Native Save survives missing journeys and rejects another World/session/tile', async () => {
  const s=state(),p=(await saved.bootstrapSavedDemandForecast(s,'world')).profile;
  saved.checkpointSavedDemandForecast(s,'world',p);
  s.demandData.popsMap.clear();
  assert.deepEqual((await saved.bootstrapSavedDemandForecast(s,'world')).profile,p);
  assert.equal(s.financialHistory.marker,'keep');assert.equal(s.money,1000);
  assert.equal(await saved.bootstrapSavedDemandForecast(s,'other'),null);
  s.gameSessionId='other';assert.equal(await saved.bootstrapSavedDemandForecast(s,'world'),null);
  s.gameSessionId='save-session';s.cityCode='B';assert.equal(await saved.bootstrapSavedDemandForecast(s,'world'),null);
});
test('populated points without computed outcomes or fares cannot masquerade as saved rates', async () => {
  const s=state();delete s.demandData.popsMap.get('p').commutes;
  assert.equal(await saved.bootstrapSavedDemandForecast(s,'world'),null);
  s.demandData.popsMap.get('p').commutes={homeToWork:{modeChoice:{transit:20}}};
  assert.equal(await saved.bootstrapSavedDemandForecast(s,'world'),null);
});

test('a malformed saved forecast falls back to saved demand and cancellation publishes nothing', async () => {
  const s = state();
  s.financialHistory[saved.SAVED_DEMAND_FORECAST_FIELD] = {
    version: saved.SAVED_DEMAND_FORECAST_VERSION, worldId: 'world', nativeSessionId: s.gameSessionId,
    tileId: s.cityCode, profile: { hourly: 'x'.repeat(24) },
  };
  assert.equal((await saved.bootstrapSavedDemandForecast(s, 'world')).source, 'native-save-demand');
  assert.equal(await saved.bootstrapSavedDemandForecast(s, 'world', { isCurrent: () => false }), null);
});
