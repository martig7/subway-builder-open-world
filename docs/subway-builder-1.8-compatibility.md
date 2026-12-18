# Subway Builder 1.8 compatibility

Partial port tested on Windows with Steam 1.8.3. The release manifests still
exclude 1.8. The latest published Open World release at the time of the audit
was v0.7.0. The starting branch was `codex/vermont-greenspace` at `8948c10`.

## Reproducing the renderer checks

Use the local game archive and keep extracted files under the ignored
`.analysis` directory. Read the script and modulepreload names from
`dist/renderer/index.html` for each build. The following filenames were
observed in 1.8.3.

```powershell
$archive = 'C:/Program Files (x86)/Steam/steamapps/common/Subway Builder/resources/app.asar'
$out = '.analysis/game183'
foreach ($name in 'main-D_a6uesY.js','manualTrainOps-HcqrpplN.js') {
  node tools/inspect-asar.mjs $archive extract "dist/renderer/public/$name" $out
}
$renderer = "$out/dist/renderer/public/main-D_a6uesY.js"
node open-world-platform/scripts/test-native-game-bundle.mjs $renderer
node open-world-platform/scripts/test-native-game-bundle.mjs $renderer --simulate-host
```

Both runs passed. They exercise the shipped async save generator, compression,
hook registration and dispatch, reload, restart and disposal. The second run
replaces process messaging with an in-memory demand query. Native load,
schema validation, demand overlays, and disk writes are outside this test.
The fixture compares each of the reliability and rider wait serializers
against 32 cases from the installed renderer.

The platform suite passed 1,544 tests. The NEC and Japan suites passed 20 and
8 respectively. The NEC development consumer in `prototype/nec-corridor/mod`
(`local.nec-corridor-open-world`) built with 164 tiles using the Madison and
NEC intercity runs on richmpc. The bundle contained
`native-handoff-exact-reuse-v6` and `native-reliability-snapshot-v2`.

## Before declaring support

1. Verify the [1.8 simulation process](https://www.subwaybuilder.com/changelog)
   receives the intended route, demand, clock and finance changes across a tile
   transition. Check for duplicate ticks and stale renderer state with cached
   simulation both off and on. The prior commute harness assumes an uncapped
   pool. The 1.8.3 renderer caps that pool at eight. Its worker is outside the
   1.7 budgeting allowlist and passes through unchanged.
2. Exercise a disposable schema 5 save in the game with a real load, restart
   and tile switch. The optional manager writer still requires schema 4 in
   both JavaScript and C#. Verify the disk format before enabling schema 5.
   Keep the optional 1.7 native read patch disabled on unreviewed builds.
3. Confirm route statistics render in the game. Recover the complete Japan
   map, routing and demand inputs, including the matching intercity artifact.
   Rebuild both consumers and test the installer before widening release ranges.
