// Shared with the mod-owned bridge worker; keep this factory self-contained.
export function createOpenWorldArrowTransport({ budgetBytes = 64 * 1024 * 1024, yieldTask, now = () => performance.now() } = {}) {
  const version = 'native-arrow-deltas-v1';
  const senders = new WeakMap();
  let received = null, decodeQueue = Promise.resolve();
  const diagnostic = { version, requests: 0, changedRecords: 0, reusedRecords: 0, retainedBytes: 0,
    responses: 0, decodeYields: 0, requestYields: 0, maxRequestSliceMs: 0 };
  let taskChannel = null;
  const taskResolvers = [];
  const yieldToGame = async () => {
    if (yieldTask) await yieldTask();
    else if (globalThis.scheduler?.yield) await globalThis.scheduler.yield();
    else if (typeof MessageChannel === 'function') await new Promise(resolve => {
      if (!taskChannel) {
        taskChannel = new MessageChannel();
        taskChannel.port1.onmessage = () => {
          const next = taskResolvers.shift();
          if (!taskResolvers.length) {
            taskChannel.port1.close(); taskChannel.port2.close(); taskChannel = null;
          }
          next();
        };
      }
      taskResolvers.push(resolve);
      taskChannel.port2.postMessage(null);
    });
    else await new Promise(resolve => setTimeout(resolve, 0));
  };
  const own = (object, key) => Object.prototype.hasOwnProperty.call(object, key);
  const rowsTag = '__openWorldNumericRowsV1';
  // Cache exact compact values, not hashes or native object identities. Native
  // callers may mutate arrays in place; equal coordinates must stay bit exact.
  function pack(value, previous, accounting, transfers = null, shape = null) {
    if (value === null || typeof value !== 'object') {
      accounting.bytes += typeof value === 'string' ? value.length * 2 + 16 : 16;
      return value;
    }
    if (value instanceof Map) { accounting.bytes += value.size * 64; return new Map(value); }
    if (Array.isArray(value)) {
      if (previous?.[rowsTag] === true && previous.lengths.length === value.length) {
        let offset = 0, same = true;
        for (let i = 0; i < value.length && same; i++) {
          const row = value[i];
          if (!Array.isArray(row) || row.length !== previous.lengths[i]) { same = false; break; }
          for (let j = 0; j < row.length; j++) if (!Object.is(row[j], previous.values[offset++])) { same = false; break; }
        }
        if (same && offset === previous.values.length) {
          accounting.bytes += offset * 8 + value.length * 4 + 64;
          return previous;
        }
      }
      if (value.length && value.every(row => Array.isArray(row) && row.every(n => typeof n === 'number'))) {
        const count = value.reduce((sum, row) => sum + row.length, 0);
        accounting.bytes += count * 8 + value.length * 4 + 64;
        let same = previous?.[rowsTag] === true && previous.lengths.length === value.length && previous.values.length === count;
        let offset = 0;
        if (same) for (let i = 0; i < value.length && same; i++) {
          if (previous.lengths[i] !== value[i].length) { same = false; break; }
          for (const number of value[i]) if (!Object.is(previous.values[offset++], number)) { same = false; break; }
        }
        if (same) return previous;
        const lengths = Uint32Array.from(value, row => row.length), values = new Float64Array(count);
        offset = 0;
        for (const row of value) { values.set(row, offset); offset += row.length; }
        transfers?.push(lengths.buffer, values.buffer);
        return { [rowsTag]: true, lengths, values };
      }
      accounting.bytes += value.length * 16 + 32;
      let result = Array.isArray(previous) && previous.length === value.length ? null : new Array(value.length);
      for (let index = 0; index < value.length; index++) {
        const item = pack(value[index], previous?.[index], accounting, transfers, shape);
        if (!result && !Object.is(item, previous[index])) result = previous.slice();
        if (result) result[index] = item;
      }
      return result ?? previous;
    }
    const keys = Object.keys(shape ?? value);
    accounting.bytes += 64 + keys.reduce((sum, key) => sum + key.length * 2 + 16, 0);
    let result = previous && !Array.isArray(previous) && Object.keys(previous).length === keys.length
      && keys.every(key => own(previous, key)) ? null : {};
    for (const key of keys) {
      const item = pack(value[key], previous?.[key], accounting, transfers, shape?.[key]);
      if (!result && !Object.is(item, previous[key])) result = { ...previous };
      if (result) Object.defineProperty(result, key, { value: item, enumerable: true, configurable: true, writable: true });
    }
    return result ?? previous;
  }
  function unpack(value) {
    if (!value || typeof value !== 'object' || value instanceof Map) return value;
    if (value[rowsTag] === true) {
      let offset = 0;
      return Array.from(value.lengths, length => {
        const row = Array.from(value.values.subarray(offset, offset + length)); offset += length; return row;
      });
    }
    if (Array.isArray(value)) return value.map(unpack);
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, unpack(item)]));
  }
  const project = payload => {
    const { features: trackFeatures, ...trackMeta } = payload.tracksGeojson;
    const { features: routeFeatures = null, ...routeMeta } = payload.routesGeojson ?? {};
    return {
      tracks: payload.tracks.slice(), trackGroups: payload.trackGroups.slice(), routes: payload.routes.slice(),
      trackFeatures: trackFeatures.slice(), trackMeta, routeFeatures: routeFeatures?.slice() ?? null,
      routeMeta: payload.routesGeojson == null ? null : routeMeta,
    };
  };
  const shapes = {
    tracks: { id: null, type: null, coords: null },
    trackGroups: { type: null, trackIds: null, trackLanesType: null },
    routes: { id: null, stCombos: { path: { trackId: null, reversed: null } } },
  };
  // Arrays are updated by position, preserving duplicates and exact native
  // iteration order. Only changed records cross the boundary on later edits.
  function* prepareRequest(message, worker) {
    const started = now();
    const old = senders.get(worker), state = { revision: (old?.revision ?? 0) + 1, fields: {} };
    const accounting = { bytes: 0 }, fields = {}, payload = project(message.payload);
    let changed = 0, reused = 0;
    let sliceStart = now();
    for (const [key, value] of Object.entries(payload)) {
      const records = Array.isArray(value) ? value : [value], previous = old?.fields[key] ?? [];
      const changes = [], packed = new Array(records.length);
      for (let index = 0; index < records.length; index++) {
        const record = records[index];
        const result = pack(record, previous[index], accounting, null, shapes[key]);
        if (!old || !Object.is(result, previous[index])) { changes.push([index, result]); changed++; } else reused++;
        packed[index] = result;
        if (index % 16 === 0) {
          const sliceMs = now() - sliceStart;
          if (sliceMs >= 4) {
            diagnostic.maxRequestSliceMs = Math.max(diagnostic.maxRequestSliceMs, sliceMs);
            yield;
            sliceStart = now();
          }
        }
      }
      fields[key] = { length: packed.length, changes, array: Array.isArray(value) };
      state.fields[key] = packed;
    }
    diagnostic.requests++; diagnostic.changedRecords = changed; diagnostic.reusedRecords = reused;
    diagnostic.retainedBytes = accounting.bytes <= budgetBytes ? accounting.bytes : 0;
    diagnostic.lastRequestMs = now() - started;
    diagnostic.maxRequestSliceMs = Math.max(diagnostic.maxRequestSliceMs, now() - sliceStart);
    if (accounting.bytes <= budgetBytes) senders.set(worker, state); else senders.delete(worker);
    return { type: message.type, openWorldArrowTransport: version, revision: state.revision, reset: !old, fields };
  }
  function request(message, worker) {
    const operation = prepareRequest(message, worker);
    for (;;) { const next = operation.next(); if (next.done) return next.value; }
  }
  async function requestAsync(message, worker) {
    const operation = prepareRequest(message, worker);
    for (;;) {
      const next = operation.next(); if (next.done) return next.value;
      diagnostic.requestYields++;
      await yieldToGame();
    }
  }
  function restoreRequest(message) {
    if (message.openWorldArrowTransport !== version) return message;
    if (message.reset) received = { revision: 0, fields: {} };
    if (!received || message.revision !== received.revision + 1) throw Error('Arrow input revision mismatch');
    const payload = {};
    for (const [key, field] of Object.entries(message.fields)) {
      const records = received.fields[key] ?? [];
      records.length = field.length;
      for (const [index, value] of field.changes) records[index] = unpack(value);
      received.fields[key] = records;
      payload[key] = field.array ? records : records[0];
    }
    received.revision = message.revision;
    return { type: message.type, payload: { tracks: payload.tracks, trackGroups: payload.trackGroups, routes: payload.routes,
      tracksGeojson: { ...payload.trackMeta, features: payload.trackFeatures },
      routesGeojson: payload.routeMeta === null ? null : { ...payload.routeMeta, features: payload.routeFeatures } } };
  }
  function response(message) {
    const transfers = [], payload = pack(message.payload, null, { bytes: 0 }, transfers);
    return { message: { type: message.type, openWorldArrowTransport: version, payload }, transfers };
  }
  async function decodeResponse(message) {
    if (message.openWorldArrowTransport !== version) return message.payload;
    const started = now();
    diagnostic.responses++;
    let visited = 0, deadline = now() + 4;
    const pause = async () => {
      if (++visited % 256 || now() < deadline) return;
      diagnostic.decodeYields++;
      await yieldToGame();
      deadline = now() + 4;
    };
    async function decode(value) {
      await pause();
      if (!value || typeof value !== 'object' || value instanceof Map) return value;
      if (value[rowsTag] === true) {
        const result = new Array(value.lengths.length); let offset = 0;
        for (let i = 0; i < result.length; i++) {
          const length = value.lengths[i], row = new Array(length);
          for (let j = 0; j < length; j++) row[j] = value.values[offset++];
          result[i] = row;
          await pause();
        }
        return result;
      }
      if (Array.isArray(value)) { const result = []; for (const item of value) result.push(await decode(item)); return result; }
      const result = {};
      for (const [key, item] of Object.entries(value)) result[key] = await decode(item);
      return result;
    }
    const result = await decode(message.payload);
    diagnostic.lastDecodeMs = now() - started;
    return result;
  }
  // Native pending work can start while the previous result decodes. Preserve
  // publication order even when an earlier response needs more slices.
  const receive = message => {
    const result = decodeQueue.then(() => decodeResponse(message));
    decodeQueue = result.catch(() => {});
    return result;
  };
  return { request, requestAsync, restoreRequest, response, receive, diagnostic,
    reset(worker) { senders.delete(worker); } };
}
