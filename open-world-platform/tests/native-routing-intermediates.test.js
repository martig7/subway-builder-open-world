import test from 'node:test';
import assert from 'node:assert/strict';
import { createNativeRoutingIntermediates } from '../src/runtime/native-routing-intermediates.js';

test('intermediate receipts cap retained records/bytes and release every path on clear', () => {
  for (const options of [{ maxRecords: 2 }, { maxBytes: 2200 }]) {
    const store = createNativeRoutingIntermediates(options);
    for (let i = 0; i < 10; i++) store.set(`p${i}`, null, { available: false, reason: 'no-service' });
    assert.ok(store.get('p0', null));
    assert.equal(store.get('p9', null), null);
    assert.equal(store.stats.rejected, 8);
    assert.ok(store.stats.bytes <= (options.maxBytes ?? 32 * 1024 * 1024));
    store.clear();
    assert.equal(store.stats.bytes, 0);
    assert.equal(store.get('p0', null), null);
  }
});
