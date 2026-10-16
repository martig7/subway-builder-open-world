export const MANAGER_JOURNEY_RESULTS_VERSION = 'manager-journey-results-v1';

/** Native demand cards synchronously read Map.get(). Keep iteration compact;
 * hydrate only inspected rows and republish after the bounded async read. */
export function createManagerJourneyView({ popsMap, journeys, isCurrent, notify, limit = 64, pendingLimit = 16 }) {
  const details = new Map(), pending = new Set(), views = new WeakMap();
  let disposed = false, requests = 0, error = null;
  function paths(id, direction) {
      if (disposed || !isCurrent()) return [];
      if (details.has(String(id))) {
        const value = details.get(String(id)); details.delete(String(id)); details.set(String(id), value);
        return value.commutes[direction].transitPaths;
      }
      if (!pending.has(String(id)) && pending.size < pendingLimit && !error) {
        pending.add(String(id)); requests++;
        Promise.resolve().then(() => journeys.read({ ids: [String(id)] })).then(rows => {
          if (disposed || !isCurrent()) return;
          const value = rows.find(row => String(row.id) === String(id));
          if (!value) throw Error('Manager journey population is missing');
          details.set(String(id), value);
          while (details.size > limit) details.delete(details.keys().next().value);
          notify();
        }).catch(failure => { error = String(failure.message); }).finally(() => pending.delete(String(id)));
      }
      return [];
  }
  class JourneyMap extends Map {
    get(id) {
      const base = super.get(id);
      if (!base || disposed || !isCurrent()) return base;
      let view = views.get(base);
      if (!view) {
        // Mode/count readers never request geometry. Stable row identity also
        // prevents native React effects from refetching road paths each render.
        const commute = (value, direction) => ({ ...value, get transitPaths() { return paths(id, direction); } });
        view = { ...base, commutes: Object.fromEntries(Object.entries(base.commutes)
          .map(([direction, value]) => [direction, commute(value, direction)])),
          lastCommute: commute(base.lastCommute, 'homeToWork') };
        views.set(base, view);
      }
      return view;
    }
  }
  const map = new JourneyMap(popsMap);
  return { map, snapshot: () => ({ version: MANAGER_JOURNEY_RESULTS_VERSION, id: journeys.id,
    cached: details.size, pending: pending.size, requests, error }),
    dispose() { disposed = true; details.clear(); } };
}
