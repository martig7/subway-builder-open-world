"""Real-osmium regression tests; execute in the pinned Depot image."""
import gzip
import hashlib
import json
from pathlib import Path
import shutil
import sqlite3
import subprocess
import tempfile
import unittest
import xml.etree.ElementTree as ET


@unittest.skipUnless(shutil.which("osmium"), "requires the pinned Depot/osmium runtime")
class DepotSnapshotTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        from open_world_map_creator.maps.depot_snapshot import SnapshotMapGen
        cls.generator_class = SnapshotMapGen

    def sources(self, root, *, deleted=False):
        files = []
        for index, version in enumerate((1, 2)):
            path = root / f"state-{index}.osm"
            location = 'lat="37" lon="-84.4"' if not (deleted and version == 2) else ''
            visible = 'false' if deleted and version == 2 else 'true'
            path.write_text(
                '<osm version="0.6">'
                f'<node id="1" version="{version}" visible="{visible}" timestamp="2026-10-0{version}T00:00:00Z" {location}/>'
                '<node id="2" version="1" visible="true" timestamp="2026-10-01T00:00:00Z" lat="37.1" lon="-84.3"/>'
                '</osm>', encoding="utf-8")
            target = path.with_suffix(".osm.pbf")
            # PBF snapshot writers omit visibility bits. Keep them in this
            # synthetic fixture so a deletion remains an actual tombstone.
            subprocess.run(["osmium", "cat", str(path), "-f", "pbf,history=true", "-o", str(target)],
                           check=True, capture_output=True)
            files.append(target)
        return files

    def merge(self, root, sources):
        generator = self.generator_class.__new__(self.generator_class)
        generator.city = "NW00"
        generator.city_dir = str(root)
        generator.osmpbf = list(map(str, sources))
        generator._merge_osmpbf_files()
        return Path(generator.osmpbf)

    def test_overlapping_versions_produce_extractable_current_snapshot(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            sources = self.sources(root)
            hashes = [hashlib.sha256(path.read_bytes()).hexdigest() for path in sources]
            merged = self.merge(root, sources)
            extracted = root / "tile.osm.pbf"
            result = subprocess.run([
                "osmium", "extract", "--strategy", "smart", "--bbox", "-85,36,-83,38",
                str(merged), "-o", str(extracted)], capture_output=True, text=True)
            self.assertEqual(result.returncode, 0, result.stderr)
            xml = subprocess.check_output(["osmium", "cat", str(extracted), "-f", "osm"])
            nodes = ET.fromstring(xml).findall("node")
            self.assertEqual([(node.get("id"), node.get("version")) for node in nodes], [("1", "2"), ("2", "1")])
            self.assertEqual(hashes, [hashlib.sha256(path.read_bytes()).hexdigest() for path in sources])

    def test_latest_deletion_is_not_resurrected(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            merged = self.merge(root, self.sources(root, deleted=True))
            xml = subprocess.check_output(["osmium", "cat", str(merged), "-f", "osm"])
            self.assertEqual([node.get("id") for node in ET.fromstring(xml).findall("node")], ["2"])

    def test_empty_us_water_cell_keeps_valid_index_and_base_tiles(self):
        from open_world_map_creator.maps.building_boundary import decode_index
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            (root / "output").mkdir()
            source = self.sources(root)[0]
            generator = self.generator_class(
                city="NW00", bbox=[-80, 43, -79, 44],
                osmpbf=str(source), outputdir=str(root / "output"),
                create_building_foundations=False, create_ocean_foundations=False,
                cities=["city"], suburbs=["village"], neighborhoods=["locality"],
                cleanup_files=False, ncores=1, RAM=1, verb=False)
            city = Path(generator.city_dir)
            buildings = city / "buildings.geojson"
            generator.city_osmpbf = str(source)
            generator.extract_osm_buildings()
            first_export = buildings.read_bytes()
            generator.extract_osm_buildings()
            self.assertEqual(buildings.read_bytes(), first_export)
            self.assertEqual(json.loads(first_export)["features"], [])
            generator.process_buildings()
            header, arrays = decode_index(gzip.decompress((city / "buildings_index.bin.gz").read_bytes()))
            self.assertEqual(header["buildings"], 0)
            self.assertEqual(header["rings"], 0)
            self.assertEqual(header["coords"], 0)
            self.assertEqual(header["cells"], 0)
            self.assertEqual(list(arrays["buildingRings"]), [0])
            self.assertEqual([header[key] for key in ("minLon", "minLat", "maxLon", "maxLat")], generator.bbox)
            generator._generate_building_tiles()
            with sqlite3.connect(generator.buildings_mbtiles) as connection:
                self.assertEqual(connection.execute("SELECT count(*) FROM tiles").fetchone()[0], 0)
            base = root / "base.geojson"
            base.write_text(json.dumps({"type": "FeatureCollection", "features": [
                {"type": "Feature", "properties": {"fixture": "base-water"},
                 "geometry": {"type": "Point", "coordinates": [-79.5, 43.5]}}
            ]}), encoding="utf-8")
            base_tiles, merged = root / "base.mbtiles", root / "merged.mbtiles"
            subprocess.run(["tippecanoe", "-o", str(base_tiles), "--layer=water", "-Z0", "-z0", str(base)],
                           check=True, capture_output=True)
            subprocess.run(["tile-join", "-o", str(merged), str(base_tiles), generator.buildings_mbtiles],
                           check=True, capture_output=True)
            decoded = subprocess.check_output(["tippecanoe-decode", str(merged), "0", "0", "0"])
            self.assertIn(b'"base-water"', decoded)
            unlabeled = city / "NW00-nolabels.pmtiles"
            generator._update_mbtiles_metadata(str(merged))
            converted = subprocess.run(["pmtiles", "convert", str(merged), str(unlabeled)], capture_output=True)
            self.assertEqual(converted.returncode, 0, converted.stderr.decode())
            generator.add_labels()
            self.assertEqual((city / "NW00.pmtiles").read_bytes(), unlabeled.read_bytes())
            # A water cell can still contain a named point. Keep real labels
            # on the normal Depot path instead of treating it as empty.
            labeled = root / "labeled.osm"
            labeled.write_text('<osm version="0.6"><node id="10" version="1" lat="43.5" lon="-79.5">'
                               '<tag k="place" v="city"/><tag k="name" v="FixturePlace"/>'
                               '</node></osm>', encoding="utf-8")
            labeled_pbf = labeled.with_suffix(".osm.pbf")
            subprocess.run(["osmium", "cat", str(labeled), "-o", str(labeled_pbf)], check=True, capture_output=True)
            generator.city_osmpbf = str(labeled_pbf)
            (city / "NW00.pmtiles").unlink()
            generator.add_labels()
            labels = subprocess.check_output(["tippecanoe-decode", str(city / "NW00.mbtiles")])
            self.assertIn(b'"FixturePlace"', labels)


if __name__ == "__main__":
    unittest.main()
