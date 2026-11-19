# PO2 Proxy Explorer: two-core preview

A public preview of **64PE406-E1** and **DSDP-90-593**. The first core retains its three linked studies:

- Hennekam et al. (2020), https://doi.org/10.1029/2020GL089183
- Rush et al. (2019), https://doi.org/10.5194/bg-16-2467-2019
- van Kemenade et al. (2023), https://doi.org/10.1016/j.gca.2023.06.018

DSDP-90-593 adds 24 samples with U, Re and Th from the public Durand (2016)
archive: https://doi.pangaea.de/10.1594/PANGAEA.864666, related to Durand et al.
(2018), https://doi.org/10.1016/j.epsl.2018.03.036. Only archive event 90-593 is
included. Its data retain the archive's CC BY 3.0 licence and attribution.
U and Th are expressed as ug/g, equivalent to mg/kg. Re is converted from mg/kg
to ng/g by multiplying by 1,000. Ages retain ka BP. The additional record and
its source metadata are in data/core-dsdp-90-593.json, referenced by data.json.

Use Overview to browse the four sources. In Proxy groups & map, choose
Elements & enrichment factors to see both locations, then select a core to
plot and download its measurements. Related forms share a panel with separate
scales. Site comparison shows both cores, including uranium (U) in the same
units and age–depth profiles for each source.

Location evidence: https://doi.pangaea.de/10.1594/PANGAEA.923191 and
https://doi.pangaea.de/10.1594/PANGAEA.864666.

No original Excel files, internal contributor fields or other cores are included.
The complete dashboard remains separate. Data retain source units, workbook
rows and references; age models and proxy interpretation remain subject to review.
No new licence is applied to third-party observations.

## Hosting and updating

This is a static site. Publish main from /(root) in GitHub Settings → Pages.
The account's existing custom domain gives https://appel.co.uk/PO2_PAGES/.
Scripts, libraries and fallback coastline assets are local. The proxy-group map
uses Esri ocean relief tiles (GEBCO/NOAA) over HTTPS; this background requires
an internet connection. The bundled coastline remains
available underneath the imagery. data.json lists UTF-8
snapshot parts, which are joined before any data are displayed.

The private project's scripts/export_github_pages.py exports the original
64PE406-E1 snapshot. This public site adds only the explicitly requested second
core through data.json; subsequent exports should preserve that addition.
The exporter itself does not push or enable hosting.
