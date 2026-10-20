"""Resume an isolated NEC build with the existing LODES, Depot and OSRM tools.

Run on the configured Runner, from an extracted repository source snapshot.
The runner keeps a stage journal and separate producer logs. Nothing installs
into a game or overwrites the baseline workspace.
"""
from __future__ import annotations

import argparse
from datetime import datetime, timezone
import gzip
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import time
import urllib.request

ROOT = Path(__file__).resolve().parents[2]
NEC = ROOT / "prototype/nec-corridor"
DEPOT = "kc-two-tile-depot:ef4ab40"
OSRM = "ghcr.io/project-osrm/osrm-backend:v6.0.0"
sys.path[:0] = [str(NEC / "src"), str(ROOT / "map-creator/src")]
os.environ["PYTHONPATH"] = os.pathsep.join(sys.path[:2])
os.environ["PYTHONUNBUFFERED"] = "1"


def read(path):
    data = Path(path).read_bytes()
    return json.loads(gzip.decompress(data) if data[:2] == b"\x1f\x8b" else data)


def write(path, value):
    Path(path).parent.mkdir(parents=True, exist_ok=True)
    temporary = Path(path).with_suffix(".pending")
    temporary.write_text(json.dumps(value, indent=2) + "\n", encoding="utf-8")
    temporary.replace(path)


def sha(path):
    with Path(path).open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def run(command):
    print("RUN " + subprocess.list2cmdline(list(map(str, command))), flush=True)
    subprocess.run(list(map(str, command)), check=True)


def stage(name, action):
    receipt = ROOT / "status" / f"{name}.json"
    if receipt.exists() and read(receipt)["status"] == "complete":
        print(f"RESUME {name}", flush=True)
        return
    event = {"stage": name, "status": "running", "pid": os.getpid(),
             "startedAt": datetime.now(timezone.utc).isoformat()}
    write(receipt, event)
    try:
        action()
        event.update(status="complete", finishedAt=datetime.now(timezone.utc).isoformat())
    except BaseException as error:
        event.update(status="failed", error=str(error), finishedAt=datetime.now(timezone.utc).isoformat())
        write(receipt, event)
        raise
    write(receipt, event)


def link_tree(source, target):
    for path in source.rglob("*"):
        if path.is_file():
            if "raw-data" in source.parts and not (path.name.endswith(".csv.gz") or path.name.endswith(".osm.pbf")):
                continue
            destination = target / path.relative_to(source)
            destination.parent.mkdir(parents=True, exist_ok=True)
            if not destination.exists():
                os.link(path, destination)


def prepare(args):
    # Baseline maps and raw inputs are immutable here; only new tiles are built.
    for relative in ("raw-data/lodes", "raw-data/osm", "generated/maps/tiles", "generated/maps/benchmarks", "generated/maps/basemap"):
        source = args.baseline / relative
        if not source.is_dir():
            raise FileNotFoundError(source)
        link_tree(source, NEC / relative)
    required = ("pyproj", "shapely", "numpy", "scipy", "osmium", "shapefile", "jsonschema")
    for module in required:
        __import__(module)
    if not args.coast.is_file():
        raise FileNotFoundError(args.coast)
    run(["docker", "info", "--format", "{{.ServerVersion}}"])


def sources(args):
    from nec_world_builder.acquire import acquire_sources
    config = read(NEC / "config/world-nec.json")
    acquire_sources(NEC / "config/sources.lock.json", NEC / "raw-data/lodes",
                    [state.lower() for state in config["states"]["workplaceJurisdictions"]],
                    report_path=NEC / "raw-data/lodes/acquisition-report.json",
                    resolved_lock_path=NEC / "config/sources.lock.resolved.json")
    inputs = []
    for source in read(NEC / "config/osm.sources.json")["sources"]:
        if not source["url"].startswith("https://download.geofabrik.de/north-america/us/"):
            raise ValueError("NEC expansion accepts US OSM state extracts only")
        destination = NEC / "raw-data/osm" / source["filename"]
        if not destination.is_file():
            partial = destination.with_suffix(".partial")
            run(["curl.exe", "--fail", "--location", "--retry", "5", "--retry-all-errors",
                 "--continue-at", "-", "--output", partial, source["url"]])
            partial.replace(destination)
        inputs.append({**source, "sha256": sha(destination), "bytes": destination.stat().st_size})
    write(ROOT / "osm-inputs.json", {"processingCountries": ["US"], "sources": inputs})


