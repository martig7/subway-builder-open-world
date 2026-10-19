import { derivedDemandContextKey } from './derived-demand-cache.js';
import { cachedSimulationPosting } from './cached-simulation-posting.js';
import { validRouteLoadStatistics } from './route-load-statistics.js';

export const COMPACT_DEMAND_FORECAST_VERSION = 'compact-demand-forecast-v1';

/** Hourly rates and route summaries only: no point IDs, assignments, money or cursors. */
export function compactRevenueProfile(profile) {
  if (!Array.isArray(profile?.hourly) || profile.hourly.length !== 24) throw Error('Incomplete hourly forecast');
  const hourly = profile.hourly.map((row, hour) => {
    const groups = new Map();
    for (const commute of row.completedCommutes ?? []) {
      const routes = [...new Set((commute.stationRoutes ?? []).map(route => String(route.routeId)))].sort();
      const key = JSON.stringify([commute.origin ?? 'home', routes]);
      let group = groups.get(key);
      if (!group) groups.set(key, group = { popId: `forecast:${hour}:${groups.size}`, origin: commute.origin ?? 'home',
        size: 0, stationRoutes: routes.map(routeId => ({ routeId, stationIds: [] })),
        journeyStart: hour * 3600, journeyEnd: (hour + 1) * 3600 });
      group.size += commute.size;
    }
    return { revenue: Number(row.revenue) || 0, revenueByRoute: { ...row.revenueByRoute }, completedCommutes: [...groups.values()] };
  });
  return { hourly, dailyRevenue: hourly.reduce((sum, row) => sum + row.revenue, 0),
    ...(validRouteLoadStatistics(profile.routeLoads) ? { routeLoads: structuredClone(profile.routeLoads) } : {}) };
}

function validate(value) {
  if (value?.version !== COMPACT_DEMAND_FORECAST_VERSION || !value.tiles || !value.cross) return false;
  return [...Object.values(value.tiles), value.cross].every(profile => Array.isArray(profile.hourly) && profile.hourly.length === 24
    && profile.hourly.every(row => Number.isFinite(row.revenue) && row.revenue >= 0
      && Object.values(row.revenueByRoute ?? {}).every(amount => Number.isFinite(amount) && amount >= 0)
      && Array.isArray(row.completedCommutes) && row.completedCommutes.every(c => Number.isSafeInteger(c.size) && c.size >= 0)));
}

export function createCompactDemandForecast({ cache, context, worldId = () => context().worldId, getState, post, onReplace = () => {} }) {
  let forecast = null, cursor = null, session = null, identity = null, key = null, operation = 0, background = null, routeLoads = null;
  const stats = { hits: 0, misses: 0, writes: 0, replacements: 0, postedRevenue: 0, postedRidership: 0, error: null };
  const current = () => session === getState().gameSessionId && identity === worldId()
    && (!forecast || Object.hasOwn(forecast.tiles, getState().cityCode));
  const profileForTile = tileId => current() ? forecast?.tiles[tileId] ?? null : null;
  const flush = () => {
    if (!forecast || !current()) return null;
    const state = getState(), to = state.timeConfig.elapsedSeconds;
    if (cursor == null || to <= cursor) return null;
    if (!background || background.tileId !== state.cityCode) {
      const profiles = [forecast.cross, ...Object.entries(forecast.tiles).filter(([id]) => id !== state.cityCode).map(([, profile]) => profile)];
      const hourly = Array.from({ length: 24 }, (_, hour) => {
        const row = { revenue: 0, revenueByRoute: {}, completedCommutes: [] };
        for (const profile of profiles) {
          const source = profile.hourly[hour]; row.revenue += source.revenue;
          for (const [route, amount] of Object.entries(source.revenueByRoute ?? {})) row.revenueByRoute[route] = (row.revenueByRoute[route] ?? 0) + amount;
          for (const commute of source.completedCommutes) row.completedCommutes.push(commute);
        }
        return row;
      });
      background = { tileId: state.cityCode, profile: { hourly } };
    }
    const posting = cachedSimulationPosting({ profile: background.profile, expenses: {}, from: cursor, to, sessionId: `forecast:${session}` });
    posting.retainCommutesSince = to - 86400;
    const result = post(posting);
    if (result.applied !== false) {
      const people = posting.completedCommutes.reduce((sum, commute) => sum + commute.size, 0);
      getState().totalLifetimeRidership = (getState().totalLifetimeRidership ?? 0) + people;
      stats.postedRevenue += posting.revenue; stats.postedRidership += people;
    }
    cursor = to;
    return result;
  };
  return {
    async restore() {
      const token = ++operation;
      const expected = context(), nativeSession = getState().gameSessionId;
      forecast = null; cursor = null; session = null; identity = null; background = null; routeLoads = null;
      const candidateKey = await derivedDemandContextKey({ version: COMPACT_DEMAND_FORECAST_VERSION, ...expected });
      let value;
      try { value = candidateKey ? await cache?.read(candidateKey) : null; }
      catch (error) { stats.error = String(error.message); }
      if (token !== operation || nativeSession !== getState().gameSessionId || expected.worldId !== worldId()) return false;
      key = candidateKey;
      session = nativeSession; identity = expected.worldId; cursor = getState().timeConfig.elapsedSeconds;
      if (!validate(value)) { stats.misses++; return false; }
      forecast = value; routeLoads = validRouteLoadStatistics(value.routeLoads) ? value.routeLoads : null;
      stats.hits++; onReplace(); return true;
    },
    async replace({ tiles, cross, routeLoads: combinedLoads }, { isCurrent = () => true } = {}) {
      const token = ++operation;
      const expected = context(), nativeSession = getState().gameSessionId;
      const next = { version: COMPACT_DEMAND_FORECAST_VERSION,
        tiles: Object.fromEntries(Object.entries(tiles).map(([id, profile]) => [id, compactRevenueProfile(profile)])),
        cross: compactRevenueProfile(cross),
        ...(validRouteLoadStatistics(combinedLoads) ? { routeLoads: structuredClone(combinedLoads) } : {}) };
      if (!validate(next)) throw Error('Invalid compact demand forecast');
      const nextKey = await derivedDemandContextKey({ version: COMPACT_DEMAND_FORECAST_VERSION, ...expected });
      if (token !== operation || !isCurrent() || nativeSession !== getState().gameSessionId || expected.worldId !== worldId()) return false;
      flush();
      const initialCursor = !forecast && current() ? cursor : null;
      forecast = next; routeLoads = next.routeLoads ?? null;
      background = null; session = nativeSession; identity = expected.worldId; key = nextKey;
      cursor = initialCursor ?? getState().timeConfig.elapsedSeconds;
      // A genuine first run has no rates yet. Only this owner's unpaid
      // background interval is caught up; active native income is excluded.
      flush(); stats.replacements++; onReplace();
      try { if (nextKey && await cache?.write(nextKey, next)) stats.writes++; }
      catch (error) { stats.error = String(error.message); }
      return true;
    },
    flush, profileForTile,
    routeLoadStatistics: () => current() ? routeLoads : null,
    reset() { operation++; forecast = null; cursor = null; session = null; identity = null; key = null; background = null; routeLoads = null; },
    snapshot: () => ({ version: COMPACT_DEMAND_FORECAST_VERSION, ready: Boolean(forecast && current()), owned: Boolean(current() && cursor != null), key,
      tileCount: Object.keys(forecast?.tiles ?? {}).length, ...stats }),
  };
}
