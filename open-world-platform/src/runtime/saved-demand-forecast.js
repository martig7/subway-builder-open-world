import { nativeRevenueProfileSteps } from './native-finance-model.js';
import { compactRevenueProfile } from './compact-demand-forecast.js';
import { runFrameBudgeted } from './frame-budget.js';
export const SAVED_DEMAND_FORECAST_VERSION = 'native-save-demand-forecast-v1';
export const SAVED_DEMAND_FORECAST_FIELD = 'openWorldActiveDemandForecast';

function valid(profile) {
  return Array.isArray(profile?.hourly) && profile.hourly.length === 24 && profile.hourly.every(h => h && Number.isFinite(h.revenue) && h.revenue >= 0
    && h.revenueByRoute && Object.values(h.revenueByRoute).every(v => Number.isFinite(v) && v >= 0)
    && Array.isArray(h.completedCommutes) && h.completedCommutes.every(c => c && Number.isSafeInteger(c.size) && c.size >= 0));
}

/** The checkpoint travels with its exact Native Save. It carries rates only,
 * never a balance, a paid-through cursor, or a separate financial timeline. */
export function checkpointSavedDemandForecast(state, worldId, profile) {
  if (!valid(profile)) return false;
  const next = { ...state.financialHistory, [SAVED_DEMAND_FORECAST_FIELD]: {
    version: SAVED_DEMAND_FORECAST_VERSION, worldId, nativeSessionId: state.gameSessionId,
    tileId: state.cityCode, profile: compactRevenueProfile(profile),
  } };
  if (typeof state.setFinancialHistory === 'function') state.setFinancialHistory(next);
  else state.financialHistory = next;
  return true;
}

export async function bootstrapSavedDemandForecast(state, worldId, { isCurrent = () => true } = {}) {
  const saved = state.financialHistory?.[SAVED_DEMAND_FORECAST_FIELD];
  if (saved?.version === SAVED_DEMAND_FORECAST_VERSION && saved.worldId === worldId
    && saved.nativeSessionId === state.gameSessionId && saved.tileId === state.cityCode && valid(saved.profile)) {
    return { profile: compactRevenueProfile(saved.profile), source: 'native-save-forecast' };
  }
  const pops = state.demandData?.popsMap;
  if (!(pops instanceof Map) || !pops.size) return null;
  let known = 0, missingFares = false;
  function* inspect() {
    for (const pop of pops.values()) {
      const summaries = pop.commutes ? Object.values(pop.commutes) : pop.lastCommute ? [pop.lastCommute] : [];
      for (const commute of summaries) {
        if (!commute?.modeChoice) continue;
        known++;
        if (commute.modeChoice.transit > 0 && !Number.isFinite(commute.transitCost)
          && !commute.transitPaths?.some(p => Number.isFinite(p.fareCost))) missingFares = true;
      }
      yield;
    }
  }
  await runFrameBudgeted(inspect(), { cancelled: () => !isCurrent() });
  if (!isCurrent() || !known || missingFares) return null;
  const profile = await runFrameBudgeted(nativeRevenueProfileSteps(pops.values(), {
    fareGroups: state.fareGroups ?? [], routes: state.routes ?? [], legacyFare: Number(state.transitCost) || 0,
    includeUnattributedRidership: true,
  }), { cancelled: () => !isCurrent() });
  if (!isCurrent() || !profile) return null;
  return { profile: compactRevenueProfile(profile), source: 'native-save-demand', knownDirections: known };
}
