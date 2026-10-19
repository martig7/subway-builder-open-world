import { routeDesignBadge } from './route-design-badge.js';

const MODES = [
  ['transit', 'Transit', '#0000ff', 'train'],
  ['driving', 'Driving', '#ff0000', 'car'],
  ['walking', 'Walking', '#00ff00', 'walk'],
];
const ICONS = {
  home: 'M3 10 12 3 21 10M5 9v12h14V9M9 21v-8h6v8',
  work: 'M3 7h18v14H3zM8 7V3h8v4M3 12h18M10 12v3h4v-3',
  clock: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18M12 7v5l3 2',
  train: 'M6 3h12v16H6zM6 11h12M12 3v8M8 22l2-3M16 22l-2-3M9 15h.01M15 15h.01',
  car: 'M3 11l3-7h12l3 7v8H3zM3 11h18M7 15h.01M17 15h.01M5 19v3M19 19v3',
  walk: 'M13 3h.01M12 7l-3 6-4 1M12 7l4 5h4M11 11l3 5 1 6M11 13l-4 9',
  people: 'M9 3a3 3 0 1 0 0 6 3 3 0 0 0 0-6M3 21v-5a6 6 0 0 1 12 0v5M17 4a3 3 0 0 1 0 6M18 13a5 5 0 0 1 3 4v4',
};
const number = value => Math.round(value ?? 0).toLocaleString();
export function tripDuration(seconds) {
  if (!Number.isFinite(seconds)) return '—';
  const minutes = Math.round(seconds / 60);
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, '0')}m`;
}
function icon(h, name) {
  return h('svg', { key: name, width: 15, height: 15, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.5,
    strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true, style: { flexShrink: 0 } }, h('path', { d: ICONS[name] ?? ICONS.people }));
}
function heading(h, text, glyph) {
  return h('h3', { className: 'flex items-center gap-1 text-sm font-semibold' }, glyph && icon(h, glyph), text);
}
function button(h, text, onClick, props = {}) {
  return h('button', { type: 'button', className: 'rounded border px-2 py-1.5 text-xs hover:bg-secondary focus-visible:outline focus-visible:outline-2', onClick, ...props }, text);
}
function rows(h, values) {
  return h('div', { className: 'flex flex-col gap-2 text-xs' }, ...values.map(([label, value]) => h('div', { key: label, className: 'flex justify-between gap-3' },
    h('span', { className: 'text-muted-foreground' }, label), h('span', { className: 'text-right tabular-nums' }, value))));
}
function modeRows(h, choice, population, unit = 'commuters', intercity = false) {
  const total = population || MODES.reduce((sum, [key]) => sum + (choice?.[key] ?? 0), 0);
  const known = MODES.reduce((sum, [key]) => sum + (choice?.[key] ?? 0), 0);
  return h('div', { className: 'flex flex-col gap-2' }, ...MODES.map(([key, label, color, glyph]) => {
    const count = choice?.[key] ?? 0, percent = total ? count / total * 100 : 0;
    return h('div', { key },
      h('div', { className: 'mb-1 flex items-center gap-1 text-xs' }, icon(h, glyph), h('span', { className: 'flex-1 font-medium' }, label),
        h('span', { className: 'tabular-nums' }, number(count)), h('span', { className: 'w-12 text-right tabular-nums' }, `${percent.toFixed(1)}%`)),
      h('div', { className: 'h-1.5 overflow-hidden rounded bg-secondary' }, h('div', { style: { width: `${Math.min(100, percent)}%`, height: '100%', backgroundColor: color } })));
  }), total > known + 0.5 && h('p', { className: 'text-xs text-muted-foreground' },
    `${number(total - known)} ${unit} ${intercity ? 'without a mode-share result' : 'awaiting mode calculation'}`));
}
function modeStrip(h, choice, mass) {
  return h('div', { className: 'flex h-2 flex-1 overflow-hidden rounded bg-secondary', 'aria-hidden': true }, ...MODES.map(([key, , color]) =>
    h('span', { key, style: { width: `${mass ? (choice?.[key] ?? 0) / mass * 100 : 0}%`, backgroundColor: color } })));
}
export function demandPanelContent({ h, controller: c, snapshot: s, point, pop, limit, setLimit, page, setPage, advanced, panelRef }) {
  const section = (...children) => h('section', { className: 'flex flex-col gap-2 border-t pt-3' }, ...children);
  const back = (text, action) => button(h, `‹ ${text}`, action, { className: 'self-start text-xs text-muted-foreground hover:text-primary' });
  const content = [];
  const intercity = s.aggregation === 'cities';
  if (pop) {
    const comparison = pop.modeChoiceComparison, driving = comparison?.driving, walking = comparison?.walking, path = pop.transitPath;
    const oneWay = pop.tripType === 'oneWay';
    content.push(back(intercity ? 'City cluster details' : 'Demand point details', () => c.backToPoint()), heading(h, `${number(pop.mass)} ${oneWay ? 'One-way movements/day' : 'Commuters'}`, 'people'),
      heading(h, 'Transportation choices'), modeRows(h, pop.modeChoice, pop.mass, oneWay ? 'movements' : 'commuters', intercity),
      h('div', { className: 'flex gap-2' }, button(h, 'Show whole route', () => c.fitRoute(panelRef?.current?.getBoundingClientRect()), { disabled: s.routeStatus === 'loading' })),
      h('p', { role: 'status', className: 'text-xs text-muted-foreground' }, intercity ? 'Commute shown as a straight line between its original endpoints.' : s.routeStatus === 'loading' ? 'Loading driving route…'
        : s.routeStatus === 'geometric-no-road-route' || s.routeStatus === 'geometric-fallback' ? 'No road route found. Showing an approximate connection.' : 'Driving route shown in red.'),
      !intercity && section(heading(h, comparison?.assignedTransitPaths?.length ? 'Assigned transit paths' : 'Scheduled transit path', 'train'), path?.available
        ? h('div', { className: 'flex flex-col gap-3 text-xs' }, ...(comparison?.assignedTransitPaths?.length
          ? comparison.assignedTransitPaths : [{ mass: null, path }]).map(({ mass, path: assigned }, index) =>
          h('div', { key: index, className: 'flex flex-col gap-2' },
            mass != null && h('div', { className: 'font-medium' }, `${number(mass)} ${oneWay ? 'movements' : 'commuters'}`),
            ...[assigned.continuousLeg, assigned.homeLeg, assigned.intermediateLeg, assigned.workLeg].filter(leg => leg?.available).map((leg, i) =>
              h('div', { key: i }, h('div', null, `${leg.originStationName ?? 'Origin station'} → ${leg.destinationStationName ?? 'Destination station'}`),
                h('div', { className: 'mt-1 flex flex-col gap-1' }, ...(leg.routes ?? []).filter((route, position, routes) =>
                  position === 0 || route.routeId !== routes[position - 1].routeId).map((route, position) =>
                  h('div', { key: position }, routeDesignBadge(h, c.routeDesign(route))))))),
            h('div', { className: 'font-medium' }, tripDuration(assigned.totalClockSeconds ?? assigned.totalSeconds)))))
        : h('p', { className: 'text-xs text-muted-foreground' }, comparison ? 'No complete transit path found.' : 'Forecast calculation details are preparing.')),
      section(heading(h, 'Driving', 'car'), rows(h, [
        ['Driving time', tripDuration(driving?.clockSeconds ?? pop.drivingSeconds)],
        ['Driving in traffic', tripDuration(driving?.congestedClockSeconds)],
        ['Perceived time', tripDuration(driving?.perceivedSeconds)],
        ['Driving distance', Number.isFinite(driving?.distanceMetres ?? pop.drivingDistance) ? `${((driving?.distanceMetres ?? pop.drivingDistance) / 1000).toFixed(1)} km` : '—'],
        ['Driving and parking cost', Number.isFinite(driving?.moneyCost) ? `$${driving.moneyCost.toFixed(2)}` : '—'],
      ])),
      section(heading(h, 'Walking', 'walk'), rows(h, [['Walking time', tripDuration(walking?.clockSeconds)]])),
      section(h('div', { className: 'grid grid-cols-2 gap-2' }, ...[['home', oneWay ? 'Origin point' : 'Home point'], ['work', oneWay ? 'Destination point' : 'Work point']].map(([kind, label]) =>
        button(h, [h('span', { key: 'label', className: 'flex items-center justify-center gap-1' }, icon(h, kind), label),
          h('span', { key: 'tile', className: 'mt-1 block text-muted-foreground' }, c.tileName(pop[kind].tileId))], () => c.focusEndpoint(kind), { key: kind }))),
        rows(h, oneWay ? [['Departure time', pop.homeDepartureTime ?? '—']] :
          [['Home departure time', pop.homeDepartureTime ?? '—'], ['Work departure time', pop.workDepartureTime ?? '—']])),
      advanced);
  } else {
    const summary = c.model.summary(s.viewMode, s.selectedPointId);
    const movementView = s.viewMode === 'outboundMovements' || s.viewMode === 'inboundMovements';
    const inboundView = s.viewMode === 'workers' || s.viewMode === 'inducedWorkers' || s.viewMode === 'inboundMovements';
    const inducedView = s.viewMode === 'inducedResidents' || s.viewMode === 'inducedWorkers';
    const viewLabel = ({ residents: 'Residents', workers: 'Workers', outboundMovements: 'Trips from',
      inboundMovements: 'Trips to', inducedResidents: 'Induced Residents', inducedWorkers: 'Induced Workers' })[s.viewMode] ?? 'Residents';
    if (s.intercityAvailable) content.push(h('div', { className: 'grid grid-cols-2 gap-1', role: 'group', 'aria-label': 'Demand map mode' },
      ...[['points', 'Cross-city points'], ['cities', 'Intercity clusters']].map(([value, label]) =>
        button(h, label, () => c.setAggregation(value), { key: value, 'aria-pressed': s.aggregation === value,
          className: `rounded border px-2 py-2 text-xs ${s.aggregation === value ? 'bg-primary text-primary-foreground' : 'bg-secondary hover:bg-secondary/80'}` }))));
    if (point) content.push(back(intercity ? 'All intercity demand' : 'All cross-city demand', () => c.clearSelection()), heading(h, intercity ? point.point.name : 'Demand point details'),
      !intercity && h('p', { className: 'text-xs text-muted-foreground' }, c.tileName(point.point.tileId)));
    content.push(h('div', { className: 'grid grid-cols-2 gap-1' }, ...[['residents', 'Residents', 'home'], ['workers', 'Workers', 'work'],
      ['outboundMovements', 'Trips from', 'home'], ['inboundMovements', 'Trips to', 'work'],
      ['inducedResidents', 'Induced Residents', 'home'], ['inducedWorkers', 'Induced Workers', 'work']]
      .filter(([view]) => s.viewModes.includes(view)).map(([view, label, glyph]) =>
      button(h, [icon(h, glyph), label], () => c.setViewMode(view), { key: view, 'aria-pressed': s.viewMode === view,
        className: `flex flex-1 items-center justify-center gap-2 rounded border py-2 text-xs ${s.viewMode === view ? 'bg-primary text-primary-foreground' : 'bg-secondary hover:bg-secondary/80'}` }))),
      h('label', { className: 'flex items-center gap-2 text-xs' }, h('input', { type: 'checkbox', checked: s.faded, onChange: e => c.setFaded(e.target.checked) }), 'Fade demand layer'),
      !point && h('p', { className: 'text-xs text-muted-foreground' }, intercity
        ? 'Click a city cluster to see combined connections to other clusters, including within the same tile. Select a commute for its individual endpoints.' : movementView
        ? 'Click a trip dot to inspect estimated one-way movements and destinations.'
        : 'Click a demand dot to inspect its commuters and destinations.'),
      heading(h, point ? `${viewLabel} mode share` : movementView ? 'One-way movement stats'
        : intercity ? 'Intercity demand stats' : inducedView ? 'Induced cross-city demand stats' : 'Cross-city demand stats', 'people'),
      modeRows(h, summary.modeChoice, summary.population, movementView ? 'movements' : 'commuters', intercity));
    if (point) {
      content.push(heading(h, `${number(point.population)} ${viewLabel}${movementView ? '/day' : ''} (${number(point.popCount)} ${point.popCount === 1 ? 'pop' : 'pops'})`, inboundView ? 'work' : 'home'),
        h('div', { className: 'flex flex-col gap-1', style: { maxHeight: 280, overflowY: 'auto' } }, ...point.pops.map(item => {
          const destination = inboundView ? item.home : item.work;
          return button(h, [h('div', { key: 'counts', className: 'flex items-center gap-2' }, icon(h, 'people'), h('span', null, number(item.mass)),
            h('span', { className: 'text-muted-foreground' }, item.homeDepartureTime ?? '—'), modeStrip(h, item.modeChoice, item.mass)),
          h('div', { key: 'destination', className: 'mt-1 flex justify-between gap-2 text-muted-foreground' }, h('span', null, `${inboundView ? 'From' : 'To'} ${intercity ? destination.clusterName : c.tileName(destination.tileId)}`), h('span', null, tripDuration(item.drivingSeconds)))],
          () => c.selectPop(item.index), { key: item.id, 'data-cross-pop-id': item.id,
            'aria-label': `${number(item.mass)} ${movementView ? 'one-way movements' : 'commuters'} ${inboundView ? 'from' : 'to'} ${intercity ? destination.clusterName : c.tileName(destination.tileId)}, driving ${tripDuration(item.drivingSeconds)}`,
            className: 'rounded bg-secondary/60 px-2 py-1.5 text-left text-xs hover:bg-secondary focus-visible:outline focus-visible:outline-2' });
        })),
        h('div', { className: 'flex justify-between gap-2' }, page > 0 && button(h, 'Previous', () => setPage(Math.max(0, page - 40))),
          page === 0 && limit === 5 && point.popCount > 5 ? button(h, `Show ${Math.min(35, point.popCount - 5)} more`, () => setLimit(40))
            : page + limit < point.popCount && button(h, 'Next 40', () => { setPage(page + limit); setLimit(40); })));
    } else content.push(h('p', { className: 'text-xs text-muted-foreground' }, movementView
      ? `${number(s.stats.oneWayMovements)} one-way movements per representative day`
      : inducedView ? `${number(s.stats.inducedPopulation)} induced commuters across ${number(s.stats.inducedPoints)} locations`
      : `${number(s.stats.population)} commuters across ${number(s.stats.points)} ${intercity ? 'city clusters' : 'locations'}`));
    if (intercity) content.push(h('p', { className: 'text-xs text-muted-foreground' },
      `Catchments use the nearest city/town label within ${c.model.policy?.maxCatchmentKm ?? 50} km. Trips within one cluster are excluded. Catchments are approximate, not municipal boundaries.`));
  }
  return h('div', { ref: panelRef, className: 'flex flex-col gap-3 p-2 text-sm', 'data-cross-demand-version': s.version,
    'data-intercity-demand-version': s.intercityVersion,
    'data-intercity-connections-version': s.intercityConnectionsVersion,
    style: { maxHeight: 'calc(100vh - 150px)', overflowY: 'auto', fontFamily: 'inherit' },
    onKeyDown: e => { if (e.key === 'Escape' && (s.selectedPopIndex != null || s.selectedPointId)) { e.stopPropagation(); pop ? c.backToPoint() : c.clearSelection(); } } }, ...content);
}
