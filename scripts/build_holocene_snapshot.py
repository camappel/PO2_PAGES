#!/usr/bin/env python3
"""Build the dedicated Holocene snapshot from Wide_format_HOLOvsLGM.xlsx."""

from __future__ import annotations

import argparse
import collections
import json
from pathlib import Path

from openpyxl import load_workbook

from build_wide_snapshot import (
    CATEGORY_BY_SOURCE,
    GROUP_DEFINITIONS,
    ROOT,
    field_name,
    number,
    source_links,
    text,
    unit_for,
)


DEFAULT_SOURCE = (
    ROOT.parent
    / "web"
    / "Harmonization folder - version 2"
    / "output"
    / "Wide_format_HOLOvsLGM.xlsx"
)
README_SHEET = "README_wide_format_HOLOvsLGM"
DATA_SHEET = "Wide_format_HOLOvsLGM"
INTERVAL_ID = "HOLO_0-4ka"
OUTPUT = ROOT / "data" / "holocene.json"


def category_columns(workbook):
    sheet = workbook[README_SHEET]
    rows = sheet.iter_rows(values_only=True)
    headers = [text(value) for value in next(rows)]
    positions = {name: index for index, name in enumerate(headers) if name}
    needed = ("Column name", "Unit", "Shared/Proxy/Helper", "Category")
    missing = [name for name in needed if name not in positions]
    if missing:
        raise ValueError(f"README sheet is missing columns: {', '.join(missing)}")
    result = {}
    for row in rows:
        name = text(row[positions["Column name"]])
        kind = text(row[positions["Shared/Proxy/Helper"]])
        category = text(row[positions["Category"]])
        if not name or kind != "Proxy":
            continue
        definition = CATEGORY_BY_SOURCE.get(category)
        if definition is None:
            raise ValueError(f"Unknown Category {category!r} for {name!r}")
        result[name] = {
            **definition,
            "sourceCategory": category,
            "readmeUnit": text(row[positions["Unit"]]),
        }
    return result


