#!/usr/bin/env python3
"""Join harmonized source records to their proxy issues and age-model flags."""

import argparse
import csv
import json
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
FLAGS = {
    "Age_model_resolution_flag": "ageModelResolution",
    "Age_model_quality_flag": "ageModelQuality",
}
ISSUE_LABELS = {
    "missing data": "Missing data",
    "missing data - for dd13c data team": "Missing data",
    "missing age": "Missing age",
    "missing depth": "Missing depth",
    "no age model": "No age model",
}
NO_ISSUE = {"", "no issue", "n/a"}


def snapshot_records():
    manifest = json.loads((ROOT / "data.json").read_text(encoding="utf-8"))
    snapshot = "".join((ROOT / part).read_text(encoding="utf-8") for part in manifest["parts"])
    return {
        (record["core"], record["file"]): record["id"]
        for record in json.loads(snapshot)["records"]
        if len(record["siteIds"]) == 1
    }


def issues_by_metadata_id(path):
    issues = {}
    with path.open(encoding="utf-8-sig", newline="") as stream:
        next(stream)  # Column group labels sit above the metadata headers.
        rows = csv.DictReader(stream)
        for row in rows:
            metadata_id = row["META_no."].strip()
            if not metadata_id:
                continue
            if metadata_id in issues:
                raise ValueError(f"Duplicate metadata ID: {metadata_id}")
            # Export issue categories. The metadata can include internal notes.
            labels = {part.strip().casefold() for part in row["Issue_proxy"].split(";")}
            issues[metadata_id] = {ISSUE_LABELS.get(label, "Other recorded issue") for label in labels - NO_ISSUE}
    return issues


def age_model_flag(value, prefix):
    value = value.strip()
    allowed = {"N/A", "Missing", "To be filled in", *(f"{prefix}{score}" for score in range(4))}
    return value if value in allowed else None


def source_quality(wide_path, metadata_path):
    records = snapshot_records()
    issues = issues_by_metadata_id(metadata_path)
    quality = {}
    with wide_path.open(encoding="utf-8-sig", newline="") as stream:
        for row in csv.DictReader(stream):
            record_id = records.get((row["Core_ID"].strip(), row["Spreadsheet_name"].strip()))
            if record_id is None:
                continue
            checks = quality.setdefault(record_id, {"issues": set(), "ageModelResolution": set(), "ageModelQuality": set()})
            checks["issues"].update(issues.get(row["Metadata_ID"].strip(), ()))
            for column, key in FLAGS.items():
                flag = age_model_flag(row[column], "R" if key == "ageModelResolution" else "Q")
                if flag:
                    checks[key].add(flag)
    return {
        record_id: {key: sorted(values) for key, values in checks.items() if values}
        for record_id, checks in sorted(quality.items())
        if any(checks.values())
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--wide", type=Path, required=True, help="Wide_format_allsamples.csv")
    parser.add_argument("--metadata", type=Path, required=True, help="Metadata.csv")
    args = parser.parse_args()
    records = source_quality(args.wide, args.metadata)
    if not records:
        raise ValueError("No quality metadata matched the dashboard snapshot")
    output = ROOT / "data/comparison-quality.json"
    output.write_text(json.dumps({"records": records}, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"{len(records)} source records with quality metadata; {sum(bool(record.get('issues')) for record in records.values())} with known issues")


if __name__ == "__main__":
    main()
