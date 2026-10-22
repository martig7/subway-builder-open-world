import test from 'node:test';
import assert from 'node:assert/strict';
import { registerStandaloneMap } from '../src/runtime/register-standalone-map.js';

test('unsupported hosts fail before creating a partially bound city', () => {
  let registered = false;
  assert.throws(() => registerStandaloneMap({ registerCity() { registered = true; } }, { name: 'Vermont' }), /required Subway Builder map API/);
  assert.equal(registered, false);
});
