import { readPendingIdentity } from '../pending-save-identity.js';

const PENDING_KEY = 'kc-two-tile:pending-navigation';

function isRouter(value) {
  return Boolean(value && typeof value.navigate === 'function' && value.state?.location);
}

/** Locate the mounted DataRouter without importing the hashed game bundle. */
export function findMountedRouter(document = globalThis.document) {
  const containers = [document?.getElementById?.('root'), document?.body, document?.documentElement].filter(Boolean);
  for (const container of containers) {
    for (const key of Object.keys(container)) {
      if (!key.startsWith('__reactContainer$')) continue;
      const first = container[key]?.current ?? container[key];
      const stack = first ? [first] : [];
      let inspected = 0;
      while (stack.length && inspected++ < 2_000) {
        const fiber = stack.pop();
        for (const props of [fiber?.memoizedProps, fiber?.pendingProps]) {
          if (isRouter(props?.router)) return props.router;
        }
        if (fiber?.sibling) stack.push(fiber.sibling);
        if (fiber?.child) stack.push(fiber.child);
      }
    }
  }
  return null;
}

// On a cold 1.8 reload StoreInitializer can reject a mod city before the
// mod loader runs. Re-enter the same route once with the registered UID,
// preserving the pending native save and all other route parameters.
export async function retryLateCityRegistration({ cities, modId, document = globalThis.document, electron = globalThis.electron,
  router = findMountedRouter(document) }) {
  const location = router?.state?.location;
  if (location?.pathname !== '/game') return false;
  const params = new URLSearchParams(location.search);
  const requested = params.get('city');
  const qualified = requested?.startsWith(`${modId}:`);
  const code = qualified ? requested.slice(modId.length + 1) : requested;
  if (!cities.includes(code)) return false;
  const failed = () => {
    const text = document?.body?.textContent ?? '';
    return text.includes('Unable to load this game') && (text.includes('Pending save retrieval failed')
      || text.includes(`This save needs the "${requested}" city, which isn't installed.`));
  };
  if (!failed()) return false;
  if (!electron?.getPendingSaveJson) return false;
  const pending = await readPendingIdentity(electron);
  if (!pending?.success || !pending.data) return false;
  const save = pending.data;
  if (save.cityCode !== code || (save.cityUid && ![code, `${modId}:${code}`].includes(save.cityUid))
    || router.state.location !== location || !failed()) return false;
  params.set('city', `${modId}:${code}`);
  // A terrain window reload can already be on the qualified URL. Re-entering
  // that URL only remounts StoreInitializer with a fresh control session.
  if (qualified) params.set('controlSession', crypto.randomUUID());
  await router.navigate(`/game?${params}`, { replace: true });
  return true;
}

// Only watch the initial URL. Loading may fail several seconds after
// registration. Either successful retry changes the URL and ends this watch.
export function watchNativeSaveStartup(options) {
  const hash = globalThis.location?.hash;
  if (!hash?.startsWith('#/game?')) return;
  const city = new URLSearchParams(hash.slice(7)).get('city');
  if (!options.cities.some(code => city === code || city === `${options.modId}:${code}`)) return;
  let remaining = 30;
  const check = async () => {
    if (globalThis.location.hash !== hash) return;
    try {
      if (await retryLateCityRegistration(options)) return;
    } catch (error) {
      console.warn('Open World native save startup retry failed', error);
      return;
    }
    if (--remaining) setTimeout(check, 1000);
  };
  void check();
}

/** Change the game route without destroying the renderer's mod registrations. */
export class HashCityNavigationAdapter {
  constructor({ router = null, document = globalThis.document, sessionStorage = globalThis.sessionStorage, tileIds = [], pendingKey = PENDING_KEY } = {}) {
    this.router = router;
    this.document = document;
    this.sessionStorage = sessionStorage;
    this.tileIds = [...tileIds];
    this.pendingKey = pendingKey;
  }

  pendingFor(tileId) {
    const pending = this.pending();
    return pending?.tileId === tileId ? pending : null;
  }

  pending() {
    try {
      const pending = JSON.parse(this.sessionStorage?.getItem(this.pendingKey) ?? 'null');
      const hasWorld = typeof pending?.worldId === 'string' && pending.worldId;
      const isFreshWorld = pending?.freshWorld === true;
      return this.tileIds.includes(pending?.tileId) && (hasWorld || isFreshWorld) ? pending : null;
    } catch {
      return null;
    }
  }

  complete(transition) {
    const pending = this.pendingFor(transition.tileId);
    if (pending?.freshWorld === true || pending?.worldId === transition.worldId) {
      this.sessionStorage?.removeItem(this.pendingKey);
    }
  }

  navigateTo({
    worldId,
    tileId,
    freshWorld = false,
    transitionId = null,
    from = null,
  }, { beforeNavigate } = {}) {
    if (!this.tileIds.includes(tileId)) throw new Error('Invalid pending tile navigation');
    if (freshWorld !== true && typeof worldId !== 'string') throw new Error('Invalid pending tile navigation');
    const router = this.router ?? findMountedRouter(this.document);
    if (!router) throw new Error('The mounted Subway Builder router is unavailable');
    const pending = freshWorld === true ? { freshWorld: true, tileId } : { worldId, tileId };
    if (typeof transitionId === 'string' && transitionId) pending.transitionId = transitionId;
    if (this.tileIds.includes(from)) pending.from = from;
    this.sessionStorage?.setItem(this.pendingKey, JSON.stringify(pending));
    beforeNavigate?.();
    return router.navigate(`/game?city=${tileId}`);
  }
}

export { PENDING_KEY };
