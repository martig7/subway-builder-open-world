import assert from 'node:assert/strict';
import test from 'node:test';
import { auditTileRun } from '../../tools/check-tile-run.mjs';

function leg(fromTileId, toTileId, transitionId, reused) {
  const event = (segment, details) => ({ segment, loadTraceId: 'trace-' + transitionId, ...details });
  return [
    event('lifecycle-transition-start', { loadedCityCode: toTileId, transitionId }),
    event('native-handoff-verification', { version: 'v8', reused, transitionId: reused ? transitionId : undefined }),
    event(reused ? 'native-restore-reused' : 'native-restore-complete'),
    event('native-verified'),
    event('lifecycle-transition-restored'),
    event('tile-map-ready', { transitionId }),
    { segment: 'tile-simulation-ready', nativeSessionId: 'session', fromTileId, toTileId, transitionId, status: 'ready' },
  ];
}

function run() {
  return {
    city: 'A', session: 'session', navigation: { tileId: 'A', status: 'completed' },
    handoff: { transitionId: 'back', status: 'ready' },
    events: [{ segment: 'startup-simulation-ready' }, ...leg('A', 'B', 'out', true), ...leg('B', 'A', 'back', false)],
  };
}

const route = ['A', 'B', 'A'];
test('audit distinguishes verified reuse from a completed conservative restore', () => {
  assert.deepEqual(auditTileRun(route, run()).map(leg => leg.path), ['reuse', 'restore']);
});

for (const [name, change] of Object.entries({
  'cancelled switch': r => { r.handoff.status = 'cancelled'; },
  'save reload followed by recovery': r => r.events.splice(2, 0, { segment: 'lifecycle-reload-start' }),
  'checkpoint failure': r => r.events.push({ segment: 'lifecycle-reload-failed' }),
  'map ready without simulation': r => r.events.pop(),
  'wrong destination': r => { r.events[1].loadedCityCode = 'C'; },
  'different session': r => { r.events[7].nativeSessionId = 'other'; },
  'mixed verification traces': r => { r.events[4].loadTraceId = 'stale'; },
  'wrong restore path': r => { r.events[3].segment = 'native-restore-complete'; },
  'truncated history': r => r.events.shift(),
  'restarted runtime': r => r.events.splice(8, 0, { segment: 'startup-simulation-ready' }),
  'stale ready state': r => { r.handoff.transitionId = 'out'; },
  'menu after memory failure': r => { r.city = ''; r.session = null; },
})) {
  test(`audit rejects ${name}`, () => {
    const sample = run();
    change(sample);
    assert.throws(() => auditTileRun(route, sample));
  });
}
