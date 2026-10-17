// Passive capture: no camera, clock, save, settings, or mod lifecycle changes.
// node docs/research/diagnostics/capture-live-frame-stalls.mjs .analysis/live-check 45
// Add --cpu for ONE continuous CPU profile. Attaching it can itself stall a large
// renderer; it starts before the frame probe, and its initialization is reported.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

const [prefix, secondsText = '45'] = process.argv.slice(2).filter(arg => !arg.startsWith('--'));
const seconds = Number(secondsText);
const withCpu = process.argv.includes('--cpu');
if (!prefix || !Number.isFinite(seconds) || seconds < 1 || seconds > 600) {
  throw Error('Usage: capture-live-frame-stalls.mjs <output-prefix> [seconds=45, max=600] [--cpu]');
}
const appData = process.env.APPDATA;
if (!appData) throw Error('APPDATA is required to locate the running game debugger');
const [port, browserPath] = (await readFile(join(appData, 'metro-maker4', 'DevToolsActivePort'), 'utf8'))
  .trim().split(/\r?\n/);
const version = await fetch(`http://127.0.0.1:${port}/json/version`).then(response => response.json());
if (!version.webSocketDebuggerUrl?.endsWith(browserPath)) throw Error('Stale debugger endpoint');
const targets = await fetch(`http://127.0.0.1:${port}/json/list`).then(response => response.json());
const target = targets.find(tab => tab.type === 'page' && tab.url.includes('/dist/renderer/index.html'));
if (!target) throw Error('Running Subway Builder renderer not found');
const socket = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
let nextId = 0;
const pending = new Map();
const failPending = error => {
  for (const request of pending.values()) { clearTimeout(request.timer); request.reject(error); }
  pending.clear();
};
socket.onclose = () => failPending(Error('Game debugger disconnected'));
socket.onerror = () => failPending(Error('Game debugger connection failed'));
socket.onmessage = event => {
  const message = JSON.parse(event.data);
  const request = pending.get(message.id);
  if (!request) return;
  pending.delete(message.id);
  clearTimeout(request.timer);
  if (message.error) request.reject(Error(message.error.message));
  else request.resolve(message.result);
};
const call = (method, params = {}) => new Promise((resolve, reject) => {
  if (socket.readyState !== WebSocket.OPEN) { reject(Error('Debugger socket is closed')); return; }
  const id = ++nextId;
  const timer = setTimeout(() => { pending.delete(id); reject(Error(`Timed out: ${method}`)); }, 60_000);
  pending.set(id, { resolve, reject, timer });
  socket.send(JSON.stringify({ id, method, params }));
});
const evaluate = async expression => {
  const response = await call('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (response.exceptionDetails) throw Error(response.exceptionDetails.exception?.description ?? response.exceptionDetails.text);
  return response.result.value;
};

function installProbe(key, watchdogMs) {
  if (globalThis[key]) throw Error('Capture key is already in use');
  const frames = [], tasks = [], animations = [], movement = [], states = [], observers = [];
  const dropped = { frames: 0, tasks: 0, animations: 0, movement: 0, states: 0 };
  const record = (name, items, value, limit) => {
    if (items.length < limit) items.push(value);
    else dropped[name]++;
  };
  const map = globalThis.SubwayBuilderAPI?.utils?.getMap?.();
  const snapshot = () => {
    const state = globalThis.__subwayBuilder_storeCallbacks__?.getState?.();
    const container = map?.getContainer?.();
    return {
      at: performance.now(), wall: Date.now(), focus: document.hasFocus(), visibility: document.visibilityState,
      city: state?.cityCode,
      time: state?.timeConfig ? { ...state.timeConfig } : null,
      zoom: map?.getZoom?.(), moving: map?.isMoving?.(),
      stationMarkers: container?.dataset?.openWorldStationMarkers ?? null,
    };
  };
  let last = null, frameId;
  const frame = timestamp => {
    if (last !== null) record('frames', frames, { start: last, end: timestamp, ms: timestamp - last }, 100_000);
    last = timestamp;
    frameId = requestAnimationFrame(frame);
  };
  let stopped = false, timer, watchdog;
  const move = event => record('movement', movement, { at: performance.now(), type: event.type, zoom: map?.getZoom?.() }, 10_000);
  const stop = () => {
    if (stopped) return null;
    stopped = true;
    cancelAnimationFrame(frameId);
    clearInterval(timer);
    clearTimeout(watchdog);
    for (const observer of observers) observer.disconnect();
    for (const event of ['movestart', 'moveend', 'zoomstart', 'zoomend']) map?.off?.(event, move);
    delete globalThis[key];
    return { before, after: snapshot(), frames, tasks, animations, movement, states, dropped };
  };
  const before = snapshot();
  globalThis[key] = { stop };
  try {
    for (const type of ['longtask', 'long-animation-frame']) {
      if (!globalThis.PerformanceObserver?.supportedEntryTypes?.includes(type)) continue;
      const observer = new PerformanceObserver(list => {
        for (const entry of list.getEntries()) {
          if (type === 'longtask') record('tasks', tasks, { start: entry.startTime, ms: entry.duration }, 10_000);
          else record('animations', animations, {
            start: entry.startTime, ms: entry.duration, blockingMs: entry.blockingDuration,
            scripts: Array.from(entry.scripts ?? [], script => ({
              start: script.startTime, ms: script.duration, forcedLayoutMs: script.forcedStyleAndLayoutDuration,
              functionName: script.sourceFunctionName, url: script.sourceURL, invoker: script.invoker,
            })),
          }, 10_000);
        }
      });
      observer.observe({ type, buffered: false });
      observers.push(observer);
    }
    for (const event of ['movestart', 'moveend', 'zoomstart', 'zoomend']) map?.on?.(event, move);
    frameId = requestAnimationFrame(frame);
    timer = setInterval(() => record('states', states, snapshot(), 2_000), 500);
    watchdog = setTimeout(stop, watchdogMs);
    return before;
  } catch (error) { stop(); throw error; }
}

const key = `__openWorldLiveFrameCapture_${Date.now()}`;
let profiling = false, installed = false, cpuProfile, result;
let finish;
const signal = () => finish?.();
process.once('SIGINT', signal);
process.once('SIGTERM', signal);
await mkdir(dirname(prefix), { recursive: true });
try {
  let profilerAttachMs = 0;
  if (withCpu) {
    await call('Profiler.enable');
    await call('Profiler.setSamplingInterval', { interval: 2000 });
    const started = performance.now();
    await call('Profiler.start');
    profilerAttachMs = performance.now() - started;
    profiling = true;
  }
  const before = await evaluate(`(${installProbe.toString()})(${JSON.stringify(key)}, ${(seconds + 75) * 1000})`);
  installed = true;
  console.log(JSON.stringify({ phase: 'recording', seconds, withCpu, profilerAttachMs, before }));
  let timeout;
  try { await new Promise(resolve => { finish = resolve; timeout = setTimeout(resolve, seconds * 1000); }); }
  finally { clearTimeout(timeout); finish = null; }
  result = await evaluate(`globalThis[${JSON.stringify(key)}].stop()`);
  installed = false;
  if (profiling) {
    cpuProfile = (await call('Profiler.stop')).profile;
    profiling = false;
    await writeFile(`${prefix}-cpu.json`, JSON.stringify(cpuProfile));
  }
  const heap = await call('Runtime.getHeapUsage');
  let clock = null;
  if (withCpu) {
    await call('Performance.enable');
    const metrics = (await call('Performance.getMetrics')).metrics;
    clock = Object.fromEntries(metrics.filter(metric => ['Timestamp', 'NavigationStart'].includes(metric.name))
      .map(metric => [metric.name, metric.value]));
    await call('Performance.disable');
  }
  await writeFile(`${prefix}.json`, JSON.stringify({ withCpu, profilerAttachMs, clock, heap, ...result }));
  const gaps = result.frames.map(frame => frame.ms).sort((a, b) => a - b);
  console.log(JSON.stringify({ phase: 'complete', prefix, frames: gaps.length,
    p95: gaps[Math.floor(gaps.length * 0.95)], max: gaps.at(-1),
    over100: gaps.filter(ms => ms > 100).length, over250: gaps.filter(ms => ms > 250).length,
    longestTaskMs: Math.max(0, ...result.tasks.map(task => task.ms)), dropped: result.dropped,
  }));
} finally {
  if (installed) await evaluate(`globalThis[${JSON.stringify(key)}]?.stop?.()`).catch(() => {});
  if (profiling) {
    const response = await call('Profiler.stop').catch(() => null);
    if (response?.profile) await writeFile(`${prefix}-cpu-interrupted.json`, JSON.stringify(response.profile));
  }
  if (withCpu) await call('Profiler.disable').catch(() => {});
  process.removeListener('SIGINT', signal);
  process.removeListener('SIGTERM', signal);
  socket.close();
}
