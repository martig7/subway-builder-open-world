import test from 'node:test';
import assert from 'node:assert/strict';
import { createNativeConstructionPreviewScheduler, createNativeConstructionReader } from '../src/runtime/native-construction-preview.js';

function fixture() {
  let id = 0, startPoint = {}, action = 'draw-parallel-station', identity = 'save:tile';
  const timers = new Map(), frames = new Map(), received = [], map = {};
  const handleUserInput = (...args) => { received.push(args); if (args[1] === 'click') startPoint = {}; };
  const props = { onMouseMove: e => handleUserInput(e, "mouseMove"), onClick: e => handleUserInput(e, 'click'),
    onContextMenu: e => received.push([e, 'context']), children: [] };
  const scheduler = createNativeConstructionPreviewScheduler({ map, readContext: () => ({ startPoint, action, identity }),
    setTimeoutFn: fn => { timers.set(++id, fn); return id; }, clearTimeoutFn: id => timers.delete(id),
    requestFrame: fn => { frames.set(++id, fn); return id; }, cancelFrame: id => frames.delete(id) });
  return { scheduler, props, received, map, timers, frames, wrapped: scheduler.decorateProps(props),
    flush() { const all = [...timers.values()]; timers.clear(); for (const fn of all) fn(); },
    frame() { const all = [...frames.values()]; frames.clear(); for (const fn of all) fn(); },
    setAction: value => { action = value; }, setIdentity: value => { identity = value; }, setStart: value => { startPoint = value; } };
}

test('continuous station preview input publishes only the exact latest endpoint after quiet', () => {
  const f = fixture();
  for (let i = 0; i < 100; i++) f.wrapped.onMouseMove({ id: i });
  assert.equal(f.received.length, 0); assert.equal(f.timers.size, 1);
  f.flush(); assert.deepEqual(f.received, [[{ id: 99 }, 'mouseMove']]);
  assert.equal(f.scheduler.snapshot().deferred, 100); assert.equal(f.scheduler.snapshot().published, 1);
  assert.equal(f.wrapped.children, f.props.children);
});

test('a pending click prepares its exact endpoint before committing, including rapid ordered clicks', () => {
  const f = fixture(); f.wrapped.onMouseMove({ id: 'old' });
  f.wrapped.onClick({ id: 'first' }); f.wrapped.onClick({ id: 'second' });
  assert.deepEqual(f.received, [[{ id: 'first' }, 'mouseMove']]);
  f.frame(); f.frame(); f.frame();
  assert.deepEqual(f.received, [[{ id: 'first' }, 'mouseMove'], [{ id: 'first' }, 'click'],
    [{ id: 'second' }, 'mouseMove'], [{ id: 'second' }, 'click']]);
  f.flush(); assert.equal(f.received.length, 4); assert.equal(f.scheduler.snapshot().pendingClicks, 0);
});

test('clicking between preview publication and the native animation frame still waits for fresh validation', () => {
  const f = fixture(); f.wrapped.onMouseMove({ id: 'old' }); f.flush();
  f.wrapped.onClick({ id: 'click' });
  assert.deepEqual(f.received, [[{ id: 'old' }, 'mouseMove'], [{ id: 'click' }, 'mouseMove']]);
  f.frame();
  assert.deepEqual(f.received.at(-1), [{ id: 'click' }, 'click']);
});

test('new tools, sessions, cancelled starts, context menu and disposal cannot replay stale preview or clicks', () => {
  for (const change of [f => f.setAction('none'), f => f.setIdentity('other'), f => f.setStart(null), f => { f.map._removed = true; }]) {
    const f = fixture(); f.wrapped.onMouseMove({}); change(f); f.flush(); assert.equal(f.received.length, 0);
  }
  const f = fixture(); f.wrapped.onMouseMove({}); f.wrapped.onClick({}); f.setIdentity('other'); f.frame();
  assert.equal(f.received.length, 1, 'the deferred native click must be cancelled on a different save');
  f.scheduler.dispose(); f.flush(); f.frame(); assert.equal(f.received.length, 1);
  const other = fixture(); other.wrapped.onMouseMove({}); other.wrapped.onContextMenu({}); other.flush();
  assert.equal(other.received.length, 1); assert.equal(other.received[0][1], 'context');
  const queued = fixture(); queued.wrapped.onMouseMove({}); queued.wrapped.onClick({}); queued.wrapped.onClick({});
  queued.wrapped.onContextMenu({}); queued.frame(); queued.frame();
  assert.deepEqual(queued.received.map(args => args[1]), ['mouseMove', 'context']);
});

test('ordinary tracks, unknown callbacks and the first station endpoint remain immediate', () => {
  const f = fixture(); f.setAction('draw-parallel-track'); f.wrapped.onMouseMove({}); assert.equal(f.received.length, 1);
  f.setAction('draw-parallel-station'); f.setStart(null); f.wrapped.onMouseMove({}); f.wrapped.onClick({});
  assert.equal(f.received.length, 3);
  const unknown = { ...f.props, onMouseMove: () => 'untouched' };
  assert.equal(f.scheduler.decorateProps(unknown).onMouseMove, unknown.onMouseMove);
  const restored = f.scheduler.restoreProps(f.wrapped);
  // A different native props generation must not retain its old children.
  assert.equal(restored.onMouseMove, unknown.onMouseMove);
});

test('the context reader imports only the recognized already-loaded game module', async () => {
  let imports = 0;
  const startPoint = {}, state = { startPoint, setStartPoint() {}, setHoveredPoint() {}, setDemandPointSelection() {} };
  const options = { root: { document: { scripts: [{ src: 'file:///game/public/index-NqqqjH9_.js' }] } },
    loadModule: async () => { imports++; return { aE: { getState: () => state } }; } };
  const reader = createNativeConstructionReader(options); assert.equal(reader(), null);
  await Promise.resolve(); assert.deepEqual(reader(), { startPoint }); assert.equal(imports, 1);
  const unknown = createNativeConstructionReader({ ...options, root: { document: { scripts: [{ src: 'https://site/index-NqqqjH9_.js' }] } } });
  await Promise.resolve(); assert.equal(unknown(), null); assert.equal(imports, 1);
});
