import { CalculationProgress } from './calculation-progress.js';

export function UltraSpeedControl({ React, simulation, id = 'open-world-cached-simulation', hideTrains = true }) {
  const h = React.createElement;
  const [state, setState] = React.useState(() => simulation.snapshot());
  React.useEffect(() => simulation.subscribe(setState), [simulation]);
  if (state?.status === 'native-host') return h('p', { role: 'status' },
    'Subway Builder controls simulation speed in this version. Use the game’s speed controls. Cached Ultra mode is unavailable.');
  return h('div', { className: 'flex flex-col gap-2' },
    h('label', { className: 'flex items-center gap-2 text-sm font-medium' },
      h('input', { type: 'checkbox', role: 'switch', id, checked: state?.enabled ?? false,
        disabled: state?.status === 'open-world' || state?.status === 'unavailable',
        onChange: event => { void simulation.setEnabled(event.target.checked); },
        'aria-label': 'Ultra-high-speed cached simulation' }), 'Ultra-high-speed mode'),
    h('p', { className: 'text-[11px] leading-4 text-muted-foreground' },
      `Uses calculated ridership and finances. Trains go out of service${hideTrains ? ' and disappear from the map' : ''}; trains, signals, crowds, and passenger movements stop simulating. Trains resume in native mode. Demand views keep assigned modes and routes. Train capacity, queues, and scheduled transfers shape the estimate. Signal delays are not modeled. Ultra speed advances time 10× faster. Your choice is remembered between sessions.`),
    h('div', { className: 'text-xs', role: 'status', 'aria-live': 'polite' },
      state?.error ?? (state?.status === 'open-world' ? `Open World (${state.worldOwner}) is loaded and includes Ultra speed. Use its Map rendering panel. For standalone play, disable Open World and click Reload Now.`
        : state?.status === 'unavailable' ? 'Load a city to use Ultra speed.'
        : state?.status === 'restoring' ? state.nativeFallback ? 'Native simulation continues while the first forecast is prepared…' : 'Restoring Ultra-high-speed mode after the network loads…'
        : state?.status === 'calculating' ? 'Calculating journeys… Time waits for the cache.'
        : state?.enabled && state.backgroundError ? `Ultra speed continues on the previous forecast. Forecast update failed: ${state.backgroundError}`
        : state?.enabled && state.activeForecastOnly ? 'Ultra speed is running on this city’s forecast. Preparing the rest of the World in the background…'
        : state?.enabled && (state.forecastOnly || state.backgroundCalculating) ? 'Simulation is running on the previous forecast. Updating journeys in the background…'
        : state?.enabled ? `${(state.assignedPops ?? 0).toLocaleString()} pop groups assigned · ${Math.round(state.dailyRidership ?? 0).toLocaleString()} estimated daily rides`
        : 'Native simulation')),
    h(CalculationProgress, { React, progress: state?.calculationProgress }));
}
