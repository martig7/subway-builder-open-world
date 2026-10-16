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

At map readiness, a matching compact forecast can enable cached ticks immediately;
assignments and full forecasts rebuild in the background. A genuine cache miss
leaves native simulation running until the active city's forecast is available.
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

Authoritative native fare quotes use a four-batch window with 64 requests per
batch. Replies may arrive out of order, but sequence, count, and request keys must
match. The shared station table is transmitted once. Renderer replies are bounded
independently from result parsing; a failed reply fails the job.

Verification includes exact routing/result hashes for the same captured input,
two-versus-four-worker timing, a pending-work clock regression, old/new forecast
interval accounting, active/background ownership exclusion, native save flushing,
older-save reopening, foreign-session rejection, and retryable posting failures.
