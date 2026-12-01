#!/usr/bin/env python3
"""Build the public PO2 snapshot from the harmonized wide-format workbook."""

from __future__ import annotations

import argparse
import collections
import hashlib
import json
import math
from pathlib import Path

from openpyxl import load_workbook


ROOT = Path(__file__).resolve().parents[1]
DEFAULT_SOURCE = (
    ROOT.parent
    / "web"
    / "Harmonization folder - version 2"
    / "output"
    / "Wide_format_allsamples.xlsx"
)
WIDE_SHEET = "Wide_format_allsamples"
README_SHEET = "README_wide_format_allsamples"
DEFAULT_CORES = ("64PE406-E1", "DSDP-90-593")
PART_SIZE = 1_000_000

# The workbook uses one spelling for a few categories. Keep the public labels
# explicit and stable so they can be referred to by name in the dashboard.
CATEGORY_SPECS = (
    ("Sediment characteristics", "sediment-characteristics", "Sediment characteristics"),
    ("Bulk redox-sensitive metals", "bulk-redox-metals", "Bulk redox-sensitive metals"),
    ("Metal isotopes", "metal-isotopes", "Metal isotopes"),
    ("Biomarkers", "biomarkers", "Biomarkers"),
    ("Nitrogen isotopes", "nitrogen-isotopes", "Nitrogen isotopes"),
    ("Trace elements", "trace-elements", "Trace elements"),
    ("Foraminifera morphology", "foraminiferal-morphology", "Foraminiferal morphology"),
    ("Productivity indicators", "productivity-indicators", "Productivity indicators"),
    ("Globorotaloides hexagonus", "globorotaloides-hexagonus", "Globorotaloides hexagonus"),
    ("Foraminiferal stable isotopes", "foraminiferal-stable-isotopes", "Foraminiferal stable isotopes"),
    ("Foraminiferal dd13C", "foraminiferal-dd13c", "Foraminiferal δ¹³C"),
    (
        "Benthic foraminifera assemblages",
        "benthic-foraminiferal-assemblages",
        "Benthic foraminifera assemblages",
    ),
    ("Magnetofossils", "magnetofossils", "Magnetofossils"),
    ("Metazoan assemblages", "metazoan-assemblages", "Metazoan assemblages"),
    ("Other proxies", "other-proxies", "Other proxies"),
)
CATEGORY_BY_SOURCE = {
    source: {"id": group_id, "label": label}
    for source, group_id, label in CATEGORY_SPECS
}
GROUP_DEFINITIONS = [
    {
        "id": group_id,
        "label": label,
        "description": f"Harmonized proxy fields in the {label} category",
    }
    for _, group_id, label in CATEGORY_SPECS
]

# Some wide-format columns contain several measurements distinguished by a
# companion type column. Split those values while retaining the source column
# and Category for grouping.
TYPE_SPLITS = {
    "Ladderane_FA": "Ladderane_FA_type",
    "GDGT": "GDGT_type",
}
CONDITIONAL_UNITS = {
    "aU": "aU_unit",
    "Th": "Th_unit",
    "Total_ladderane": "Total_ladderane_unit",
    "SC_ladderane_total": "SC_ladderane_total_unit",
    "BH_fraction": "BH_fraction_unit",
}
SITE_OVERRIDES = {
    "64PE406-E1": {
        "latitude": 33.30167,
        "longitude": 33.395,
        "water_depth_m": 1760,
        "location_status": "archive_matched",
        "location_source": "https://doi.pangaea.de/10.1594/PANGAEA.923191",
    },
    "DSDP-90-593": {
        "latitude": -40.5078,
        "longitude": 167.6745,
        "water_depth_m": 1068,
        "location_status": "archive_matched",
        "location_source": "https://doi.pangaea.de/10.1594/PANGAEA.864666",
    },
}


def text(value, limit=None):
    if value is None:
        return ""
    result = str(value).strip()
    return result[:limit] if limit else result


def number(value):
    if isinstance(value, bool) or value is None:
        return None
    try:
        result = float(value)
    except (TypeError, ValueError):
        return None
    return result if math.isfinite(result) else None


