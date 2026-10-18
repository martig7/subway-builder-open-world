"""Compile a disposable, label-seeded intercity commute presentation artifact.

This never changes simulation demand. Run on any configured Runner using the
same demand files that will be packaged by the consumer build.

Example from the repository root (with map-creator/src on PYTHONPATH):
python -m open_world_map_creator.demand.intercity_map
    --config worlds/japan/intercity-map.json --catalog worlds/japan/geography/tile-views.json
    --labels <published-label-inventory.jsonl.gz>
    --demand-root prototype/japan/generated/demand
    --output prototype/japan/generated/demand/world/intercity_demand.json.gz

Requires the map creator's routing dependencies (SciPy). Labels seed bounded
nearest-center catchments, not legal municipal boundaries. One-way movements,
within-cluster commutes, and endpoints beyond maxCatchmentKm are excluded and
reported separately. Runtime-induced demand stays in the existing induced views.
"""
from __future__ import annotations

import argparse
import gzip
import hashlib
import json
import math
from pathlib import Path

VERSION = "label-seeded-intercity-v1"


def digest(path):
    with Path(path).open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def read_gzip(path):
    with gzip.open(path, "rt", encoding="utf-8") as stream:
        return json.load(stream)


def unit_vector(lon, lat):
    lon, lat = math.radians(lon), math.radians(lat)
    return (math.cos(lat) * math.cos(lon), math.cos(lat) * math.sin(lon), math.sin(lat))


