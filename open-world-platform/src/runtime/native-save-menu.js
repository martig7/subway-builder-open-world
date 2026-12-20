import { findMountedRouter } from './adapters/hash-city-navigation-adapter.js';

const key = Symbol.for('open-world.native-save-menu.v1');
const handoffKey = 'open-world.native-terrain-reload-v3';

// Start on the menu so StoreInitializer cannot consume the selection before
// this consumer is registered. Only the new window with this one-use URL can
// resume. Never infer a file from the most recent save or from the city alone.
export async function resumeTerrainLoad({ modId, cities, root = globalThis,
  getRouter = findMountedRouter, wait = ms => new Promise(resolve => setTimeout(resolve, ms)) }) {
  const hash = root.location?.hash;
  if (!hash?.startsWith('#/?openWorldLoad=')) return false;
  const selection = JSON.parse(root.sessionStorage.getItem(handoffKey) || 'null');
  if (!selection || selection.modId !== modId || !cities.includes(selection.cityCode)
      || hash !== '#/?openWorldLoad=' + selection.token) return false;
  root.sessionStorage.removeItem(handoffKey);
  if (!(Date.now() < selection.expires) || !selection.id) return false;
  const { electron, document } = root;
  for (let i = 0; i < 40; i++) {
    await wait(250);
    if (root.location.hash !== hash) return false;
    const router = getRouter(document);
    const location = router?.state?.location;
    if (location?.pathname !== '/') continue;
    const current = () => root.location.hash === hash && router.state.location === location;
    if (!(await electron.getSaveCount())?.success) continue;
    if (!current()) return false;
    // The old game can clear pending data as it leaves the map. Restage
    // the exact native file in this fresh window, without decoding it here.
    const staged = await electron.loadAndSetPendingSave(selection.id, selection.autosaveId);
    if (!current()) return false;
    if (!staged?.success || staged.cityCode !== selection.cityCode) {
      throw new Error(staged?.error || 'Could not verify the selected city.');
    }
    const params = new URLSearchParams({ city: staged.cityCode, controlSession: selection.token });
    await router.navigate('/game?' + params, { replace: true });
    return true;
  }
  throw new Error('Save loading is unavailable. Please select the file again.');
}

// The 1.8 in-game Load button decodes the entire file into the old renderer
// and sends it back to Electron before reloading the window. Use the native
// main-menu staging operation and StoreInitializer's fresh session key instead.
// Match the actual save row, never a label or list position alone.
function currentFiber(button) {
  const key = Object.keys(button).find(k => k.startsWith('__reactFiber$'));
  let fiber = button[key], root = fiber;
  while (root?.return) root = root.return;
  // React can reuse the DOM button for a different save after pagination.
  if (root?.stateNode?.current && root.stateNode.current !== root) fiber = fiber.alternate;
  return fiber;
}

function selectedFile(button) {
  for (let node = currentFiber(button); node; node = node.return) {
    const props = node.memoizedProps;
    if (props?.save && typeof props.onLoad === 'function' && typeof props.onExport === 'function') {
      return props.save;
    }
  }
}

// The escape menu filters a cache of 10–20 recent saves by city. On a
// multi-tile railway every cached file can belong to another tile. Ask the
// same header API as Load/Save and leave filtering and actions to SaveMenu.
function inEscapeMenu(target) {
  if (!target) return false;
  for (let node = currentFiber(target); node; node = node.return) {
    if (node.type?.name === 'SaveMenu') return false;
    if (node.type?.name === 'EscapeMenu') return true;
  }
  return false;
}

export async function refreshTileSaveList({ document, electron, currentCity,
  wait = ms => new Promise(resolve => setTimeout(resolve, ms)) }) {
  const city = currentCity();
  if (!city || !electron.getSaveCount || !electron.getSavesPaginated) return;
  const menu = () => {
    // The game's save-name field has an implicit text type in 1.8.3.
    for (const input of document.querySelectorAll('input')) {
      if (input.type !== 'text') continue;
      for (let node = currentFiber(input); node; node = node.return) {
        const props = node.memoizedProps;
        if (Array.isArray(props?.saves) && typeof props.setSaves === 'function'
            && 'isLoadingSaves' in props) return props;
      }
    }
  };
  await wait(150);
  let view = menu();
  for (let i = 0; view?.isLoadingSaves && i < 20; i++) {
    await wait(200);
    view = menu();
  }
  if (!view || view.isLoadingSaves || currentCity() !== city) return;
  const initial = view.saves;
  const current = () => currentCity() === city && menu()?.saves === initial;
  const result = await electron.getSaveCount();
  if (!current() || !result?.success || !Number.isInteger(result.count) || result.count <= initial.length) return;
  const headers = await electron.getSavesPaginated(0, result.count);
  if (!current() || !headers?.success || !Array.isArray(headers.saves)) return;
  const known = new Set(initial.map(save => save.id));
  const missing = headers.saves.filter(save => save.cityCode === city && save.id && !known.has(save.id));
  if (missing.length) view.setSaves(rows => rows === initial ? rows.concat(missing) : rows);
}

