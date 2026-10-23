Vermont map mod 0.1.1

This mod adds one native city named Vermont: Northeast Corridor grid cell 1,4
(NEC_CP01_RP04), around Burlington and Montpelier. It is the grid cell, not the
whole state. City/save code: VERMONT. Build marker: vermont-map-only-v2-greenspace.

REQUIREMENT
The existing Subway Builder Open World app must already have NEC_CP01_RP04
installed and serve it on http://127.0.0.1:8799. Its existing native city data
must be installed in cities/data/NEC_CP01_RP04. Use the app's existing Start
button for its tile server. The Open World gameplay mod can be disabled.

No additional app, installer, server, data download or server configuration is
included. If the existing app does not have this cell, this mod alone cannot
provide the map. An older NEC installation may not contain grid cell 1,4.

INSTALL
Extract manifest.json, index.js and this README into a folder named gcm.vermont
inside Subway Builder's mods folder:
  Windows: %APPDATA%\metro-maker4\mods\gcm.vermont
  macOS: ~/Library/Application Support/metro-maker4/mods/gcm.vermont
Enable Vermont in the game, reload mods/restart, and start a new Vermont city.
Subway Builder 1.7.x is required. Use native game saves as usual.

This mod registers the city and binds its map/data to the existing app. Its
map styling includes the native parks and a small, embedded vegetation mask
clipped to this cell, shown below zoom 10; native parks supply close-up detail.
Both follow the native park color and recover after
theme changes. Other cities keep their own styling.
It adds no World navigation, cross-tile demand, simulation patches, finance
changes, save handling, workers, timers or panels. Demand is the existing
cell-local native demand; cross-cell commutes are not added.

SERVER CHECK (optional)
Open http://127.0.0.1:8799/_health and confirm tileIds contains NEC_CP01_RP04.
http://127.0.0.1:8799/NEC_CP01_RP04/0/0/0.mvt must return a nonempty tile.
The supported existing server identifies itself with the HTTP header
X-PMTiles-Server-Version: native-pmtiles-directory-v4.

Map data: OpenStreetMap contributors (ODbL). Existing native demand: US Census
LODES, as packaged by Open World. Vegetation: NASA EOSDIS GIBS, MODIS MCD12Q1
v061 (2023), processed by Open World. The embedded mask is decorative, coarse
forest/vegetation shading, not detailed land cover. It is not used by gameplay.
This ZIP contains no PMTiles or demand datasets.

DEVELOPMENT
The pinned vegetation clip can be reproduced with the map-creator Python
environment (Shapely installed), from the repository root:
  python -m open_world_map_creator.tile_vegetation --world worlds/nec-corridor --tile NEC_CP01_RP04 --output mods/vermont/assets/vegetation.geojson
Set PYTHONPATH=map-creator/src first. Update map.json's vegetationSha256 only
after reviewing the output. npm run build embeds that checked artifact in the
single index.js; players do not need Python, Node, or any additional setup.
