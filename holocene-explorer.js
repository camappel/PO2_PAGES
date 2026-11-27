window.PO2Holocene = (() => {
  const $ = selector => document.querySelector(selector);
  const fmt = value => new Intl.NumberFormat('en-GB').format(value);
  const esc = value => String(value ?? '').replace(/[&<>"']/g, ch => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[ch]));
  const finite = value => typeof value === 'number' && Number.isFinite(value);
  const defaultPanelCount = 4;
  let snapshot, loadPromise, map, markers, located = [];
  let selectedCore = null;
  let selectedFields = new Set();
  let appearanceTimer;
  let downloadUrl;

  function hasLocation(core) {
    return finite(core?.latitude) && finite(core?.longitude)
      && Math.abs(core.latitude) <= 90 && Math.abs(core.longitude) <= 180;
  }

  function fieldLabel(field) {
    const labels = {
      Globorotaloides_hexagonus_abundance: 'G. hexagonus abundance',
      d15N_bulk: 'δ¹⁵N bulk',
      N_content: 'Nitrogen content',
      BWO_BF_ml_l: 'BWO oxygen estimate',
      Low_O2_indicator_benthics: 'Low-O₂ indicator benthics',
      BWO_index: 'BWO index',
      Biogenic_silica: 'Biogenic silica',
      Calcium_carbonate: 'Calcium carbonate',
      Total_ladderane: 'Total ladderane',
    };
    const ladderane = /^(C\d+-\d+)_Ladderane_FA$/i.exec(field);
    if (ladderane) return `${ladderane[1]} ladderane fatty acid`;
    return labels[field] || field.replaceAll('_', ' ');
  }

  async function load() {
    if (snapshot) return snapshot;
    if (loadPromise) return loadPromise;
    loadPromise = (async () => {
      const response = await fetch('./data/holocene.json?v=holocene-groups-5');
      if (!response.ok) throw new Error(`Holocene snapshot: HTTP ${response.status}`);
      snapshot = await response.json();
      initialize();
      return snapshot;
    })();
    return loadPromise;
  }

  function initialize() {
    $('#holocene-loading').hidden = true;
    $('#holocene-content').hidden = false;
    renderMetrics();
    $('#holocene-category').innerHTML = snapshot.categories
      .map(category => `<option value="${esc(category.id)}">${esc(category.label)}</option>`)
      .join('');
    const firstPopulated = snapshot.categories.find(category =>
      snapshot.summary.categories[category.id]);
    $('#holocene-category').value = snapshot.summary.categories['bulk-redox-metals']
      ? 'bulk-redox-metals' : firstPopulated?.id || snapshot.categories[0]?.id || '';

    $('#holocene-category').addEventListener('change', () => {
      selectedCore = null;
      selectedFields.clear();
      $('#holocene-search').value = '';
      $('#holocene-measurement-search').value = '';
      renderFieldFilterChoices();
      render();
    });
    $('#holocene-measurement-filter').addEventListener('change', () => {
      selectedCore = null;
      selectedFields.clear();
      render();
    });
    $('#holocene-search').addEventListener('input', () => {
      clearTimeout(appearanceTimer);
      appearanceTimer = setTimeout(render, 160);
    });
    $('#holocene-measurement-search').addEventListener('input', renderMeasurementPicker);
    $('#holocene-measurement-reset').addEventListener('click', resetMeasurementSelection);
    $('#holocene-measurement-toggles').addEventListener('change', ({target}) => {
      const field = target.dataset.holoceneMeasurement;
      if (!field) return;
      if (target.checked) selectedFields.add(field);
      else selectedFields.delete(field);
      renderMeasurements();
    });
    $('#holocene-core-list').addEventListener('change', ({target}) => {
      if (!target.dataset.holoceneCore) return;
      selectCore(target.dataset.holoceneCore);
    });
    $('#holocene-clear').addEventListener('click', () => {
      selectedCore = null;
      selectedFields.clear();
      renderCoverage();
      renderMap();
      renderMeasurements();
    });
    $('#holocene-fit').addEventListener('click', fitMap);
    $('#holocene-download').addEventListener('click', downloadSelected);
    renderFieldFilterChoices();
    render();
  }

  function fieldsForCategory(category = $('#holocene-category').value) {
    return Object.values(snapshot.proxies)
      .filter(proxy => proxy.category === category)
      .sort((a, b) =>
        (snapshot.summary.fields[b.field] || 0) - (snapshot.summary.fields[a.field] || 0)
        || fieldLabel(a.field).localeCompare(fieldLabel(b.field)));
  }

  function categoryObservations(category = $('#holocene-category').value) {
    return snapshot.observations.filter(observation =>
      snapshot.proxies[observation.field]?.category === category);
  }

  function renderFieldFilterChoices() {
    const fields = fieldsForCategory();
    $('#holocene-measurement-filter').innerHTML =
      '<option value="">Any measurement</option>' +
      fields.map(proxy =>
        `<option value="${esc(proxy.field)}">${esc(fieldLabel(proxy.field))} · ${esc(proxy.unit || 'unit not specified')}</option>`,
      ).join('');
    $('#holocene-measurement-filter').value = '';
    const category = snapshot.categories.find(item => item.id === $('#holocene-category').value);
    $('#holocene-description').textContent = category
      ? `${category.description}. Cores are selected from their available Holocene-averaged measurements.`
      : '';
  }

  function coreItems() {
    const category = $('#holocene-category').value;
    const field = $('#holocene-measurement-filter').value;
    const term = $('#holocene-search').value.trim().toLowerCase();
    const grouped = new Map();
    for (const observation of snapshot.observations) {
      if (snapshot.proxies[observation.field]?.category !== category) continue;
      if (field && observation.field !== field) continue;
      const core = snapshot.cores[observation.core] || {};
      if (term && !`${observation.core} ${core.ocean || ''} ${core.sea || ''} ${observation.source}`
        .toLowerCase().includes(term)) continue;
      if (!grouped.has(observation.core)) {
        grouped.set(observation.core, {
          core: observation.core, meta: core, observations: [], fields: new Set(), sources: new Set(),
        });
      }
      const item = grouped.get(observation.core);
      item.observations.push(observation);
      item.fields.add(observation.field);
      item.sources.add(observation.source);
    }
    return [...grouped.values()].sort((a, b) =>
      b.fields.size - a.fields.size
      || b.observations.length - a.observations.length
      || a.core.localeCompare(b.core));
  }

  function ensureSelectedCore(items) {
    if (!items.length) {
      selectedCore = null;
      selectedFields.clear();
      return;
    }
    if (!selectedCore || !items.some(item => item.core === selectedCore)) {
      selectedCore = (items.find(item => hasLocation(item.meta)) || items[0]).core;
      selectedFields.clear();
    }
  }

  function render() {
    if (!snapshot) return;
    const items = coreItems();
    ensureSelectedCore(items);
    renderCoverage(items);
    renderMap(items);
    renderMeasurements();
  }

  function renderMetrics() {
    const metrics = [
      ['Holocene source rows', snapshot.summary.sourceRows, 'Averaged 0–4 ka interval rows', '#61a6bd'],
      ['Core labels', snapshot.summary.cores, 'Unharmonised labels in this interval', '#dc9e4a'],
      ['Proxy fields', snapshot.summary.proxyFields, 'Numeric categories with observations', '#84bcb1'],
      ['Numeric observations', snapshot.summary.observations, 'Averaged values available to explore', '#577fad'],
    ];
    $('#holocene-metrics').innerHTML = metrics.map(([label, value, foot, color]) =>
      `<div class="metric" style="--accent:${color}"><div class="metric-label">${esc(label)}</div><div class="metric-value">${fmt(value)}</div><div class="metric-foot">${esc(foot)}</div></div>`).join('');
  }

  function renderCoverage(items = coreItems()) {
    const mapped = items.filter(item => hasLocation(item.meta));
    $('#holocene-map-summary').textContent =
      `${fmt(items.length)} ${items.length === 1 ? 'core' : 'cores'} with Holocene data · ${fmt(mapped.length)} on the map`;
    const focused = document.activeElement?.dataset.holoceneCore;
    $('#holocene-core-list').innerHTML = items.map(item => {
      const selected = item.core === selectedCore;
      return `<label class="group-core-option ${selected ? 'selected' : ''}">
        <input type="radio" name="holocene-core" data-holocene-core="${esc(item.core)}"${selected ? ' checked' : ''}>
        <span><strong>${esc(item.core)}</strong><small>${fmt(item.sources.size)} ${item.sources.size === 1 ? 'source' : 'sources'} · ${fmt(item.fields.size)} measurements · ${fmt(item.observations.length)} values · ${hasLocation(item.meta) ? 'On map' : 'Location unavailable'}</small></span>
      </label>`;
    }).join('') || '<p class="chart-empty">No cores match this category and measurement.</p>';
    if (focused) {
      [...document.querySelectorAll('[data-holocene-core]')]
        .find(input => input.dataset.holoceneCore === focused)
        ?.focus({preventScroll: true});
    }
    const active = snapshot.cores[selectedCore];
    $('#holocene-selection-count').textContent = selectedCore
      ? `Showing ${selectedCore}${active?.sea ? ` · ${active.sea}` : ''}`
      : 'No core selected';
    $('#holocene-clear').disabled = !selectedCore;
  }

  function selectCore(core) {
    if (selectedCore === core) return;
    selectedCore = core;
    selectedFields.clear();
    renderCoverage();
    renderMap();
    renderMeasurements();
  }

  function selectedCoreObservations() {
    return snapshot.observations.filter(observation =>
      observation.core === selectedCore
      && snapshot.proxies[observation.field]?.category === $('#holocene-category').value);
  }

  function resetMeasurementSelection() {
    const observations = selectedCoreObservations();
    const fields = [...new Set(observations.map(observation => observation.field))];
    selectedFields = new Set(fields.slice(0, defaultPanelCount));
    renderMeasurements();
  }

  function renderMeasurements() {
    const observations = selectedCoreObservations();
    if (!selectedCore) {
      selectedFields.clear();
      $('#holocene-selected-summary').textContent = 'Choose a core on the map or in the list to view its Holocene measurements.';
      $('#holocene-measurement-count').textContent = '0 selected';
      $('#holocene-measurement-toggles').innerHTML = '';
      $('#holocene-measurement-note').textContent = '';
      $('#holocene-charts').innerHTML = '<p class="chart-empty">Choose a core to view its Holocene measurements.</p>';
      $('#holocene-download').disabled = true;
      return;
    }
    const available = new Set(observations.map(observation => observation.field));
    selectedFields = new Set([...selectedFields].filter(field => available.has(field)));
    if (!selectedFields.size && available.size) {
      const counts = new Map();
      for (const observation of observations) {
        counts.set(observation.field, (counts.get(observation.field) || 0) + 1);
      }
      selectedFields = new Set([...counts]
        .sort((a, b) => b[1] - a[1] || fieldLabel(a[0]).localeCompare(fieldLabel(b[0])))
        .slice(0, defaultPanelCount)
        .map(([field]) => field));
    }
    const selected = observations.filter(observation => selectedFields.has(observation.field));
    const seriesCount = new Set(selected.map(observation =>
      `${observation.source}|${observation.field}`)).size;
    $('#holocene-selected-summary').textContent = selected.length
      ? `${fmt(selected.length)} observations across ${fmt(seriesCount)} source and measurement series for ${selectedCore}.`
      : `No selected Holocene measurements for ${selectedCore}.`;
    renderMeasurementPicker(observations);
    renderCharts(selected);
    $('#holocene-download').disabled = !selected.length;
  }

  function renderMeasurementPicker(observations = selectedCoreObservations()) {
    const term = $('#holocene-measurement-search').value.trim().toLowerCase();
    const counts = new Map();
    for (const observation of observations) {
      counts.set(observation.field, (counts.get(observation.field) || 0) + 1);
    }
    const fields = [...counts].sort((a, b) =>
      b[1] - a[1] || fieldLabel(a[0]).localeCompare(fieldLabel(b[0])));
    const visible = fields.filter(([field]) => {
      const proxy = snapshot.proxies[field];
      return `${fieldLabel(field)} ${field} ${proxy?.unit || ''}`.toLowerCase().includes(term);
    });
    $('#holocene-measurement-count').textContent =
      `${selectedFields.size} of ${fields.length} selected`;
    $('#holocene-measurement-toggles').innerHTML = visible.map(([field, count]) => {
      const proxy = snapshot.proxies[field];
      return `<label class="group-measurement-toggle">
        <input type="checkbox" data-holocene-measurement="${esc(field)}"${selectedFields.has(field) ? ' checked' : ''}>
        <span>${esc(fieldLabel(field))}<small>${esc(proxy?.unit || 'Unit not specified')} · ${fmt(count)} observations</small></span>
      </label>`;
    }).join('') || '<p class="chart-count">No measurements match this search.</p>';
    $('#holocene-measurement-reset').disabled = !fields.length;
    $('#holocene-measurement-note').textContent = fields.length
      ? 'Each selected measurement has its own Holocene panel. The interval is fixed at 0–4 ka BP.'
      : 'This core has no observations in the selected category.';
  }

  function ensureMap() {
    if (map || !window.L) return;
    map = L.map('holocene-map', {
      minZoom: 2, maxZoom: 11, preferCanvas: true, scrollWheelZoom: false,
      maxBounds: [[-85, -180], [85, 180]], maxBoundsViscosity: 0.7,
    }).setView([18, 20], 2);
    map.createPane('holocene-coastline');
    map.getPane('holocene-coastline').style.zIndex = 150;
    map.getPane('holocene-coastline').style.pointerEvents = 'none';
    if (window.PO2_LAND) {
      L.geoJSON(window.PO2_LAND, {
        pane: 'holocene-coastline', interactive: false,
        style: {color: '#9fb3b4', weight: 0.6, fillColor: '#e1e8df', fillOpacity: 1},
      }).addTo(map);
    }
    L.tileLayer(
      'https://services.arcgisonline.com/ArcGIS/rest/services/Ocean/World_Ocean_Base/MapServer/tile/{z}/{y}/{x}',
      {attribution: 'Ocean relief: Esri, Garmin, GEBCO, NOAA NGDC', maxNativeZoom: 11, maxZoom: 11, noWrap: true},
    ).addTo(map);
    markers = L.layerGroup().addTo(map);
  }

  function renderMap(items = coreItems()) {
    ensureMap();
    if (!map || !markers) return;
    markers.clearLayers();
    located = items.filter(item => hasLocation(item.meta));
    for (const item of located) {
      const selected = item.core === selectedCore;
      const marker = L.circleMarker([item.meta.latitude, item.meta.longitude], {
        radius: selected ? 8 : 5.5,
        color: '#fff', weight: 2.4,
        fillColor: selected ? '#eca749' : '#3b9bad', fillOpacity: 1,
      }).addTo(markers);
      marker.bindTooltip(item.core, {permanent: selected, direction: 'auto'});
      marker.bindPopup(
        `<div class="holocene-popup"><strong>${esc(item.core)}</strong>` +
        `<small>${esc(item.meta.ocean || 'Ocean unavailable')} · ${esc(item.meta.sea || 'Sea unavailable')}</small>` +
        `<small>${fmt(item.fields.size)} measurements · ${fmt(item.observations.length)} Holocene values</small></div>`,
      );
      marker.on('click', () => selectCore(item.core));
    }
    fitMap();
  }

  function fitMap() {
    if (!map) return;
    if (!located.length) {
      map.setView([18, 20], 2);
      return;
    }
    map.fitBounds(
      L.latLngBounds(located.map(item => [item.meta.latitude, item.meta.longitude])),
      {padding: [35, 35], maxZoom: 5},
    );
  }

  function renderCharts(observations) {
    const container = $('#holocene-charts');
    if (window.Plotly) container.querySelectorAll('.holocene-chart').forEach(node => Plotly.purge(node));
    container.replaceChildren();
    if (!window.Plotly) {
      container.innerHTML = '<p class="chart-empty">Plot library unavailable.</p>';
      return;
    }
    if (!observations.length) {
      container.innerHTML = '<p class="chart-empty">No selected measurements have Holocene observations for this core.</p>';
      return;
    }
    const grouped = new Map();
    for (const observation of observations) {
      if (!grouped.has(observation.field)) grouped.set(observation.field, []);
      grouped.get(observation.field).push(observation);
    }
    for (const [field, points] of grouped) {
      const proxy = snapshot.proxies[field];
      const article = document.createElement('article');
      article.className = 'panel group-chart-panel holocene-chart-panel';
      const heading = document.createElement('div');
      heading.className = 'panel-heading';
      heading.innerHTML = `<div><h3>${esc(fieldLabel(field))}</h3><p>${fmt(points.length)} observations · ${esc(proxy?.unit || 'unit not specified')}</p></div>`;
      const target = document.createElement('div');
      target.className = 'holocene-chart';
      article.append(heading, target);
      container.append(article);
      renderCorePanel(target, field, points, proxy);
    }
  }

  function renderCorePanel(target, field, observations, proxy) {
    const labels = observations.map(observation => {
      const source = observation.source.replace(/\.xlsx$/i, '');
      return `${source} · ${observation.sampleId || `row ${observation.sourceRow}`}`;
    });
    Plotly.react(target, [{
      type: 'bar',
      orientation: 'h',
      x: observations.map(observation => observation.value),
      y: labels,
      text: observations.map(observation => fmt(observation.value)),
      textposition: 'auto',
      marker: {color: '#267a98'},
      hovertemplate: `%{y}<br>${esc(fieldLabel(field))}: %{x:.6g}<extra></extra>`,
    }], {
      margin: {l: 150, r: 24, t: 12, b: 52},
      paper_bgcolor: '#fff', plot_bgcolor: '#fff',
      font: {family: 'Inter, system-ui, sans-serif', size: 11, color: '#446575'},
      xaxis: {
        title: `${fieldLabel(field)} (${proxy?.unit || 'unit not specified'})`,
        gridcolor: '#e8eff2', automargin: true,
      },
      yaxis: {title: 'Source interval', automargin: true},
      showlegend: false,
    }, {responsive: true, displaylogo: false});
  }

  function selectable(value) {
    let text = String(value ?? '');
    if (/^[=+@\t\r]/.test(text)) text = `'${text}`;
    return `"${text.replaceAll('"', '""')}"`;
  }

  function downloadSelected() {
    if (!selectedCore || !selectedFields.size) return;
    const rows = [
      ['measurement', 'unit', 'core', 'ocean', 'sea', 'value', 'reported_error',
        'n_samples', 'age_range', 'depth_range', 'quantification', 'source',
        'source_row'],
    ];
    for (const observation of selectedCoreObservations()) {
      if (!selectedFields.has(observation.field)) continue;
      const core = snapshot.cores[observation.core] || {};
      const proxy = snapshot.proxies[observation.field];
      rows.push([
        fieldLabel(observation.field), proxy?.unit || '', observation.core,
        core.ocean || '', core.sea || '', observation.value,
        observation.error ?? '', observation.nSamples ?? '', observation.ageRange || '',
        observation.depthRange || '', observation.quantification || '',
        observation.source, observation.sourceRow,
      ]);
    }
    const csv = rows.map(row => row.map(selectable).join(',')).join('\r\n');
    if (downloadUrl) URL.revokeObjectURL(downloadUrl);
    downloadUrl = URL.createObjectURL(new Blob([csv], {type: 'text/csv;charset=utf-8'}));
    const anchor = document.createElement('a');
    anchor.href = downloadUrl;
    anchor.download = `holocene_${selectedCore.replace(/[^A-Za-z0-9._-]+/g, '_')}_selected.csv`;
    document.body.append(anchor);
    anchor.click();
    anchor.remove();
  }

  return {
    available: () => true,
    show() {
      load().then(() => {
        requestAnimationFrame(() => {
          map?.invalidateSize();
          document.querySelectorAll('#holocene-charts .holocene-chart').forEach(node => {
            if (node.data) Plotly.Plots.resize(node);
          });
        });
      }).catch(error => {
        $('#holocene-loading').hidden = false;
        $('#holocene-loading').textContent = `The Holocene snapshot could not be loaded: ${error.message}`;
      });
    },
  };
})();
