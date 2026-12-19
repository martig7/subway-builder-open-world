"""Fetch a CI draft by ID, using the checked-in catalog as the trust anchor."""

import base64
import concurrent.futures
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import time


version = Path("VERSION").read_text().strip()
envelope = json.loads(Path("open-world-platform/native/src/OpenWorld.MacBackend/release-envelope.json").read_text())
catalog = json.loads(base64.b64decode(envelope["catalog"]))
draft = os.environ["DRAFT_ID"]
if not draft.isdecimal() or catalog["version"] != version:
    raise SystemExit("Expected numeric draft ID and matching embedded version")

api = f"repos/{os.environ['GITHUB_REPOSITORY']}/releases"
release = json.loads(subprocess.check_output(["gh", "api", f"{api}/{draft}"]))
if not release["draft"] or release["tag_name"] != f"v{version}":
    raise SystemExit("Expected unpublished release matching VERSION")
assets = {a["name"]: a for a in release["assets"] if a["state"] == "uploaded"}
root = Path(os.environ["OPEN_WORLD_RELEASE_ASSET_ROOT"])
root.mkdir()
print("Available bytes", shutil.disk_usage(root).free, flush=True)


def download(name):
    if not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_.-]+", name):
        raise ValueError(name)
    asset = assets[name]
    target = root / name
    for attempt in range(3):
        with target.open("wb") as stream:
            result = subprocess.run(["gh", "api", "-H", "Accept: application/octet-stream",
                                     f"{api}/assets/{asset['id']}"], stdout=stream)
        if result.returncode == 0 and target.stat().st_size == asset["size"]:
            return target
        time.sleep(2 ** attempt)
    raise RuntimeError(f"Download failed for {name}")


cert = download("publisher.cer")
if cert.read_bytes() != base64.b64decode(envelope["certificate"]):
    raise SystemExit("Draft publisher differs from checked-in publisher")
key = root / "publisher.pem"
subprocess.run(["openssl", "x509", "-inform", "DER", "-in", cert, "-pubkey",
                "-noout", "-out", key], check=True)
checksums = download("SHA256SUMS.txt")
subprocess.run(["openssl", "dgst", "-sha256", "-verify", key, "-signature",
                download("SHA256SUMS.txt.sig"), checksums], check=True)
hashes = {name: digest for digest, name in
          (line.split("  ", 1) for line in checksums.read_text().splitlines())}
if set(hashes) != assets.keys() - {"SHA256SUMS.txt", "SHA256SUMS.txt.sig"}:
    raise SystemExit("Checksums do not cover the complete draft")
for name, digest in hashes.items():
    if assets[name]["digest"] != "sha256:" + digest:
        raise ValueError(f"GitHub digest mismatch for {name}")


def verify(name):
    with download(name).open("rb") as stream:
        digest = hashlib.sha256()
        for block in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(block)
    if digest.hexdigest() != hashes[name]:
        raise ValueError(f"Download digest mismatch for {name}")
    print("Verified", name, flush=True)


names = {asset["name"] for world in catalog["worlds"] for asset in world["assets"]}
names.update(["release-catalog.json", "release-catalog.json.sig"])
if os.name == "nt":
    names.add("Subway-Builder-Open-World-Setup.exe")
else:
    arch = subprocess.check_output(["dpkg", "--print-architecture"], text=True).strip()
    names.add(f"Open-World-Manager-v{version}_{arch}.deb")
with concurrent.futures.ThreadPoolExecutor(max_workers=3) as pool:
    list(pool.map(verify, sorted(names)))
if (root / "release-catalog.json").read_bytes() != base64.b64decode(envelope["catalog"]):
    raise SystemExit("Catalog differs from the embedded release")
