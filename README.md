# PO₂ Proxy Explorer

Explore Florent’s version 2 harmonization of sediment-core proxy data. Overview
shows coverage by core and source workbook. Proxy groups & map uses the
workbook’s `Category` metadata and can plot values by age, depth or source row.

Core comparison supports searching and selecting multiple cores. The availability
table reports dated observations in the selected unit and age range for each
core. Expand source records for documented issues and age-model flags. The
known-issues checkbox filters the availability table.

The **Holocene** tab reads `Wide_format_HOLOvsLGM.xlsx` and includes only the
`HOLO_0-4ka` interval. It uses the same category, map, searchable core list and
multi-measurement layout as Proxy groups & map, but covers the many Holocene
core records. Each selected core has one summary value per measurement for the
fixed Holocene interval. LGM rows are not included in this tab.

Data retain source units, source rows and references where available. Ages are
shown in ka BP. Coordinate conflicts stay in the core list for review and are
held off the map.

## Hosting and updating

This is a static site. Publish main from /(root) in GitHub Settings → Pages.
The account's existing custom domain gives https://appel.co.uk/PO2_PAGES/.
Scripts, libraries and fallback coastline assets are local. The proxy-group map
uses Esri ocean relief tiles (GEBCO/NOAA) over HTTPS; this background requires
an internet connection. The bundled coastline remains
available underneath the imagery. data.json lists UTF-8
snapshot parts, which are joined before any data are displayed.

Rebuild the sample snapshot and its source quality metadata from the version 2
outputs. The snapshot builder requires `openpyxl`.

```bash
python3 scripts/build_wide_snapshot.py --source /path/to/Wide_format_allsamples.xlsx --all-cores
python3 scripts/build_comparison_quality.py --wide /path/to/Wide_format_allsamples.csv --metadata /path/to/Metadata.csv
```

Build the separate Holocene snapshot with:

```bash
python3 scripts/build_holocene_snapshot.py
```

Use `--source /path/to/Wide_format_HOLOvsLGM.xlsx` to read a workbook stored
elsewhere. The generated file is `data/holocene.json`.
