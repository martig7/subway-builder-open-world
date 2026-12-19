import { findMountedRouter } from './adapters/hash-city-navigation-adapter.js';

const key = Symbol.for('open-world.native-save-menu.v1');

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
