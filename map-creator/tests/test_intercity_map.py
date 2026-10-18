import unittest

from open_world_map_creator.demand.intercity_map import compile_intercity


class IntercityMapTests(unittest.TestCase):
    def setUp(self):
        self.config = {"schemaVersion": 1, "labelLayers": ["city_labels"], "maxCatchmentKm": 50}
        self.labels = [
            {"name": "A", "layer": "city_labels", "lon": 139, "lat": 35},
            {"name": "B", "layer": "city_labels", "lon": 139.3, "lat": 35},
            {"name": "fine", "layer": "neighborhood_labels", "lon": 139.01, "lat": 35},
        ]
        self.cross = {"schemaVersion": 1, "points": [
            ["a", 139.01, 35, "pref-a", 10, 0], ["b", 139.29, 35, "pref-b", 0, 10]],
            "pops": [["cross", 10, 0, 1, 0], ["oneway", 999, 0, 1, 0, None, None, 0, 0, "oneWay"]], "gateways": ["g"]}
        self.native = {"pref-a": {"points": [
            {"id": "a", "location": [139.01, 35]}, {"id": "a2", "location": [139.02, 35]},
            {"id": "b2", "location": [139.28, 35]}, {"id": "remote", "location": [142, 35]}],
            "pops": [
                {"id": "local-intercity", "size": 20, "residenceId": "a", "jobId": "b2"},
                {"id": "within", "size": 30, "residenceId": "a", "jobId": "a2"},
                {"id": "unassigned", "size": 40, "residenceId": "a", "jobId": "remote"},
            ]}}

    def test_preserves_mass_and_same_prefecture_intercity_commutes(self):
        data = compile_intercity(self.config, self.labels, self.cross, self.native)
        self.assertEqual([p[0] for p in data["pops"]], ["cross", "local-intercity"])
        self.assertEqual(data["report"]["inputCommuters"], 100)
        self.assertEqual(data["report"]["intercityCommuters"], 30)
        self.assertEqual(data["report"]["withinClusterCommuters"], 30)
        self.assertEqual(data["report"]["unassignedCommuters"], 40)
        self.assertEqual(sum(p[4] for p in data["points"]), 30)
        self.assertEqual(sum(p[5] for p in data["points"]), 30)
        self.assertEqual(data["points"][data["pops"][1][3]][1:3], [139.28, 35])
        for pop in data["pops"]:
            self.assertNotEqual(data["pointClusters"][pop[2]], data["pointClusters"][pop[3]])

    def test_halo_labels_and_duplicate_native_pops_do_not_double_count(self):
        baseline = compile_intercity(self.config, self.labels, self.cross, self.native)
        duplicate = dict(self.native, halo=self.native["pref-a"])
        repeated = compile_intercity(self.config, list(reversed(self.labels)) + self.labels, self.cross, duplicate)
        self.assertEqual(repeated["clusters"], baseline["clusters"])
        self.assertEqual(repeated["pops"], baseline["pops"])
        self.assertEqual(repeated["report"], baseline["report"])

    def test_rejects_missing_labels_and_conflicting_endpoints(self):
        with self.assertRaisesRegex(ValueError, "No eligible labels"):
            compile_intercity(self.config, [], self.cross, self.native)
        self.native["pref-a"]["points"][0]["location"] = [140, 35]
        with self.assertRaisesRegex(ValueError, "Conflicting demand endpoint"):
            compile_intercity(self.config, self.labels, self.cross, self.native)