def field_name(base, row, indices):
    type_column = TYPE_SPLITS.get(base)
    if not type_column or type_column not in indices:
        return base
    suffix = text(row[indices[type_column]])
    return f"{suffix}_{base}" if suffix else base


def unit_for(base, row, indices, units):
    unit_column = CONDITIONAL_UNITS.get(base)
    if unit_column and unit_column in indices:
        observed = text(row[indices[unit_column]])
        if observed:
            return observed
    return units[indices[base]]


def source_links(value):
    links = []
    for link in text(value).split(";"):
        link = link.strip()
        if link and link not in links:
            links.append(link)
    return "; ".join(links)


def category_columns(workbook):
    sheet = workbook[README_SHEET]
    rows = sheet.iter_rows(values_only=True)
    headers = [text(value) for value in next(rows)]
    positions = {name: index for index, name in enumerate(headers) if name}
    for required in ("Column name", "Unit", "Shared/Proxy/Helper", "Category"):
        if required not in positions:
            raise ValueError(f"README sheet is missing {required!r}")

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
            "source_category": category,
            "readme_unit": text(row[positions["Unit"]]),
        }
    return result


def new_record(core, source_name):
    return {
        "core": core,
        "source_name": source_name,
        "point_by_sample": {},
        "point_meta": [],
        "series": collections.defaultdict(dict),
        "undated": collections.defaultdict(dict),
        "field_groups": {},
        "field_columns": {},
        "field_units": {},
        "proxy_errors": {},
        "references": [],
        "links": [],
        "first_sample": None,
    }


def ensure_point(record, key, age, depth, source_row, review_metadata=()):
    if key in record["point_by_sample"]:
        return record["point_by_sample"][key]
    index = len(record["point_meta"])
    record["point_by_sample"][key] = index
    record["point_meta"].append([age, depth, source_row, 0, *review_metadata] if review_metadata else [age, depth, source_row, 0, None])
    return index


