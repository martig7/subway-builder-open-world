# Live blueprint and camera stalls

Measured October 16, 2026, starting at 21:46 EDT. Blueprint drawing and map
movement stall the running Japan game even with the simulation paused. The
strongest immediate targets are native station-connection searches, arrow-worker
transport, and the mod's interleaved marker layout reads and visibility writes.

This investigation changes no game implementation. The proposed optimizations
below have different levels of validation; none is represented as an installed
FPS improvement.

## Running build and capture

- Consumer: `local.japan-open-world`, built from `prototype/japan/mod`.
- Live Tile View: `JP_PREF_40`. Cached Ultra was enabled and ready, with no
  background calculation reported at the initial and final snapshots.
- Initial network: 1,744 stations, 292 routes, 11,158 tracks, 1,295 trains.
  The player edited it during capture; the final primary snapshot had 1,755
  stations and 11,210 tracks. Demand contained 56,281 population groups.
- The simulation remained paused at elapsed second 459410400 in the sampled
  states. These captures exercise editing and rendering, rather than running
  simulation accounting.
- Installed bundle SHA-256:
  `7edfd54bbacdf60df1c364e372b08e3e23484df571b77c336caabb9c088c811d`.
  Timestamp: `2026-10-16T22:24:42.8184311Z`. The live runtime reported
  `native-tile-snapshot-copy-v4-owned`, movement guard generation 38.
- The user mostly disabled station dots. Their exact toggle history was not
  recorded. The marker adapter also handles other native DOM markers, so its
  measured cost cannot all be assigned to visible station dots.

The main capture used 2 ms requested CPU sampling, animation-frame intervals,
Long Tasks, Long Animation Frames, camera movement events, and scalar state
snapshots. A 45-second subcapture added V8/main-thread tracing. No camera,
clock, setting, save, or lifecycle actions were invoked by these probes.

**Profiler overhead was material.** Restarting sampling for each one-minute
segment blocked this large renderer for 3.11–3.48 seconds. The trace explicitly
identifies a 3,321 ms `CpuProfiler::StartProfiling` event. Each segment's first
sample spans that initialization. Those intervals must be excluded, rather than
reported as game freezes. The first capture also included idle/unfocused time;
its aggregate frame percentiles are not a representative gameplay benchmark.

A separate **45-second repeat with CPU profiling and tracing off** confirmed
that the game stalls independently of those tools. The player repeated drawing
and camera movement. The game was focused, visible, and paused in every sampled
state:

| Lightweight repeat | Result |
| --- | ---: |
| Animation-frame intervals | 761 |
| Median / p95 / p99 interval | 20 / 323.4 / 533.5 ms |
| Maximum interval | 1,699.9 ms |
| Intervals over 100 / 250 ms | 82 / 42 |
| Longest main-thread task | 1,628 ms |
| Camera start/end events | 46 |
| Script-attributed forced style/layout | 4,249 ms total |

These intervals measure renderer responsiveness, not GPU presentation or input
latency. The repeat is a reproduction, not a controlled before/after comparison:
the player's actions differ between captures. Long Animation Frame script
attribution omits some work, so missing attribution is not evidence of idle time.

## 1. Blueprint connection work scans the entire network

Repeated native `handleTrackCreation` click handlers took **1,157–1,252 ms**
in the sampled capture. Crossover click handlers also took **743–854 ms**.
Drawing stacks contain `getConnectedSegmentPreviewTracks`,
`adjustConnectedSegmentOffsets`, and `computeAdjustedConnections`.

The native adjustment function loops over track groups and calls
`findConnectedStationAt` for each end. That helper searches the whole track-group
array for the first station with an exactly matching endpoint. It preserves
array order and excludes the querying group ID. Preview work repeats the same
lookup pattern as the pointer moves.

There is also an avoidable ordinary-track case: the adjustment routine proceeds
when any supplied group ID exists, but it can adjust a connection only when
that ID belongs to a connected station. When all changed groups are ordinary
track, the expensive search produces empty coordinate and transition-zone maps.

