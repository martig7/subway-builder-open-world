import { createOpenWorldArrowTransport } from './native-arrow-transport.js';

export const NATIVE_ARROW_BRIDGE_VERSION = 'mod-arrow-worker-bridge-v2-listeners';
const KEY = '__openWorldArrowWorkerBridge__';
const SCRIPT = 'arrowCompute.worker-CItiZSAE.js';
const INDEX = 'index-NqqqjH9_.js';

// Only our transport adapter is embedded. Import the user's installed worker
// unchanged, including its relative arrowData dependency and native math.
export function arrowBridgeSource(url) {
  return `import ${JSON.stringify(url)};
const codec = (${createOpenWorldArrowTransport.toString()})();
const nativeHandler = self.onmessage, nativePost = self.postMessage.bind(self);
let input = null;
self.onmessage = event => {
  const message = event.data;
  if (message.openWorldStream === 'begin') input = message.input;
  else if (message.openWorldStream === 'chunk') input.fields[message.key].changes.push(...message.changes);
  else if (message.openWorldStream === 'end') {
    const request = input; input = null;
    nativeHandler.call(self, { data: codec.restoreRequest(request) });
  }
};
self.postMessage = (message, ...args) => {
  if (message.type !== 'arrows-computed') return nativePost(message, ...args);
  const result = codec.response(message);
  nativePost(result.message, result.transfers);
};
nativePost({ openWorldBridgeReady: '${NATIVE_ARROW_BRIDGE_VERSION}' });`;
}

function nativeRequest(data) {
  const p = data?.payload;
  return data?.type === 'compute-arrows' && Array.isArray(p?.tracks) && Array.isArray(p?.trackGroups)
    && Array.isArray(p?.routes) && Array.isArray(p?.tracksGeojson?.features)
    && (p.routesGeojson == null || Array.isArray(p.routesGeojson.features));
}

/** Adapt the existing native Worker instance as well as workers created after
 * reload. The native caller keeps its listeners and one-job-at-a-time protocol.
 * Unknown scripts/protocols pass through. No game archive is read or written. */