def compile_intercity(config, labels, cross, native_by_tile):
    from scipy.spatial import cKDTree

    if config.get("schemaVersion") != 1 or not config.get("labelLayers"):
        raise ValueError("Unsupported intercity map configuration")
    radius = config["maxCatchmentKm"]
    if not math.isfinite(radius) or not 0 < radius <= 100:
        raise ValueError("maxCatchmentKm must be in (0, 100]")
    # Halo copies share a quantized position. Sorting makes IDs and nearest-
    # neighbor tie breaking independent of input/Runner enumeration order.
    centers = {}
    for row in labels:
        if row["layer"] not in config["labelLayers"] or row.get("category") == "excludedAddress":
            continue
        lon, lat = round(row["lon"], 5), round(row["lat"], 5)
        if not (-180 <= lon <= 180 and -90 <= lat <= 90) or not row["name"]:
            raise ValueError("Invalid cluster label")
        key = (row["layer"], row["name"], lon, lat)
        text = row.get("displayName") or row["name"]
        # Audited Latin readings are already safe to display. Kana publication
        # can supply displayName; never infer a reading from kanji.
        if row.get("category") in {"sourceRomanized", "sourceEnglish", "alreadyLatin"}:
            text = row.get("match", {}).get("value") or text
        centers[key] = text
    keys = sorted(centers)
    if not keys:
        raise ValueError("No eligible labels for intercity clusters")
    clusters = [["intercity-" + hashlib.sha256(json.dumps(k, ensure_ascii=False).encode()).hexdigest()[:20],
                 centers[k], k[2], k[3]] for k in keys]
    tree = cKDTree([unit_vector(c[2], c[3]) for c in clusters])
    points, point_indexes, pops, pop_ids = [], {}, [], set()

    def point(row):
        key, lon, lat, tile_id = row[:4]
        if key in point_indexes:
            index = point_indexes[key]
            if points[index][1:3] != [lon, lat]:
                raise ValueError(f"Conflicting demand endpoint: {key}")
            return index
        point_indexes[key] = len(points)
        points.append([key, lon, lat, tile_id, 0, 0])
        return len(points) - 1

    # Cross-file endpoint ownership wins over a native package's halo context.
    cross_indexes = [point(p) for p in cross["points"]]
    for raw in cross["pops"]:
        if len(raw) > 9 and raw[9] == "oneWay":
            continue
        pop = list(raw[:10])
        pop[2], pop[3] = cross_indexes[pop[2]], cross_indexes[pop[3]]
        pops.append(pop)
        pop_ids.add(pop[0])
    for tile_id, native in sorted(native_by_tile.items()):
        indexes = {p["id"]: point([p["id"], *p["location"], tile_id]) for p in native["points"]}
        for raw in native["pops"]:
            if raw["id"] in pop_ids:
                continue
            pop_ids.add(raw["id"])
            pops.append([raw["id"], raw["size"], indexes[raw["residenceId"]], indexes[raw["jobId"]],
                         None, raw.get("homeDepartureTime"), raw.get("workDepartureTime"),
                         raw.get("drivingSeconds"), raw.get("drivingDistance")])
    distances, assignments = tree.query([unit_vector(p[1], p[2]) for p in points]) if points else ([], [])
    max_chord = 2 * math.sin(radius / 6371.0088 / 2)
    membership = [int(index) if distance <= max_chord else -1 for distance, index in zip(distances, assignments)]
    retained, report = [], {"inputCommuters": 0, "intercityCommuters": 0, "withinClusterCommuters": 0,
                            "unassignedCommuters": 0, "inputPops": len(pops)}
    for pop in pops:
        mass, home, work = pop[1:4]
        if not math.isfinite(mass) or mass < 0:
            raise ValueError(f"Invalid commute mass: {pop[0]}")
        report["inputCommuters"] += mass
        a, b = membership[home], membership[work]
        if min(a, b) < 0:
            report["unassignedCommuters"] += mass
        elif a == b:
            report["withinClusterCommuters"] += mass
        else:
            retained.append(pop)
            points[home][4] += mass
            points[work][5] += mass
            report["intercityCommuters"] += mass
    # Omit points not needed by the viewer; preserve original commute endpoints.
    used = sorted({index for pop in retained for index in pop[2:4]})
    remap = {old: new for new, old in enumerate(used)}
    for pop in retained:
        pop[2], pop[3] = remap[pop[2]], remap[pop[3]]
    report.update(clusters=len(clusters), points=len(used), intercityPops=len(retained))
    assert math.isclose(report["inputCommuters"], sum(report[k] for k in
        ("intercityCommuters", "withinClusterCommuters", "unassignedCommuters")))
    return {"schemaVersion": 1, "version": VERSION, "clusters": clusters,
            "policy": config,
            "pointClusters": [membership[i] for i in used], "points": [points[i] for i in used],
            "pops": retained, "gateways": cross.get("gateways", []), "report": report}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--config", type=Path, required=True)
    parser.add_argument("--labels", type=Path, required=True, help="Audited/published label inventory (.jsonl.gz)")
    parser.add_argument("--catalog", type=Path, required=True)
    parser.add_argument("--demand-root", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    config = json.loads(args.config.read_text(encoding="utf-8"))
    tiles = [t["id"] for t in json.loads(args.catalog.read_text(encoding="utf-8"))["tiles"] if t["status"] == "selected"]
    cross_path = args.demand_root / "world" / "cross_demand.json.gz"
    native_paths = {t: args.demand_root / "tiles" / t / "demand_data.json.gz" for t in tiles}
    with gzip.open(args.labels, "rt", encoding="utf-8") as stream:
        labels = [json.loads(line) for line in stream if line.strip()]
    result = compile_intercity(config, labels, read_gzip(cross_path), {t: read_gzip(p) for t, p in native_paths.items()})
    result["sources"] = {"config": digest(args.config), "labels": digest(args.labels),
                         "crossDemand": digest(cross_path), "nativeByTile": {t: digest(p) for t, p in native_paths.items()}}
    args.output.parent.mkdir(parents=True, exist_ok=True)
    with args.output.open("wb") as stream, gzip.GzipFile(fileobj=stream, mode="wb", mtime=0) as compressed:
        compressed.write(json.dumps(result, ensure_ascii=False, separators=(",", ":")).encode())
    args.output.with_suffix(".report.json").write_text(json.dumps(result["report"], indent=2) + "\n", encoding="utf-8")
    print(json.dumps(result["report"]), flush=True)


if __name__ == "__main__":
    main()
