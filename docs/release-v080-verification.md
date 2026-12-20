# Open World 0.8.0 release verification

**Signed draft, 20 December 2026 UTC.** The current 0.8.0 packages include
the diagonal transfer fix and the subsequent 3D road, routing and save
menu changes. The [final package checks](#signed-080-packages) supersede
earlier candidate results below. Publication remains manual.

Subway Builder 1.8.3 on Windows was tested with Northeast Corridor and Japan
enabled together. Improved Schematics was also enabled. The game ran at
native Ultrafast with yards disabled in the railway fixtures.

## Startup and saved games

Two full process starts per world loaded the selected railway through the
native save menu. Tokyo restored 156 riders and one train at 39,712 seconds.
NEC restored 137,206 riders and 24 trains at 43,856 seconds. Three additional
renderer restarts directly into Load/Save showed 36 saves and 28 autosaves.

The intermittent unavailable dialog did not recur on those starts. A separate
controlled check used a simulated unavailable dialog and empty page, a stubbed
successful header retry, the live save count and the mounted native router.
The remounted menu showed all 36 saves. The recovery recognizes the English
1.8 messages. Other languages and fresh installs with no saves need further
in-game coverage.

## Pressure fixture

The local saves **OW NEC Pressure 24 lines** and **OW NEC Pressure Peak 137k**
are a fresh sandbox network before service and after the morning peak.
The game wrote both as version 5 METR containers. The read-only format check
used the little-endian payload offset at byte 24 and inspected the gzip JSON
envelope containing mainSave and autosaves. An existing version 3 city was
inspected for comparison. No existing save was converted for the fixture.

The network has 813 track pieces, 275 stations, 24 routes and 24 trains.
Capacity and stuck-passenger warnings are expected under this load. The peak
snapshot restored with the same rider count and clock. Switching from
NEC_CP00_RP00 to NEC_CM01_RP00 reached ready with all trains retained.
Further service reached 137,408 riders. Use normal mode for cash balance
checks since sandbox funds are unlimited.

## NEC 980-train reload regression

On Subway Builder 1.8.3, loading a save from the in-game menu after a round
trip from NEC_CP00_RP00 to NEC_CM01_RP00 could exhaust renderer memory.
The checkpoint could appear intact before the game returned to the main
menu. Reading only the pending identity reduced allocations but did not
prevent that failure on its own.

The in-game fix uses the native main-menu file staging operation and a
fresh native session key. The diagnostic marker is
`lastNativeLoad.method === 'native-session-remount-v2'`. It applies to the
English Load button on recognized save rows for the current city. Other
cities, unrecognized layouts, and other languages retain the original
game handler. Repeat this test when the game changes its save UI.

1. Load **OW NEC 980 morning endurance**, a manual checkpoint from the
   980-train fixture. At 09:15:55 it has 956 active trains, 940 stations,
   54 routes, 18,294 tracks, 221,859 lifetime riders and $74,701,868,811.74.
2. Keep the clock paused. Select the western tile and then the original
   tile, waiting for simulation readiness after each switch.
3. Select the same checkpoint in the in-game Load/Save menu. Check that
   the native session key changed and wait for startup-simulation-ready.
4. Compare the loaded state to the file, then repeat without restarting.

Both consecutive same-checkpoint cycles passed on the first remount build. The two reloads reached
simulation readiness in approximately 136 seconds each, including demand
preparation. The highest sampled renderer memory reading during the test
was 2,684 MiB. Ten-second samples can miss short peaks. The checks covered
train IDs, routes, speed, stop index and operating time, network IDs, owned
fleet, clock, balance, lifetime ridership and both financial histories.
The comparison allowed the added World ID binding matching the save session.
All 956 trains accrued operating time in a subsequent 31-second Ultrafast run.

### Different checkpoints in one session

The original 980-train save is at 29,962.5 seconds with 125,196 lifetime
riders and $74,831,130,975.17. On the first remount build, switching from
this earlier save to the manual checkpoint caused the old demand forecast
to account for the intervening time again. That added 60,798 riders and
$49,797,804.50. The revised build retires the forecast before changing
the native clock and preserves fractional seconds.

On c04427e, two consecutive west/east round trips at 980 trains followed by
in-game loads of the 956-train checkpoint passed. The original file was
reloaded between cycles. Both checkpoints matched their respective files
at simulation readiness, including the fractional clock and both financial
histories. The later loads took approximately 138 and 146 seconds. The
highest sampled renderer memory reading was 3,235 MiB. At readiness after
each forward load it was 2,177 and 2,130 MiB respectively. The final
Ultrafast run advanced 1,824 seconds in about 31 seconds (59x), with
operating time recorded for all 956 starting trains.

**Separate limitation.** Calling `SubwayBuilderAPI.reloadMods()` a second
time during the long-running development session exhausted memory before
selecting a save. Restart Subway Builder after updating the mod files.
The final two cycles ran in a fresh renderer without hot-swapping code.

## Maps

The shared native v4 service reported 211 archives. Of 164 NEC archives, 34
had no world_land at z0. The dedicated NEC_CM01_RP02 archive returned
world_land at New York coordinates from z0 through z9. The New York viewport
rendered land at zooms 2, 4, 6, 8, 9 and 10 after the change. Japan's
JP_TOKYO_MAINLAND overview rendered land at zooms 3, 5, 7, 8, 9, 10 and 11.
The server used the local test registration. This does not establish that
the Windows Manager auto-starts after a machine reboot.

## Windows staging

| World | Release manifest ID | Tiles | Map ZIPs | All assets |
| --- | --- | ---: | ---: | ---: |
| Northeast Corridor | northeast-corridor-open-world | 164 | 17 | 19 |
| Japan | local.japan-open-world | 47 | 12 | 14 |

The NEC development ID is local.nec-corridor-open-world. Both release
JavaScript bundles matched the respective installed development bundles by
SHA-256. All 33 unsigned candidate assets matched the generated hashes and
byte counts, stayed below 1,900,000,000 bytes each and covered the selected
tile IDs. The test run passed 1,551 platform and fixture tests, 21 NEC tests,
8 Japan tests and 47 Windows native tests. Native tests used Debug to avoid
replacing the live Release server executable.

The first manually staged Windows server was a build output requiring a
separate DLL. Use the self-contained single-file **publish** output, including
its processing directory. The replacement packages passed the Windows
`--release-smoke` test with an ephemeral local test certificate, including
cancellation, rollback, resumed installation and manager verification for
164 NEC and 47 Japan tiles. The packaged server reported 164 then 211 archives.
Two additional starts and stops on a separate loopback port served the
installed New York and Tokyo data, including overview land from z0 through z9.
Setup and manager snapshots were taken from the standalone Windows build.
No test certificate was added to the Windows trust store.

## Linux CI

The [published-data compatibility run](https://github.com/martig7/subway-builder-open-world/actions/runs/50527994945)
tested the branch's manager source using the existing signed **0.7.0**
catalog and corresponding version in the runner workspace. Both Ubuntu 24.04
architectures installed and verified real NEC and Japan downloads, started
the service with 59 and then 106 total packages, and tested uninstall.
An explicit release tag must match the embedded catalog. Compatibility
builds with a version override are excluded from installer artifact uploads.

The [0.8.0 candidate run](https://github.com/martig7/subway-builder-open-world/actions/runs/50529931708)
used the local test catalog from the Windows smoke test. Both Linux x64
and ARM64 passed portable install and upgrade, Debian install and removal,
fixture world installation, cancellation, server lifecycle and controls,
desktop rendering and the update button. The signed test envelope is supplied
only to the runner. This mode disables full downloads and omits installer
binaries from uploaded artifacts.

## Earlier release candidate

The [signed draft installation run](https://github.com/martig7/subway-builder-open-world/actions/runs/50531960257)
passed on Windows, Linux x64 and Linux ARM64 with 211 archives. The run
predates the fix. Those jobs do not launch Subway Builder.

With the updated development bundles, a hot reload followed by the return
to NEC_CP00_RP00 exhausted renderer memory during demand preparation.
After resuming the autosave in a fresh renderer, the switch from NEC_CP00_RP00
to NEC_CM01_RM01 reached simulation readiness with 921 active trains,
940 stations, 18,294 tracks and 54 routes. The paused clock and balance
matched. The live audit confirmed v8 exact reuse.

The [1.8.3 memory investigation](1.8.3-memory-investigation.md) records the
subsequent Japan V8 failure, two runtime fixes and 31 completed switches on
the updated development bundles. The running NEC test exercised the changed
payload restore in game. The hot reload return also passed. Full 3D road
indexing still approached the observed heap limit.

## Signed 0.8.0 packages

The release catalog at `f6d1c5e` covers runtime `4617384`. The Windows
setup and server carry timestamped signatures from the same self-signed
0.8.0 publisher, thumbprint `07842C89FCB784948E25ADB30E1B97122E925A5F`.
The catalog signature and signed SHA-256 list covering 49 files verified
locally. All 51 draft asset digests matched GitHub, including the checksum
list and its signature. The 29 map archives were unchanged.

* [Linux builds and Windows regression](https://github.com/martig7/subway-builder-open-world/actions/runs/50559316266)
  produced the Debian and portable packages for x64 and ARM64.
  [Mac manager builds](https://github.com/martig7/subway-builder-open-world/actions/runs/50559318516)
  passed on both architectures. The checksum signature does not establish
  Apple notarization or system trust for the Windows publisher.
* [Signed draft installation](https://github.com/martig7/subway-builder-open-world/actions/runs/50573789895)
  passed all six jobs. Windows checked the setup publisher and timestamp,
  launch snapshot, cancellation, resume, manager verification and packaged
  server health. Both Ubuntu 24.04 architectures installed the matching
  Debian package and verified real NEC and Japan installs, hashes, service
  health and uninstall isolation. Each platform reported 164 then 211 archives.
  An earlier draft run rejected a temporary tag mismatch on Linux. The final run
  used the restored `v0.8.0` tag and downloaded the updated files from scratch.
* Installer CI does not run Subway Builder. The separate
  [Windows gameplay checks](1.8.3-memory-investigation.md#signed-080-terrain-runs)
  used installed consumer scripts whose SHA-256 hashes matched the scripts
  in the respective signed release packages. The development NEC manifest
  uses `local.nec-corridor-open-world`. The packaged ID is
  `northeast-corridor-open-world`. Japan uses `local.japan-open-world` in both.