def build(source):
    workbook = load_workbook(source, read_only=True, data_only=True)
    categories = category_columns(workbook)
    sheet = workbook[DATA_SHEET]
    rows = sheet.iter_rows(values_only=True)
    headers = [text(value) for value in next(rows)]
    units = [text(value, 300) for value in next(rows)]
    indices = {name: index for index, name in enumerate(headers) if name}
    required = (
        "Spreadsheet_name",
        "Full_reference",
        "Data_link(s)",
        "Sample_ID",
        "Core_ID",
        "Ocean",
        "Sea",
        "Water_depth",
        "Latitude",
        "Longitude",
        "Time_interval",
        "Depth_proxy_range",
        "Age_proxy_range",
        "N_samples",
        "Data_type",
        "Proxy_quantification",
        "Proxy_category",
    )
    missing = [name for name in required if name not in indices]
    if missing:
        raise ValueError(f"HOLO sheet is missing columns: {', '.join(missing)}")
    missing_proxy_columns = sorted(set(categories) - set(indices))
    if missing_proxy_columns:
        raise ValueError(
            f"README proxy columns absent from HOLO sheet: {missing_proxy_columns}"
        )

    observations = []
    proxies = {}
    source_names = set()
    cores = set()
    source_meta = {}
    core_meta = {}
    category_counts = collections.Counter()
    field_counts = collections.Counter()
    quantification_counts = collections.Counter()
    for source_row, row in enumerate(rows, start=3):
        if text(row[indices["Time_interval"]]) != INTERVAL_ID:
            continue
        core = text(row[indices["Core_ID"]])
        source_name = text(row[indices["Spreadsheet_name"]])
        if not core or not source_name:
            continue
        source_names.add(source_name)
        cores.add(core)
        source_meta.setdefault(
            source_name,
            {
                "reference": text(row[indices["Full_reference"]], 4000),
                "sourceUrl": source_links(row[indices["Data_link(s)"]]),
            },
        )
        core_meta.setdefault(
            core,
            {
                "ocean": text(row[indices["Ocean"]]),
                "sea": text(row[indices["Sea"]]),
                "waterDepthM": (
                    abs(number(row[indices["Water_depth"]]))
                    if number(row[indices["Water_depth"]]) is not None
                    else None
                ),
                "latitude": number(row[indices["Latitude"]]),
                "longitude": number(row[indices["Longitude"]]),
            },
        )
        shared = {
            "core": core,
            "sampleId": text(row[indices["Sample_ID"]]),
            "source": source_name,
            "timeInterval": INTERVAL_ID,
            "depthRange": text(row[indices["Depth_proxy_range"]]),
            "ageRange": text(row[indices["Age_proxy_range"]]),
            "nSamples": number(row[indices["N_samples"]]),
            "dataType": text(row[indices["Data_type"]]),
            "quantification": text(row[indices["Proxy_quantification"]]),
            "rowCategory": text(row[indices["Proxy_category"]]),
            "sourceRow": source_row,
        }
        row_count = 0
        for base, definition in categories.items():
            index = indices[base]
            if index >= len(row):
                continue
            value = number(row[index])
            if value is None:
                continue
            observed_field = field_name(base, row, indices)
            error_index = indices.get(f"{base}_error")
            error = number(row[error_index]) if error_index is not None else None
            unit = unit_for(base, row, indices, units)
            proxies.setdefault(
                observed_field,
                {
                    "field": observed_field,
                    "sourceColumn": base,
                    "category": definition["id"],
                    "categoryLabel": definition["label"],
                    "unit": unit,
                },
            )
            observations.append(
                {
                    **shared,
                    "field": observed_field,
                    "value": round(value, 10),
                    "error": error,
                    "unit": unit,
                }
            )
            field_counts[observed_field] += 1
            category_counts[definition["id"]] += 1
            row_count += 1
        if row_count:
            quantification_counts[shared["quantification"]] += row_count

    payload = {
        "source": (
            "Holocene-only averages from Wide_format_HOLOvsLGM.xlsx; "
            "proxy fields mapped by README Category"
        ),
        "interval": {
            "id": INTERVAL_ID,
            "label": "Holocene · 0–4 ka BP",
            "ageMinKa": 0,
            "ageMaxKa": 4,
        },
        "categories": GROUP_DEFINITIONS,
        "proxies": dict(sorted(proxies.items())),
        "sources": dict(sorted(source_meta.items())),
        "cores": dict(sorted(core_meta.items())),
        "observations": observations,
        "summary": {
            "sourceRows": len(
                {
                    observation["sourceRow"]
                    for observation in observations
                }
            ),
            "sourceRecords": len(source_names),
            "cores": len(cores),
            "proxyFields": len(proxies),
            "observations": len(observations),
            "categories": dict(category_counts),
            "fields": dict(field_counts),
            "quantification": dict(quantification_counts),
        },
    }
    workbook.close()
    if not observations:
        raise ValueError("The Holocene interval produced no numeric observations")
    return payload


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", type=Path, default=DEFAULT_SOURCE)
    args = parser.parse_args()
    payload = build(args.source)
    OUTPUT.parent.mkdir(exist_ok=True)
    snapshot = json.dumps(payload, ensure_ascii=False, separators=(",", ":"))
    OUTPUT.write_text(snapshot, encoding="utf-8")
    if json.loads(OUTPUT.read_text(encoding="utf-8")) != payload:
        raise RuntimeError("Holocene snapshot did not round-trip")
    print(
        json.dumps(
            {
                "source": str(args.source),
                "interval": payload["interval"]["id"],
                **payload["summary"],
                "output": str(OUTPUT),
                "bytes": len(snapshot.encode("utf-8")),
            },
            indent=2,
            ensure_ascii=False,
        )
    )


if __name__ == "__main__":
    main()
