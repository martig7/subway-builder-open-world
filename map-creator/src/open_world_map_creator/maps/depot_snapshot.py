"""Keep Depot's map processing on one visible OSM version per object.

State extracts can overlap while containing different revisions of shared OSM
objects. A plain merge preserves those versions; spatial extraction requires a
snapshot. Use the same history merge/time-filter sequence as OSRM preparation.
Keep empty building assets valid for water cells without passing missing paths
to Mapshaper.
"""
from contextlib import closing
import gzip
import json
import os
from pathlib import Path
import shutil
import sqlite3
import subprocess

from depot.maps import MapGen

OSM_SNAPSHOT_REVISION = "latest-visible-osm-v1"
EMPTY_BUILDINGS_REVISION = "empty-buildings-v1"
EMPTY_LABELS_REVISION = "empty-labels-v1"


class SnapshotMapGen(MapGen):
    def extract_osm_buildings(self):
        root = Path(self.city_dir)
        pbf = root / (self.city.lower() + "-buildings.osm.pbf")
        output = root / "buildings.geojson"
        pending = root / "buildings.pending.geojson"
        self._run_command(["osmium", "tags-filter", str(self.city_osmpbf),
                           "n/building=*", "w/building=*", "-o", str(pbf), "--overwrite"])
        pending.unlink(missing_ok=True)
        self._run_command(["ogr2ogr", "-f", "GeoJSON", str(pending), str(pbf),
                           "multipolygons", "-where", "building IS NOT NULL"])
        os.replace(pending, output)
        self.buildings_geojson = str(output)

    def _empty_buildings(self):
        if self.buildings_geojson is None:
            return False
        path = Path(self.buildings_geojson)
        # Empty OGR exports contain only the collection header. Avoid loading
        # a large urban export into Python just to detect this case.
        if path.stat().st_size > 65536:
            return False
        data = json.loads(path.read_text(encoding="utf-8"))
        return data.get("type") == "FeatureCollection" and data.get("features") == []

    def process_buildings(self):
        if not self._empty_buildings():
            return super().process_buildings()
        from .building_boundary import encode_index, sections
        import numpy as np

        print(f"[osm-buildings] {EMPTY_BUILDINGS_REVISION} city={self.city}", flush=True)
        root = Path(self.city_dir)
        empty = {"type": "FeatureCollection", "features": []}
        (root / "buildings_cleaned.json").write_text(json.dumps(empty), encoding="utf-8")
        header = dict(magic=0x49424253, version=1, flags=0, reserved=0,
                      buildings=0, cols=0, rows=0, rings=0, coords=0, cells=0,
                      refs=0, osmIds=0, cellSize=.0009, maxDepth=0,
                      **dict(zip(("minLon", "minLat", "maxLon", "maxLat"), self.bbox)))
        layout, _ = sections(header)
        arrays = {name: np.zeros(count, dtype=dtype) for name, (_, dtype, count) in layout.items()}
        binary = bytes(encode_index(header, arrays))
        (root / "buildings_index.bin").write_bytes(binary)
        (root / "buildings_index.bin.gz").write_bytes(gzip.compress(binary, mtime=0))
        legacy = json.dumps(dict(cs=.0009, bbox=self.bbox, grid=[0, 0], cells=[],
                                 buildings=[], stats=dict(count=0, maxDepth=0)), separators=(",", ":")).encode()
        (root / "buildings_index.json").write_bytes(legacy)
        (root / "buildings_index.json.gz").write_bytes(gzip.compress(legacy, mtime=0))

    def _empty_building_overlay(self, layer, field):
        path = Path(self.city_dir) / (layer + ".mbtiles")
        path.unlink(missing_ok=True)
        metadata = dict(name=layer, type="overlay", format="pbf", version="1",
                        bounds=",".join(map(str, self.bbox)), minzoom="12", maxzoom=str(self.maxzoom),
                        json=json.dumps({"vector_layers": [{"id": layer, "fields": {field: "Number"},
                                                            "minzoom": 12, "maxzoom": self.maxzoom}]}))
        with closing(sqlite3.connect(path)) as connection:
            connection.executescript("CREATE TABLE metadata (name TEXT PRIMARY KEY, value TEXT);"
                                     "CREATE TABLE tiles (zoom_level INTEGER, tile_column INTEGER, tile_row INTEGER, tile_data BLOB);"
                                     "CREATE UNIQUE INDEX tile_index ON tiles (zoom_level, tile_column, tile_row);")
            connection.executemany("INSERT INTO metadata VALUES (?, ?)", metadata.items())
            connection.commit()
        return str(path)

    def _generate_building_tiles(self):
        if not self._empty_buildings():
            return super()._generate_building_tiles()
        self.buildings_zoom_geojson = str(Path(self.city_dir) / "buildings_zoom.geojson")
        Path(self.buildings_zoom_geojson).write_text(json.dumps({"type": "FeatureCollection", "features": []}), encoding="utf-8")
        self.buildings_mbtiles = self._empty_building_overlay("buildings", "height")
        if self.create_building_foundations:
            self.buildings_foundations_mbtiles = self._empty_building_overlay("foundations", "foundationDepth")

    def add_labels(self):
        try:
            return super().add_labels()
        except RuntimeError as error:
            failed = error.__context__
            root = Path(self.city_dir)
            # Depot wraps Tippecanoe's empty-input exit. Recover only that
            # exact labels command, after checking its exported geometries.
            if not (isinstance(failed, subprocess.CalledProcessError) and failed.returncode == 110
                    and isinstance(failed.cmd, list) and failed.cmd[0] == "tippecanoe"
                    and str(root / (self.city + "-onlylabels.pmtiles")) in failed.cmd):
                raise
            from shapely.geometry import box, shape
            bounds = box(*self.bbox)
            for name in ("cities", "suburbs", "neighborhoods"):
                data = json.loads((root / (name + ".geojson")).read_text(encoding="utf-8"))
                if data.get("type") != "FeatureCollection" or not isinstance(data.get("features"), list):
                    raise
                for feature in data["features"]:
                    geometry = feature.get("geometry")
                    if geometry is not None and shape(geometry).intersects(bounds):
                        raise
            source = root / (self.city + "-nolabels.pmtiles")
            pending = root / (self.city + ".pending.pmtiles")
            shutil.copyfile(source, pending)
            os.replace(pending, root / (self.city + ".pmtiles"))
            print(f"[osm-labels] {EMPTY_LABELS_REVISION} city={self.city}", flush=True)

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
