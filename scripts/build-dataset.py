#!/usr/bin/env python3
"""Rebuild data/filaments.json from curated Bambu rows and Polymaker's workbook.

Polymaker publishes one workbook of hex codes and transmission distances. This
script downloads that workbook, keeps rows that have a single hex color, and
merges them with data/sources/bambu-lab.json.

It overwrites data/filaments.json. One-off fixes belong in the Bambu seed or
in the SMALL_REPAIRS table below, not only in the generated file.
"""

from __future__ import annotations

import json
import re
import sys
import urllib.request
import zipfile
import xml.etree.ElementTree as ET
from collections import defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
BAMBU_SEED = ROOT / "data" / "sources" / "bambu-lab.json"
OUTPUT = ROOT / "data" / "filaments.json"

POLYMAKER_XLSX = (
    "https://3491278982-files.gitbook.io/~/files/v0/b/gitbook-x-prod.appspot.com/"
    "o/spaces%2FCp7LK0pgIUpVwJdO2wqk%2Fuploads%2Feb3zLmXWDK9ubuprD4Pj%2F"
    "Hex%20and%20TD%20Info.xlsx?alt=media&token=1ff0a2a5-e82e-4bde-8dea-540d1eaf920c"
)
POLYMAKER_PAGE = (
    "https://wiki.polymaker.com/polymaker-products/more-about-our-products/"
    "hex-codes-and-transmission-distances"
)
VERIFIED = "2026-12-10"

NS = "{http://schemas.openxmlformats.org/spreadsheetml/2006/main}"

FINISHES = {
    "basic",
    "standard",
    "matte",
    "silk",
    "metallic",
    "satin",
    "translucent",
    "neon",
    "galaxy",
    "glow",
    "marble",
    "starlight",
    "celestial",
    "special",
}
MATERIALS = {
    "PLA",
    "PETG",
    "PET",
    "ABS",
    "ASA",
    "TPU",
    "PC",
    "PC-ABS",
    "PC-PBT",
    "PA",
    "PPS",
    "CoPE",
    "PVB",
    "Other",
}


def slug(value: str) -> str:
    text = value.lower().replace("™", "").replace("®", "")
    text = re.sub(r"[^a-z0-9]+", "-", text).strip("-")
    return text or "filament"


def normalize_line(value: str) -> str:
    text = value.replace("™", "").replace("®", "").replace("–", "-")
    text = re.sub(r"\s+", " ", text).strip()
    return text.replace("PolyMaker", "Polymaker")


def material_of(line: str) -> str:
    blob = line.lower()
    if any(token in blob for token in ("support", "dissolve", "polycast")):
        return "Other"
    if "pc-abs" in blob or "pc abs" in blob:
        return "PC-ABS"
    if "cope" in blob:
        return "CoPE"
    if "petg" in blob:
        return "PETG"
    if "pps" in blob:
        return "PPS"
    if re.search(r"\bpet\b", blob) or "pet-" in blob:
        return "PET"
    if "abs" in blob:
        return "ABS"
    if "asa" in blob:
        return "ASA"
    if "tpu" in blob:
        return "TPU"
    if "pc-pbt" in blob or "pc pbt" in blob:
        return "PC-PBT"
    if re.search(r"\bpc\b", blob) or "pc-" in blob:
        return "PC"
    if "pa6" in blob or "pa12" in blob or "copa" in blob or "nylon" in blob or re.search(r"\bpa\b", blob):
        return "PA"
    if "pla" in blob:
        return "PLA"
    if "polysmooth" in blob:
        return "PVB"
    return "Other"


def finish_of(line: str, name: str) -> str:
    blob = f"{line} {name}".lower()
    line_l = line.lower()
    if "marble" in blob:
        return "marble"
    if "silk" in blob:
        return "silk"
    if "metallic" in blob or re.search(r"\bmetal\b", blob):
        return "metallic"
    if "translucent" in blob:
        return "translucent"
    if "neon" in blob:
        return "neon"
    if "galaxy" in blob:
        return "galaxy"
    if "glow" in blob or "luminous" in blob:
        return "glow"
    if "starlight" in blob:
        return "starlight"
    if "celestial" in blob:
        return "celestial"
    if "satin" in blob or "pla+" in line_l:
        return "satin"
    if "matte" in blob or line_l == "polyterra pla":
        return "matte"
    if any(token in blob for token in ("gradient", "dual", "temperature", "uv shift", "wood", "lw-pla")):
        return "special"
    if "pla" in line_l:
        return "basic"
    return "standard"


