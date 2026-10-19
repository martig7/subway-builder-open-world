import { routeLoadStatisticsView } from '../route-load-statistics.js';

export const ULTRA_ROUTE_PANEL_VERSION = 'ultra-route-panel-v5-period-average-peaks';
const OWNER = Symbol.for('open-world.ultra-route-panel');
const VIEWS = new Map([['RouteLoadView', 'load'], ['RouteUtilizationView', 'utilization'], ['RouteReliabilityView', 'reliability']]);
const periodClock = hour => `${String(hour).padStart(2, '0')}:00`;

export function routeStatisticDirections(route, stations) {
  const byNode = new Map(stations.flatMap(s => s.stNodeIds.map(n => [n, s])));
  const sections = route.stCombos ?? [];
  const turns = sections.flatMap((s, i) => byNode.get(s.startStNodeId)?.id
    === byNode.get(sections[(i + 1) % sections.length]?.endStNodeId)?.id ? [i] : []);
  if (turns.length !== 2) return [];
  return turns.map((end, i) => {
    const indices = [], start = (turns[1 - i] + 1) % sections.length;
    for (let j = start; indices.length < sections.length; j = (j + 1) % sections.length) {
      indices.push(j); if (j === end) break;
    }
    const station = byNode.get(sections[end].endStNodeId);
    return { id: station?.id, name: station?.name, indices };
  }).filter(d => d.id);
}

function RouteStatistics({ React, bindings, simulation, getStatistics, original, view, ...props }) {
  const h = React.createElement;
  const [state, setState] = React.useState(() => simulation.snapshot());
  React.useEffect(() => simulation.subscribe(setState), [simulation]);
  return state.enabled && !state.suspended ? h(UltraRouteStatistics, { React, bindings, getStatistics, view, ...props }) : h(original, props);
}