An isolated experiment executed the actual shipped lookup/adjustment functions
against a read-only projection of this live network: **3,711 track groups, 1,755
station groups, 7,422 endpoint queries**. It did not execute the game module or
modify the running state.

| Component, five repetitions | Shipped code | Candidate |
| --- | ---: | ---: |
| Lookup both ends of every group | 462.1–512.1 ms | 1.9–3.5 ms, including index construction |
| Adjustment with three ordinary-track group IDs | 174.8–182.5 ms | 0.074–0.496 ms, early exit |

The endpoint index returned **exactly the same station IDs for all 7,422
queries**, including a separate duplicate-endpoint/self-exclusion fixture.
Both adjustment paths returned empty coordinate and zone maps for the ordinary
edit. These are component measurements in a separate Node process, not measured
in-game placement savings or full station-edit geometry equivalence.

**Algorithm experiment:** first reject adjustment work with no changed station
group; then build an ordered endpoint index once per adjustment invocation. A per-call
index avoids persistent-cache invalidation risks and is already cheap in this
experiment. Keep exact coordinate comparison, first-match ordering, and ID
exclusion. Validate station placement, resizing, connected platform offsets,
deletion, blueprint preview, cancellation, and committed geometry against the
shipped functions. The follow-up caller audit found that the captured native
construction paths invoke this adjustment only for station actions, so the
ordinary-track microbenchmark does not establish an in-game saving. The endpoint
index remains an upstream optimization: no native patch is delivered.

Native source seams: `index-NqqqjH9_.js`, `findConnectedStationAt` at line 141617,
`computeAdjustedConnections` at 141626, `adjustConnectedSegmentOffsets` at
141685, `getConnectedSegmentPreviewTracks` at 141755; caller
`GameMain-DSzNxHOd.js`, `handleTrackCreation` at 86341.

## 2. The arrow worker still requires blocking copies

CPU stacks place roughly **287–306 ms** of repeated placement handlers inside
the promise callback in `runArrowCompute`. A temporary, reversible wrapper
around the actual worker `postMessage` independently measured three arrow
requests at **299.6, 303.1, and 306.8 ms**. They contained 11,202–11,210 tracks,
3,709–3,711 groups, 292 routes, and 50 route features. This is synchronous
sender-side time, before the worker consumes the request.

The native caller sends full tracks, groups, routes, and rendered geometry.
The worker reads a much smaller subset of most records. For example, route
membership needs `id`, `stCombos`, and each path segment's `trackId` and
`reversed`; full route schedules and unrelated route metadata are not used.
Some track coordinates remain necessary for splitting route arrows around
station tracks.

Arrow responses are expensive too. In the traced window, a renderer
`HandlePostMessage` task reached **713 ms**; sampled stacks identify the native
arrow response handler. Collection and object materialization contribute to
these response stalls. The whole response duration cannot be labeled pure
deserialization or pure GC.

**Proposed fix:** project requests to fields the worker actually reads, retain
immutable geometry inside the worker by explicit network revision, and send
changed records rather than cloning the national network after every edit.
Then reduce result transport with incremental updates or transferable binary
geometry. Preserve route membership, segment reversal, feature properties,
subdivision precision, and renderer picking identities. Compare complete
outputs and measure sender/receiver tasks, not only worker compute time.

Simply adding more workers or moving the calculation to the manager will not
remove these main-thread copies. A manager implementation also needs a compact,
revisioned protocol to achieve that benefit.

Native seams: `index-NqqqjH9_.js`, `runArrowCompute` at 209404 and its response
handler at 209437; `arrowCompute.worker-CItiZSAE.js` request/result handling.

## 3. Marker virtualization causes repeated synchronous layout

Across the five-minute sampled capture, approximately **13.0 seconds of self
samples** were in `getBoundingClientRect`, primarily under the mod's
`markerDomAnchorPoint → markerDomPosition → applyUnmeasured` chain.
The 45-second detailed trace recorded **16,305 Layout events** and **16,652
UpdateLayoutTree events**. Their durations were approximately 2.32 and 2.65
seconds respectively. The independent lightweight repeat attributed 4.25
seconds of forced style/layout to scripts, with individual adapter `run`
callbacks repeatedly spending **27–42 ms** forcing layout.

