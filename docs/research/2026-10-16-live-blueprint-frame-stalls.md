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

**Proposed fix:** first reject adjustment work with no changed station group;
then build an ordered endpoint index once per adjustment invocation. A per-call
index avoids persistent-cache invalidation risks and is already cheap in this
experiment. Keep exact coordinate comparison, first-match ordering, and ID
exclusion. Validate station placement, resizing, connected platform offsets,
deletion, blueprint preview, cancellation, and committed geometry against the
shipped functions before installing a native compatibility patch.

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

Recommended implementation order: ordinary-edit early exit and endpoint index;
arrow transport reduction; batched marker layout; demand-panel invalidation.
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