def finalize_record(record, site_id):
    points = record["point_meta"]
    ages = [point[0] for point in points if point[0] is not None]
    depths = [point[1] for point in points if point[1] is not None]
    age_bins = collections.Counter(str(min(int(age // 10) * 10, 200)) for age in ages)
    series = {}
    proxy_counts = {}
    for field in sorted(record["series"]):
        values = sorted(record["series"][field].values(), key=lambda point: point[0])
        series[field] = values
        proxy_counts[field] = len(values)
    undated = {
        field: sorted(values.values(), key=lambda point: (point[0] is None, point[0] or 0))
        for field, values in sorted(record["undated"].items())
    }
    record_id = Path(record["source_name"]).stem
    reference = "; ".join(record["references"])[:4000]
    links = source_links("; ".join(record["links"]))
    sample = None
    if record["first_sample"] is not None:
        sample = record["first_sample"]
    return {
        "id": record_id,
        "core": record["core"],
        "file": record["source_name"],
        "reference": reference,
        "samples": len(points),
        "dated": len(ages),
        "ageMin": round(min(ages), 4) if ages else None,
        "ageMax": round(max(ages), 4) if ages else None,
        "ageUnit": "ybp",
        "depthUnit": "m",
        "depthMin": min(depths) if depths else None,
        "depthMax": max(depths) if depths else None,
        "sampleExample": sample,
        "ageBins": dict(age_bins),
        "proxies": proxy_counts,
        "proxyUnits": record["field_units"],
        "fieldGroups": record["field_groups"],
        "fieldColumns": record["field_columns"],
        "proxyErrors": record["proxy_errors"],
        "borderSections": [],
        "series": series,
        "undatedSeries": undated,
        "pointMeta": points,
        "coreLabels": [record["core"]],
        "siteIds": [site_id],
        "coreSiteIds": [site_id],
        "sourceNote": "Measurements read from Wide_format_allsamples.xlsx and grouped by the README Category column.",
        "sourceUrls": links,
    }


def build(source, selected_cores, audit=None):
    workbook = load_workbook(source, read_only=True, data_only=True)
    categories = category_columns(workbook)
    sheet = workbook[WIDE_SHEET]
    rows = sheet.iter_rows(values_only=True)
    headers = [text(value) for value in next(rows)]
    units = [text(value, 300) for value in next(rows)]
    indices = {name: index for index, name in enumerate(headers) if name}
    required = (
        "Spreadsheet_name",
        "Full_reference",
        "Data_link(s)",
        "Core_ID",
        "Ocean",
        "Sea",
        "Water_depth",
        "Latitude",
        "Longitude",
        "Depth_proxy",
        "Age_proxy",
        "Proxy_category",
        "Proxy_quantification",
    )
    missing = [name for name in required if name not in indices]
    if missing:
        raise ValueError(f"Wide sheet is missing columns: {', '.join(missing)}")
    missing_proxy_columns = sorted(set(categories) - set(indices))
    if missing_proxy_columns:
        raise ValueError(f"README proxy columns absent from wide sheet: {missing_proxy_columns}")

    selected_cores = None if selected_cores is None else set(selected_cores)
    records = collections.OrderedDict()
    sites = {}
    for source_row, row in enumerate(rows, start=3):
        if len(row) < len(headers):
            row += (None,) * (len(headers) - len(row))
        core = text(row[indices["Core_ID"]])
        if not core or (selected_cores is not None and core not in selected_cores):
            continue
        source_name = text(row[indices["Spreadsheet_name"]])
        if not source_name:
            if audit is not None:
                audit["rows_without_source"] += 1
            continue
        key = (core, source_name)
        if audit is not None:
            audit["source_rows"][key] += 1
        record = records.setdefault(key, new_record(core, source_name))

        reference = text(row[indices["Full_reference"]], 4000)
        link = source_links(row[indices["Data_link(s)"]])
        if reference and reference not in record["references"]:
            record["references"].append(reference)
        if link and link not in record["links"]:
            record["links"].append(link)

        age_raw = number(row[indices["Age_proxy"]])
        depth = number(row[indices["Depth_proxy"]])
        age = round(age_raw / 1000, 4) if age_raw is not None else None
        sample_id = text(row[indices.get("Sample_ID", -1)]) if "Sample_ID" in indices else ""
        sample_key = (
            source_row
            if audit is not None
            else sample_id or f"{text(row[indices.get('Core_sample_label', -1)])}|{age_raw}|{depth}"
        )
        values = {}
        for base, definition in categories.items():
            index = indices[base]
            value = number(row[index])
            if value is None:
                continue
            observed_field = field_name(base, row, indices)
            error_index = indices.get(f"{base}_error")
            error = number(row[error_index]) if error_index is not None else None
            unit = unit_for(base, row, indices, units)
            values[observed_field] = (value, error, unit, base, index + 1, definition)
        if not values or (audit is None and age is None and depth is None):
            if audit is not None:
                audit["rows_without_plottable_values"][key] += 1
            continue
        if audit is not None and age is None and depth is None:
            audit["unpositioned_observations"] += len(values)

        review_metadata = ()
        if audit is not None:
            audit["plottable_rows"][key] += 1
            hole = text(row[indices["Core_hole"]]) if "Core_hole" in indices else ""
            sample_label = text(row[indices["Core_sample_label"]]) if "Core_sample_label" in indices else ""
            if hole and hole.casefold() not in ("n/a", "missing"):
                audit["holes"][key].add(hole)
            review_metadata = (age_raw, hole, sample_label, sample_id)

        if age is not None:
            point_index = ensure_point(record, sample_key, age, depth, source_row, review_metadata)
            for observed_field, (value, error, unit, base, column, definition) in values.items():
                point = [age, value if audit is not None else round(value, 8), point_index]
                if error is not None and error >= 0:
                    point.append(error)
                signature = tuple(point)
                if signature not in record["series"][observed_field]:
                    record["series"][observed_field][signature] = point
                record["field_groups"][observed_field] = definition["id"]
                record["field_columns"][observed_field] = column
                record["field_units"].setdefault(observed_field, unit)
                if error is not None:
                    record["proxy_errors"].setdefault(
                        observed_field,
                        {"field": f"{base}_error", "column": error_index + 1},
                    )
                if record["first_sample"] is None:
                    record["first_sample"] = {
                        "sourceRow": source_row,
                        "depth": depth,
                        "ageRaw": age_raw,
                        "ageKa": age,
                        "measurement": observed_field,
                        "value": round(value, 8),
                    }
        else:
            for observed_field, (value, error, unit, base, column, definition) in values.items():
                point = [depth, value if audit is not None else round(value, 8), source_row, 0, error, *review_metadata[1:]]
                signature = tuple(point)
                if signature not in record["undated"][observed_field]:
                    record["undated"][observed_field][signature] = point
                record["field_groups"][observed_field] = definition["id"]
                record["field_columns"][observed_field] = column
                record["field_units"].setdefault(observed_field, unit)

        site = sites.setdefault(
            core,
            {
                "core": core,
                "ocean": text(row[indices["Ocean"]]),
                "sea": text(row[indices["Sea"]]),
                "water_depth_m": abs(number(row[indices["Water_depth"]])) if number(row[indices["Water_depth"]]) is not None else None,
                "latitude": number(row[indices["Latitude"]]),
                "longitude": number(row[indices["Longitude"]]),
                "record_ids": [],
            },
        )
        if audit is not None:
            site = sites[core]
            for field, header in (("latitude", "Latitude"), ("longitude", "Longitude"), ("water_depth_m", "Water_depth")):
                value = number(row[indices[header]])
                if value is None:
                    continue
                if field == "water_depth_m":
                    value = abs(value)
                if site[field] is None:
                    site[field] = value
                elif abs(value - site[field]) > (1 if field == "water_depth_m" else 0.01):
                    audit["coordinate_conflicts"][core].add(field)
    output_records = []
    sources = []
    for (core, source_name), record in records.items():
        if not record["series"] and not record["undated"]:
            continue
        site = sites[core]
        site_id = f"PO2-{core}"
        finalized = finalize_record(record, site_id)
        if audit is not None:
            finalized["id"] = f"v2:{core}:{finalized['id']}"
            finalized["coreHoles"] = sorted(audit["holes"][core, source_name])
        output_records.append(finalized)
        if finalized["id"] not in site["record_ids"]:
            site["record_ids"].append(finalized["id"])
        sources.append(
            {
                "record_id": finalized["id"],
                "source_file": record["source_name"],
                "site_ids": site_id,
                "raw_label_count": 1,
                "reference": finalized["reference"],
                "source_urls": finalized["sourceUrls"],
            }
        )

    registry_sites = []
    for core in sorted(sites if selected_cores is None else selected_cores):
        site = sites.get(core)
        if not site:
            continue
        override = SITE_OVERRIDES.get(core, {}) if audit is None else {}
        latitude = override.get("latitude", site["latitude"])
        longitude = override.get("longitude", site["longitude"])
        coordinate_conflict = audit is not None and bool(
            audit["coordinate_conflicts"].get(core, set()) & {"latitude", "longitude"}
        )
        registry_sites.append(
            {
                "site_id": f"PO2-{core}",
                "canonical_label": core,
                "aliases": [core],
                "region": site["ocean"],
                "basin": site["sea"],
                "latitude": latitude,
                "longitude": longitude,
                "water_depth_m": override.get("water_depth_m", site["water_depth_m"]),
                "location_status": "conflict" if coordinate_conflict else override.get("location_status", "provisional"),
                "identity_status": "provisional",
                "map_ready": (
                    not coordinate_conflict
                    and latitude is not None
                    and longitude is not None
                    and abs(latitude) <= 90
                    and abs(longitude) <= 180
                ),
                "record_ids": site["record_ids"],
                "location_source": override.get("location_source", ""),
            }
        )

    populated_groups = {
        group_id
        for record in output_records
        for group_id in record["fieldGroups"].values()
    }
    ordered_group_ids = [group_id for _, group_id, _ in CATEGORY_SPECS if group_id in populated_groups]
    proxy_groups = {
        field: next(
            label for _, group_id, label in CATEGORY_SPECS
            if group_id == group_id_for_field
        )
        for record in output_records
        for field, group_id_for_field in record["fieldGroups"].items()
    }
    payload = {
        "source": "Harmonized Wide_format_allsamples.xlsx; proxy fields grouped by README Category",
        "publicationScope": {
            "cores": [site["canonical_label"] for site in registry_sites],
            "siteIds": [site["site_id"] for site in registry_sites],
            "recordIds": [record["id"] for record in output_records],
        },
        "records": output_records,
        "proxyGroups": proxy_groups,
        "borderGroups": GROUP_DEFINITIONS,
        "issues": {},
        "registry": {
            "sites": registry_sites,
            "source_records": sources,
            "summary": {
                "source_workbooks": len(output_records),
                "registry_entries": len(registry_sites),
                "archive_matched": sum(
                    int(site["location_status"] == "archive_matched")
                    for site in registry_sites
                ),
                "sourced_locations": len(registry_sites),
                "map_ready": sum(int(site["map_ready"]) for site in registry_sites),
                "missing_location": sum(int(not site["map_ready"]) for site in registry_sites),
                "conflicting_location": 0,
                "multi_core_workbooks": 0,
            },
        },
        "profileContext": {},
    }
    workbook.close()
    return payload


def write_parts(payload):
    snapshot = json.dumps(payload, ensure_ascii=False, separators=(",", ":"))
    digest = hashlib.sha256(snapshot.encode("utf-8")).hexdigest()[:12]
    data_dir = ROOT / "data"
    data_dir.mkdir(exist_ok=True)
    parts = []
    for index, start in enumerate(range(0, len(snapshot), PART_SIZE), start=1):
        name = f"data/part-{digest}-{index:02d}.txt"
        (ROOT / name).write_text(snapshot[start : start + PART_SIZE], encoding="utf-8")
        parts.append(name)
    for old in data_dir.glob("part-*.txt"):
        relative = str(old.relative_to(ROOT))
        if relative not in parts:
            old.unlink()
    (ROOT / "data.json").write_text(
        json.dumps({"parts": parts}, separators=(",", ":")),
        encoding="utf-8",
    )
    joined = "".join((ROOT / name).read_text(encoding="utf-8") for name in parts)
    if json.loads(joined) != payload:
        raise RuntimeError("Generated snapshot parts did not round-trip")
    return snapshot, parts


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", type=Path, default=DEFAULT_SOURCE)
    parser.add_argument(
        "--core",
        action="append",
        dest="cores",
        help="Core_ID to include; repeat the option for more than one core",
    )
    parser.add_argument("--all-cores", action="store_true", help="Include all core labels from the workbook")
    args = parser.parse_args()
    if args.all_cores and args.cores:
        parser.error("Use --all-cores or --core")
    audit = None
    if args.all_cores:
        audit = {
            "source_rows": collections.Counter(),
            "plottable_rows": collections.Counter(),
            "rows_without_plottable_values": collections.Counter(),
            "rows_without_source": 0,
            "unpositioned_observations": 0,
            "holes": collections.defaultdict(set),
            "coordinate_conflicts": collections.defaultdict(set),
        }
    payload = build(args.source, None if args.all_cores else args.cores or DEFAULT_CORES, audit)
    if audit is not None:
        print(json.dumps({
            "workbook_core_labels": len({core for core, _ in audit["source_rows"]}),
            "workbook_sample_rows": sum(audit["source_rows"].values()),
            "rows_without_plottable_values": sum(audit["rows_without_plottable_values"].values()),
            "numeric_observations_without_age_or_depth": audit["unpositioned_observations"],
            "rows_without_source": audit["rows_without_source"],
            "coordinate_conflicts_held_off_map": sum(site["location_status"] == "conflict" for site in payload["registry"]["sites"]),
        }))
    snapshot, parts = write_parts(payload)
    print(
        json.dumps(
            {
                "source": str(args.source),
                "records": len(payload["records"]),
                "sites": len(payload["registry"]["sites"]),
                "populated_groups": sorted(
                    {group for record in payload["records"] for group in record["fieldGroups"].values()}
                ),
                "dated_rows": sum(record["dated"] for record in payload["records"]),
                "parts": parts,
                "snapshot_bytes": len(snapshot.encode("utf-8")),
            },
            indent=2,
            ensure_ascii=False,
        )
    )


if __name__ == "__main__":
    main()
