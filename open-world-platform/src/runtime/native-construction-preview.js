export const NATIVE_CONSTRUCTION_PREVIEW_VERSION = 'mod-construction-preview-quiet-v2-frame';
const STATIONS = new Set(['draw-single-station', 'draw-parallel-station', 'draw-quad-station']);

// Read the already loaded native UI store. The export is verified only for
// this game build; an unknown build keeps immediate native input handling.
export function createNativeConstructionReader({ root = globalThis, loadModule = url => import(url) } = {}) {
  let store = null;
  const url = [...(root.document?.scripts ?? [])].map(script => script.src)
    .find(src => { try { return new URL(src).pathname.endsWith('/public/index-NqqqjH9_.js'); } catch { return false; } });
  if (url && ['file:', 'app:'].includes(new URL(url).protocol)) {
    void loadModule(url).then(module => {
      const candidate = module.aE;
      const state = candidate?.getState?.();
      if (typeof state?.setStartPoint === 'function' && typeof state?.setHoveredPoint === 'function'
        && typeof state?.setDemandPointSelection === 'function') store = candidate;
    }).catch(() => {});
  }
  return () => store ? { startPoint: store.getState().startPoint } : null;
}

/** Keep expensive station preview generation out of a continuous pointer
 * gesture. Publish the latest endpoint after 80 ms of quiet. A pending click
 * first runs the native preview at its exact endpoint, then invokes the native
 * click on the following frame so validation cannot use an older preview. */
export function createNativeConstructionPreviewScheduler({ readContext = () => null, map,
  quietMs = 80, setTimeoutFn = globalThis.setTimeout?.bind(globalThis), clearTimeoutFn = globalThis.clearTimeout?.bind(globalThis),
  requestFrame = globalThis.requestAnimationFrame?.bind(globalThis), cancelFrame = globalThis.cancelAnimationFrame?.bind(globalThis) } = {}) {
  let pending = null, timer = null, native = {}, disposed = false, enabled = true;
  const clicks = [];
  let clickFrame = null, previewFrame = null, publishedContext = null;
  const stats = { received: 0, deferred: 0, published: 0, cancelled: 0, clicksFlushed: 0 };
  const context = () => { try { return readContext(); } catch { return null; } };
  const active = value => enabled && !disposed && value?.identity != null && value.startPoint != null && STATIONS.has(value.action);
  const same = (a, b) => a?.identity === b?.identity && a?.action === b?.action && a?.startPoint === b?.startPoint;
  const clearTimer = () => { if (timer != null) clearTimeoutFn(timer); timer = null; };
  const cancel = () => { clearTimer(); if (pending) stats.cancelled++; pending = null; };
  const cancelPublished = () => { if (previewFrame != null) cancelFrame?.(previewFrame); previewFrame = null; publishedContext = null; };
  function publish() {
    timer = null;
    if (!pending) return;
    if (!same(pending.context, context()) || disposed || map?._removed) { cancel(); return; }
    if (map?.isMoving?.()) { timer = setTimeoutFn(publish, quietMs); return; }
    const work = pending; pending = null; stats.published++;
    cancelPublished();
    const result = native.onMouseMove.apply(work.receiver, work.args);
    publishedContext = work.context;
    previewFrame = requestFrame(() => { previewFrame = null; publishedContext = null; });
    return result;
  }
  function onMouseMove(...args) {
    stats.received++;
    const current = context();
    if (!active(current) || !requestFrame || !setTimeoutFn || !clearTimeoutFn) { cancel(); return native.onMouseMove.apply(this, args); }
    clearTimer(); pending = { receiver: this, args, context: current }; stats.deferred++;
    timer = setTimeoutFn(publish, quietMs);
  }
  function runClick() {
    clickFrame = null;
    const job = clicks[0], current = context();
    if (!job) return;
    if (disposed || map?._removed || job.context.identity !== current?.identity || job.context.action !== current?.action) {
      clicks.length = 0; return;
    }
    const start = current.startPoint;
    native.onMouseMove.apply(job.receiver, job.args);
    clickFrame = requestFrame(() => {
      clickFrame = null;
      const latest = context();
      if (!disposed && !map?._removed && same({ ...current, startPoint: start }, latest)) native.onClick.apply(job.receiver, job.args);
      clicks.shift();
      // Give React a frame to publish the closure for the committed network
      // before preparing another rapid click.
      if (clicks.length && !disposed) clickFrame = requestFrame(runClick);
    });
  }
  function onClick(...args) {
    const current = context();
    const previewContext = pending?.context ?? publishedContext;
    if (!clicks.length && ((!pending && previewFrame == null) || !active(current) || !same(current, previewContext))) {
      cancel(); cancelPublished(); return native.onClick.apply(this, args);
    }
    cancelPublished();
    cancel(); stats.clicksFlushed++;
    clicks.push({ receiver: this, args, context: current });
    if (clickFrame == null) runClick();
  }
  const cancelClicks = () => { if (clickFrame != null) cancelFrame?.(clickFrame); clickFrame = null; clicks.length = 0; };
  function onContextMenu(...args) { cancel(); cancelPublished(); cancelClicks(); return native.onContextMenu?.apply(this, args); }
  const wrappers = { onMouseMove, onClick, onContextMenu };
  const restoreProps = props => Object.fromEntries(Object.entries(props).map(([key, value]) => [key, value === wrappers[key] ? native[key] : value]));
  return {
    decorateProps(props) {
      const restored = restoreProps(props);
      const source = typeof restored.onMouseMove === 'function' ? Function.prototype.toString.call(restored.onMouseMove) : '';
      if (!source.includes('handleUserInput(') || !source.includes('"mouseMove"') || typeof restored.onClick !== 'function') {
        cancel(); native = restored; return restored;
      }
      native = restored;
      if (pending && !same(pending.context, context())) cancel();
      return { ...props, ...wrappers };
    },
    restoreProps,
    snapshot: () => ({ version: NATIVE_CONSTRUCTION_PREVIEW_VERSION, installed: !disposed, enabled,
      quietMs, pending: Boolean(pending), awaitingNativeFrame: previewFrame != null, pendingClicks: clicks.length, ...stats }),
    setEnabled(value) { enabled = Boolean(value); if (!enabled && pending) { clearTimer(); publish(); } },
    dispose() { disposed = true; cancel(); cancelPublished(); cancelClicks(); },
  };
}
