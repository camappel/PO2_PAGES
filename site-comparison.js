window.PO2SiteComparison = (() => {
  const colours = ['#267a98', '#a65634', '#50884c', '#81569c', '#a27a17', '#aa4876', '#3f62a4', '#287d70'];
  const sourceSymbols = [['circle', '●'], ['square', '■'], ['diamond', '◆'],
    ['triangle-up', '▲'], ['triangle-down', '▼'], ['cross', '✚'], ['x', '✖'], ['star', '★']];
  const control = name => $(`#comparison-${name}`);
  const sites = new Map();
  const selected = new Map();
  let searchIndex, sourceReferences, map, markers;
  let ageWindow = [null, null];
  let measurementChoices = new Map();
  let extraColourIndex = 0;
  let coverageRows = [];
  let qualityByRecord = new Map();
  let qualityLoad;

  function measurementUnit(unit) {
    if (/^[uµμ]g\/g$/u.test(unit)) return 'µg/g';
    return unit.replace(/ \(add lithogenic background info to Column.*$/i, '');
  }

  function init() {
    for (const site of dataset.registry?.sites || []) {
      const sources = linkedSourceRecords(site);
      if (sources.length) sites.set(site.site_id, {site, sources, hiddenSources: new Set()});
    }
    if (sites.size < 2) {
      $('[data-view="site-comparison"]').hidden = true;
      return;
    }
    sourceReferences = new Map((dataset.registry.source_records || []).map(record => [record.record_id, record.reference]));
    searchIndex = [...sites.values()].map(({site}) => ({
      id: site.site_id,
      label: site.canonical_label,
      terms: [site.canonical_label, ...(site.aliases || [])].join(' ').toLowerCase(),
    })).sort((a, b) => a.label.localeCompare(b.label));
    const defaults = ['64PE406-E1', 'DSDP-90-593']
      .map(label => searchIndex.find(core => core.label === label)?.id)
      .filter(Boolean);
    for (const id of [...new Set([...defaults, ...searchIndex.map(core => core.id)])].slice(0, 2)) {
      addCore(id);
    }
    renderPicker();

    control('core-search').addEventListener('input', renderPicker);
    control('picker').addEventListener('submit', event => {
      event.preventDefault();
      const id = control('candidates').value;
      if (!sites.has(id) || selected.has(id)) return;
      addCore(id);
      control('core-search').value = '';
      control('core-search').focus();
      renderPicker();
      render(true);
    });
    control('field').addEventListener('change', () => render());
    control('issues-only').addEventListener('change', renderCoverage);
    control('fit').addEventListener('click', fitMap);
    control('age-form').addEventListener('submit', event => {
      event.preventDefault();
      const bounds = ['from', 'to'].map(name => control(name).value === '' ? null : control(name).valueAsNumber);
      if (bounds[0] !== null && bounds[1] !== null && bounds[0] >= bounds[1]) {
        control('range-note').textContent = 'Enter a start age smaller than the end age.';
        return;
      }
      ageWindow = bounds;
      render();
    });
    control('age-form').addEventListener('reset', () => {
      ageWindow = [null, null];
      render();
    });
  }

  function renderPicker() {
    const term = control('core-search').value.trim().toLowerCase();
    const matches = searchIndex.filter(core => !selected.has(core.id) && core.terms.includes(term));
    const options = matches.slice(0, 100);
    const select = control('candidates');
    select.innerHTML = options.map(({id, label}) =>
      `<option value="${esc(id)}">${esc(label)}</option>`).join('') ||
      '<option value="">No matching cores</option>';
    select.disabled = control('add').disabled = !options.length;
    control('result-count').textContent = matches.length > options.length
      ? `Showing ${fmt(options.length)} of ${fmt(matches.length)} matching cores. Refine the search to see more.`
      : `${fmt(matches.length)} matching ${matches.length === 1 ? 'core' : 'cores'}`;
    control('selection-count').textContent = `${fmt(selected.size)} ${selected.size === 1 ? 'core' : 'cores'} selected`;
  }

  function addCore(id) {
    const entry = sites.get(id);
    const {site, sources, hiddenSources} = entry;
    const used = new Set([...selected.values()].map(core => core.colour));
    const colour = colours.find(value => !used.has(value)) ||
      `hsl(${(++extraColourIndex * 137.5) % 360}, 62%, 36%)`;
    const label = esc(site.canonical_label);
    const waterDepth = Number.isFinite(site.water_depth_m) ?
      `${fmt(site.water_depth_m)} m water depth` : 'Water depth unavailable';
    const card = document.createElement('article');
    card.className = 'site-comparison-slot';
    card.style.setProperty('--source-colour', colour);
    card.innerHTML = `<div class="comparison-core-heading">
      <strong><i class="comparison-dot" style="--core-colour:${colour}" aria-hidden="true"></i>${label}</strong>
      <button class="text-button" type="button" aria-label="Remove ${label}">Remove</button>
    </div>
    <p class="site-comparison-summary">${waterDepth}</p>
    <fieldset class="site-comparison-sources"><legend>Sources for ${label}</legend>${sources.map((record, index) => {
      const reference = sourceReferences.get(record.id) || record.reference || 'No reference recorded';
      const [, glyph] = sourceSymbols[index % sourceSymbols.length];
      return `<div class="site-comparison-source">
        <label><input type="checkbox" value="${esc(record.id)}"${hiddenSources.has(record.id) ? '' : ' checked'}>
        <span class="site-comparison-symbol" aria-hidden="true">${glyph}</span><span>${esc(record.file)}</span></label>
        <small data-source-counts></small>
        <details><summary>${record.depthCorrection ? 'Source reference and depth correction' : 'Source reference'}</summary><p>${esc(reference)}</p>${record.sourceNote ? `<p>${esc(record.sourceNote)}</p>` : ''}${depthCorrectionNote(record)}</details>
      </div>`;
    }).join('')}</fieldset>`;
    card.querySelector('button').addEventListener('click', () => {
      selected.delete(id);
      card.remove();
      control('core-search').focus();
      renderPicker();
      render(true);
    });
    card.querySelector('fieldset').addEventListener('change', ({target}) => {
      if (target.checked) hiddenSources.delete(target.value);
      else hiddenSources.add(target.value);
      render();
    });
    control('selected').append(card);
    selected.set(id, {...entry, colour, counts: card.querySelectorAll('[data-source-counts]')});
  }

  function siteMeasurements({site, sources}) {
    const measurements = new Map();
    for (const record of sources) {
      for (const [field, points] of Object.entries(record.series || {})) {
        const unit = measurementUnit(record.proxyUnits?.[field] || '');
        if (!unit) continue;
        const key = JSON.stringify([field, unit]);
        if (!measurements.has(key) && points.some(point =>
          Number.isFinite(point[0]) && pointBelongsToSite(record, point[2], site.site_id))) {
          measurements.set(key, {field, unit});
        }
      }
    }
    return measurements;
  }

  function refreshMeasurementChoices() {
    const choices = new Map();
    for (const core of selected.values()) {
      for (const [key, measurement] of siteMeasurements(core)) {
        const existing = choices.get(key);
        if (existing) existing.coreCount++;
        else choices.set(key, {...measurement, coreCount: 1});
      }
    }
    const options = [...choices].sort(([, a], [, b]) =>
      proxyLabel(a.field).localeCompare(proxyLabel(b.field)) || a.unit.localeCompare(b.unit));
    measurementChoices = new Map(options);
    const fieldInput = control('field');
    const preferred = fieldInput.value;
    fieldInput.innerHTML = options.map(([key, {field, unit}]) =>
      `<option value="${esc(key)}">${esc(proxyLabel(field))} (${esc(unit)})</option>`).join('') ||
      (selected.size
        ? '<option value="">No dated measurements with recorded units</option>'
        : '<option value="">Add a core to choose a measurement</option>');
    fieldInput.disabled = !options.length;
    if (options.length) {
      const molybdenum = JSON.stringify(['Mo', 'µg/g']);
      const best = options.reduce((best, option) => {
        const difference = option[1].coreCount - best[1].coreCount;
        return difference > 0 || (difference === 0 && option[0] === molybdenum) ? option : best;
      });
      fieldInput.value = measurementChoices.has(preferred) ? preferred : best[0];
    }
  }

  function render(fit = false) {
    if (fit) refreshMeasurementChoices();
    const {field, unit} = measurementChoices.get(control('field').value) || {};
    control('measurement-title').textContent = field ? `${proxyLabel(field)} vs age` : 'Proxy measurement vs age';

    let minAge = Infinity, maxAge = -Infinity;
    const depthUnits = new Set();
    const entries = [];
    coverageRows = [];
    for (const {site, colour, sources, hiddenSources, counts} of selected.values()) {
      const sourceRows = sources.map((record, index) => {
        const enabled = !hiddenSources.has(record.id);
        const centimetres = record.depthUnit === 'cm';
        const depth = [];
        let hasDatedSamples = false;
        for (const {meta} of siteSampleRows(record, site.site_id)) {
          const [age, sourceDepth, row] = meta;
          if (!Number.isFinite(age)) continue;
          hasDatedSamples = true;
          if (enabled) {
            minAge = Math.min(minAge, age);
            maxAge = Math.max(maxAge, age);
          }
          if (Number.isFinite(sourceDepth) && inWindow(age)) {
            depth.push({age, value: centimetres ? sourceDepth / 100 : sourceDepth, row, sourceDepth});
          }
        }
        const dated = field && measurementUnit(record.proxyUnits?.[field] || '') === unit ?
          siteMeasurementSeries(record, site.site_id, field).filter(point => Number.isFinite(point.age)) : [];
        const measurements = dated.filter(point => inWindow(point.age));
        counts[index].textContent = `${fmt(depth.length)} age–depth pairs${field ?
          ` · ${fmt(measurements.length)} ${proxyLabel(field)} values` : ''}`;
        if (enabled) {
          if (depth.length) depthUnits.add(centimetres ? 'm' : record.depthUnit || '');
          const [symbol] = sourceSymbols[index % sourceSymbols.length];
          entries.push({site, record, colour, symbol, depth, measurements});
        }
        return {record, enabled, hasDatedSamples, dated: dated.length, observations: enabled ? measurements.length : 0};
      });
      const observations = sourceRows.reduce((total, source) => total + source.observations, 0);
      coverageRows.push({site, colour, sources: sourceRows, observations});
    }
    renderCoverage();
    control('legend').innerHTML = [...selected.values()].map(({site, colour}) =>
      `<span><i class="comparison-dot" style="--core-colour:${colour}"></i>${esc(site.canonical_label)}</span>`).join('');
    control('range-note').textContent = ageWindow.every(value => value === null) ?
      'Showing the full age range of the enabled sources.' : 'Age filter applied to both charts.';

    const ageRange = plotRange(minAge, maxAge);
    const depthUnit = [...depthUnits][0];
    const depthLabel = depthUnit ? `Sample depth (${depthUnit})` : 'Sample depth';
    const noWorkbooks = selected.size ? 'Enable a linked source to plot its observations.' : 'Add a core to view its observations.';
    if (depthUnits.size > 1) {
      showEmpty('depth-plot', 'Enable sources with compatible depth units to compare sample depths.');
    } else {
      drawPlot('depth-plot', entries, 'depth', depthLabel, depthUnit, ageRange,
        entries.length ? 'No dated sample depths in this age range.' : noWorkbooks);
    }
    drawPlot('measurement-plot', entries, 'measurements',
      field ? `${proxyLabel(field)} (${unit})` : '', unit, ageRange,
      entries.length ? (field ? 'No observations for this measurement in the enabled sources and age range.' :
        'Choose a dated measurement to view its observations.') : noWorkbooks);
    if (fit) renderMap();
  }

  async function readQuality() {
    const embedded = document.getElementById('po2-comparison-quality');
    try {
      const data = embedded ? JSON.parse(embedded.textContent) : await fetch('./data/comparison-quality.json', {cache: 'no-cache'})
        .then(response => response.ok ? response.json() : {});
      qualityByRecord = new Map(Object.entries(data.records || {}));
    } catch {
      // Older snapshots can still show coverage without the quality metadata.
    }
    control('issues-filter').hidden = qualityByRecord.size === 0;
    if (!$('#site-comparison').hidden) renderCoverage();
  }

  function coverageStatus({sources, observations}, field) {
    if (observations) return 'Available';
    if (sources.every(source => !source.hasDatedSamples)) return 'No dated observations';
    if (!field) return 'Choose a measurement';
    if (sources.some(source => source.enabled && source.dated)) return 'Outside age range';
    if (sources.some(source => source.dated) || sources.every(source => !source.enabled)) return 'Source disabled';
    return 'No dated data in this unit';
  }

  function sourceChecks(sources, isOpen, coreId) {
    const flagged = sources.filter(({record}) => qualityByRecord.get(record.id)?.issues?.length).length;
    return `<details data-core="${esc(coreId)}"${isOpen ? ' open' : ''}>
      <summary>${fmt(sources.length)} ${sources.length === 1 ? 'source' : 'sources'}${flagged ? ` · ${fmt(flagged)} with known issues` : ''}</summary>
      <ul>${sources.map(({record, enabled}) => {
        const {issues = [], ageModelResolution = [], ageModelQuality = []} = qualityByRecord.get(record.id) || {};
        const resolution = ageModelResolution.join(', ');
        const quality = ageModelQuality.join(', ');
        const ageModel = resolution && resolution === quality ? `Age-model resolution and quality: ${resolution}` :
          [resolution && `Age-model resolution: ${resolution}`, quality && `Age-model quality: ${quality}`].filter(Boolean).join(' · ');
        return `<li>${esc(record.file)}${issues.map(issue => `<span class="comparison-issue">${esc(issue)}</span>`).join('')}
          ${ageModel ? `<small>${esc(ageModel)}</small>` : ''}
          ${enabled ? '' : '<small>Disabled for plotting</small>'}</li>`;
      }).join('')}</ul></details>`;
  }

  function renderCoverage() {
    const fieldInput = control('field');
    const field = measurementChoices.get(fieldInput.value)?.field;
    const issuesOnly = control('issues-only').checked;
    const body = control('coverage-rows');
    const open = new Set([...body.querySelectorAll('details[open]')].map(details => details.dataset.core));
    const available = coverageRows.filter(row => row.observations).length;
    control('coverage-summary').textContent = field
      ? `${fieldInput.selectedOptions[0].textContent} · ${fmt(available)} of ${fmt(coverageRows.length)} selected cores with observations`
      : 'Counts reflect the enabled sources and the selected age range.';
    const rows = [];
    for (const row of coverageRows) {
      const {site, colour, sources, observations} = row;
      const shown = issuesOnly ? sources.filter(({record}) => qualityByRecord.get(record.id)?.issues?.length) : sources;
      if (!shown.length) continue;
      rows.push(`<tr>
        <th scope="row"><i class="comparison-dot" style="--core-colour:${colour}" aria-hidden="true"></i>${esc(site.canonical_label)}</th>
        <td>${field ? fmt(observations) : '—'}</td>
        <td>${coverageStatus(row, field)}</td>
        <td>${sourceChecks(shown, open.has(site.site_id) || issuesOnly, site.site_id)}</td>
      </tr>`);
    }
    body.innerHTML = rows.join('') || `<tr><td colspan="4">${issuesOnly
      ? 'No known issues for the selected source records.' : 'Add a core to check its measurement availability.'}</td></tr>`;
  }

  function inWindow(age) {
    return (ageWindow[0] === null || age >= ageWindow[0]) &&
      (ageWindow[1] === null || age <= ageWindow[1]);
  }

  function plotRange(min, max) {
    if (!Number.isFinite(min)) return undefined;
    const padding = Math.max((max - min) * 0.035, 0.001);
    let from = ageWindow[0] ?? min - padding;
    let to = ageWindow[1] ?? max + padding;
    if (from >= to) {
      const span = Math.max(max - min, 1);
      if (ageWindow[0] === null) from = to - span;
      else to = from + span;
    }
    return [from, to];
  }

  function showEmpty(name, message) {
    const node = control(name);
    if (node.data) Plotly.purge(node);
    node.textContent = message;
    node.classList.add('chart-empty');
  }

  function drawPlot(name, entries, series, title, unit, ageRange, empty) {
    const plotted = entries.filter(entry => entry[series].length);
    if (!plotted.length) {
      showEmpty(name, empty);
      return;
    }
    const node = control(name);
    node.classList.remove('chart-empty');
    if (!node.data) node.textContent = '';
    const isDepth = series === 'depth';
    const traces = plotted.map(({site, record, colour, symbol, [series]: points}) => {
      const convertedFromCm = isDepth && (record.depthUnit === 'cm' || record.depthCorrection?.originalUnit === 'cm');
      const originalDepth = convertedFromCm ? ' (%{customdata[1]:.6~g} cm in source)' : '';
      return {
        type: 'scatter',
        mode: 'markers',
        name: `${site.canonical_label} · ${record.file}`,
        x: points.map(point => point.age),
        y: points.map(point => point.value),
        marker: {color: colour, symbol, size: 7, opacity: 0.85},
        customdata: points.map(point => [point.row,
          isDepth && record.depthCorrection?.originalUnit === 'cm' ? point.sourceDepth * 100 : point.sourceDepth ?? null]),
        hovertemplate: `<b>${esc(site.canonical_label)}</b><br>Age %{x:.4~f} ka BP<br>%{y:.6~g}${unit ? ` ${esc(unit)}` : ''}${originalDepth}<br>${esc(record.file)} · row %{customdata[0]}<extra></extra>`,
      };
    });
    Plotly.react(node, traces, {
      height: 315,
      margin: {l: 68, r: 18, t: 20, b: 53},
      font: {family: 'Inter, system-ui, sans-serif', color: '#446575', size: 11},
      showlegend: false,
      xaxis: {title: {text: 'Age (ka BP)'}, range: ageRange, gridcolor: '#e8eff2', automargin: true},
      yaxis: {title: {text: title}, autorange: isDepth ? 'reversed' : true, gridcolor: '#e8eff2', automargin: true},
    }, {responsive: true, displaylogo: false, modeBarButtonsToRemove: ['lasso2d', 'select2d']});
  }

  function fitMap() {
    const locations = [...selected.values()].filter(({site}) => groupHasLocation(site)).map(({site}) => [site.latitude, site.longitude]);
    map?.fitBounds(locations.length ? locations : [[-70, -180], [80, 180]], {
      padding: [36, 36], maxZoom: 7, animate: false,
    });
  }

  function renderMap() {
    if (!map) {
      map = L.map(control('map'), {crs: L.CRS.EPSG4326, maxZoom: 8, scrollWheelZoom: false});
      L.geoJSON(window.PO2_LAND, {interactive: false, style: {
        color: '#9bafb0', weight: 0.8, fillColor: '#e1e8df', fillOpacity: 1,
      }}).addTo(map);
      markers = L.layerGroup().addTo(map);
      map.attributionControl.addAttribution('<a href="https://www.naturalearthdata.com/" target="_blank" rel="noopener">Natural Earth</a>');
    }
    map.invalidateSize();
    markers.clearLayers();
    let mapped = 0;
    for (const {site, colour} of selected.values()) {
      if (!groupHasLocation(site)) continue;
      mapped++;
      L.circleMarker([site.latitude, site.longitude], {
        radius: 7, color: '#fff', weight: 1.5, fillColor: colour, fillOpacity: 1,
      }).bindTooltip(esc(site.canonical_label)).bindPopup(
        `<strong>${esc(site.canonical_label)}</strong><br>${esc(statusLabel(site.location_status))}<br>${sourceLink(site.location_source)}`,
      ).addTo(markers);
    }
    if (!selected.size) {
      control('location-note').textContent = 'Add a core to see its location.';
    } else {
      control('location-note').textContent = mapped !== selected.size
        ? `${fmt(mapped)} of ${fmt(selected.size)} selected cores mapped.`
        : 'Coordinates from the PO2 site registry.';
    }
    control('fit').disabled = !mapped;
    fitMap();
  }

  return {
    init,
    available: () => sites.size >= 2,
    show() {
      if (sites.size >= 2) requestAnimationFrame(() => {
        if ($('#site-comparison').hidden) return;
        render(true);
        qualityLoad ??= readQuality();
      });
    },
  };
})();
