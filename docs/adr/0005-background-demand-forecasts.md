# Background demand forecasts keep the clock and accounting running

This supersedes ADR-0004's midnight routing barrier and its requirement to wait
for all destination finance work when a validated forecast is available.

Demand recalculation builds a replacement against fixed inputs. The previous
forecast continues to drive estimated income and ridership. Completion settles
the old rates to the current native clock before installing new rates. It never
recalculates already paid intervals. Network/demand revisions and native-session
guards reject obsolete results. Expenses continue to update at edit time.

The disposable compact forecast cache stores 24 hourly revenue totals, revenue
by route, and ridership grouped by origin and route set for each native tile and
the cross-demand stream. It stores no demand points, paths, population assignments,
balances, receipts, lifetime totals, or paid-through cursors. Its key validates
World identity, deterministic network/service, fares/rules, artifact identities,
and demand revisions. Moving train phases and the current clock are excluded.

Published cross-demand calculations also carry disposable, versioned receipts
for their scheduled costs, assigned paths, seat queues, and rejected transit
choices. The demand panel reads those exact results instead of rerouting against
live train phases. Receipts travel with the full derived-demand cache, remain
outside the World Record and Native Save, and retain neither routing graphs nor
seat ledgers. A resumed forecast restores its receipts before presenting details.

At map readiness, a matching compact forecast can enable cached ticks immediately;
assignments and full forecasts rebuild in the background. On a cache miss, a
compact active-city rate profile carried by that exact Native Save can bootstrap
Ultra. It is bound to the World, native session and tile, and contains rates only.
Older saves can derive these provisional rates from their saved directional mode
counts, fares and departure times, without routing or restoring a financial
timeline. Saved point overlays alone are insufficient. Missing fares fail closed.
When detailed paths are absent, total income and ridership remain available;
per-route attribution resumes with the completed forecast. Newly saved compact
rates retain that attribution without storing individual journey geometry.
Optional route statistics retain hourly directed-section passenger totals,
the fullest departure's load and time in each hour, and service/capacity metadata.
Active, inactive and cross-demand seat claims are combined before reduction, so
shared departures contribute their total load to a peak. The temporary departure
table is released after frame-budgeted reduction; individual reservations and
passenger identities never enter the compact forecast. Period denominators count
the shared scheduled service plus distinct occupied through departures retaining
an earlier phase across a frequency change or closure. These extra trains count
once across all demand sources. Repeated traversals of a directed section each
contribute offered capacity. Peak views compare each section's average utilization
across the native time-of-day periods and show its winning period. Offered
capacity includes empty services; averages divide total passengers by total
offered capacity, rather than averaging departure percentages or selecting the
fullest train. Ties use the earliest period. The Load view uses average passengers
per offered departure for Peak, while ordinary periods retain passenger totals.
Cached departure maxima remain backward-compatible auxiliary data and do not
determine Peak. Displayed percentages are not clamped at 100%. Boarding still
respects the rated native capacity; native same-tick double credit for alighting
passengers is not treated as a crowding policy.
The aggregate World statistics are stored once at the forecast root; independently
reduced source peaks cannot be added. Older cached rates remain valid while
versioned section statistics rebuild. These presentation totals never enter the
commute or finance ledger. The mod supplies the route Load and Utilization views during
Ultra and restores native views when it is disabled or unloaded. Train
punctuality remains unavailable during Ultra; no arrival samples are invented.
Older compact forecasts remain usable for income while section totals prepare.
Without either source of active rates, native simulation continues until the
active city's forecast is available.
The ordered World routing pass publishes that active profile after its normal
seat allocation. Ultra may then use its compact rates while inactive-city and
cross-city preparation continues, without starting a competing active-first
routing pass. This provisional profile is fenced to the loaded World, native
session, tile and load epoch. It never publishes unfinished background rates or
changes the player's pause/speed choice. If no active rates exist yet, requesting
Ultra records intent while native simulation continues.

The active cached owner settles its rates and current full-network expense
estimates during preparation, including when saving or disabling Ultra. The
complete forecast flushes the old active rates at replacement and catches up
only the unpaid inactive/cross interval. It cannot replay active income or costs.
The compact forecast owner tracks only the new session's unpaid background interval
and catches it up on first completion. Active native revenue is always excluded
from that background stream. Missing/corrupt derived data never restores money or
blocks loading a Native Save.

