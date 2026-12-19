# Subway Builder Open World installer and tile server

This directory contains the native Windows release path shared by Open World
consumers. Setup reads one signed release catalog and lets the user choose which
World to install.

Linux has a self-contained desktop installer/manager with `.deb` and portable
`.tar.gz` packages for x64 and ARM64. See [Linux installation](linux/README.md).
Linux and macOS share `OpenWorld.UnixBackend` for signed downloads, transactional
installation, receipts, and server lifecycle; platform paths and native UI remain
separate. GitHub Actions verifies the packaged Linux application, native service,
processing helper, GUI, and real catalog-owned NEC/Japan packages.

The tile server itself is cross-platform. `scripts/Publish-StandaloneTileServers.ps1`
produces self-contained Windows x64, macOS Apple Silicon, and macOS Intel ZIPs.
See `docs/manual-installation.md` for the temporary manual setup path.

Installed Worlds register their tile packages with one per-user PMTiles service
on port `8799`. Starting, repairing, or installing a World restarts that verified
service with the union of every registered World's tile IDs. Uninstalling one
World removes only its registration and packages, then hands the service to a
remaining installed manager when it was already running.

- `OpenWorld.Installer` is the WPF setup/manager executable.
- `OpenWorld.TileServer` is the independent loopback PMTiles server executable.
- `OpenWorld.Release` validates signed release manifests, downloads and verifies
  assets, and installs ZIPs into scoped per-user targets.
- `OpenWorld.ReleasePackager` produces one flat Railyard mod ZIP, one signed
  support package, and independently repairable data ZIPs for a selected World.

## Experimental save writer

The mod supplies the game's actual `getCurrentSaveFolder` result to
`POST /_prototype/save/status`, including Steam-managed and default folders.
The server enables the writer on discovery and returns a folder binding used
throughout the upload. Discovery remains available after folder-access failures
and settings changes; each save refreshes the binding after a server restart.
Without a game-supplied directory, settings select a custom folder or the
standalone default `Documents/SubwayBuilder/saves`. An explicit
`--save-prototype-root` takes precedence. Update both the mod and server for
`native-save-location-v2`; a new mod rejects an older server that cannot bind
the native folder. Save-status access uses the same trusted-game/control-token
checks as uploads. See [the writer guide](../../docs/prototypes/tile-server-save-writer.md).

The public setup path does not invoke PowerShell. PowerShell is used only by the
maintainer-side release script to create/reuse a self-signed code-signing
certificate and sign the produced executables and release manifest.

## Debug recorder

In the Windows manager, select **Record game diagnostics** to retain renderer
memory and activity samples in the shared tile server. **Open recordings** opens
`<log-root>/renderer-debug`. The setting is off by default, persists at
`<state-root>/renderer-debug-recorder.json`, and survives server restarts. Closing
the manager does not stop recording while the tile server runs. Recordings
rotate at eight files of 8 MiB each (64 MiB total); disabling preserves the files.

The loopback server exposes `renderer-debug-recorder-v1` through:

- `GET /_diagnostics/recorder`: bounded status, including enabled, last sample,
  current file, record count, write error, V8 heap and latest autosave window.
  Responses are never cached. Debugger port and browser endpoint stay private in
  the local helper state; this endpoint does not publish them.
- `POST /_diagnostics/recorder/sample`: at most 32 KiB of allowlisted scalar
  diagnostics. Short event/activity lists are capped at 16 entries. It accepts
  the game's file/custom-app origin and rejects ordinary website origins.
- `POST /_control/recorder`: `{"enabled":true}` or `{"enabled":false}`, requiring
  the current `X-PMTiles-Control-Token`. The manager first verifies the server
  instance against its managed state file and expected protocol header.

The mod discovers the switch every five seconds while off, then uploads at most
once per second with one request in flight and a three-second timeout. The
server samples game process memory independently once per second while enabled,
so process measurements survive a frozen or crashed renderer. A separate sampler
reads scalar V8 heap usage through CDP after a managed diagnostic launch. It uses
one request at a time, a three-second deadline, 128 KiB response limit and bounded
retry delay. With a two-second minimum interval it also samples up to 64 related worker sessions,
with workers left running. Isolate identities prevent double counting and reset
peak/save history after a renderer replacement reuses its browser target ID.
Worker readings use `worker-v8-heap-v2` and include a bounded script URL and
Chromium target title beside each isolate ID. One browser metadata query per
worker sweep fills identities that were empty when the worker first attached;
it does not execute worker code or pause a busy worker. Only targets already
attached to the selected game page are retained. These identities survive a
crash in the same rotating JSONL recording as their heap measurements.
V8 usage, allocated heap pages and backing storage remain separate; stale/unavailable
readings supply no main-isolate headroom. The manager distinguishes the main heap
from worker usage and the sum of measured heap allocations; it does not present
the main heap's limit margin as renderer-wide free space. It shows observed save
peaks, including summed allocation peaks, and sampling
gaps, using at most 600 scalar readings to match delayed save-boundary uploads.
This does not change the game's heap limit, retain game/save objects, or force
collection. See [the diagnostics guide](../../docs/autosave-and-renderer-memory.md) for
measurement limits and live verification. Existing standalone collectors remain
available for explicit CDP investigations but are unnecessary for this recorder.

