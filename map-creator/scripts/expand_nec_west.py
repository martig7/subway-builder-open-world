"""Extend the existing NEC rows west, using the existing catalog compiler.

TIGER/Line state geometry includes US Great Lakes waters. The cartographic
coast-clipped state geometry must not be used to exclude Canadian-only cells.
No Canadian sources or demand adapters are involved.
"""
from __future__ import annotations

import argparse
import hashlib
import json
from pathlib import Path
import sys

import geopandas as gpd
from pyproj import Transformer
from shapely.geometry import box

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "prototype/nec-corridor/src"))
from nec_world_builder.catalog import build_catalog, write_catalog
from nec_world_builder.selection import validate_selection


def write(path: Path, value: dict) -> None:
    path.write_text(json.dumps(value, indent=2, sort_keys=True) + "\n", encoding="utf-8", newline="\n")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--boundary", type=Path, required=True, help="tl_2024_us_state.zip (includes territorial waters)")
    parser.add_argument("--longitude", type=float, default=-89.4012)
    parser.add_argument("--latitude", type=float, default=43.0731)
    parser.add_argument("--apply", action="store_true")
    args = parser.parse_args()
    nec = ROOT / "prototype/nec-corridor"
    geography = ROOT / "worlds/nec-corridor/geography"
    selection_path = nec / "input/nec-corridor-selection.json"
    raw = json.loads(selection_path.read_text(encoding="utf-8"))
    selection = validate_selection(raw)
    evidence_path = geography / "westward-expansion.json"
    previous = json.loads(evidence_path.read_text(encoding="utf-8")) if evidence_path.exists() else None
    baseline_ids = previous["baselineTileIds"] if previous else list(selection.tile_ids)
    baseline = [tile for tile in selection.tiles if tile.id in baseline_ids]
    project = Transformer.from_crs("EPSG:4326", selection.grid.crs, always_xy=True)
    target = selection.grid.coordinates(*project.transform(args.longitude, args.latitude))
    states = gpd.read_file(args.boundary).to_crs(selection.grid.crs)
    by_coordinate = {(tile.column, tile.row): {
        "id": tile.id, "column": tile.column, "row": tile.row,
        "ownershipProjected": list(tile.ownership_projected),
    } for tile in baseline}
    candidates = []
    for row in sorted({tile.row for tile in baseline}):
        left = min(tile.column for tile in baseline if tile.row == row)
        for column in range(target[0], left):
            bounds = selection.grid.bounds(column, row)
            ownership = box(*bounds)
            touches = sorted(str(state.STUSPS) for state in states.itertuples()
                             if state.geometry.intersection(ownership).area > 0)
            tile_id = f"NEC_C{'P' if column >= 0 else 'M'}{abs(column):02d}_R{'P' if row >= 0 else 'M'}{abs(row):02d}"
            candidates.append({"id": tile_id, "column": column, "row": row,
                               "usStates": touches, "included": bool(touches)})
            if touches:
                by_coordinate[column, row] = {"id": tile_id, "column": column, "row": row,
                                              "ownershipProjected": list(bounds)}
    tiles = sorted(by_coordinate.values(), key=lambda tile: (-tile["row"], tile["column"]))
    raw["selectedTiles"] = tiles
    raw["selectedTileIds"] = [tile["id"] for tile in tiles]
    raw["grid"]["bboxColumns"] = [min(tile["column"] for tile in tiles), max(tile["column"] for tile in tiles)]
    catalog, coverage = build_catalog(validate_selection(raw), args.boundary)
    old_catalog = json.loads((geography / "tile-views.json").read_text(encoding="utf-8"))
    catalog["initialView"] = old_catalog["initialView"]
    evidence = {
        "schemaVersion": 1,
        "policy": "Extend each existing row west through the Madison column; retain US land and territorial waters; omit cells without US territory.",
        "boundarySource": {"filename": args.boundary.name,
                           "url": "https://www2.census.gov/geo/tiger/TIGER2024/STATE/tl_2024_us_state.zip",
                           "sha256": hashlib.sha256(args.boundary.read_bytes()).hexdigest()},
        "target": {"name": "Madison, Wisconsin", "longitude": args.longitude, "latitude": args.latitude,
                   "column": target[0], "row": target[1]},
        "baselineTileIds": baseline_ids,
        "candidateCells": candidates,
        "selectedCount": len(tiles),
        "addedCount": sum(item["included"] for item in candidates),
        "excludedCount": sum(not item["included"] for item in candidates),
        "processingCountries": ["US"],
    }
    if args.apply:
        write(selection_path, raw)
        write(evidence_path, evidence)
        write_catalog(catalog, coverage, nec / "generated/catalog/nec-tile-catalog.json",
                      nec / "generated/coverage/nec-tile-coverage.geojson")
        write(geography / "tile-views.json", catalog)
        config_path = nec / "config/world-nec.json"
        config = json.loads(config_path.read_text(encoding="utf-8"))
        config["selection"]["expectedTileCount"] = len(tiles)
        for key in ("workplaceJurisdictions", "selectedResidenceJurisdictions"):
            config["states"][key] = catalog["selection"]["jurisdictions"]
        write(config_path, config)
        code_path = nec / "config/depot-codes.json"
        codes = json.loads(code_path.read_text(encoding="utf-8"))
        # Depot requires two leading letters and at most four characters.
        # Base-36 suffixes provide 1296 additional stable NW codes.
        alphabet = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ"
        used_codes = set(codes["tileCodes"].values())
        next_code = 0
        for tile in tiles:
            if tile["id"] not in codes["tileCodes"]:
                while True:
                    if next_code >= 36 * 36:
                        raise ValueError("NEC expansion exhausted the NW Depot code namespace")
                    code = "NW" + alphabet[next_code // 36] + alphabet[next_code % 36]
                    next_code += 1
                    if code not in used_codes:
                        break
                codes["tileCodes"][tile["id"]] = code
                used_codes.add(code)
        write(code_path, codes)
    print(json.dumps({key: evidence[key] for key in ("target", "selectedCount", "addedCount", "excludedCount")}))


if __name__ == "__main__":
    main()
