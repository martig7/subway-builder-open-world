"""Extract decorative greenery for one map from an existing pinned artifact."""
import argparse
import gzip
import hashlib
import json
from pathlib import Path

import shapely
from shapely.geometry import Polygon, shape, mapping


def clip_tile_vegetation(source, boundary, tile_id):
    mask = Polygon(boundary)
    if mask.is_empty or not mask.is_valid:
        raise ValueError('Invalid tile boundary')
    clipped = []
    for feature in source['features']:
        geometry = shape(feature['geometry'])
        if geometry.intersects(mask):
            clipped.append(geometry.intersection(mask))
    features = []
    for part in shapely.get_parts(shapely.union_all(clipped)):
        if part.geom_type == 'Polygon' and not part.is_empty:
            if not part.is_valid:
                raise ValueError('Invalid clipped vegetation')
            features.append({'type': 'Feature', 'properties': {}, 'geometry': mapping(part)})
    return {'type': 'FeatureCollection', 'purpose': 'display-only',
            'sourceTileId': tile_id, 'boundary': boundary, 'features': features}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--world', type=Path, required=True)
    parser.add_argument('--tile', required=True)
    parser.add_argument('--output', type=Path, required=True)
    args = parser.parse_args()
    repository = Path(__file__).resolve().parents[3]
    world = json.loads((args.world / 'world.json').read_text())
    catalog = json.loads((args.world / world['tileViews']['catalog']).read_text())
    tile = next(t for t in catalog['tiles'] if t['id'] == args.tile and t['status'] == 'selected')
    spec = json.loads((repository / 'map-creator/sources/world-vegetation.json').read_text())
    variant = spec['worldVariants'][world['identity']['worldId']]
    if world['map']['worldVegetation'] != spec['id'] or variant['sourceSha256'] != spec['artifactSha256']:
        raise ValueError('Unpinned vegetation source')
    focus = args.world / world['tileViews'].get('ownershipBoundary', world['tileViews']['catalog'])
    if hashlib.sha256(focus.read_bytes()).hexdigest() != variant['focusInputSha256']:
        raise ValueError('Stale vegetation footprint')
    source_path = repository / 'map-creator/data/artifacts/world-vegetation' / variant['artifact']
    if args.output.resolve() in (source_path.resolve(), focus.resolve()):
        raise ValueError('Output must not overwrite the source')
    source_bytes = source_path.read_bytes()
    if hashlib.sha256(source_bytes).hexdigest() != variant['artifactSha256']:
        raise ValueError('Vegetation source checksum mismatch')
    result = clip_tile_vegetation(json.loads(gzip.decompress(source_bytes)), tile['boundary'], tile['id'])
    result['sourceSha256'] = variant['artifactSha256']
    result['attribution'] = spec['attribution']
    output = (json.dumps(result, separators=(',', ':')) + '\n').encode()
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_bytes(output)
    print(json.dumps({'features': len(result['features']), 'bytes': len(output),
                      'sha256': hashlib.sha256(output).hexdigest()}))


if __name__ == '__main__':
    main()