### Native crash logs (Windows)

The enabled recorder also tails the game's `logs/metro-maker-current.log`,
resolving `customSavesDirectory` from the bounded game settings file. It archives
32 KiB per second at most, preserving offsets and explicitly marking skipped
backlog or replaced files. Console history therefore survives renderer reloads
and the game's next log rotation within the existing 64 MiB archive budget.

For native output and precise memory measurements, save and close Subway Builder,
then select **Launch game with diagnostics** in the manager. The instance-authenticated
`POST /_control/recorder/launch-game` endpoint launches the installed Windows game
with `--enable-logging=file`, `--log-file`, `--log-level=1`,
`--enable-precise-memory-info`, `--remote-debugging-address=127.0.0.1`,
`--remote-debugging-port=0`, and `ELECTRON_ENABLE_STACK_DUMPING=1`.
The helper discovers the fresh ephemeral endpoint from `DevToolsActivePort`;
the sampler validates the browser session ID and selects the game page on that
loopback port. No fixed debug port or remote-origin bypass is added.
It refuses while any `game` process is running;
it never terminates the game. This starts recording and needs a full game launch,
not a mod reload. `X-OpenWorld-Native-Logs: native-crash-logs-v2` and the status
response's `nativeCapture` object expose availability and capture health.

A single independent helper drains stdout/stderr in 4 KiB chunks into a bounded
64-chunk queue and tails Chromium's native file once per second. It keeps running
through renderer, manager, and tile-server restarts. A private versioned copy in
`<state-root>/native-capture` avoids locking the installed server during updates.
PID, executable path, and process start time validate its status. The helper exits
when the game main process closes; inherited child pipes receive three seconds to
finish. The checkbox stops the server's memory/console archive, while native
logging continues until the game closes because its flags are startup settings.

Native files are under `<log-root>/renderer-debug/native`: `captured` holds four
4 MiB JSONL files with UTC timestamps, source, offset and text; `chromium.log`
and `chromium.previous.log` preserve raw output. At 8 MiB, the helper copies the
last 8 MiB and truncates the live file, preserving Chromium's inherited append
handle. Raw logs can briefly exceed the target between one-second polls; writes
concurrent with truncation can be omitted and rotation is marked in the archive.
This adds about 32 MiB of rolling history. Disk failures and dropped queue chunks
are reported without retaining an unlimited backlog or blocking pipe drainage.
No native logging can promise a trace for a crash that emits none. Crashpad may
still terminate without a usable stack. Scalar heap queries use the V8 inspector;
no heap dump, heap-limit change, or game-bundle modification is included.

## Development

```powershell
$env:DOTNET_CLI_HOME = Join-Path $env:TEMP 'nec-open-world-dotnet'
dotnet run --project tests/OpenWorld.Native.Tests/OpenWorld.Native.Tests.csproj -c Release
dotnet build src/OpenWorld.Installer/OpenWorld.Installer.csproj -c Release
```

Launching the normal development build without a signed release catalog opens
an interface preview containing Northeast Corridor and Tokyo–Kanagawa. Selecting
a World updates its measured size, destinations, package count, and server port.

To exercise a signed setup build without uploading its packaged assets, keep the
setup executable and generated assets together and open setup normally. It uses
the containing folder when every catalog asset is present. `--asset-root
<release-folder>` can select a different folder. Setup still enforces every size
and SHA-256 value from the signed release catalog.

## Release

Before publishing, complete the [in-game release checks](../../docs/in-game-release-checks.md)
on the candidate bundles. Record the commit, bundle hashes, routes and failures
alongside the installer CI results. Repeat affected checks after a rebuild.

