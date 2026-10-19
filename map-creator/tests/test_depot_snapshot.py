"""Real-osmium regression tests; execute in the pinned Depot image."""
import hashlib
from pathlib import Path
import shutil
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


if __name__ == "__main__":
    unittest.main()