Once initialized, the compact forecast owns inactive native and cross-demand
income in both native and cached modes, avoiding the long world-routing queue.
Legacy World settlement never posts these streams concurrently. Cached simulation
separately owns active-tile income and all native expense estimates while enabled.
Native ledger actions remain the sole posting authority. Saving flushes both
forecast owners to the exact native clock; reopening starts fresh cursors at that
save's clock. A newer disk forecast cannot restore a newer financial timeline.

The manager prepares cross-demand route candidates with a bounded Node worker
pool. Two and four workers are supported, limited further by available cores
and memory. Seat allocation still follows the original stable chronological order,
including route alternatives and native reservations. Geography is not an
independent capacity partition. Native demand's capacity pass remains serial.
Worker heaps and concurrency are bounded, and workers terminate on completion or
failure.

Candidate preparation uses persistent workers and batches of 16 cohorts, retaining
one routing context and bounded search cache per worker. Native chronological
capacity allocation also yields progress every 16 cohorts before assignments are
published. Work order, seat ownership and fare arithmetic remain unchanged.

The Map rendering settings panel subscribes to transient manager progress: the
current stage, completed count, known stage total, elapsed time and last activity.
Stages without a known total show counts without a percentage. Notifications are
coalesced to avoid re-rendering for every fare quote. These scalar counters retain
no demand records or paths and are not saved. Completing a manager job does not
claim that World journey preparation has finished; publication and forecast-only
state remain visible separately. Active work takes precedence over a prior error.

There is no whole-job deadline: a routing worker fails after two minutes without
completing a cohort, upload/output phases after three minutes without progress,
and a fare window after one minute without a reply. Repeated progress positions cannot
extend the client lease. A stall fails the replacement explicitly and preserves
the previous rates; it never skips a route or commuter. The control reports the
background failure while Ultra continues using those rates.

Authoritative native fare quotes use a four-batch window with 64 requests per
batch. Replies may arrive out of order, but sequence, count, and request keys must
match. The shared station table is transmitted once. Renderer replies are bounded
independently from result parsing; a failed reply fails the job.

With manager demand processing enabled, detailed active-tile journey assignments
belong to immutable, disposable manager result generations. A result handle is
bound to its native session, tile, and exact evaluation key. The renderer receives
the unchanged finance/capacity profile and per-pop scalar commute summaries;
point overlays retain both directional mode counts. It does not retain every
journey's geometry or build a second path-by-coordinate cache. Native demand cards
load inspected populations into a bounded 64-row view; path queries read the same
manager result. Bulk Map iteration and ordinary Native Saves contain compact
commute summaries while Ultra is enabled. Detailed cached paths are disposable,
not additional save authority. Native Save balances, topology, demand points,
population, and mode counts retain their existing ownership.

Returning to native simulation hydrates every assignment from bounded chunks
before releasing the tick interception. An unavailable or superseded result
keeps cached accounting active instead of running native simulation with partial
journeys. Tile handoff and disposal release the outgoing generation without
hydrating an about-to-be-unloaded tile. Late detail responses cannot publish into
another tile or save. Normal retirement deletes its exact manager handle; orphan
generations have an eight-result disk retention bound. The browser-worker path
continues to publish complete local assignments when manager processing is off.

Tile staging reuses a detached native capture as its exact verifier expectation.
Unknown adapters are defensively copied; the production adapter registers only
snapshots it has already detached. The native loader still receives a separate
mutable copy, and main-process crash recovery remains ephemeral. The staging
draft borrows the previous derived network's heavy arrays and immutable tile
bookmarks until replacing the source bookmark and network from the new capture.
It owns separate network/native-state shells so fare reconciliation cannot edit
the prior World during a failed stage. Mutable World state remains isolated.

Verification includes exact routing/result hashes for the same captured input,
two-versus-four-worker timing, a pending-work clock regression, old/new forecast
interval accounting, active/background ownership exclusion, native save flushing,
older-save reopening, foreign-session rejection, and retryable posting failures.
