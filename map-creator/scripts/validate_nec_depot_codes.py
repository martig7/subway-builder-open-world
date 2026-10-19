"""Run inside the pinned Depot image to validate every configured city code."""
import json
from pathlib import Path
import sys

from depot.maps import MapGen


codes = json.loads(Path(sys.argv[1]).read_text(encoding="utf-8"))["tileCodes"]
for tile, code in codes.items():
    try:
        generator = MapGen.__new__(MapGen)
        generator.city = code
        assert generator.city == code.upper()
    except (TypeError, ValueError) as error:
        raise ValueError(f"{tile}: {error}") from error
print(f"Validated {len(codes)} city codes against Depot's MapGen.city setter", flush=True)
