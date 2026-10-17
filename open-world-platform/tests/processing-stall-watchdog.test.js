import test from 'node:test';import assert from 'node:assert/strict';
import * as module from '../src/runtime/processing-stall-watchdog.js';
test('productive jobs can run past five minutes; duplicate progress cannot keep a stalled phase alive', () => {
  let callback, resets = 0;
  const w = module.createProcessingStallWatchdog({ stallMs: 10, setTimer: fn => { callback = fn; resets++; return resets; }, clearTimer() {} });
  for (let i = 1; i <= 100; i++) w.advance('routing', i);
  assert.equal(w.signal.aborted, false);
  const before = resets;w.advance('routing', 100);assert.equal(resets, before);
  callback();assert.equal(w.signal.aborted, true);assert.match(w.signal.reason.message, /routing.*stalled/);
  w.dispose();
});
test('disposed watchdogs cancel their pending timer', () => {
  let cleared = 0;
  const w = module.createProcessingStallWatchdog({ setTimer: () => 1, clearTimer: () => cleared++ });
  w.dispose();assert.equal(cleared, 1);assert.equal(w.signal.aborted, false);
});
