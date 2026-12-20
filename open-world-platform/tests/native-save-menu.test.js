import test from 'node:test';
import assert from 'node:assert/strict';
import { installInGameSaveLoad, recoverNativeSaveMenu, refreshTileSaveList, resumeTerrainLoad, watchNativeSaveMenu } from '../src/runtime/native-save-menu.js';

test('escape menu finds older Tokyo saves below an NEC-only cache and preserves newer rows', async () => {
  const recent = Array.from({ length: 10 }, (_, i) => ({ id: String(i), cityCode: 'NEC_A' }));
  const older = { id: 'tokyo.metro', cityCode: 'JP_TOKYO' };
  const view = { saves: recent, isLoadingSaves: false, setSaves(update) { view.saves = update(view.saves); } };
  const input = { type: 'text', __reactFiber$test: { return: { memoizedProps: view } } };
  const options = { document: { querySelectorAll: selector => selector === 'input' ? [input] : [] },
    currentCity: () => 'JP_TOKYO', wait: async () => {},
    electron: { getSaveCount: async () => ({ success: true, count: 12 }),
      getSavesPaginated: async (offset, limit) => {
        assert.deepEqual([offset, limit], [0, 12]);
        return { success: true, saves: [...recent, { id: 'other', cityCode: 'NEC_B' }, older] };
      } } };
  await refreshTileSaveList(options);
  await refreshTileSaveList(options);
  assert.deepEqual(view.saves, [...recent, older]);
  view.saves = recent;
  const latest = [{ id: 'new', cityCode: 'JP_TOKYO' }];
  options.electron.getSavesPaginated = async () => {
    view.saves = latest;
    return { success: true, saves: [older] };
  };
  await refreshTileSaveList(options);
  assert.equal(view.saves, latest);
});

function inGame(terrain = false) {
  const calls = [];
  const file = { cityCode: 'NEC_A', id: 'selected.metro', autosaveId: 4 };
  const button = { textContent: 'Load', __reactFiber$test: { return: {
    memoizedProps: { save: file, onLoad() {}, onExport() {} },
  } } };
  const document = {
    addEventListener(_, fn) { this.listener = fn; },
    removeEventListener(_, fn) { assert.equal(this.listener, fn); delete this.listener; },
  };
  const recovery = { installed: true,
    async suspendForTileNavigation() { calls.push('pause'); return () => calls.push('resume'); },
    resetForLoad() { calls.push('reset'); } };
  const electron = { async loadAndSetPendingSave(...args) {
    calls.push(args); return { success: true, cityCode: file.cityCode };
  } };
  const values = new Map();
  const storage = { setItem: (k, v) => values.set(k, v), getItem: k => values.get(k), removeItem: k => values.delete(k) };
  const router = { state: { location: { pathname: '/game' } }, navigate: path => calls.push(path) };
  const root = { location: { hash: '#/game?city=NEC_A' }, electron, sessionStorage: storage,
    history: { replaceState(state, title, hash) { root.location.hash = hash; } } };
  const dispose = installInGameSaveLoad({ document, electron, recovery, currentCity: () => 'NEC_A',
    usedTerrain: () => terrain, modId: 'local.nec', root,
    beforeLoad: () => calls.push('retire forecast'), getRouter: () => router, report: message => calls.push(message) });
  const click = () => document.listener({ target: { closest: () => button },
    preventDefault() {}, stopImmediatePropagation() {} });
  return { click, dispose, button, calls, file, router, electron, document, root };
}

test('in-game load stages the exact native file once and remounts StoreInitializer', async () => {
  const f = inGame();
  await Promise.all([f.click(), f.click()]);
  assert.match(f.calls[4], /^\/game\?city=NEC_A&controlSession=[a-f0-9-]{36}$/);
  assert.deepEqual(f.calls, ['pause', ['selected.metro', 4], 'retire forecast', 'reset', f.calls[4], 'resume']);
  f.dispose();
  assert.equal(f.document.listener, undefined);
});

