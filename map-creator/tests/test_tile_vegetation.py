import unittest
import shapely
from shapely.geometry import Polygon, box, mapping, shape
from open_world_map_creator.tile_vegetation import clip_tile_vegetation


class TileVegetationTests(unittest.TestCase):
    def test_cell_clipping_preserves_holes_and_dissolves_overlaps_without_foreign_context(self):
        mask = Polygon([(0, 0), (2, 0), (1.5, 2), (0, 2), (0, 0)])
        woodland = box(-1, -1, 3, 3).difference(box(.5, .5, 1, 1))
        original = shapely.union_all([woodland, box(-1, 0, .2, 1), box(5, 5, 6, 6)])
        source = {'features': [{'geometry': mapping(g)} for g in [woodland, box(-1, 0, .2, 1), box(5, 5, 6, 6)]]}
        result = clip_tile_vegetation(source, list(mask.exterior.coords), 'A')
        actual = shapely.union_all([shape(f['geometry']) for f in result['features']])
        self.assertTrue(actual.is_valid)
        self.assertLess(actual.symmetric_difference(original.intersection(mask)).area, 1e-12)
        self.assertEqual(sum(shape(f['geometry']).area for f in result['features']), actual.area)
        self.assertEqual(result['sourceTileId'], 'A')
        self.assertEqual(result['purpose'], 'display-only')

    def test_invalid_boundary_is_rejected(self):
        with self.assertRaisesRegex(ValueError, 'Invalid tile boundary'):
            clip_tile_vegetation({'features': []}, [(0, 0), (1, 1), (1, 0), (0, 1), (0, 0)], 'A')
