export const CALCULATION_PROGRESS_VERSION = 'open-world-calculation-progress-v1';

const phases = {
  starting: ['Waiting for calculation to start', null],
  'upload/context': ['Preparing network data', 'chunks'],
  upload: ['Sending demand data', 'chunks'],
  routing: ['Finding routes between tiles', 'groups'],
  'native-capacity': ['Assigning journeys to trains', 'journeys'],
  'native-cache': ['Loading saved journeys', 'batches'],
  'native-routing': ['Preparing local journey results', 'batches'],
  fares: ['Calculating fares', 'fares'],
  allocation: ['Allocating passengers to trains', null],
  results: ['Receiving calculated journeys', null],
};
const number = value => value.toLocaleString();
const duration = ms => {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  return seconds < 60 ? `${seconds} s` : `${Math.floor(seconds / 60)} min ${seconds % 60} s`;
};

/** Scalar presentation only. No paths, demand records, or guessed whole-job ETA. */
export function calculationProgressView(progress, now = Date.now()) {
  if (!progress) return null;
  const jobs = (progress.jobs ?? []).map(job => {
    const [stage, unit] = phases[job.phase] ?? ['Calculating journeys', null];
    const total = job.total > 0 ? job.total : null;
    return { id: job.id, label: job.kind === 'cross-mode-share' ? 'Between tiles' : job.tileName ?? 'Local journeys',
      stage, completed: job.completed, total,
      count: unit ? `${number(job.completed)}${total == null ? '' : ` / ${number(total)}`} ${unit}` : null,
      elapsed: duration(now - job.startedAt), activityAge: duration(now - job.updatedAt) };
  });
  if (jobs.length) return { status: 'running', title: 'Calculation in progress', jobs };
  if (progress.error) return { status: 'failed', title: 'Calculation failed', detail: progress.error, jobs };
  if (progress.status === 'waiting-for-memory') return { status: 'waiting', title: 'Waiting for memory',
    detail: 'The calculation will retry automatically.', jobs };
  if (progress.preparing) return { status: 'running', title: 'Preparing journey results', jobs };
  if (progress.last?.status === 'failed') return { status: 'failed', title: 'Calculation failed', detail: progress.last.error, jobs };
  if (progress.last?.status === 'cancelled') return { status: 'cancelled', title: 'Calculation cancelled', jobs };
  if (progress.forecastOnly) return { status: 'waiting', title: 'Waiting for detailed journeys', jobs };
  return { status: 'ready', title: progress.last?.status === 'completed' ? 'Calculation complete' : 'No calculation running', jobs };
}

export function CalculationProgress({ React, progress }) {
  const h = React.createElement, [now, setNow] = React.useState(Date.now);
  const running = Boolean(progress?.jobs?.length || progress?.preparing);
  React.useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [running]);
  const view = calculationProgressView(progress, now);
  if (!view) return null;
  return h('section', { className: 'flex flex-col gap-2 border-t pt-3 text-xs',
    'data-mod-id': 'open-world-calculation-progress', 'data-version': CALCULATION_PROGRESS_VERSION },
  h('h3', { className: 'font-semibold' }, 'Calculation progress'),
  h('div', { role: 'status', 'aria-live': 'polite' }, view.title),
  view.detail && h('p', { className: 'text-muted-foreground' }, view.detail),
  ...view.jobs.map(job => h('div', { key: job.id, className: 'flex flex-col gap-1 rounded border p-2' },
    h('div', { className: 'font-medium' }, job.label), h('div', null, job.stage),
    job.count && h('div', { className: 'tabular-nums' }, job.count),
    job.total != null && h('progress', { className: 'w-full accent-primary', max: job.total,
      value: Math.min(job.completed, job.total), 'aria-label': `${job.label}: ${job.stage}` }),
    h('div', { className: 'text-muted-foreground' }, `Elapsed ${job.elapsed} · last update ${job.activityAge} ago`))),
  view.jobs.some(job => job.total != null) && h('p', { className: 'text-muted-foreground' }, 'Progress is for the current stage.'),
  progress.forecastOnly && h('p', { className: 'text-muted-foreground' },
    'The previous forecast is in use. Detailed routes will appear when journey preparation finishes.'));
}
