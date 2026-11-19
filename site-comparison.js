window.PO2SiteComparison = (() => {
  const colours = ['#267a98', '#a65634'];
  const slots = ['a', 'b'];
  const sourceSymbols = [['circle', '●'], ['square', '■'], ['diamond', '◆'],
    ['triangle-up', '▲'], ['triangle-down', '▼'], ['cross', '✚'], ['x', '✖'], ['star', '★']];
  const control = (name, slot) => $(`#comparison-${name}${slot ? `-${slot}` : ''}`);
  const siteLabel = site => sites.get(site).site.canonical_label;
  let sites = new Map(), map, markers, ageWindow = [null, null];
  let measurementChoices = new Map();

  function measurementUnit(unit) {
    if (/^[uµμ]g\/g$/u.test(unit)) return 'µg/g';
    // Some templates append instructions to the unit header.
    return unit.replace(/ \(add lithogenic background info to Column.*$/i, '');
  }

  function init() {
    for (const site of dataset.registry?.sites || []) {
      const sources = linkedSourceRecords(site);
      const hasDatedSource = sources.some(record => record.pointMeta?.some((meta, index) =>
        Number.isFinite(meta[0]) && pointBelongsToSite(record, index, site.site_id)));
      if (hasDatedSource) sites.set(site.site_id, {site, sources, hiddenSources: new Set()});
    }
    if (sites.size < 2) {
      $('[data-view="site-comparison"]').hidden = true;
      return;
    }
    sites = new Map([...sites].sort(([, a], [, b]) =>
      a.site.canonical_label.localeCompare(b.site.canonical_label)));
    const used = new Set();
    slots.forEach((slot, index) => {
      const candidates = [...sites.keys()];
      const siteInput = control('site', slot);
      siteInput.innerHTML = candidates.map(id =>
        `<option value="${esc(id)}">${esc(siteLabel(id))}</option>`).join('');
      siteInput.value = candidates.find(id => !used.has(id));
      used.add(siteInput.value);
      renderSourceChoices(slot, colours[index]);
      siteInput.addEventListener('change', () => {
        renderSourceChoices(slot, colours[index]);
        disableSelectedSites();
        render(true);
      });
      control('sources', slot).addEventListener('change', ({target}) => {
        const {hiddenSources} = sites.get(siteInput.value);
        if (target.checked) hiddenSources.delete(target.value);
        else hiddenSources.add(target.value);
        render();
      });
    });
    disableSelectedSites();
    control('field').addEventListener('change', () => render());
    control('fit').addEventListener('click', () => fitMap(selection()));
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

  function disableSelectedSites() {
    slots.forEach((slot, index) => {
      const excluded = control('site', slots[1 - index]).value;
      for (const option of control('site', slot).options) option.disabled = option.value === excluded;
    });
  }

  function renderSourceChoices(slot, colour) {
    const {site, sources, hiddenSources} = sites.get(control('site', slot).value);
    const waterDepth = Number.isFinite(site.water_depth_m) ?
      `${fmt(site.water_depth_m)} m water depth` : 'Water depth unavailable';
    control('summary', slot).textContent = waterDepth;
    control('sources', slot).innerHTML = `<legend>Sources for ${esc(site.canonical_label)}</legend>` +
      sources.map((record, index) => {
        const citation = (dataset.registry.source_records || []).find(item => item.record_id === record.id);
        const reference = citation?.reference || record.reference || 'No reference recorded';
        const [, glyph] = sourceSymbols[index % sourceSymbols.length];
        return `<div class="site-comparison-source" style="--source-colour:${colour}">
          <label><input type="checkbox" value="${esc(record.id)}"${hiddenSources.has(record.id) ? '' : ' checked'}>
          <span class="site-comparison-symbol" aria-hidden="true">${glyph}</span><span>${esc(record.file)}</span></label>
          <small data-source-counts></small>
          <details><summary>${record.depthCorrection ? 'Source reference and depth correction' : 'Source reference'}</summary><p>${esc(reference)}</p>${record.sourceNote ? `<p>${esc(record.sourceNote)}</p>` : ''}${depthCorrectionNote(record)}</details>
        </div>`;
      }).join('');
  }

  function selection() {
    return slots.map((slot, index) => ({
      ...sites.get(control('site', slot).value), slot, colour: colours[index],
    }));
  }

  function siteMeasurements({site, sources}) {
    const measurements = new Map();
    for (const record of sources) for (const field of activeProxies(record)) {
      const unit = measurementUnit(record.proxyUnits?.[field] || '');
      if (!unit) continue;
      const key = JSON.stringify([field, unit]);
      if (!measurements.has(key) && record.series[field].some(point =>
        pointBelongsToSite(record, point[2], site.site_id))) {
        measurements.set(key, {field, unit});
      }
    }
    return measurements;
  }

  function refreshMeasurementChoices(pair) {
    const [first, second] = pair.map(siteMeasurements);
    const shared = [...first].filter(([key]) => second.has(key)).sort(([, a], [, b]) =>
      proxyLabel(a.field).localeCompare(proxyLabel(b.field)) || a.unit.localeCompare(b.unit));
    measurementChoices = new Map(shared);
    const fieldInput = control('field');
    const preferred = fieldInput.value;
    fieldInput.innerHTML = shared.map(([key, {field, unit}]) =>
      `<option value="${esc(key)}">${esc(proxyLabel(field))} (${esc(unit)})</option>`).join('') ||
      '<option>No shared measurement with matching units</option>';
    fieldInput.disabled = !shared.length;
    if (shared.length) {
      const molybdenum = JSON.stringify(['Mo', 'µg/g']);
      const defaultKey = measurementChoices.has(molybdenum) ? molybdenum : shared[0][0];
      fieldInput.value = measurementChoices.has(preferred) ? preferred : defaultKey;
    }
  }

  function render(fit = false) {
    const pair = selection();
    if (fit) refreshMeasurementChoices(pair);
    const {field, unit} = measurementChoices.get(control('field').value) || {};
    control('measurement-title').textContent = field ? `${proxyLabel(field)} vs age` : 'Proxy measurement vs age';

    let minAge = Infinity, maxAge = -Infinity;
    const depthUnits = new Set();
    const entries = [];
    for (const {site, slot, colour, sources, hiddenSources} of pair) {
      const counts = control('sources', slot).querySelectorAll('[data-source-counts]');
      sources.forEach((record, index) => {
        const enabled = !hiddenSources.has(record.id);
        const centimetres = record.depthUnit === 'cm';
        const depth = [];
        for (const {meta} of siteSampleRows(record, site.site_id)) {
          const [age, sourceDepth, row] = meta;
          if (!Number.isFinite(age)) continue;
          if (enabled) {
            minAge = Math.min(minAge, age);
            maxAge = Math.max(maxAge, age);
          }
          if (Number.isFinite(sourceDepth) && inWindow(age)) {
            depth.push({age, value: centimetres ? sourceDepth / 100 : sourceDepth, row, sourceDepth});
          }
        }
        const measurements = field && measurementUnit(record.proxyUnits?.[field] || '') === unit ?
          siteMeasurementSeries(record, site.site_id, field).filter(point => inWindow(point.age)) : [];
        counts[index].textContent = `${fmt(depth.length)} age–depth pairs${field ?
          ` · ${fmt(measurements.length)} ${proxyLabel(field)} values` : ''}`;
        if (!enabled) return;
        if (depth.length) depthUnits.add(centimetres ? 'm' : record.depthUnit || '');
        const [symbol] = sourceSymbols[index % sourceSymbols.length];
        entries.push({site, record, colour, symbol, depth, measurements});
      });
    }
    control('legend').innerHTML = pair.map(({site, slot}) =>
      `<span><i class="comparison-dot comparison-dot-${slot}"></i>${esc(site.canonical_label)}</span>`).join('');
    control('range-note').textContent = ageWindow.every(value => value === null) ?
      'Showing the full age range of the enabled sources.' : 'Age filter applied to both charts.';

    const ageRange = plotRange(minAge, maxAge);
    const depthUnit = [...depthUnits][0];
    const depthLabel = depthUnit ? `Sample depth (${depthUnit})` : 'Sample depth';
    const noWorkbooks = 'Enable a linked source to plot its observations.';
    if (depthUnits.size > 1) {
      showEmpty('depth-plot', 'These sources report different depth units. Enable sources with compatible depth units to compare sample depths.');
    } else {
      drawPlot('depth-plot', entries, 'depth', depthLabel, depthUnit, ageRange,
        entries.length ? 'No dated sample depths in this age range.' : noWorkbooks);
    }
    drawPlot('measurement-plot', entries, 'measurements',
      field ? `${proxyLabel(field)} (${unit})` : '', unit, ageRange,
      entries.length ? (field ? 'No observations for this measurement in the enabled sources and age range.' :
        'Choose two sites with a shared measurement in the same unit.') : noWorkbooks);
    if (fit) renderMap(pair);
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

  function fitMap(pair) {
    const locations = pair.filter(({site}) => groupHasLocation(site)).map(({site}) => [site.latitude, site.longitude]);
    map?.fitBounds(locations.length ? locations : [[-70, -180], [80, 180]], {
      padding: [36, 36], maxZoom: 7, animate: false,
    });
  }

  function renderMap(pair) {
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
    const withoutLocation = [];
    for (const {site, colour} of pair) {
      if (!groupHasLocation(site)) {
        withoutLocation.push(site.canonical_label);
        continue;
      }
      L.circleMarker([site.latitude, site.longitude], {
        radius: 7, color: '#fff', weight: 1.5, fillColor: colour, fillOpacity: 1,
      }).bindTooltip(esc(site.canonical_label)).bindPopup(
        `<strong>${esc(site.canonical_label)}</strong><br>${esc(statusLabel(site.location_status))}<br>${sourceLink(site.location_source)}`,
      ).addTo(markers);
    }
    control('location-note').textContent = withoutLocation.length ?
      `No mapped location for ${withoutLocation.join(' or ')}.` : 'Coordinates from the PO2 site registry.';
    control('fit').disabled = withoutLocation.length === pair.length;
    fitMap(pair);
  }

  return {
    init,
    available: () => sites.size >= 2,
    show() {
      if (sites.size >= 2) requestAnimationFrame(() => {
        if (!$('#site-comparison').hidden) render(true);
      });
    },
  };
})();