A targeted snapshot contained 234 DOM markers, 176 hidden by the adapter.
The native marker registry was unavailable through the inspected map, so the
DOM fallback matters in this running build.

The fallback currently measures a marker and the container, then writes marker
visibility, before measuring the next marker. Registry-backed marker processing
can write styles before those fallback reads as well. That sequence can force
style/layout repeatedly within one animation callback.

**Proposed fix:** collect all coordinates and DOM rectangles first, read the map
container rectangle once, then apply visibility changes in a separate write
pass. Avoid assigning unchanged styles. Preserve cleanup and movement-listener
ownership. Do not blindly reuse cached geographic positions for moved markers:
coordinate changes, reinsertions, and native marker replacement need correct
invalidation. This is a mod-owned seam and can be fixed without changing native
track or finance authority.

Source: `open-world-platform/src/runtime/ui/renderer-virtualization.js`,
`markerDomAnchorPoint` at 540, `markerDomPosition` at 553,
`createStationMarkerVisibilityAdapter` / `applyUnmeasured` at 711.

## Secondary costs and boundaries

`DemandStatsPanel` accumulated approximately **14.1 seconds of inclusive CPU
samples** across five minutes. Its native render creates an array of all
56,281 population groups, aggregates mode choices, and sums population again.
It subscribes to the entire frequent UI store, so unrelated UI changes can
trigger this work. Narrow subscriptions and memoization by demand revision,
selection, and homes/jobs view are a further target. Pointer updates must not
invalidate an unchanged aggregate; demand and commute updates still must.
This is panel rendering, not evidence that routing recalculation was active.

GC contributes but does not explain every stall. In the detailed trace, the
longest individual main-thread major collection was **39.7 ms**, and the longest
minor collection was **27.2 ms**. Incremental marking added many smaller steps.
Some long sampled `(garbage collector)` spans overlap worker-message processing;
they should not be described as single half-second stop-the-world collections.

Sampled main-isolate used heap was approximately **1.75–1.93 GiB**, with
**0.82–0.96 GiB** of backing storage. One process snapshot reported **6.90 GiB**
renderer private bytes. These are different accounting scopes, not additive
figures or proof of a leak. No forced collection or full heap snapshot was used.

The original implementation candidates were endpoint indexing, arrow transport
reduction, batched marker layout, and demand-panel invalidation. The delivered
mod-only implementation and its limits are recorded below.
Retest drawing and camera movement separately, using identical network and
viewport inputs where possible. The primary captured stalls do not justify
changing routing results, accounting, or simulation rates.

## Evidence and repeat capture

Private, Git-ignored evidence is under
`.analysis/live-frames-2026-10-17T01-46-25-442Z/`: CPU and frame segments,
`trace.json`, `trace-summary.json`, `arrows.json`, `light.json`,
`connection-benchmark.json`, and `filtered-stats.json`. The benchmark's original
native renderer hash is
`7578256076ff13e3bada8801af26e56c336f83a5c193c9d92c2b9ef0f231240c`.

The reusable passive recorder discovers the current debugger through
`DevToolsActivePort`, validates its browser identity, records bounded data, and
removes its observers/listeners afterward:

```powershell
node docs/research/diagnostics/capture-live-frame-stalls.mjs .analysis/live-check 45
# Optional single CPU capture; initialization can briefly stall this large game:
node docs/research/diagnostics/capture-live-frame-stalls.mjs .analysis/live-cpu 90 --cpu
```

CPU sampling starts once, before frame recording, rather than restarting every
minute. The tool reports its attach time and stores clock calibration for CPU
alignment. Ctrl+C during recording stops the probe and writes the capture.
Validation: syntax check and a three-second live lightweight smoke capture
completed, with zero dropped records. The diagnostic scripts neither rebuild
nor install a consumer. All investigation probes were removed; the running
game and installed bundle were left in place.

## Delivered mod-only mitigation, October 16

