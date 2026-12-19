import test from 'node:test';
import assert from 'node:assert/strict';
import { retryLateCityRegistration } from '../src/runtime/adapters/hash-city-navigation-adapter.js';

test('late registration retries only the failed native city, once, without dropping save parameters', async () => {
  const location = { pathname: '/game', search: '?city=JP_TOKYO_MAINLAND&save=123' };
  const calls = [];
  const router = { state: { location }, navigate: (...args) => calls.push(args) };
  const body = { textContent: 'Loading map' };
  const electron = { getPendingSaveJson: async () => ({ success: true, json: '{"cityCode":"JP_TOKYO_MAINLAND"}' }) };
  const retry = (cities = ['JP_TOKYO_MAINLAND']) => retryLateCityRegistration({
    cities, modId: 'local.japan-open-world', document: { body }, router, electron,
  });
  assert.equal(await retry(), false);
  body.textContent = `Unable to load this game. This save needs the "JP_TOKYO_MAINLAND" city, which isn't installed. Install the mod that adds it, then try again.`;
  assert.equal(await retry(['NEC_CP00_RP00']), false);
  assert.equal(await retry(), true);
  location.search = '?city=local.japan-open-world%3AJP_TOKYO_MAINLAND&save=123';
  assert.equal(await retry(), false);
  assert.deepEqual(calls, [[`/game${location.search}`, { replace: true }]]);
});

test('pending save failures require a matching payload and a still-current route', async () => {
  const location = { pathname: '/game', search: '?city=A' };
  const router = { state: { location }, navigate: () => {} };
  const retry = (cityCode, leave = false) => retryLateCityRegistration({
    cities: ['A'], modId: 'world', router,
    document: { body: { textContent: 'Unable to load this game. Pending save retrieval failed' } },
    electron: { getPendingSaveJson: async () => {
      if (leave) router.state.location = { pathname: '/' };
      return { success: true, json: JSON.stringify({ cityCode }) };
    } },
  });
  assert.equal(await retry('B'), false);
  assert.equal(await retry('A'), true);
  assert.equal(await retry('A', true), false);
});