def parse_single_hex(cell: str) -> tuple[str | None, bool]:
    """Return (hex, repaired). Multi-color cells and blanks return (None, False)."""
    raw = (cell or "").strip()
    if not raw:
        return None, False
    if raw.count("#") > 1 or "," in raw or "/" in raw:
        return None, False
    match = re.fullmatch(r"#?[0-9A-Fa-f]{6}", raw)
    if match:
        digits = raw[-6:]
        return f"#{digits.upper()}", False
    digits = re.sub(r"[^0-9A-Fa-f]", "", raw)
    if len(digits) == 6 and "#" in raw:
        return f"#{digits.upper()}", True
    return None, False


def parse_td(cell: str) -> float | int | None:
    raw = (cell or "").strip()
    if not raw:
        return None
    if not re.fullmatch(r"\d+(\.\d+)?", raw):
        raise SystemExit(f"Unexpected TD value: {raw!r}")
    number = float(raw)
    if number.is_integer():
        return int(number)
    return number


def read_xlsx(path: Path) -> list[dict[str, str]]:
    with zipfile.ZipFile(path) as archive:
        shared = ET.fromstring(archive.read("xl/sharedStrings.xml"))
        strings: list[str] = []
        for item in shared.findall(f"{NS}si"):
            strings.append("".join(node.text or "" for node in item.iter(f"{NS}t")))
        sheet = ET.fromstring(archive.read("xl/worksheets/sheet1.xml"))
        rows: list[dict[str, str]] = []
        for row in sheet.findall(f"{NS}sheetData/{NS}row"):
            values: dict[str, str] = {}
            for cell in row.findall(f"{NS}c"):
                ref = cell.get("r") or ""
                column = "".join(ch for ch in ref if ch.isalpha())
                kind = cell.get("t")
                node = cell.find(f"{NS}v")
                value = node.text if node is not None and node.text else ""
                if kind == "s" and value != "":
                    value = strings[int(value)]
                values[column] = value
            if any(part.strip() for part in values.values()):
                rows.append(values)
    header = rows[0]
    if [header.get("A"), header.get("B"), header.get("C"), header.get("D"), header.get("E")] != [
        "SKU",
        "Product Name",
        "Color Name",
        "HEX Code",
        "TD",
    ]:
        raise SystemExit(f"Unexpected Polymaker header: {header}")
    return rows[1:]


def download_xlsx() -> Path:
    destination = Path("/tmp/polymaker-hex-td.xlsx")
    request = urllib.request.Request(
        POLYMAKER_XLSX,
        headers={"User-Agent": "filament-match-dataset/1.0"},
    )
    with urllib.request.urlopen(request, timeout=60) as response:
        destination.write_bytes(response.read())
    return destination


def polymaker_records(rows: list[dict[str, str]]) -> tuple[list[dict], dict[str, int]]:
    skipped = {"no_hex": 0, "multi_hex": 0, "no_name": 0}
    grouped: dict[tuple[str, str, str], dict] = {}
    for row in rows:
        line = normalize_line(row.get("B") or "")
        name = re.sub(r"\s+", " ", (row.get("C") or "").strip())
        hex_color, repaired = parse_single_hex(row.get("D") or "")
        raw_hex = (row.get("D") or "").strip()
        if not line or not name:
            skipped["no_name"] += 1
            continue
        if hex_color is None:
            if raw_hex.count("#") > 1 or "," in raw_hex:
                skipped["multi_hex"] += 1
            else:
                skipped["no_hex"] += 1
            continue
        material = material_of(line)
        finish = finish_of(line, name)
        if material not in MATERIALS or finish not in FINISHES:
            raise SystemExit(f"Unclassified {line} / {name}: {material} {finish}")
        td = parse_td(row.get("E") or "")
        sku = (row.get("A") or "").strip() or None
        notes = None
        uncertain = False
        if repaired:
            uncertain = True
            notes = (
                f"The workbook cell was {raw_hex!r}. Non-hex characters were removed "
                f"to store {hex_color}. Compare with the wiki table before relying on it."
            )
        record = {
            "brand": "Polymaker",
            "line": line,
            "material": material,
            "finish": finish,
            "name": name,
            "hex": hex_color,
            "td": td,
            "sku": sku,
            "source_url": POLYMAKER_PAGE,
            "last_verified": VERIFIED,
            "uncertain": uncertain,
            "notes": notes,
        }
        key = (line, name, hex_color)
        current = grouped.get(key)
        if current is None or (current["td"] is None and td is not None) or (
            current["sku"] and sku and sku < current["sku"] and current["td"] == td
        ):
            grouped[key] = record
    return list(grouped.values()), skipped