def demand(args):
    from nec_world_builder.demand import build_nec_demand, default_nec_source_files
    from nec_world_builder.inventory import inventory_lodes
    from nec_world_builder.metrics import write_tile_metrics
    from nec_world_builder.selection import load_selection
    selection = load_selection(NEC / "input/nec-corridor-selection.json", expected_tile_count=164)
    crosswalk, main, aux = default_nec_source_files(NEC / "raw-data/lodes")
    inventory = NEC / "generated/reports/nec-lodes-map-demand.json"
    inventory_lodes(selection, crosswalk, main, aux, inventory, map_only=True)
    catalog = NEC / "generated/catalog/nec-tile-catalog.json"
    write_tile_metrics(inventory, NEC / "generated/reports/nec-tile-metrics.json",
                       NEC / "generated/reports/nec-tile-pairs.csv", catalog)
    build_nec_demand(selection, catalog, inventory, crosswalk, main, aux,
                     NEC / "generated/demand", NEC / "generated/work/nec-demand.sqlite")


def maps(args):
    run(["docker", "run", "--rm", "--volume", f"{ROOT}:/repo:ro", DEPOT,
         "python", "/repo/map-creator/scripts/validate_nec_depot_codes.py",
         "/repo/prototype/nec-corridor/config/depot-codes.json"])
    evidence = read(ROOT / "worlds/nec-corridor/geography/westward-expansion.json")
    tile_ids = [item["id"] for item in evidence["candidateCells"] if item["included"]]
    # Each shard uses its own Planetiler work volume; all new Depot codes are
    # unique and tile output directories are disjoint.
    producers = []
    for shard in range(2):
        command = ["docker", "run", "--rm", "--name", f"nec-madison-maps-{shard}-20261019", "--memory", "16g", "--cpus", "8",
                   "--volume", f"{NEC}:/work", "--volume", f"{ROOT / 'map-creator/src'}:/map-creator-src:ro",
                   "--env", "PYTHONPATH=/map-creator-src",
                   "--volume", f"nec-madison-planetiler-{shard}-20261019:/planetiler-data",
                   "--env", f"NEC_DEPOT_TILE_IDS={','.join(tile_ids[shard::2])}", DEPOT, "python", "/work/depot/generate_nec.py"]
        with (ROOT / f"map-shard-{shard}.log").open("ab", buffering=0) as log:
            producers.append(subprocess.Popen(command, stdout=log, stderr=subprocess.STDOUT))
    results = [process.wait() for process in producers]
    if any(results):
        raise RuntimeError(f"Depot shard failed; inspect map-shard logs: {results}")
    run(["powershell.exe", "-NoProfile", "-ExecutionPolicy", "Bypass", "-Command",
         f"& '{NEC / 'tools/build-unified-basemaps.ps1'}' -Tile @(" + ",".join(f"'{tile}'" for tile in tile_ids) + ")"])


