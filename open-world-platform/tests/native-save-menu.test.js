import test from 'node:test';
import assert from 'node:assert/strict';
import { recoverNativeSaveMenu, watchNativeSaveMenu } from '../src/runtime/native-save-menu.js';

function fixture() {
  const calls = [];
  const button = { textContent: 'OK', click() { calls.push('close'); ui.dialog = false; } };
  const panel = { querySelector: tag => tag === 'button' ? button : { textContent: ui.error } };
  const title = { textContent: 'Upgrade Failed', parentElement: { parentElement: panel } };
  const ui = { dialog: true, empty: true, error: 'Operation not available' };
  const document = { querySelectorAll: tag => tag === 'h2' ? (ui.dialog ? [title] : [])
    : (ui.empty ? [{ textContent: 'No saved games yet!' }] : []) };
  const electron = { getSaveCount: async () => ({ success: true, count: 10 }),
    upgradeSaveHeaders: async () => { calls.push('upgrade'); return { success: true }; } };
  const router = { state: { location: { pathname: '/load-save' } },
    navigate(pathname) { calls.push(pathname); this.state.location = { pathname }; } };
  return { calls, ui, document, electron, router, state: {}, wait: async () => {} };
}

test('one native header retry and list remount even when the stale view persists', async () => {
  const f = fixture();
  await recoverNativeSaveMenu(f);
  await recoverNativeSaveMenu(f);
  assert.deepEqual(f.calls, ['upgrade', 'close', '/', '/load-save']);
});

test('preserve errors, genuinely empty libraries, successful listings and user navigation', async () => {
  for (const setup of [
    f => { f.ui.error = 'Permission denied'; f.ui.empty = false; },
    f => { f.ui.dialog = false; f.electron.getSaveCount = async () => ({ success: true, count: 0 }); },
    f => { f.ui.dialog = false; f.wait = async () => { f.ui.empty = false; }; },
    f => { f.ui.dialog = false; f.wait = async () => { f.router.state.location = { pathname: '/game' }; }; },
    f => { f.electron.upgradeSaveHeaders = async () => ({ success: false }); },
  ]) {
    const f = fixture();
    setup(f);
    await recoverNativeSaveMenu(f);
    assert.deepEqual(f.calls, []);
  }
});

test('both consumers share one bounded startup watch', () => {
  const timers = [];
  const root = { ...fixture(), setTimeout: callback => timers.push(callback) };
  watchNativeSaveMenu(root);
  watchNativeSaveMenu(root);
  assert.equal(timers.length, 1);
});