The active consumer is **Japan Open World**, manifest **`local.japan-open-world`**,
built from **`prototype/japan/mod`** with shared implementation in
`open-world-platform`. The user requires distribution entirely through the mod.
No game archive or native JavaScript file was changed for this work. The earlier
archive-patching candidate was abandoned before installation.

### Implementation boundaries

- **Station previews:** `native-construction-preview.js` coalesces pointer
  updates until 80 ms of quiet while a station start point exists. The latest
  exact pointer event is passed to the native editor. A click first refreshes
  native validation at its own endpoint, then commits on the following native
  animation frame. This also covers a click arriving between preview publication
  and that frame. Rapid clicks stay ordered; tool/session changes, cancellation,
  and disposal prevent stale work. The first endpoint and other tools remain
  immediate. The private quadratic station search is still native: this reduces
  its frequency, not its individual cost.
- **Arrow transport:** `native-arrow-worker-bridge.js` recognizes the verified
  native response listener and adapts existing or newly created workers. Its
  Blob module imports the user's installed arrow worker unchanged. The mod ships
  its own codec, not copied native calculation code. Inputs contain only fields
  that this verified worker reads; exact compact snapshots detect in-place
  changes, preserve order, and have a 64 MiB retention budget per worker. Cold
  inputs stream in groups of eight changed records. Preparation and result
  decoding yield between batches; result coordinates transfer as Float64 data.
  The old idle worker is retired after successful replacement, and hot upgrades
  migrate its adapter. Unknown builds/protocols pass through; an unavailable
  bridge falls back to the installed native worker.
- **Demand subscriptions:** `native-demand-subscription-guard.js` tracks fields
  read by each full fast-UI-store hook in the verified game build. The demand
  panel reads selection; the separate construction consumer reads cursor/start
  state. Their observed keys remain independent. Hover changes therefore do not
  rescan population groups in the demand panel. Native demand-data subscriptions,
  aggregates, homes/jobs view, and selection calculations remain native. This
  does not cache population results or change demand persistence.
- **Markers:** `renderer-virtualization.js` reads the container once and gathers
  marker positions before final visibility writes. Unchanged styles are skipped;
  hidden markers with a changed native transform are temporarily revealed in a
  batch and remeasured. Transform observation ignores the adapter's own unchanged
  writes. Movement owner generation 3 replaces prior listeners/wrappers.

These adapters use runtime integration points and are packaged in `index.js`.
They do not alter routing algorithms, Native Save authority, or accounting
ownership. The native station search and route-geometry rebuild can still create
long tasks when they run. Eliminating those costs completely needs a supported
construction query/geometry hook or an upstream game change.

### Verification

The platform suite passes **1,480 tests**; Japan's behavioral suite passes **7**.
Regressions cover exact transport, cache bounds, in-place edits, ordering,
fallback, hot upgrades, independent UI consumers, marker read/write ordering,
hidden-marker invalidation, preview cancellation, and the preview/click frame
race. The latter was observed failing before its correction.

An actual-worker replay used the captured 11,234-track, 3,717-group, 292-route
network. Complete adapter results exactly matched native results in eight cases:
cold input, unchanged input, track edit, route color, reversed path, group
membership, feature order, and null route geometry. This is a VM differential
check, not an in-game frame-rate benchmark.

Live checks used the current Fukuoka session with 1,761 stations and 1,295 trains:

| Check | Result |
| --- | --- |
| Final consumer replaces previous arrow and demand guard generations | Both controller and wrapper replaced |
| 20 unrelated hover updates | No additional demand selection reads/aggregation; displayed totals unchanged |
| New selection set | Native demand panel refreshed |
| 40 station-preview pointer events | Zero immediate calculations, one latest-endpoint native calculation after quiet |
| Native worker vs bridge, exact captured request | SHA-256 outputs equal |
| Cold whole native request copy vs largest streamed copy | 431 ms vs 5.2 ms |
| Repeated unchanged request | 0 changed records, 26,287 reused; no additional input chunks |
| Reset map smoke | `probe-1`, then `probe-2`; marker layout marker active; camera restored exactly |
| Rail, groups, routes, stations, trains, money, clock during draft/map checks | Unchanged |

