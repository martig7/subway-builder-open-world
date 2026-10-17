export const PROCESSING_STALL_VERSION = 'manager-processing-progress-watchdog-v1';

/** A job may run indefinitely while its phase advances. Same-position reports
 * never extend its lease. Cancellation retains the previous published forecast. */
export function createProcessingStallWatchdog({ stallMs = 180_000,
  setTimer = setTimeout, clearTimer = clearTimeout } = {}) {
  const abort = new AbortController(), positions = new Map();
  let timer = null, disposed = false;
  const arm = phase => {
    if (timer != null) clearTimer(timer);
    timer = setTimer(() => {
      timer = null;
      const error = new Error(`Manager demand phase ${phase} stalled for ${stallMs} ms.`);
      error.name = 'ManagerDemandStallError';abort.abort(error);
    }, stallMs);
  };
  arm('begin');
  return { signal: abort.signal,
    advance(phase, position) {
      if (disposed || abort.signal.aborted) return;
      if (Number.isFinite(position)) {
        if (positions.has(phase) && position <= positions.get(phase)) return;
        positions.set(phase, position);
      }
      arm(phase);
    },
    dispose() { disposed = true;if (timer != null) clearTimer(timer);timer = null; },
  };
}
