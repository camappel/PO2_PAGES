#!/usr/bin/env python3
"""Build paired Holocene and LGM maps from Wide_format_HOLOvsLGM.xlsx."""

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
OUTPUT = ROOT / "data" / "holo_lgm.json"
INTERVALS = {
    "HOLO_0-4ka": {
        "id": "HOLO_0-4ka",
        "label": "Holocene · 0–4 ka BP",
        "shortLabel": "Holocene",
        "ageMinKa": 0,
        "ageMaxKa": 4,
    },
    "LGM_19-23ka": {
        "id": "LGM_19-23ka",
        "label": "LGM · 19–23 ka BP",
        "shortLabel": "LGM",
        "ageMinKa": 19,
        "ageMaxKa": 23,
    },
}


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
        "Metadata_ID",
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
        "Age_model_resolution_flag",
        "Age_model_quality_flag",
        "Proxy_quantification",
        "Proxy_category",
    )
    missing = [name for name in required if name not in indices]
    if missing:
        raise ValueError(f"HOLO/LGM sheet is missing columns: {', '.join(missing)}")
    missing_proxy_columns = sorted(set(categories) - set(indices))
    if missing_proxy_columns:
        raise ValueError(
            f"README proxy columns absent from HOLO/LGM sheet: {missing_proxy_columns}"
        )

    observations = []
    proxies = {}
    source_names = set()
    cores = set()
    source_meta = {}
    core_meta = {}
    interval_data = {
        interval_id: {
            "sourceNames": set(),
            "cores": set(),
            "sourceRows": set(),
            "categoryCounts": collections.Counter(),
            "fieldCounts": collections.Counter(),
            "quantificationCounts": collections.Counter(),
            "observationCount": 0,
        }
        for interval_id in INTERVALS
    }

    for source_row, row in enumerate(rows, start=3):
        interval_id = text(row[indices["Time_interval"]])
        if interval_id not in INTERVALS:
            continue
        core = text(row[indices["Core_ID"]])
        source_name = text(row[indices["Spreadsheet_name"]])
        if not core or not source_name:
            continue

        source_names.add(source_name)
        cores.add(core)
        interval_data[interval_id]["sourceNames"].add(source_name)
        interval_data[interval_id]["cores"].add(core)
        interval_data[interval_id]["sourceRows"].add(source_row)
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
            "metadataId": text(row[indices["Metadata_ID"]]),
            "sampleId": text(row[indices["Sample_ID"]]),
            "source": source_name,
            "interval": interval_id,
            "depthRange": text(row[indices["Depth_proxy_range"]]),
            "ageRange": text(row[indices["Age_proxy_range"]]),
            "nSamples": number(row[indices["N_samples"]]),
            "dataType": text(row[indices["Data_type"]]),
            "qualityFlag": text(row[indices["Age_model_quality_flag"]]),
            "resolutionFlag": text(row[indices["Age_model_resolution_flag"]]),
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
            interval_data[interval_id]["fieldCounts"][observed_field] += 1
            interval_data[interval_id]["categoryCounts"][definition["id"]] += 1
            row_count += 1
        if row_count:
            interval_data[interval_id]["quantificationCounts"][
                shared["quantification"]
            ] += row_count
        interval_data[interval_id]["observationCount"] += row_count

    by_interval = {}
    for interval_id, values in interval_data.items():
        by_interval[interval_id] = {
            "sourceRows": len(values["sourceRows"]),
            "sourceRecords": len(values["sourceNames"]),
            "cores": len(values["cores"]),
            "proxyFields": len(values["fieldCounts"]),
            "observations": values["observationCount"],
            "categories": dict(values["categoryCounts"]),
            "fields": dict(values["fieldCounts"]),
            "quantification": dict(values["quantificationCounts"]),
        }

    payload = {
        "source": (
            "Holocene and LGM averages from Wide_format_HOLOvsLGM.xlsx; "
            "proxy fields mapped by README Category"
        ),
        "intervals": list(INTERVALS.values()),
        "categories": GROUP_DEFINITIONS,
        "proxies": dict(sorted(proxies.items())),
        "sources": dict(sorted(source_meta.items())),
        "cores": dict(sorted(core_meta.items())),
        "observations": observations,
        "summary": {
            "sourceRows": len({observation["sourceRow"] for observation in observations}),
            "sourceRecords": len(source_names),
            "cores": len(cores),
            "proxyFields": len(proxies),
            "observations": len(observations),
            "byInterval": by_interval,
        },
    }
    workbook.close()
    if not observations:
        raise ValueError("The HOLO/LGM workbook produced no numeric observations")
    for interval_id, values in by_interval.items():
        if not values["observations"]:
            raise ValueError(f"{interval_id} produced no numeric observations")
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
        raise RuntimeError("HOLO/LGM snapshot did not round-trip")
    print(
        json.dumps(
            {
                "source": str(args.source),
                "intervals": payload["summary"]["byInterval"],
                "output": str(OUTPUT),
                "bytes": len(snapshot.encode("utf-8")),
            },
            indent=2,
            ensure_ascii=False,
        )
    )


if __name__ == "__main__":
    main()
