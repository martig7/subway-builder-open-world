import { findMountedRouter } from './adapters/hash-city-navigation-adapter.js';

const key = Symbol.for('open-world.native-save-menu.v1');

// The 1.8 in-game Load button decodes the entire file into the old renderer
// and sends it back to Electron before reloading the window. Use the native
// main-menu staging operation and StoreInitializer's fresh session key instead.
// Match the actual save row, never a label or list position alone.
function selectedFile(button) {
  const key = Object.keys(button).find(k => k.startsWith('__reactFiber$'));
  let fiber = button[key], root = fiber;
  while (root?.return) root = root.return;
  // React can reuse the DOM button for a different save after pagination.
  if (root?.stateNode?.current && root.stateNode.current !== root) fiber = fiber.alternate;
  for (let node = fiber; node; node = node.return) {
    const props = node.memoizedProps;
    if (props?.save && typeof props.onLoad === 'function' && typeof props.onExport === 'function') {
      return props.save;
    }
  }
}

export function installInGameSaveLoad({ document = globalThis.document, electron, recovery, diagnostics, beforeLoad,
  usedTerrain = () => false, modId,
  currentCity, getRouter = findMountedRouter, report = message => globalThis.alert(message) }) {
  if (!document?.addEventListener || !electron?.loadAndSetPendingSave || !recovery?.installed) return () => {};
  let busy = false, disposed = false;
  async function load(event) {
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
        if (diagnostics) diagnostics.lastNativeLoad = { method: 'native-terrain-reload-v2', city: staged.cityCode };
        await electron.reloadWindow();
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
