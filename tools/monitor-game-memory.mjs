// Run alongside check-tile-run. Emits JSON lines without collecting save data,
// forcing GC or pausing workers. Redirect output to a local, ignored file.
import { gameDebuggerUrl } from './check-tile-run.mjs';

const socket = new WebSocket(await gameDebuggerUrl());
const targets = new Map([[undefined, { name: 'main' }]]);
let id = 0, timer;
function send(method, params = {}, sessionId) {
  socket.send(JSON.stringify({ id: ++id, method, params, sessionId }));
  return id;
}
function attach(sessionId) {
  send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: false, flatten: true }, sessionId);
}
function sample() {
  const heaps = [], missing = [];
  const totals = { used: 0, allocated: 0, backing: 0 };
  for (const [session, target] of targets) {
    if (target.reading) {
      heaps.push({ name: target.name, ...target.reading });
      for (const key of Object.keys(totals)) totals[key] += target.reading[key];
      target.reading = null;
    } else {
      missing.push(target.name);
    }
    // Keep at most one outstanding request per worker, even during a long GC.
    if (!target.pending) target.pending = send('Runtime.getHeapUsage', {}, session);
  }
  if (heaps.length || timer) {
    console.log(JSON.stringify({ time: new Date().toISOString(), bytes: totals, missing, heaps }));
  }
}
socket.onopen = () => {
  attach();
  sample();
  timer = setInterval(sample, 500);
};
socket.onmessage = ({ data }) => {
  const { method, params, result, sessionId, id, error } = JSON.parse(data);
  if (method === 'Target.attachedToTarget') {
    const { sessionId: child, targetInfo } = params;
    if (targetInfo.type !== 'worker') return;
    const file = targetInfo.url.split('/').pop().split(/[?#]/)[0];
    targets.set(child, { name: /^[\w.-]+\.js$/.test(file) ? file : 'worker' });
    attach(child);
  } else if (method === 'Target.detachedFromTarget') {
    targets.delete(params.sessionId);
  } else if (id) {
    // A worker can exit before its last request arrives. Chrome may then send
    // the error on the parent connection, without the child's sessionId.
    if (error?.message === 'Session with given id not found.') {
      for (const [session, worker] of targets) {
        if (session && worker.pending === id) targets.delete(session);
      }
      console.error(new Date().toISOString(), 'Worker session ended during sampling');
      return;
    }
    const target = targets.get(sessionId);
    if (!target) return;
    if (error) throw Error(error.message);
    if (target.pending !== id) return;
    target.pending = null;
    target.reading = { used: result.usedSize, allocated: result.totalSize, backing: result.backingStorageSize };
  }
};
socket.onclose = () => {
  clearInterval(timer);
  console.error('Game debugger disconnected. Check the game log for a crash or restart.');
  process.exitCode = 1;
};
