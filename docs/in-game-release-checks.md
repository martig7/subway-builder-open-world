# In-game release checks

Use disposable copies of local saves. Keep saves and raw diagnostic logs out of Git.
Record the game build, candidate commit, installed and packaged bundle SHA-256
values, enabled mods, fixture, tile sequence, timing and outcome for each run.
Installer CI covers package installation and server health. Record gameplay separately.

## Capture memory across workers

Start the game with loopback debugging and file logging. Before loading the
fixture, run this in a separate terminal from the repository root. Use a new
output filename for each cold launch. Stop with Ctrl+C after the last autosave.

```powershell
node tools/monitor-game-memory.mjs > .analysis/game-memory-01.ndjson
```

The monitor samples the main renderer and its dedicated workers every 500 ms.
Each line includes a UTC time, totals in bytes and individual heap readings.
Record peak used and allocated heap from complete samples (`missing` is empty).
Used heap fits inside allocated heap. Report backing storage separately.
These approximate sums across workers measure pressure, not a shared limit
or the process's total memory. A missing reply can hide the peak during a stall.
Compare the same city, zoom, camera pitch and simulation phase on successive
returns. Capture at least one uninterrupted run without forcing garbage collection.

The monitor exits with an error if the renderer disconnects, including on a
normal game exit. Correlate the last readings with the game log, process memory,
available system memory and the exact operation. Preserve the first warning or
crash before restarting. For a V8 out-of-memory message, identify the largest
workers as well as the main heap. Rerun with 3D roads visible and with them
hidden. Check that switching visibility restores both road geometry and labels.

## Check a route

1. Start a fresh game process with local debugging enabled on loopback and both
   worlds enabled. Load the source save from the main menu. Confirm that the
   save list is populated, the expected city owns the runtime and the game is ready.
2. Record the clock, balance, financial histories, riders, train IDs and assignments,
   track and station IDs, routes and renderer memory. For a paused comparison
   allow outstanding work to settle first. Retain the baseline for the return leg.
3. Switch through the listed tiles in order using the map. Wait for simulation
   readiness after each click. Before any manual reload, check the complete route
   from the repository root on Windows with Node 22.4+ and the game's
   DevToolsActivePort file. Run one command per fresh session.

```powershell
node tools/check-tile-run.mjs NEC_CP00_RP00 NEC_CM01_RM01 NEC_CP00_RP00
node tools/check-tile-run.mjs NEC_CP00_RP00 NEC_CM01_RP00 NEC_CP00_RP00
node tools/check-tile-run.mjs JP_TOKYO_MAINLAND JP_KANAGAWA_MAINLAND JP_TOKYO_MAINLAND
node tools/check-tile-run.mjs NEC_CP00_RP00 NEC_CM01_RM01 NEC_CP00_RP00 NEC_CM01_RP00 NEC_CP00_RP00
node tools/check-tile-run.mjs JP_TOKYO_MAINLAND JP_KANAGAWA_MAINLAND JP_TOKYO_MAINLAND JP_PREF_12 JP_TOKYO_MAINLAND
```

4. Save the command output. It reads the current renderer's bounded event history.
   Each leg needs a matched transfer, native verification, map readiness and
   simulation readiness. Review every restore reason. A missing trace, cancellation,
   unexpected save reload, session change or error requires investigation.
   Record even a recovered failure. Never substitute a successful retry for it.
5. Compare the paused state to the baseline. Explain every difference. Inspect
   overview land and streets at low and high zoom. Check that trains move after
   resuming and that the ledger explains the balance change.
6. Reload the source checkpoint from the game menu and compare with the file.
   Continue for at least one autosave interval after readiness. Record peak and
   settled memory and any memory warning, renderer replacement or return to menu.
   A passing route audit alone cannot establish memory stability or save fidelity.

## Exercise terrain and older saves

1. Back up the files before automatic rotation. Record the current terrain
   preference and camera. Enable 3D roads, tilt to 40° over a dense area and
   zoom to 16.5. The button alone cannot prove terrain is active. Check the
   actual map from the game console after it settles.

```js
(() => {
  const map = SubwayBuilderAPI.utils.getMap();
  const features = map.queryRenderedFeatures();
  const count = pattern => features.filter(f => pattern.test(f.layer.id)).length;
  return {
    windowStart: performance.timeOrigin,
    pitch: map.getPitch(), zoom: map.getZoom(), terrain: !!map.getTerrain(),
    minor: map.getLayoutProperty('roads-draped-minor', 'visibility'),
    roads: count(/^roads-draped-/), labels: count(/^road-labels$/), land: count(/land/i),
    routing: globalThis.__openWorldNativeCommuteWorkerBudget__?.snapshot()
  };
})()
```

2. Require terrain, visible draped roads and street labels at the dense
   street-level position. Pan a few blocks, zoom out through 13 and 10.5 to
   8, and return. Check for land at overview zoom. Compare flat and tilted
   views. Repeat the four-leg routes above, restoring pitch as soon as each
   destination map allows it and checking again at simulation readiness.
   Sample during preparation and after the last switch without forcing GC.
3. Use a fixture where at least ten newer saves belong to other tiles.
   Confirm the older file appears in the in-game list after a reload as
   well as on the main menu. Select it twice for NEC and five times for
   Japan. Each same-city terrain load should change the window start time
   once and return to the chosen file with no extra confirmation or
   startup error. Compare with the file after every load. Include a load
   after running Ultrafast. Check the browser log for V8 allocation errors
   even if recovery reopens a playable map.
4. Verify idle routing workers retire and new batches complete. For
   1.8.3, the `native-commute-worker-budget-v4` diagnostic should show at
   most three busy workers. Record missing worker samples separately.
   Restore the original game settings and paused save when finished.

## Vary the test

- Run both NEC routes with the original 980-train checkpoint and again after
  running Ultrafast into the morning peak. Include the 921-active-train state
  at 09:46:19 when available. Test paused, running and immediately after autosave.
- Repeat Japan with a working railway. Include a fresh city and an existing save
  for each world. Repeat the reported failure sequence three times from cold
  starts and run consecutive switches and reloads without restarting.
- Rotate one extra destination per candidate, including coastlines and edge tiles.
  Record tile IDs so a failure can be replayed.
- Separately test a development mod reload and repeat the affected route.
  Label hot-reload results separately. Preserve the first error, route and
  memory readings before restarting. Treat an unexplained crash or checkpoint
  error as unresolved until reproduced and fixed or explicitly accepted.

The automated tests exercise both the lifecycle decision and the route checker
with simulated failures. The commands above inspect a real game run and do
not drive the game or change the save.