def osrm(args):
    work = ROOT / "osrm"
    work.mkdir(exist_ok=True)
    sources = read(ROOT / "osm-inputs.json")["sources"]
    mounts = ["-v", f"{NEC / 'raw-data/osm'}:/source:ro", "-v", f"{work}:/data"]
    if not (work / "nec.osm.pbf").exists():
        if not (work / "merged.osh.pbf").exists():
            run(["docker", "run", "--rm", *mounts, "--entrypoint", "osmium", DEPOT,
                 "merge", "--with-history", *[f"/source/{source['filename']}" for source in sources],
                 "-o", "/data/merged.osh.pbf"])
        run(["docker", "run", "--rm", *mounts, "--entrypoint", "osmium", DEPOT,
             "time-filter", "/data/merged.osh.pbf", "-o", "/data/nec.osm.pbf"])
    digest = sha(work / "nec.osm.pbf")
    for name, command in (("extract", ["osrm-extract", "-t", "8", "-p", "/opt/car.lua", "/data/nec.osm.pbf"]),
                          ("partition", ["osrm-partition", "-t", "8", "/data/nec.osrm"]),
                          ("customize", ["osrm-customize", "-t", "8", "/data/nec.osrm"])):
        marker = work / f"{name}.complete"
        if marker.exists():
            if marker.read_text() != digest:
                raise ValueError("OSRM resume input changed")
        else:
            run(["docker", "run", "--rm", "--memory", "40g", "-v", f"{work}:/data", OSRM, *command])
            marker.write_text(digest)
    name = "nec-madison-osrm-20261019"
    existing = subprocess.check_output(["docker", "ps", "-a", "--filter", f"name=^/{name}$", "--format", "{{.Names}}"], text=True).strip()
    if not existing:
        run(["docker", "run", "--detach", "--name", name, "--restart", "unless-stopped", "--publish", "5002:5000",
             "-v", f"{work}:/data", OSRM, "osrm-routed", "--algorithm", "mld", "--max-table-size", "1000", "/data/nec.osrm"])
    url = "http://127.0.0.1:5002/route/v1/driving/-89.4012,43.0731;-74.006,40.7128?overview=false"
    for attempt in range(60):
        try:
            with urllib.request.urlopen(url, timeout=10) as response:
                probe = json.load(response)
            assert probe["code"] == "Ok" and probe["routes"][0]["distance"] > 1_000_000
            break
        except Exception:
            if attempt == 59:
                raise
            time.sleep(2)
    write(work / "dataset.json", {"schemaVersion": 1, "datasetId": f"geofabrik-nec-{digest[:16]}-car-v6",
                                 "pbfSha256": digest, "sources": sources, "port": 5002, "probe": probe})


