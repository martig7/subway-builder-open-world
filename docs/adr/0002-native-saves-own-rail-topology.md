---
status: accepted
---

# Native saves own rail topology

Native Saves are the sole durable authority for rail topology as well as finance. A World Record contains only navigation and off-tile simulation state; tile changes copy the live native network in memory and ordinary save loads rebuild runtime projections and caches from the loaded Native Save. We reject durable sidecar topology, clipped-save migration, and crash-recovery topology journals because they create a competing authority and permanent complexity for obsolete or one-time recovery cases.

Players create, name, select, and load saves through Subway Builder's native save UI. The mod does not maintain a parallel save catalog, saved-world browser, or user-selectable canonical lineage. Save Bindings remain mod-owned because they reconnect a loaded Native Save to its finance- and topology-blind World Record. Legacy catalog and canonical-lineage records may remain in storage for rollback, but current runtimes ignore them.

City discovery is not a Native Save load boundary. StoreInitializer announces a
city using temporary state before applying the selected save. Only native
game-loaded/game-init observations authorize ordinary World adoption, scoped to
that native session and city and cleared on game end. A retained World runtime
must reload the selected save after game end; its idempotent boot cannot replace
an already initialized World. Tracked tile navigation verifies its own native
handoff separately.

Ordinary Native Saves still contain the game's compressed active-city demand.
The mod strips full demand from its internal tile snapshots, not ordinary saves.
Sparse extension records and their immutable checkpoint manifests live in mod
storage; the Native Save carries the exact checkpoint reference. A save with no
reference starts with no saved extensions. A referenced but missing or foreign
checkpoint remains a recovery error: current overlay totals cannot establish
the selected save's extension ownership, growth ledger, or cross-tile state.
Disposable routing caches and compact revenue forecasts are separate from those
authoritative extension records.