test('terrain reload stages the selected file and requests a native window reload while recovery is suspended', async () => {
  const f = inGame(true);
  f.router.state.location.search = '?city=NEC_A&controlSession=old';
  f.electron.reloadWindow = async () => f.calls.push('reload');
  await Promise.all([f.click(), f.click()]);
  assert.deepEqual(f.calls, ['pause', ['selected.metro', 4], 'retire forecast', 'reset', 'reload', 'resume']);
  const { root } = f;
  assert.match(root.location.hash, /^#\/\?openWorldLoad=/);
  f.router.state.location = { pathname: '/' };
  let attempts = 0;
  f.electron.getSaveCount = async () => ({ success: ++attempts > 1 });
  const opts = { root, modId: 'local.nec', cities: ['NEC_A'], getRouter: () => f.router, wait: async () => {} };
  assert.equal(await resumeTerrainLoad({ ...opts, modId: 'local.japan' }), false);
  assert.deepEqual(await Promise.all([resumeTerrainLoad(opts), resumeTerrainLoad(opts)]), [true, false]);
  assert.deepEqual(f.calls[6], ['selected.metro', 4]);
  assert.match(f.calls[7], /^\/game\?city=NEC_A&controlSession=/);
  f.dispose();
});

test('a rejected window reload restores the original route and forgets the selection', async () => {
  const f = inGame(true);
  f.router.state.location.search = '?city=NEC_A';
  f.electron.reloadWindow = async () => { throw new Error('unavailable'); };
  await f.click();
  assert.equal(f.root.location.hash, '#/game?city=NEC_A');
  assert.equal(f.root.sessionStorage.getItem('open-world.native-terrain-reload-v3'), undefined);
  assert.ok(f.calls.includes('Failed to load save. unavailable'));
  f.dispose();
});

test('leaving the reload menu before the save service becomes available cancels the selection', async () => {
  const f = inGame(true);
  f.router.state.location.search = '?city=NEC_A';
  f.electron.reloadWindow = async () => f.calls.push('reload');
  await f.click();
  const { root } = f;
  f.router.state.location = { pathname: '/' };
  f.electron.getSaveCount = async () => { root.location.hash = '#/settings'; return { success: true }; };
  const result = await resumeTerrainLoad({ root, modId: 'local.nec', cities: ['NEC_A'], getRouter: () => f.router, wait: async () => {} });
  assert.equal(result, false);
  assert.equal(f.calls.at(-1), 'resume');
  f.dispose();
});

test('terrain reload never refreshes a stale city URL or a failed staging request', async () => {
  const f = inGame(true);
  f.router.state.location.search = '?city=NEC_B';
  f.electron.reloadWindow = async () => f.calls.push('reload');
  await f.click();
  assert.match(f.calls[4], /^\/game\?city=NEC_A&controlSession=/);
  f.router.state.location.search = '?city=NEC_A';
  f.electron.loadAndSetPendingSave = async () => ({ success: false, error: 'missing' });
  await f.click();
  assert.ok(f.calls.includes('Failed to load save. missing'));
  assert.ok(!f.calls.includes('reload'));
  f.dispose();
});

test('after startup qualifies the route, only the same mod and city can reload the window', async () => {
  const f = inGame(true);
  f.electron.reloadWindow = async () => f.calls.push('reload');
  f.router.state.location.search = '?city=local.nec%3ANEC_A';
  await f.click();
  assert.equal(f.calls[4], 'reload');
  f.router.state.location = { pathname: '/game', search: '?city=another.mod%3ANEC_A' };
  await f.click();
  assert.match(f.calls[10], /^\/game\?city=NEC_A&controlSession=/);
  f.dispose();
});

test('foreign cities, other buttons and main menu stay native', async () => {
  const f = inGame();
  f.button.textContent = 'Overwrite';
  await f.click();
  f.button.textContent = 'Load';
  f.file.cityCode = 'JP_B';
  await f.click();
  f.file.cityCode = 'NEC_A';
  f.router.state.location.pathname = '/load-save';
  await f.click();
  assert.deepEqual(f.calls, []);
});

test('failed or abandoned native staging cannot navigate or reset recovery', async () => {
  const f = inGame();
  f.electron.loadAndSetPendingSave = async () => ({ success: false, error: 'Missing file' });
  await f.click();
  const pending = f.click();
  f.dispose();
  await pending;
  assert.deepEqual(f.calls, ['pause', 'Failed to load save. Missing file', 'resume', 'pause', 'resume']);
});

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