The final live arrow hash was
`6e4661ec41a4b7776e149bb2b76cfa82d8b23ff5f4f79c0d74244095797f1380`.
The native calculation-only route facade contains 50 routes, while the
canonical store contains 292. Comparing those two different inputs initially
gave different hashes; comparing the **same request** matched exactly. Neither
canonical rail nor finance was changed to obtain equality.

The 5.2 ms value measures one structured clone, not total completion time.
Cold preparation took about 314 ms spread over 59 yields; warm preparation took
150 ms. The longest observed preparation slice was 30.5 ms, so the 4 ms budget
is a soft target, not a hard frame deadline. Result decoding also yields and
still takes measurable total time. Retained compact input values were about
40.4 MB; this is not the renderer's total memory footprint.

A first candidate used stack-based caller recognition and hung during live
verification inside V8. The renderer recovered after cancelling outstanding
execution; its rail, balance, and clock were intact. Stack inspection was removed
entirely in favor of listener recognition and field tracking. The precise native
V8 subroutine was not identified, so this is not proof of its internal cause.

The selected consumer was rebuilt, installed, and reloaded. Disk hashes and
timestamps match; the PMTiles endpoint returns HTTP 200 with
`native-pmtiles-directory-v4`. The game archive remains at its original task
hash, `d6d7999f1b0ae5ad6e868e879052a3be5ef3e57b386edf35c3488eb57b314960`.
Live markers include `marker-read-write-batches-v3`,
`mod-arrow-worker-bridge-v2-listeners`,
`mod-demand-selection-subscription-v2-tracked`, and
`mod-construction-preview-quiet-v2-frame`.

The final installed and built bundle SHA-256 is
`a4f701e7b41b98d0ad16ac26685053124cfe59431ba46f2bc14e3ce39ecc59dd`.
The final preview build was checked again against the running native editor:
40 pointer events produced one calculation after quiet, with all canonical rail,
station, route, train, money, and time references unchanged. The temporary draft
and tool selection were restored without committing a station.

### Renderer restart and first map load

During final verification the renderer process restarted automatically. The user
confirmed that they had not reloaded the window. The replacement renderer loaded
the same Fukuoka session, topology counts, balance, and paused clock. No Windows
crash event or Crashpad report identified the restart's cause; it remains
unconfirmed. This event is separate from the earlier cancelled V8 execution.

The replacement renderer exposed a reproducible native map-loading failure:
Deck retried missing layer moves before the first map load event. Native
`moveLayer` marked the style dirty on each retry. A move before a failed addition
could remove a real layer from the render order before rejecting the missing
anchor. The map's order eventually became empty while its layer dictionary still
contained 79 entries. The World forecast was ready, but the API had not received
`onMapReady`, leaving the game at Loading Map.

Applying the existing layer guard to that map allowed its real load event to
finish. Reapplying the native editor's declared style restored the damaged render
order through MapLibre's normal style lifecycle. The live save's counts, balance,
and clock were preserved. No load event or readiness flag was forced.

`native-map-layer-preload.js` now imports the installed, verified MapLibre module
and installs the existing class guards at mod boot, before any map is available
through the public API. Its marker is `native-map-layer-preload-v1`. Unknown game
builds retain native behavior. A regression first reproduced the lost real layer,
then passed with the early guard. A disposable fresh native map in the live
renderer also completed its first load with the same failed-add/move sequence,
preserved its exact render order, and left the live simulation references
unchanged. The disposable map and container were removed afterward. This verifies
the cold-map seam without reloading the player's save again.

The game was unfocused for final smoke checks and its animation callbacks were
throttled to roughly one per second with no long tasks in an idle sample. Those
samples cannot establish a focused-play FPS improvement. The user deferred the
45-second play capture. Extra map profiling probes were disabled afterward.
Private evidence is under `.analysis/frame-fixes/`, including worker differential
results, live input-matched hashes, consumer replacement, preview and marker
checks, unchanged authority checks, and disk/service verification.
