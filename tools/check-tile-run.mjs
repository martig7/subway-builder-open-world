// Read-only audit of one route in a fresh renderer, before the next manual load.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

export function auditTileRun(route, { city, session, handoff, navigation, events }) {
  if (route.length < 2 || route.some((id, i) => !id || id === route[i - 1])) {
    throw Error('Supply a source and at least one distinct destination');
  }
  if (!session || !events?.length) throw Error('No live session or transfer history');
  if (handoff?.status !== 'ready') throw Error(`Transfer is ${handoff?.status ?? 'missing'}`);
  const legs = [];
  const steps = ['native-handoff-verification', 'restore', 'native-verified',
    'lifecycle-transition-restored', 'tile-map-ready', 'tile-simulation-ready'];
  let started = false;
  let current;
  for (const event of events) {
    const { segment, loadTraceId, transitionId } = event;
    if (segment === 'startup-simulation-ready') {
      if (started || current || legs.length) throw Error('Unexpected runtime restart');
      started = true;
    }
    if (segment.endsWith('-failed') || segment === 'lifecycle-reload-start') {
      throw Error(`Unexpected ${segment} during route test`);
    }
    if (segment === 'lifecycle-transition-start') {
      if (!started) throw Error('Missing startup readiness or truncated history');
      if (current) throw Error('Previous switch never completed');
      if (!loadTraceId || !transitionId || event.loadedCityCode !== route[legs.length + 1]) throw Error('Unexpected destination');
      current = { trace: loadTraceId, id: transitionId, destination: event.loadedCityCode, step: 0 };
      continue;
    }
    // Startup also verifies the initial native save.
    if (!current && !legs.length && ['native-verified', 'native-restore-complete'].includes(segment)) continue;
    const restore = segment === 'native-restore-reused' || segment === 'native-restore-complete';
    if (!restore && !steps.includes(segment)) continue;
    if (!current || steps[current.step] !== (restore ? 'restore' : segment)) throw Error(`Missing or out-of-order evidence at ${segment}`);
    if (restore && (segment === 'native-restore-reused') !== (current.path === 'reuse')) throw Error('Unexpected restore path');
    if (segment !== 'tile-simulation-ready' && loadTraceId !== current.trace) throw Error('Mixed load traces');
    if (segment === 'native-handoff-verification') {
      if (!event.version || typeof event.reused !== 'boolean'
          || ((event.reused || transitionId) && transitionId !== current.id)) throw Error('Invalid verification identity');
      current.version = event.version;
      current.path = event.reused ? 'reuse' : 'restore';
      current.reason = event.reason;
    }
    if (segment === 'tile-map-ready' && transitionId !== current.id) throw Error('Wrong map transfer');
    current.step++;
    if (segment === 'tile-simulation-ready') {
      if (transitionId !== current.id || event.nativeSessionId !== session || event.status !== 'ready'
          || event.fromTileId !== route[legs.length] || event.toTileId !== current.destination) {
        throw Error('Wrong simulation transfer or session');
      }
      legs.push(current);
      current = null;
    }
  }
  if (current || legs.length !== route.length - 1) throw Error('Incomplete route history');
  if (city !== route.at(-1) || navigation?.status !== 'completed' || navigation.tileId !== city
      || handoff.transitionId !== legs.at(-1).id) throw Error('Live destination does not match the route');
  return legs.map(({ destination, version, path, reason }) => ({ destination, version, path, reason }));
}

// Keep the network, native save, and full diagnostics inside the game.
function sample() {
  const s = globalThis.__subwayBuilder_storeCallbacks__?.getState();
  const d = s?.cityCode?.startsWith('JP_') ? globalThis.__japanDiagnostics__ : globalThis.__necCorridorDiagnostics__;
  return {
    city: s?.cityCode, session: s?.gameSessionId, handoff: d?.tileSimulationHandoff, navigation: d?.latestGridNavigation,
    events: d?.authoritativeLoads?.map(({ segment, loadTraceId, transitionId, pending, nativeSessionId, loadedCityCode,
      fromTileId, toTileId, status, version, reused, reason }) => ({ segment, loadTraceId, transitionId: transitionId ?? pending?.transitionId,
      nativeSessionId, loadedCityCode, fromTileId, toTileId, status, version, reused, reason })),
  };
}

async function readGame() {
  const url = await gameDebuggerUrl();
  return readDiagnostics(url);
}

export async function gameDebuggerUrl() {
  const port = (await readFile(join(process.env.APPDATA, 'metro-maker4', 'DevToolsActivePort'), 'utf8')).split(/\r?\n/)[0];
  if (!/^\d+$/.test(port)) throw Error('Invalid local debugging port');
  const pages = await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(5000) }).then(r => r.json());
  const game = pages.filter(p => p.type === 'page' && p.url.includes('/Subway%20Builder/resources/app.asar/dist/renderer/index.html'));
  if (game.length !== 1) throw Error('Expected exactly one Subway Builder renderer');
  const url = new URL(game[0].webSocketDebuggerUrl);
  if (url.origin !== `ws://127.0.0.1:${port}`) throw Error('Unexpected debugger endpoint');
  return url;
}

function readDiagnostics(url) {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(url);
    const timer = setTimeout(() => { reject(Error('Renderer unresponsive')); socket.close(); }, 15000);
    socket.onopen = () => socket.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate',
      params: { expression: `(${sample})()`, returnByValue: true } }));
    socket.onmessage = ({ data }) => {
      const message = JSON.parse(data);
      if (message.id !== 1) return;
      const value = message.result?.result?.value;
      if (value) resolve(value);
      else reject(Error('No game diagnostics returned'));
      socket.close();
    };
    socket.onerror = () => reject(Error('Debugger connection failed'));
    socket.onclose = () => { clearTimeout(timer); reject(Error('Renderer disconnected')); };
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  console.log(JSON.stringify(auditTileRun(process.argv.slice(2), await readGame())));
}
