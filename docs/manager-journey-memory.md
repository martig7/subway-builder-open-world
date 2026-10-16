# Manager journey ownership and tile-switch memory

Verified locally on 2026-10-16 with Japan Open World,
`local.japan-open-world`, built from `prototype/japan/mod`.

Tile staging now copies mutable World state while sharing immutable tile
bookmarks and the old derived network's heavy arrays. Separate network shells
isolate fare reconciliation and rollback. A detached adapter capture also serves
as the exact handoff verifier's expectation. Unknown captures are defensively
copied, and the native loader still receives an independent mutable payload.

The manager retains complete active-tile journey assignments in immutable,
disposable result generations. The renderer receives scalar commute summaries,
mode choices and the unchanged finance/capacity profile. Native demand cards
hydrate inspected paths into a 64-row view; coordinate queries read the manager
result. Bulk population iteration remains compact. Returning to native mode
hydrates every assignment before releasing tick interception. Navigation retires
the outgoing result without hydrating the outgoing tile. Native Saves remain the
sole authority for topology, clock, inventory and accounting.

## Repeated-switch comparison

Both controlled runs started in fresh game processes from the same paused save,
with Ultra enabled. The sequence was Fukuoka → Hiroshima → Fukuoka → Hiroshima
→ Fukuoka. Fukuoka has 56,281 population groups; Hiroshima has 37,519.

Protected save SHA-256:
`bda8c84960643e23b564bd523eacfc95666dc43f4e3353d2262efb9f28b721e2`.
The file hash remained unchanged.

| Switch destination | Before heap peak | After heap peak | Before private memory peak | After private memory peak |
| --- | ---: | ---: | ---: | ---: |
| Hiroshima | 2.03 GiB | 1.93 GiB | 4.02 GiB | 4.00 GiB |
| Fukuoka | 2.26 GiB | 2.14 GiB | 4.49 GiB | 4.29 GiB |
| Hiroshima | 2.37 GiB | 2.26 GiB | 4.79 GiB | 4.21 GiB |
| Fukuoka | 2.55 GiB | 2.49 GiB | 5.08 GiB | 4.54 GiB |

The largest sampled main-isolate heap peak fell **2.4%**. Renderer private memory
fell **10.5%**, or **548 MiB**, at its largest peak. Both controlled runs completed
all four switches without a renderer crash. Clock, wallet, lifetime ridership,
financial history, route financials, completed commutes and daily statistics
remained unchanged throughout the paused switch sequence.

Sampling used CDP `Runtime.getHeapUsage` and the verified renderer PID's Windows
private bytes, targeting 200 ms intervals without forced GC. Private memory
includes other renderer allocations and worker heaps; it must not be added to
the main-isolate heap measurement. Verification hashing ran in separate measurement
phases. Main-thread stalls delayed CDP samples by up to 16.5 seconds before and
12.7 seconds after, so the heap figures are observed peaks rather than a complete
high-water measurement.

An initial reload from an already-used renderer reported a crashed target before
the candidate journey handling became active. Both comparison runs were then
repeated in fresh processes. Preparation retries were allowed after the existing
`Native demand prepared allocation was superseded` condition, with both runs
waiting for full active assignments as well as completed handoff preparation.
This comparison makes no isolated startup-speed claim.

Renderer memory still grows across repeated switches. These changes reduce its
pressure; further retention profiling is needed to eliminate the remaining OOM
risk.

## Routing and accounting verification

A captured Fukuoka request from this save was replayed through the prior helper
and the new manager-owned result path, using identical demand, network, fares and
capacity inputs. All **56,281 complete assignments**, both directional mode
choices, and finance/capacity profiles matched exactly. The full assignment hash
was `06abe1676530835a1b5579d3813f03f034e2f4b3049de5687ca51874cc6ab24d`.
The combined input hash was
`ede75f709527e43e355285b187c7a324cbc0718416a210fdaa1045652b1289f9`.
Routing diagnostics were excluded from profile comparison.

Live demand-card hydration and native `calculatePaths` returned the same geometry
as their manager result. Returning to native mode hydrated all 56,281 assignments
and preserved the tested commute exactly, with no clock or accounting changes.

Separate 40-second accounting probes passed before and after the change. Revenue
matched the integrated forecast, expenses matched the full-network expense
profile, and wallet and ridership discrepancies were zero. The largest expense
rounding discrepancy was $0.000000037. Generated Native Save money and clock
matched the live state after flushing.

Validation passed: **1,458 platform tests, 7 Japan tests, and 46 native tests**.
Regression coverage includes rollback isolation, detached snapshot reuse, exact
helper output, bounded detail loading, stale-response rejection, native-mode
hydration, unavailable-result safety, HTTP origin checks and result retirement.

Private replay inputs, raw memory samples and accounting reports are kept in
the Git-ignored `.analysis/manager-memory` directory. The installed bundle's
SHA-256 is `7edfd54bbacdf60df1c364e372b08e3e23484df571b77c336caabb9c088c811d`.
The installed native server passed its HTTP 200 / version-header check.