export function UltraRouteStatistics({ React, bindings, getStatistics, view, route: supplied, routeId }) {
  const h = React.createElement, routes = bindings.useRoutes(), stations = bindings.useStations();
  const { navState, groupId } = bindings.usePanelNavState(), ui = bindings.useUi();
  const route = supplied ?? routes.find(r => r.id === routeId);
  if (!route) return null;
  if (view === 'reliability') return h('div', { 'data-mod-id': 'ultra-route-reliability', className: 'text-sm py-3' },
    h('div', { className: 'font-semibold' }, 'Train punctuality'), h('p', { className: 'text-muted-foreground mt-2' }, 'Unavailable in Ultra'));
  const periods = bindings.getTimeOfDayRanges(key => key), period = periods.find(p => p.key === navState?.utilizationPeriod);
  const peak = navState?.utilizationPeriod === 'peak';
  const statistics = getStatistics(), result = routeLoadStatisticsView(statistics, route, peak ? { peak: true, periods } : period);
  const directions = routeStatisticDirections(route, stations);
  const direction = directions.find(d => d.id === navState?.utilizationDirection);
  const byNode = new Map(stations.flatMap(s => s.stNodeIds.map(n => [n, s.name ?? '—'])));
  const update = patch => { if (navState && groupId) ui.pushNavStateInGroup(groupId, { ...navState, ...patch }, { ignoreLastItemIfSameType: true }); };
  const segments = result?.segments.filter(s => !direction || direction.indices.includes(s.comboIdx)) ?? [];
  const loadValue = s => peak ? s.averageLoad : s.passengers;
  const maximum = view === 'load' ? Math.max(0, ...segments.map(s => loadValue(s) ?? 0))
    : segments.reduce((n, s) => s.utilizationPercent == null ? n : Math.max(n ?? 0, s.utilizationPercent), null);
  const format = n => n == null ? '—' : view === 'load' ? Math.round(n).toLocaleString() : `${n.toFixed(1)}%`;
  const select = (label, value, choices, change) => h('label', { className: 'flex flex-col gap-1 text-xs' }, label,
    h('select', { className: 'border rounded bg-background px-2 py-1 text-foreground', value, onChange: e => change(e.target.value) },
      ...choices.map(([key, name]) => h('option', { key, value: key }, name))));
  return h('div', { 'data-mod-id': `ultra-route-${view}`, className: 'flex flex-col gap-3 text-xs' },
    h('p', { className: 'text-muted-foreground' }, `Ultra forecast${result?.complete === false ? ' · partial World coverage' : ''}`),
    directions.length > 0 && select('Direction', direction?.id ?? 'all', [['all', 'Both'], ...directions.map(d => [d.id, `→ ${d.name}`])], value => update({ utilizationDirection: value })),
    select('Time of day', peak ? 'peak' : period?.key ?? 'all', [['all', 'All day'], ['peak', 'Peak'], ...periods.filter(p => p.key !== 'all').map(p => [p.key, `${p.start}:00 – ${p.end}:00`])], value => update({ utilizationPeriod: value })),
    !result ? h('p', { className: 'text-muted-foreground' }, 'Preparing route statistics…') : h(React.Fragment, null,
      h('div', { className: 'flex justify-between font-semibold' }, h('span', null, view === 'load' ? peak ? 'Peak average section load' : 'Maximum section load' : peak ? 'Peak average utilization' : 'Maximum average utilization'), h('span', null, format(maximum))),
      h('p', { className: 'text-muted-foreground' }, peak ? 'Highest average across time-of-day periods · period in parentheses' : 'Forecast passengers by section departure time'),
      ...segments.map(s => {
        const value = view === 'load' ? loadValue(s) : s.utilizationPercent;
        const width = view === 'load' ? maximum > 0 ? value / maximum * 100 : 0 : value ?? 0;
        return h('div', { key: s.comboIdx, className: 'flex flex-col gap-1', 'data-ultra-section': s.comboIdx },
          h('div', { className: 'flex justify-between gap-2' },
            h('span', { className: 'min-w-0 break-words' }, `${byNode.get(s.fromNode) ?? '—'} → ${byNode.get(s.toNode) ?? '—'}`,
              peak && s.peakPeriod && h('span', { className: 'whitespace-nowrap' }, ` (${periodClock(s.peakPeriod.start)}–${periodClock(s.peakPeriod.end)})`)),
            h('span', { className: 'tabular-nums shrink-0' }, format(value))),
          h('div', { className: 'h-2 rounded bg-muted overflow-hidden' }, h('div', { className: 'h-full rounded', style: { width: `${Math.min(100, Math.max(0, width))}%`, backgroundColor: route.color ?? '#60a5fa' } })));
      })));
}

/** Versioned mod-owned JSX boundary. No game files or finance state change. */
export function attachUltraRoutePanel({ React, bindings, simulation, getStatistics }) {
  const runtime = bindings.jsxRuntime;
  const previous = runtime.jsx?.[OWNER];
  previous?.dispose();
  const originals = new Map(), replacements = new WeakMap(), counts = { load: 0, utilization: 0, reliability: 0 };
  let disposed = false;
  const controller = { version: ULTRA_ROUTE_PANEL_VERSION, isAttached: () => runtime.jsx?.[OWNER] === controller,
    snapshot: () => ({ version: ULTRA_ROUTE_PANEL_VERSION, ...counts }),
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const [key, original] of originals) if (runtime[key]?.[OWNER] === controller) runtime[key] = original;
    } };
  for (const key of ['jsx', 'jsxs']) {
    const original = runtime[key];
    originals.set(key, original);
    const wrapper = function(type, props, ...rest) {
      if (typeof type === 'function') {
        if (!replacements.has(type)) {
          const view = VIEWS.get(type.name);
          replacements.set(type, view ? function UltraRoutePanelReplacement(p) {
            counts[view]++;
            return React.createElement(RouteStatistics, { ...p, React, bindings, simulation, getStatistics, original: type, view });
          } : null);
        }
        type = replacements.get(type) ?? type;
      }
      return original.call(this, type, props, ...rest);
    };
    wrapper[OWNER] = controller; runtime[key] = wrapper;
  }
  return controller;
}