The release command builds Northeast Corridor (164 tiles in 17 map downloads) and includes Japan
(47 prefecture tiles) when `-JapanModRoot` and `-JapanTileRoot` are supplied.
Tokyo–Kanagawa remains an optional compatibility consumer. Each release build replaces only its packaged manifest identity,
verifies the requested semantic version, and declares
`dependencies.subway-builder`; each JavaScript bundle remains the same consumer
build used by its development mod.

```powershell
./scripts/Publish-NecWindowsRelease.ps1 `
  -ReleaseAssetBaseUrl https://github.com/OWNER/REPO/releases/download/v0.8.0 `
  -NecModRoot ../../../prototype/nec-corridor/mod `
  -NecTileRoot ../../../prototype/nec-corridor/generated/mod/tiles `
  -JapanModRoot ../../../prototype/japan/mod `
  -JapanTileRoot ../../../prototype/japan/generated/mod/tiles `
  -Output ../../../prototype/nec-corridor/generated/release/v0.8.0
```

The first run creates a five-year RSA code-signing certificate in the current
user certificate store. The public certificate is exported as `publisher.cer`;
the private key is never written into the repository or release directory.
Windows will still describe the publisher as self-signed/untrusted unless the
user independently trusts that certificate. The release page must say this
plainly and publish the certificate thumbprint and SHA-256 checksums.

The script generates `release-body.md` with a single-file download instruction,
the setup executable's exact size and SHA-256, the additional download and disk
requirements, and the self-signed certificate identity. Use that generated text
for the GitHub release description.

To build standalone server packages using the repository's central version:

```powershell
./scripts/Publish-StandaloneTileServers.ps1 `
  -Output ../../../prototype/nec-corridor/generated/release/tile-server
```

The Windows binary is signed with the same self-signed publisher certificate as
setup. The placeholder macOS binaries are unsigned and must be signed and
notarized on macOS before they can provide a normal Gatekeeper experience.

### Release verification before publication

Japan keeps manifest ID `local.japan-open-world`, including existing saves and
installed-world registration. Setup offers NEC and Japan independently. Both
use the shared service on port 8799. Stored native route indexes/binaries ship
with every tile; the world-wide cross-route archive ships with the initial tile.

The packager splits NEC into eight ZIPs and Japan into twelve ZIPs and rejects a
part over 1.9 GB before compression. Every ZIP has a bounded tile allowlist and
recorded byte size/SHA-256. Packaging never regenerates geography or demand.

`release-envelope.json` contains only the signed catalog and public certificate,
using the same bytes embedded by Windows setup. Copy it into
`src/OpenWorld.MacBackend/release-envelope.json` before committing the candidate.
The macOS workflow can download it directly from a draft release by supplying
`release_tag: v0.7.0`; its GitHub token allows draft asset access. The workflow
builds/mounts the DMG and runs a full install, file verification, service health,
and uninstall for **every** catalog world on both Apple Silicon and Intel.
The local asset folder still requires catalog sizes and hashes; it bypasses no
verification. UI screenshots and diagnostics are retained as workflow artifacts.

Windows real-asset verification uses an isolated fresh scratch directory:

```powershell
dotnet run --project tests/OpenWorld.Native.Tests -c Release -- `
  --release-smoke D:/OpenWorldReleases/v0.7.0 D:/OpenWorldReleases/smoke-v070
```

Keep the GitHub release draft pending an explicit publication request, even after
these checks pass. Neither workflow publishes
it automatically. macOS artifacts are ad-hoc signed, not notarized.

### Preview update discovery without publishing

Both managers share the public stable-release check. Windows offers to open the
release page when a newer version exists; Mac now checks and offers the same
action. Drafts and prereleases are excluded, and equal/older versions do not
prompt. HTTP failures remain visible rather than reporting success.

Run `node tools/preview-release-update.mjs` from the repository root. It serves
the current `VERSION` at `http://127.0.0.1:8193/releases/latest`. Set
`OPEN_WORLD_UPDATE_TEST_URL` to that URL only in the environment of the manager
being tested, then click **Check for updates**. This simulates the metadata
GitHub will return after publication; the actual GitHub release stays draft.
The override accepts only HTTP loopback URLs and never changes asset verification.
Stop the preview process and clear the variable after testing. With no override,
the manager continues using GitHub's `/releases/latest` endpoint.

The native and Mac suites exercise a real local HTTP response from v0.6.0 to
v0.7.0, plus current/older releases, drafts, prereleases, invalid responses,
cancellation and HTTP errors. Windows additionally invokes the WPF update button
and checks its offered release page and displayed result.

