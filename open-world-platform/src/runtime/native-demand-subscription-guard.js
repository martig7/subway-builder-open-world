export const NATIVE_DEMAND_SUBSCRIPTION_VERSION = 'mod-demand-selection-subscription-v2-tracked';
const KEY = '__openWorldDemandSubscription__';

/** Track the fields read by each full fast-UI-store hook. The demand panel
 * destructures selection; the construction cost panel destructures cursor and
 * startPoint. Each hook has its own observed keys, so those panels cannot widen
 * each other's subscriptions. Native demand-data hooks remain untouched. */
export function installNativeDemandSubscriptionGuard({ React = globalThis.SubwayBuilderAPI?.utils?.React,
  supported = () => [...(globalThis.document?.scripts ?? [])].some(script => {
    try { const url = new URL(script.src); return ['file:', 'app:'].includes(url.protocol) && url.pathname.endsWith('/public/index-NqqqjH9_.js'); }
    catch { return false; }
  }), enabled = () => true } = {}) {
  const previous = React?.[KEY];
  if (previous?.version === NATIVE_DEMAND_SUBSCRIPTION_VERSION && React.useSyncExternalStore === previous.wrapper) {
    previous.setEnabled(enabled); return previous;
  }
  previous?.dispose?.();
  const native = React?.useSyncExternalStore;
  if (typeof native !== 'function' || !supported() || !Object.getOwnPropertyDescriptor(React, 'useSyncExternalStore')?.writable) return null;
  let disposed = false, isEnabled = enabled;
  const stats = { hooks: 0, reused: 0, changed: 0, selectionReads: 0, pointerReads: 0 };
  function wrapper(subscribe, getSnapshot, getServerSnapshot) {
    if (disposed || !isEnabled()) return native.call(this, subscribe, getSnapshot, getServerSnapshot);
    let source = null, proxy = null, enumerated = false;
    const observed = new Set();
    const select = read => () => {
      const value = read();
      if (!value || !(value.selectedDemandPointIds instanceof Set) || typeof value.clearDemandPointSelection !== 'function'
        || !Object.hasOwn(value, 'hoveredPoint') || !Object.hasOwn(value, 'startPoint') || disposed || !isEnabled()) return value;
      if (source === value || (proxy && observed.size > 0
        && (!enumerated || Reflect.ownKeys(source).length === Reflect.ownKeys(value).length)
        && [...observed].every(key => Object.is(source[key], value[key]) && Object.hasOwn(source, key) === Object.hasOwn(value, key)))) {
        stats.reused++; return proxy;
      }
      source = value; stats.changed++;
      const used = observed;
      proxy = new Proxy(value, {
        get(target, key, receiver) {
          used.add(key);
          if (key === 'selectedDemandPointIds') stats.selectionReads++;
          if (key === 'hoveredPoint') stats.pointerReads++;
          return Reflect.get(target, key, receiver);
        },
        has(target, key) { used.add(key); return Reflect.has(target, key); },
        ownKeys(target) { enumerated = true; for (const key of Reflect.ownKeys(target)) used.add(key); return Reflect.ownKeys(target); },
        getOwnPropertyDescriptor(target, key) { used.add(key); return Reflect.getOwnPropertyDescriptor(target, key); },
      });
      return proxy;
    };
    stats.hooks++;
    return native.call(this, subscribe, select(getSnapshot), getServerSnapshot ? select(getServerSnapshot) : undefined);
  }
  const controller = { version: NATIVE_DEMAND_SUBSCRIPTION_VERSION, wrapper,
    snapshot: () => ({ version: NATIVE_DEMAND_SUBSCRIPTION_VERSION, installed: !disposed, ...stats }),
    setEnabled(value) { isEnabled = value; },
    dispose() { disposed = true; if (React.useSyncExternalStore === wrapper) React.useSyncExternalStore = native; } };
  React.useSyncExternalStore = wrapper;
  Object.defineProperty(React, KEY, { configurable: true, value: controller });
  return controller;
}
