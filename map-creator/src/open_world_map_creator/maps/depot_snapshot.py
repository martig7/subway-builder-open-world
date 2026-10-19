"""Keep Depot's map processing on one visible OSM version per object.

State extracts can overlap while containing different revisions of shared OSM
objects. A plain merge preserves those versions; spatial extraction requires a
snapshot. Use the same history merge/time-filter sequence as OSRM preparation.
"""
import os
from pathlib import Path

from depot.maps import MapGen

OSM_SNAPSHOT_REVISION = "latest-visible-osm-v1"


class SnapshotMapGen(MapGen):
    def _merge_osmpbf_files(self):
        root = Path(self.city_dir)
        stem = self.city.lower() + "-merged-source"
        history = root / (stem + ".osh.pbf")
        pending = root / (stem + ".pending.osm.pbf")
        output = root / (stem + ".osm.pbf")
        print(f"[osm-snapshot] {OSM_SNAPSHOT_REVISION} city={self.city} inputs={len(self.osmpbf)}", flush=True)
        self._run_command(["osmium", "merge", "--with-history", *self.osmpbf,
                           "-o", str(history), "--overwrite"])
        self._run_command(["osmium", "time-filter", str(history), "-o", str(pending), "--overwrite"])
        os.replace(pending, output)
        self.osmpbf = str(output)
        history.unlink()