def routing(args):
    from open_world_map_creator.routing.prepare_water_land import prepare as prepare_land
    preflight = ROOT / "status/routing_sources.json"
    while preflight.exists() and read(preflight)["status"] == "running":
        print("[routing] waiting for independent routing-source preparation", flush=True)
        time.sleep(30)
    if preflight.exists() and read(preflight)["status"] != "complete":
        raise RuntimeError("Independent routing-source preparation needs repair before routing")
    work = ROOT / "osrm"
    pbf = work / "nec.osm.pbf"
    land = work / "physical-land.geojson"
    catalog = read(NEC / "generated/catalog/nec-tile-catalog.json")
    bounds = [min(t["bounds"][0] for t in catalog["tiles"]) - .5,
              min(t["bounds"][1] for t in catalog["tiles"]) - .5,
              max(t["bounds"][2] for t in catalog["tiles"]) + .5,
              max(t["bounds"][3] for t in catalog["tiles"]) + .5]
    if not land.exists():
        prepare_land(args.coast, pbf, land, bounds, lambda text: print(text, flush=True))
    report = read(land.with_suffix(".report.json"))
    if report["status"] != "complete" or report["unusableAreaIds"] or report["sha256"]["output"] != sha(land):
        raise ValueError("Expanded physical-land mask needs verified source repair before routing")
    ferry = work / "passenger-ferries.json"
    if not ferry.exists():
        run([sys.executable, "-u", "-m", "open_world_map_creator.routing.ferry_catalog", "--pbf", pbf,
             "--output", ferry, "--osrm-base-url", "http://127.0.0.1:5002"])
    demand_root = NEC / "generated/demand"
    before = ROOT / "demand-before-routing"
    if not before.exists():
        shutil.copytree(demand_root, before)
    dataset = read(work / "dataset.json")["datasetId"]
    run([sys.executable, "-u", "-m", "open_world_map_creator.routing",
         "--catalog", NEC / "generated/catalog/nec-tile-catalog.json", "--maps-dir", NEC,
         "--demand-dir", demand_root, "--report-namespace", "nec", "--consumer-manifest-id", "local.nec-corridor-open-world",
         "--routing-provider", "osrm", "--osrm-base-url", "http://127.0.0.1:5002", "--osrm-dataset-id", dataset,
         "--osrm-cache", work / "osrm-routes.sqlite3", "--passenger-ferry-catalog", ferry,
         "--water-land-geojson", land, "--max-routed-direct-metres", "3000000", "--progress-jsonl", ROOT / "routing-progress.jsonl"])
    audit = {"status": "passed", "nativeRoutes": 0, "crossRoutes": 0, "datasetId": dataset}
    for path in sorted((demand_root / "tiles").glob("*/demand_data.json.gz")):
        old, new = read(before / path.relative_to(demand_root)), read(path)
        assert {k: v for k, v in old.items() if k != "pops"} == {k: v for k, v in new.items() if k != "pops"}, path
        assert len(old["pops"]) == len(new["pops"]), path
        for left, right in zip(old["pops"], new["pops"]):
            assert {k: v for k, v in left.items() if k not in {"drivingSeconds", "drivingDistance"}} == {k: v for k, v in right.items() if k not in {"drivingSeconds", "drivingDistance"}}, path
            audit["nativeRoutes"] += 1
    old, new = read(before / "world/cross_demand.json.gz"), read(demand_root / "world/cross_demand.json.gz")
    assert {k: v for k, v in old.items() if k not in {"pops", "drivingModel"}} == {k: v for k, v in new.items() if k not in {"pops", "drivingModel"}}
    assert len(old["pops"]) == len(new["pops"])
    allowed = {new["popFields"].index(k) for k in ("drivingSeconds", "drivingDistance")}
    for left, right in zip(old["pops"], new["pops"]):
        assert all(a == b for i, (a, b) in enumerate(zip(left, right)) if i not in allowed)
        audit["crossRoutes"] += 1
    result = read(demand_root / "reports/nec-road-routing.json")
    assert result["status"] == "complete" and result["drivingModel"]["provider"] == "osrm"
    assert result["policy"]["crossPublication"] == "individual-osrm-cross-v1"
    write(ROOT / "routing-audit.json", audit)
    run([sys.executable, "-u", "-m", "open_world_map_creator.routing.route_geometry", "--demand-root", demand_root,
         "--output-root", NEC / "generated/routes", "--dataset-id", dataset, "--osrm-base-url", "http://127.0.0.1:5002"])


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--baseline", type=Path, required=True)
    parser.add_argument("--coast", type=Path, required=True)
    args = parser.parse_args()
    stage("prepare", lambda: prepare(args))
    stage("sources", lambda: sources(args))
    def logged(name):
        command = [sys.executable, "-u", __file__, "--baseline", str(args.baseline), "--coast", str(args.coast)]
        with (ROOT / f"{name}.log").open("ab", buffering=0) as log:
            return subprocess.Popen(command, stdout=log, stderr=subprocess.STDOUT, env={**os.environ, "NEC_EXPANSION_STAGE": name})
    # Map production and demand compilation are independent. OSRM preprocessing
    # follows them so it can use the 64 GB Docker VM without competing for RAM.
    producers = [logged("maps"), logged("demand")]
    failures = [process.wait() for process in producers]
    if any(failures):
        raise RuntimeError(f"NEC producer failed; inspect maps.log/demand.log: {failures}")
    stage("osrm", lambda: osrm(args))
    stage("routing", lambda: routing(args))
    write(ROOT / "COMPLETE.json", {"status": "complete", "tileCount": 164,
                                   "consumerManifestId": "local.nec-corridor-open-world", "installed": False})


if __name__ == "__main__":
    selected_stage = os.environ.get("NEC_EXPANSION_STAGE")
    if selected_stage:
        arguments = argparse.ArgumentParser()
        arguments.add_argument("--baseline", type=Path)
        arguments.add_argument("--coast", type=Path)
        parsed = arguments.parse_args()
        stage(selected_stage, lambda: {"maps": maps, "demand": demand}[selected_stage](parsed))
    else:
        main()
