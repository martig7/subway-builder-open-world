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

test('a qualified terrain reload remounts only its exact pending city with a fresh session', async () => {
  const location = { pathname: '/game', search: '?city=local.jp%3AT&controlSession=old&save=123' };
  const calls = [];
  const router = { state: { location }, navigate: path => calls.push(path) };
  const retry = (cityUid, message = 'Pending save retrieval failed') => retryLateCityRegistration({
    cities: ['T'], modId: 'local.jp', router,
    document: { body: { textContent: 'Unable to load this game. ' + message } },
    electron: { getPendingSaveJson: async () => ({ success: true, json: JSON.stringify({ cityCode: 'T', cityUid }) }) },
  });
  assert.equal(await retry('foreign:T'), false);
  assert.equal(await retry('local.jp:T'), true);
  assert.equal(calls.length, 1);
  assert.match(calls[0], /^\/game\?city=local.jp%3AT&controlSession=[a-f0-9-]{36}&save=123$/);
  assert.equal(await retry('local.jp:T', 'This save needs the "other:T" city, which isn\'t installed.'), false);
  assert.equal(await retry('local.jp:T', 'This save needs the "local.jp:T" city, which isn\'t installed.'), true);
  assert.notEqual(calls[1], calls[0]);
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
