# PO₂ Proxy Explorer

Explore Florent’s version 2 harmonization of sediment-core proxy data. Overview
shows coverage by core and source workbook. Proxy groups & map uses the
workbook’s `Category` metadata and can plot values by age, depth or source row.

Core comparison supports searching and selecting multiple cores. The availability
table reports dated observations in the selected unit and age range for each
core. Expand source records for documented issues and age-model flags. The
known-issues checkbox filters the availability table.

The **Holocene–LGM** tab reads both `HOLO_0-4ka` and `LGM_19-23ka` rows from
`Wide_format_HOLOvsLGM.xlsx`. The user chooses one category and one proxy, and
the page displays Holocene and LGM maps using the same numerical colour scale,
followed by a separate Holocene–LGM change map.

Markers represent the mean of the available harmonized source values for each
core and proxy. The two state maps include every available core. The change map
includes only strict pairs with the same `Metadata_ID`, proxy, unit and
quantification in both intervals. Change is defined as `LGM − Holocene`; positive
values were higher during the LGM and negative values were lower during the LGM.
The three maps share pan and zoom state so the same regions can be compared
directly. Users can edit the Holocene/LGM limits beside their shared colour bar
and the change-map limits beside its separate colour bar. Switching proxy
restores both scales to Auto. Marker popups include the core's ocean/sea and
water depth.

Data retain source units, source rows and references where available. Ages are
shown in ka BP. Coordinate conflicts stay in the core list for review and are
held off the map.

## Hosting and updating

For local development, edit this checkout and run `python3 scripts/serve_local.py`
from its root. Open <http://127.0.0.1:8765/github-pages/>. The preview serves
the files in this checkout directly. Old `/PO2-prototype.html` bookmarks open
the same dashboard and keep the selected tab.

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

Build the paired Holocene–LGM snapshot with:

```bash
python3 scripts/build_holo_lgm_snapshot.py
```

Use `--source /path/to/Wide_format_HOLOvsLGM.xlsx` to read a workbook stored
elsewhere. The generated file is `data/holo_lgm.json`.
