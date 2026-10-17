import { stabilizeMapLayerClass } from './map-layer-stability.js';

export const NATIVE_MAP_LAYER_PRELOAD_VERSION = 'native-map-layer-preload-v1';
const KEY = '__openWorldEarlyNativeMapLayerGuard__';

// Import the installed library itself; no native source is copied into the mod.
// Install at menu boot, before Deck's first style event and the API's onMapReady.
export function installEarlyNativeMapLayerGuard({ root = globalThis, loadModule = url => import(url) } = {}) {
  const previous = root[KEY];
  if (previous?.version === NATIVE_MAP_LAYER_PRELOAD_VERSION
    && (previous.snapshot().pending || previous.snapshot().installed)) return previous;
  const state = { version: NATIVE_MAP_LAYER_PRELOAD_VERSION, pending: false, installed: false };
  const controller = { version: NATIVE_MAP_LAYER_PRELOAD_VERSION, snapshot: () => ({ ...state }), ready: null };
  const indexUrl = [...(root.document?.scripts ?? [])].map(script => script.src).find(src => {
    try {
      const url = new URL(src);
      return ['file:', 'app:'].includes(url.protocol) && url.pathname.endsWith('/public/index-NqqqjH9_.js');
    } catch { return false; }
  });
  if (!indexUrl) {
    controller.ready = Promise.resolve();
    return controller;
  }
  root[KEY] = controller;
  state.pending = true;
  controller.ready = Promise.resolve().then(() => loadModule(new URL('maplibre-gl-C8ShNP7z.js', indexUrl).href))
    .then(module => { state.installed = stabilizeMapLayerClass(module.m?.Map); })
    .catch(() => { state.installed = false; })
    .finally(() => { state.pending = false; });
  return controller;
}