def bambu_records() -> list[dict]:
    seed = json.loads(BAMBU_SEED.read_text())
    records = []
    for entry in seed["filaments"]:
        material = entry["material"]
        finish = entry["finish"]
        if material not in MATERIALS or finish not in FINISHES:
            raise SystemExit(f"Bad Bambu classification: {entry}")
        hex_color, repaired = parse_single_hex(entry["hex"])
        if hex_color is None or repaired:
            raise SystemExit(f"Bad Bambu hex: {entry}")
        records.append(
            {
                "brand": "Bambu Lab",
                "line": entry["line"],
                "material": material,
                "finish": finish,
                "name": entry["name"],
                "hex": hex_color,
                "td": entry.get("td"),
                "sku": entry.get("sku"),
                "source_url": entry["source_url"],
                "last_verified": entry["last_verified"],
                "uncertain": bool(entry.get("uncertain", False)),
                "notes": entry.get("notes"),
            }
        )
    return records


def assign_ids(records: list[dict]) -> list[dict]:
    seen: set[str] = set()
    ordered: list[dict] = []
    for record in records:
        base = slug(f"{record['brand']}-{record['line']}-{record['name']}")
        ident = base
        if ident in seen:
            ident = slug(f"{base}-{record['sku'] or record['hex']}")
        n = 2
        while ident in seen:
            ident = f"{base}-{n}"
            n += 1
        seen.add(ident)
        ordered.append(
            {
                "id": ident,
                "brand": record["brand"],
                "line": record["line"],
                "material": record["material"],
                "finish": record["finish"],
                "name": record["name"],
                "hex": record["hex"],
                "td": record["td"],
                "sku": record["sku"],
                "source_url": record["source_url"],
                "last_verified": record["last_verified"],
                "uncertain": record["uncertain"],
                "notes": record["notes"],
            }
        )
    return ordered


def main() -> None:
    xlsx = download_xlsx()
    polymaker, skipped = polymaker_records(read_xlsx(xlsx))
    bambu = bambu_records()
    records = bambu + polymaker
    records.sort(key=lambda item: (item["brand"], item["line"], item["name"], item["hex"]))
    records = assign_ids(records)
    payload = {
        "schema_version": 1,
        "dataset_version": VERIFIED,
        "notes": (
            "Hex codes are copied from brand publications. They approximate a physical spool. "
            "Bambu Lab entries come from the official hex-code PDFs linked on the product pages. "
            "Colorways sold without a published hex are omitted. Polymaker entries are single-hex "
            "rows from the official Hex and TD workbook. Multi-color and gradient rows without one "
            "hex are omitted. TD is transmission distance in millimeters, used by HueForge."
        ),
        "sources": [
            {
                "brand": "Bambu Lab",
                "url": "https://us.store.bambulab.com/products/pla-matte",
                "note": (
                    "PLA Basic, PLA Matte, PLA Silk+, and PLA Metal hex tables downloaded "
                    f"from the US store product pages on {VERIFIED}."
                ),
            },
            {
                "brand": "Polymaker",
                "url": POLYMAKER_PAGE,
                "note": "Hex and TD Info.xlsx linked from the Polymaker wiki.",
            },
        ],
        "filaments": records,
    }
    OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    OUTPUT.write_text(json.dumps(payload, indent=2, ensure_ascii=False) + "\n")
    print(f"Wrote {len(records)} filaments to {OUTPUT}")
    print("skipped", skipped)
    counts: dict[tuple[str, str], int] = defaultdict(int)
    for record in records:
        counts[(record["brand"], record["line"])] += 1
    for (brand, line), count in sorted(counts.items()):
        print(f"{count:4}  {brand}  |  {line}")


if __name__ == "__main__":
    try:
        main()
    except urllib.error.URLError as error:
        sys.exit(f"Could not download the Polymaker workbook: {error}")
