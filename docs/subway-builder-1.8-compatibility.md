# Subway Builder 1.8 compatibility

Open World 0.8.0 candidate tested on Windows with Steam 1.8.3. The NEC and
Japan release manifests target >=1.7.0 <1.9.0. The latest published Open World release at the time of the audit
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

The platform suite passed 1,546 tests. The NEC, Japan, Ultra Speed and Windows
native suites passed 20, 8, 12 and 46 tests. The NEC development consumer in `prototype/nec-corridor/mod`
(`local.nec-corridor-open-world`) built with 164 tiles using the Madison and
NEC intercity runs on richmpc. The bundle contained
`native-handoff-exact-reuse-v6` and `native-reliability-snapshot-v2`.

## Live Windows checks on Steam 1.8.3

The NEC development build registered 164 cities. Grid -1, 0 loaded in normal
mode. A manual schema 5 save reloaded with 79.5 elapsed seconds and $3 billion.
The file contained a METR header, a two-byte empty index and gzip data at
offset 4098 with a matching compressed CRC32. The manager writer now permits
schemas 4 and 5. The installed game read the manager-generated test file as
schema 5. Both writer layers reject unknown schemas.

With the old cached controller, the native clock advanced 62.5 seconds while
the controller reported zero cached ticks. The v28 controller therefore
leaves simulation to the host on 1.8 and reports cached Ultra unavailable.
After hot reload and a diagnostic reset, an enable attempt returned
`native-host` with `enabled: false`. The native clock advanced normally.
The switch to Grid 0, 0 completed in 4.41 seconds with 121.5 elapsed seconds,
the game paused and the full balance preserved. This test had no built routes.

## Release candidate

Both unsigned 0.8.0 release bundles built. Japan used all 188 matching
assets from the 47 published map manifests. The label inventory contained
125,190 unique labels. Intercity processing produced 1,559 clusters using
the matching demand and routing inputs. The Windows manager update button
offered 0.8.0 to a 0.7.0 fixture through a local release endpoint.
The live NEC renderer reported version 0.8.0 and a ready runtime after reload.

## Remaining release checks

1. Verify the [1.8 simulation process](https://www.subwaybuilder.com/changelog)
   receives route, demand and finance changes across a tile transition on a
   city with working trains. The prior commute harness assumes an uncapped
   pool. The 1.8.3 renderer caps that pool at eight. Its worker is outside the
   1.7 budgeting allowlist and passes through unchanged.
2. Verify long-running manager autosaves with a populated network.
   Keep the optional 1.7 native read patch disabled on unreviewed builds.
3. Confirm route statistics render in the game and playtest Japan.
4. Package with the existing trusted release identity on a signing machine.
   Test install and replacement from the signed artifacts before publication.