export function installInGameSaveLoad({ document = globalThis.document, electron, recovery, diagnostics, beforeLoad,
  usedTerrain = () => false, modId, root = globalThis,
  currentCity, getRouter = findMountedRouter, report = message => globalThis.alert(message) }) {
  if (!document?.addEventListener || !electron?.loadAndSetPendingSave || !recovery?.installed) return () => {};
  let busy = false, disposed = false;
  async function load(event) {
    if (!event.defaultPrevented && inEscapeMenu(event.target)) {
      void refreshTileSaveList({ document, electron, currentCity: () => !disposed && currentCity() })
        .catch(error => console.warn('Open World save list refresh failed', error));
    }
    const button = event.target?.closest?.('button');
    if (event.defaultPrevented || !button || button.disabled || button.textContent.trim().toLowerCase() !== 'load') return;
    const file = selectedFile(button);
    if (!file?.id || typeof file.id !== 'string' || !file.cityCode || file.cityCode !== currentCity()) return;
    const router = getRouter(document);
    const location = router?.state?.location;
    if (location?.pathname !== '/game') return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (busy) return;
    busy = true;
    let resume;
    const current = () => !disposed && router.state.location === location && currentCity() === file.cityCode;
    try {
      resume = await recovery.suspendForTileNavigation();
      if (!current()) return;
      const staged = await electron.loadAndSetPendingSave(file.id, file.autosaveId);
      if (!current()) return;
      if (!staged?.success || staged.cityCode !== file.cityCode) {
        throw new Error(staged?.error || 'Could not verify the selected city.');
      }
      beforeLoad();
      recovery.resetForLoad();
      // In 1.8.3, remounting after terrain play can retain the previous map
      // and its large buffers on every load. Let the game discard the window
      // after staging the exact file. Keep checkpoint recovery suspended until
      // the native reload request completes so it can't replace the selection.
      const city = new URLSearchParams(location.search).get('city');
      if (usedTerrain() && typeof electron.reloadWindow === 'function'
          && (city === staged.cityCode || (modId && city === `${modId}:${staged.cityCode}`))) {
        if (diagnostics) diagnostics.lastNativeLoad = { method: 'native-terrain-reload-v3', city: staged.cityCode };
        const token = crypto.randomUUID();
        const next = '#/?openWorldLoad=' + token;
        const previous = root.location.hash;
        root.sessionStorage.setItem(handoffKey, JSON.stringify({ token, modId, cityCode: staged.cityCode,
          id: file.id, autosaveId: file.autosaveId, expires: Date.now() + 60_000 }));
        try {
          // Only change the startup URL. Navigating the old router here
          // would open a second, unrelated Exit to Menu confirmation.
          root.history.replaceState(root.history.state, '', next);
          await electron.reloadWindow();
        } catch (error) {
          root.sessionStorage.removeItem(handoffKey);
          if (root.location.hash === next) root.history.replaceState(root.history.state, '', previous);
          throw error;
        }
        return;
      }
      const params = new URLSearchParams({ city: staged.cityCode, controlSession: crypto.randomUUID() });
      if (diagnostics) diagnostics.lastNativeLoad = { method: 'native-session-remount-v2', city: staged.cityCode };
      await router.navigate(`/game?${params}`, { replace: true });
    } catch (error) {
      if (current()) report(`Failed to load save. ${error.message}`);
    } finally {
      resume?.();
      busy = false;
    }
  }
  document.addEventListener('click', load, true);
  return () => {
    disposed = true;
    document.removeEventListener('click', load, true);
  };
}

// In 1.8 the menu can mount while the game is still loading mods. Its
// one-shot header check and list request can both return unavailable then.
// Only revisit those specific failures. Never select a save on the user's behalf.
function unavailableDialog(document) {
  const title = [...document.querySelectorAll('h2')].find(h => h.textContent === 'Upgrade Failed');
  const panel = title?.parentElement?.parentElement;
  if (panel?.querySelector('p')?.textContent !== 'Operation not available') return null;
  const button = panel.querySelector('button');
  return button?.textContent === 'OK' ? button : null;
}

export async function recoverNativeSaveMenu({ document, electron, router, state, wait }) {
  const location = router?.state?.location;
  if (!['/', '/load-save'].includes(location?.pathname)) return;
  const current = () => router.state.location === location;
  const dialog = unavailableDialog(document);
  const empty = () => location.pathname === '/load-save'
    && [...document.querySelectorAll('p')].some(p => p.textContent === 'No saved games yet!');
  if (!dialog && !empty()) return;
  const result = await electron.getSaveCount();
  if (!current() || !result?.success || !Number.isInteger(result.count)) return;
  if (dialog && !state.upgrade && unavailableDialog(document) === dialog) {
    state.upgrade = 'pending';
    const retry = await electron.upgradeSaveHeaders();
    state.upgrade = retry?.success ? 'complete' : 'failed';
    if (!retry?.success || !current() || unavailableDialog(document) !== dialog) return;
    dialog.click();
  }
  if (!result.count || !current() || !empty() || state.list || unavailableDialog(document)) return;
  // Let an in-flight native listing finish. If the confirmed nonempty
  // library still renders empty, remount the native page once.
  await wait(400);
  if (!current() || !empty()) return;
  state.list = 'refreshing';
  await router.navigate('/', { replace: true });
  const home = router.state.location;
  await wait(350);
  if (home.pathname !== '/' || router.state.location !== home) return;
  await router.navigate('/load-save', { replace: true });
  state.list = 'refreshed';
}

export function watchNativeSaveMenu(root = globalThis) {
  if (!root.electron?.getSaveCount || !root.document?.querySelectorAll || root[key]) return;
  const state = { version: 'native-save-menu-recovery-v1' };
  root[key] = state;
  const wait = ms => new Promise(resolve => root.setTimeout(resolve, ms));
  const check = async () => {
    for (let attempt = 0; attempt < 20; attempt++) {
      await wait(750);
      if (!['', '#/', '#/load-save'].includes(root.location?.hash)) return;
      const router = findMountedRouter(root.document);
      if (router) await recoverNativeSaveMenu({ document: root.document, electron: root.electron, router, state, wait });
      if (state.list || state.upgrade === 'failed') return;
    }
  };
  void check().catch(error => console.warn('Open World save menu recovery failed', error));
}
