# Open World 0.8.0 release verification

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
tile IDs. The test run passed 1,545 platform and fixture tests, 21 NEC tests,
8 Japan tests and 46 Windows native tests. Native tests used Debug to avoid
replacing the live Release server executable.

The existing publisher certificate was unavailable on the test machine.
Before publishing, run the [Windows release workflow](../open-world-platform/native/README.md#release)
with the intended publisher certificate, verify the signed setup against
the signed catalog and repeat the installed update check. Regenerate support
archives and checksums after signing. Keep local test saves out of the release.