export function installNativeArrowWorkerBridge({ root = globalThis,
  codec = createOpenWorldArrowTransport(),
  yieldTask = () => new Promise(resolve => root.setTimeout(resolve, 0)),
  now = () => performance.now() } = {}) {
  const prototype = root.Worker?.prototype;
  const previous = prototype?.[KEY];
  if (previous?.version === NATIVE_ARROW_BRIDGE_VERSION && prototype.postMessage === previous.wrapper) return previous;
  if (previous?.restoreHooks) previous.restoreHooks();
  else previous?.dispose?.();
  const originalPost = prototype?.postMessage, originalTerminate = prototype?.terminate;
  const originalListen = prototype?.addEventListener;
  const ownListen = prototype && Object.hasOwn(prototype, 'addEventListener');
  const WorkerClass = root.Worker;
  const indexUrl = [...(root.document?.scripts ?? [])].map(script => script.src)
    .find(src => { try { return new URL(src).pathname.endsWith(`/public/${INDEX}`); } catch { return false; } });
  if (!prototype || !indexUrl || !['file:', 'app:'].includes(new URL(indexUrl).protocol)
    || !root.URL?.createObjectURL || !root.Blob || !originalPost || !originalTerminate || !originalListen) return null;
  const nativeUrl = new URL(SCRIPT, indexUrl).href;
  const faces = new WeakMap(), slots = new Set();
  const recognized = new WeakSet();
  let disposed = false;
  const stats = { adopted: 0, completed: 0, fallback: 0, chunks: 0, maxPostMs: 0, failed: 0 };
  function addEventListener(type, listener, options) {
    if (type === 'message' && typeof listener === 'function') {
      const source = Function.prototype.toString.call(listener);
      if (source.includes('"arrows-computed"') && source.includes('pendingCompute')
        && source.includes('inFlight$1') && source.includes('resolve(e3.data.payload)')) recognized.add(this);
    }
    return originalListen.call(this, type, listener, options);
  }
  const post = (worker, data, transfer) => {
    const start = now(); originalPost.call(worker, data, transfer);
    stats.maxPostMs = Math.max(stats.maxPostMs, now() - start);
  };
  const emitError = (face, error) => {
    const event = root.ErrorEvent ? new root.ErrorEvent('error', { message: String(error?.message ?? error) })
      : Object.assign(new root.Event('error'), { message: String(error?.message ?? error) });
    face.dispatchEvent(event);
  };
  const closePhysical = slot => {
    if (slot.worker) originalTerminate.call(slot.worker);
    if (slot.url) root.URL.revokeObjectURL(slot.url);
    slot.worker = null; slot.url = null;
  };
  const start = slot => {
    slot.url = root.URL.createObjectURL(new root.Blob([arrowBridgeSource(nativeUrl)], { type: 'text/javascript' }));
    slot.worker = new WorkerClass(slot.url, { type: 'module', name: NATIVE_ARROW_BRIDGE_VERSION });
    return new Promise((resolve, reject) => {
      const timer = root.setTimeout(() => reject(new Error('Arrow bridge initialization timed out')), 5000);
      slot.worker.onmessage = event => {
        if (event.data?.openWorldBridgeReady !== NATIVE_ARROW_BRIDGE_VERSION) return;
        root.clearTimeout(timer); resolve();
      };
      slot.worker.onerror = error => { root.clearTimeout(timer); reject(error); };
    });
  };
  const stream = async (slot, message) => {
    const fields = Object.fromEntries(Object.entries(message.fields).map(([key, field]) => [key, { ...field, changes: [] }]));
    post(slot.worker, { openWorldStream: 'begin', input: { ...message, fields } });
    let deadline = now() + 4;
    for (const [key, field] of Object.entries(message.fields)) {
      // Bound each structured clone even on the first full network. Later
      // requests usually carry only a few edited records.
      for (let i = 0; i < field.changes.length; i += 8) {
        if (slot.closed) return;
        post(slot.worker, { openWorldStream: 'chunk', key, changes: field.changes.slice(i, i + 8) }); stats.chunks++;
        if (now() >= deadline) { await yieldTask(); deadline = now() + 4; }
      }
    }
    if (!slot.closed) post(slot.worker, { openWorldStream: 'end' });
  };
  const fallbackPost = (slot, data, options) => {
    if (!slot.nativeRetired) return originalPost.call(slot.face, data, options);
    if (!slot.worker) {
      slot.worker = new WorkerClass(nativeUrl, { type: 'module', name: 'open-world-arrow-native-fallback' });
      slot.worker.onmessage = event => slot.face.dispatchEvent(new root.MessageEvent('message', { data: event.data }));
      slot.worker.onerror = error => emitError(slot.face, error);
    }
    return originalPost.call(slot.worker, data, options);
  };
  async function process(slot, data, options) {
    if (slot.closed) return;
    try {
      if (!slot.ready) {
        try { await (slot.ready = start(slot)); }
        catch {
          closePhysical(slot); codec.reset(slot.face); stats.fallback++;
          slot.fallback = true; slot.ready = true;
        }
      }
      if (slot.closed) return;
      if (slot.fallback) return fallbackPost(slot, data, options);
      const response = new Promise((resolve, reject) => {
        slot.reject = reject;
        slot.worker.onmessage = event => resolve(event.data);
        slot.worker.onerror = reject;
        slot.worker.onmessageerror = () => reject(new Error('Arrow bridge message could not be decoded'));
      });
      // Attach rejection handling before yielding during preparation/streaming.
      response.catch(() => {});
      const input = await codec.requestAsync(data, slot.face);
      if (slot.closed) return;
      await stream(slot, input);
      if (slot.closed) return;
      const payload = await codec.receive(await response);
      slot.reject = null;
      if (slot.closed) return;
      if (!slot.nativeRetired) { originalTerminate.call(slot.face); slot.nativeRetired = true; }
      stats.completed++;
      slot.face.dispatchEvent(new root.MessageEvent('message', { data: { type: 'arrows-computed', payload } }));
    } catch (error) {
      closePhysical(slot); codec.reset(slot.face); slot.ready = null; slot.reject = null;
      if (!slot.closed) { stats.failed++; emitError(slot.face, error); }
    }
  }
  function wrapper(data, options) {
    let slot = faces.get(this);
    let inherited = false;
    if (!slot && previous?.lookup?.(this)) {
      // Finish an old generation's in-flight job before replacing its bridge.
      // Native listeners may enqueue their next job during result dispatch.
      if (previous.lookup(this).running) return previous.wrapper.call(this, data, options);
      inherited = previous.release(this);
    }
    if (!slot) {
      if (disposed || !nativeRequest(data)) return originalPost.call(this, data, options);
      if (!inherited && !recognized.has(this)) return originalPost.call(this, data, options);
      slot = { face: this, nativeRetired: inherited, ready: null, worker: null, closed: false, running: false, queue: [] };
      faces.set(this, slot); slots.add(slot); stats.adopted++;
    }
    if (slot.closed) return;
    if (slot.fallback) return fallbackPost(slot, data, options);
    if (!nativeRequest(data)) return originalPost.call(this, data, options);
    slot.queue.push({ data, options });
    if (slot.running) return;
    slot.running = true;
    const drain = async () => {
      try { while (!slot.closed && slot.queue.length) { const job = slot.queue.shift(); await process(slot, job.data, job.options); } }
      finally { slot.running = false; }
    };
    void drain();
  }
  function terminate() {
    previous?.release?.(this);
    release(this);
    return originalTerminate.call(this);
  }
  function release(face) {
    const slot = faces.get(face);
    if (slot) {
      slot.closed = true; slot.queue.length = 0; slot.reject?.(new Error('Arrow worker terminated'));
      closePhysical(slot); codec.reset(face); slots.delete(slot); faces.delete(face);
      return Boolean(slot.nativeRetired);
    }
    return previous?.release?.(face) ?? false;
  }
  const controller = { version: NATIVE_ARROW_BRIDGE_VERSION, wrapper,
    lookup: face => faces.get(face) ?? previous?.lookup?.(face), release,
    restoreHooks() {
      disposed = true;
      if (prototype.postMessage === wrapper) prototype.postMessage = originalPost;
      if (prototype.terminate === terminate) prototype.terminate = originalTerminate;
      if (prototype.addEventListener === addEventListener) {
        if (ownListen) prototype.addEventListener = originalListen; else delete prototype.addEventListener;
      }
    },
    snapshot: () => ({ ...codec.diagnostic, version: NATIVE_ARROW_BRIDGE_VERSION, installed: !disposed, ...stats,
      workers: slots.size, busy: [...slots].filter(slot => slot.running).length }),
    dispose() {
      // A retired native face cannot be revived. Keep serving it until native
      // termination or a version upgrade migrates it through lookup/release.
      disposed = true;
      if (!slots.size && prototype.postMessage === wrapper) prototype.postMessage = originalPost;
      if (!slots.size && prototype.terminate === terminate) prototype.terminate = originalTerminate;
      if (!slots.size && prototype.addEventListener === addEventListener) {
        if (ownListen) prototype.addEventListener = originalListen; else delete prototype.addEventListener;
      }
    } };
  prototype.postMessage = wrapper; prototype.terminate = terminate; prototype.addEventListener = addEventListener;
  Object.defineProperty(prototype, KEY, { configurable: true, value: controller });
  return controller;
}
