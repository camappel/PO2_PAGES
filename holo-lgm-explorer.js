window.PO2HoloceneLGM = (() => {
  const $ = selector => document.querySelector(selector);
  const fmt = value => new Intl.NumberFormat('en-GB').format(value);
  const measurementFmt = value => new Intl.NumberFormat('en-GB', {
    maximumSignificantDigits: 5,
  }).format(value);
  const esc = value => String(value ?? '').replace(/[&<>"']/g, ch => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[ch]));
  const finite = value => typeof value === 'number' && Number.isFinite(value);
  const intervals = {
    'HOLO_0-4ka': {
      id: 'HOLO_0-4ka',
      label: 'Holocene',
      mapId: 'holo-lgm-holo-map',
      summaryId: '#holo-lgm-holo-summary',
    },
    'LGM_19-23ka': {
      id: 'LGM_19-23ka',
      label: 'LGM',
      mapId: 'holo-lgm-lgm-map',
      summaryId: '#holo-lgm-lgm-summary',
    },
  };
  const changeMap = {
    id: 'CHANGE',
    label: 'Holocene–LGM change',
    mapId: 'holo-lgm-change-map',
    summaryId: '#holo-lgm-change-summary',
  };
  const mapState = {
    'HOLO_0-4ka': {map: null, markers: null, points: []},
    'LGM_19-23ka': {map: null, markers: null, points: []},
    CHANGE: {map: null, markers: null, points: []},
  };
  let snapshot;
  let loadPromise;
  let selectedCore = null;
  let currentScale = null;
  let currentChangeScale = null;
  let autoStateScale = null;
  let autoChangeScale = null;
  let stateLimitOverride = null;
  let changeLimitOverride = null;
  let syncingMaps = false;
  let downloadUrl;

  function hasLocation(core) {
    return finite(core?.latitude) && finite(core?.longitude)
      && Math.abs(core.latitude) <= 90 && Math.abs(core.longitude) <= 180;
  }

  function locationSummary(meta) {
    const place = meta?.sea || meta?.ocean || 'Location available';
    const depth = finite(meta?.waterDepthM)
      ? `${fmt(Math.round(meta.waterDepthM))} m water depth`
      : 'Water depth unavailable';
    return `${place} · ${depth}`;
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
      const response = await fetch('./data/holo_lgm.json?v=holo-lgm-merge-1');
      if (!response.ok) throw new Error(`Holocene–LGM snapshot: HTTP ${response.status}`);
      snapshot = await response.json();
      initialize();
      return snapshot;
    })();
    return loadPromise;
  }

  function initialize() {
    $('#holo-lgm-loading').hidden = true;
    $('#holo-lgm-content').hidden = false;
    $('#holo-lgm-category').innerHTML = snapshot.categories
      .map(category => `<option value="${esc(category.id)}">${esc(category.label)}</option>`)
      .join('');
    const populated = snapshot.categories.filter(category =>
      snapshot.proxies && Object.values(snapshot.proxies).some(proxy =>
        proxy.category === category.id));
    const preferredCategory = populated.find(category => category.id === 'bulk-redox-metals')
      || populated[0];
    $('#holo-lgm-category').value = preferredCategory?.id || '';

    $('#holo-lgm-category').addEventListener('change', () => {
      selectedCore = null;
      clearColourOverrides();
      populateProxyChoices();
      render();
    });
    $('#holo-lgm-proxy').addEventListener('change', () => {
      selectedCore = null;
      clearColourOverrides();
      render();
    });
    $('#holo-lgm-state-apply').addEventListener('click', applyStateLimits);
    $('#holo-lgm-state-auto').addEventListener('click', resetStateLimits);
    $('#holo-lgm-change-apply').addEventListener('click', applyChangeLimits);
    $('#holo-lgm-change-auto').addEventListener('click', resetChangeLimits);
    $('#holo-lgm-fit').addEventListener('click', fitMaps);
    $('#holo-lgm-download').addEventListener('click', downloadSelectedProxy);
    populateProxyChoices();
    render();
  }

  function fieldsForCategory(category = $('#holo-lgm-category').value) {
    const byInterval = snapshot.summary.byInterval;
    return Object.values(snapshot.proxies)
      .filter(proxy => proxy.category === category)
      .sort((a, b) => {
        const count = field => Object.keys(byInterval).reduce(
          (total, intervalId) => total + (byInterval[intervalId].fields[field] || 0),
          0,
        );
        return count(b.field) - count(a.field)
          || fieldLabel(a.field).localeCompare(fieldLabel(b.field));
      });
  }

  function populateProxyChoices() {
    const fields = fieldsForCategory();
    $('#holo-lgm-proxy').innerHTML = fields.map(proxy => {
      const counts = Object.keys(intervals)
        .map(intervalId => snapshot.summary.byInterval[intervalId].fields[proxy.field] || 0);
      return `<option value="${esc(proxy.field)}">${esc(fieldLabel(proxy.field))} · ${esc(proxy.unit || 'unit not specified')} · H ${fmt(counts[0])} / L ${fmt(counts[1])}</option>`;
    }).join('');

    const bothIntervals = fields.find(proxy =>
      Object.keys(intervals).every(intervalId =>
        snapshot.summary.byInterval[intervalId].fields[proxy.field]));
    $('#holo-lgm-proxy').value = (bothIntervals || fields[0])?.field || '';
    const category = snapshot.categories.find(item => item.id === $('#holo-lgm-category').value);
    $('#holo-lgm-description').textContent = category
      ? `${category.description}. Choose one measurement to compare the Holocene and LGM maps.`
      : '';
  }

  function pointsForInterval(intervalId, field) {
    const grouped = new Map();
    for (const observation of snapshot.observations) {
      if (observation.interval !== intervalId || observation.field !== field) continue;
      const core = snapshot.cores[observation.core] || {};
      if (!grouped.has(observation.core)) {
        grouped.set(observation.core, {
          core: observation.core,
          meta: core,
          values: [],
          sources: new Set(),
          nSamples: 0,
          ageRanges: new Set(),
          quantifications: new Set(),
          unit: observation.unit,
        });
      }
      const point = grouped.get(observation.core);
      point.values.push(observation.value);
      point.sources.add(observation.source);
      point.nSamples += finite(observation.nSamples) ? observation.nSamples : 0;
      if (observation.ageRange) point.ageRanges.add(observation.ageRange);
      if (observation.quantification) point.quantifications.add(observation.quantification);
    }
    return [...grouped.values()].map(point => ({
      ...point,
      value: point.values.reduce((sum, value) => sum + value, 0) / point.values.length,
      valueCount: point.values.length,
      sourceCount: point.sources.size,
      ageRange: [...point.ageRanges].join('; '),
      quantification: [...point.quantifications].join('; '),
    }));
  }

  function strictComparisonPoints(field) {
    const groupInterval = intervalId => {
      const grouped = new Map();
      for (const observation of snapshot.observations) {
        if (observation.interval !== intervalId || observation.field !== field) continue;
        if (!observation.metadataId) continue;
        const key = [
          observation.metadataId,
          observation.core,
          observation.unit,
          observation.quantification,
        ].join('|');
        if (!grouped.has(key)) {
          grouped.set(key, {
            key,
            core: observation.core,
            metadataId: observation.metadataId,
            unit: observation.unit,
            quantification: observation.quantification,
            qualityFlags: new Set(),
            resolutionFlags: new Set(),
            values: [],
            nSamples: 0,
            sources: new Set(),
          });
        }
        const point = grouped.get(key);
        point.values.push(observation.value);
        point.nSamples += finite(observation.nSamples) ? observation.nSamples : 0;
        point.sources.add(observation.source);
        if (observation.qualityFlag) point.qualityFlags.add(observation.qualityFlag);
        if (observation.resolutionFlag) point.resolutionFlags.add(observation.resolutionFlag);
      }
      return grouped;
    };

    const holocene = groupInterval('HOLO_0-4ka');
    const lgm = groupInterval('LGM_19-23ka');
    const comparisons = [];
    for (const [key, holo] of holocene) {
      const lgmPoint = lgm.get(key);
      if (!lgmPoint) continue;
      const mean = values => values.reduce((sum, value) => sum + value, 0) / values.length;
      const holoceneValue = mean(holo.values);
      const lgmValue = mean(lgmPoint.values);
      comparisons.push({
        core: holo.core,
        metadataId: holo.metadataId,
        unit: holo.unit,
        quantification: holo.quantification,
        holoceneValue,
        lgmValue,
        delta: lgmValue - holoceneValue,
        holoceneSamples: holo.nSamples,
        lgmSamples: lgmPoint.nSamples,
        sources: new Set([...holo.sources, ...lgmPoint.sources]),
        qualityFlags: new Set([...holo.qualityFlags, ...lgmPoint.qualityFlags]),
        resolutionFlags: new Set([...holo.resolutionFlags, ...lgmPoint.resolutionFlags]),
      });
    }

    const byCore = new Map();
    for (const comparison of comparisons) {
      const key = `${comparison.core}|${comparison.unit}`;
      if (!byCore.has(key)) {
        byCore.set(key, {
          core: comparison.core,
          meta: snapshot.cores[comparison.core] || {},
          unit: comparison.unit,
          records: [],
        });
      }
      byCore.get(key).records.push(comparison);
    }
    return [...byCore.values()].map(point => {
      const mean = field => point.records.reduce((sum, record) => sum + record[field], 0)
        / point.records.length;
      return {
        ...point,
        holoceneValue: mean('holoceneValue'),
        lgmValue: mean('lgmValue'),
        delta: mean('delta'),
        pairCount: point.records.length,
        metadataIds: [...new Set(point.records.map(record => record.metadataId))],
        holoceneSamples: point.records.reduce((sum, record) => sum + record.holoceneSamples, 0),
        lgmSamples: point.records.reduce((sum, record) => sum + record.lgmSamples, 0),
        sources: new Set(point.records.flatMap(record => [...record.sources])),
        qualityFlags: new Set(point.records.flatMap(record => [...record.qualityFlags])),
        resolutionFlags: new Set(point.records.flatMap(record => [...record.resolutionFlags])),
      };
    });
  }

  function inputLimit(value) {
    return String(Number(value.toPrecision(8)));
  }

  function syncColourControls() {
    const stateAvailable = Boolean(currentScale);
    const changeAvailable = Boolean(currentChangeScale);
    for (const id of ['holo-lgm-state-min', 'holo-lgm-state-max', 'holo-lgm-state-apply', 'holo-lgm-state-auto']) {
      $(`#${id}`).disabled = !stateAvailable;
    }
    for (const id of ['holo-lgm-change-min', 'holo-lgm-change-max', 'holo-lgm-change-apply', 'holo-lgm-change-auto']) {
      $(`#${id}`).disabled = !changeAvailable;
    }
    $('#holo-lgm-state-min').value = currentScale ? inputLimit(currentScale.min) : '';
    $('#holo-lgm-state-max').value = currentScale ? inputLimit(currentScale.max) : '';
    $('#holo-lgm-change-min').value = currentChangeScale ? inputLimit(currentChangeScale.min) : '';
    $('#holo-lgm-change-max').value = currentChangeScale ? inputLimit(currentChangeScale.max) : '';
  }

  function clearColourOverrides() {
    stateLimitOverride = null;
    changeLimitOverride = null;
    $('#holo-lgm-state-colour-note').textContent =
      'Holocene/LGM colour limits reset to Auto when the proxy changes.';
    $('#holo-lgm-change-colour-note').textContent =
      'Change colour limits reset to Auto when the proxy changes.';
  }

  function applyStateLimits() {
    const minText = $('#holo-lgm-state-min').value.trim();
    const maxText = $('#holo-lgm-state-max').value.trim();
    const min = Number(minText);
    const max = Number(maxText);
    if (!minText || !maxText || !Number.isFinite(min) || !Number.isFinite(max) || min >= max) {
      $('#holo-lgm-state-colour-note').textContent =
        'Holocene/LGM limits require a numeric minimum smaller than the maximum.';
      return;
    }
    stateLimitOverride = {min, max};
    currentScale = stateLimitOverride;
    syncColourControls();
    renderLegend(snapshot.proxies[$('#holo-lgm-proxy').value]);
    renderMap('HOLO_0-4ka');
    renderMap('LGM_19-23ka');
    $('#holo-lgm-state-colour-note').textContent = 'Manual Holocene/LGM colour limits applied.';
  }

  function resetStateLimits() {
    stateLimitOverride = null;
    currentScale = autoStateScale;
    syncColourControls();
    renderLegend(snapshot.proxies[$('#holo-lgm-proxy').value]);
    renderMap('HOLO_0-4ka');
    renderMap('LGM_19-23ka');
    $('#holo-lgm-state-colour-note').textContent = 'Holocene/LGM colour limits restored to Auto.';
  }

  function applyChangeLimits() {
    const minText = $('#holo-lgm-change-min').value.trim();
    const maxText = $('#holo-lgm-change-max').value.trim();
    const min = Number(minText);
    const max = Number(maxText);
    if (!minText || !maxText || !Number.isFinite(min) || !Number.isFinite(max) || min >= max) {
      $('#holo-lgm-change-colour-note').textContent =
        'Change-map limits require a numeric minimum smaller than the maximum.';
      return;
    }
    changeLimitOverride = {min, max};
    currentChangeScale = changeLimitOverride;
    syncColourControls();
    renderChangeLegend(snapshot.proxies[$('#holo-lgm-proxy').value]);
    renderMap('CHANGE');
    $('#holo-lgm-change-colour-note').textContent = 'Manual change-map colour limits applied.';
  }

  function resetChangeLimits() {
    changeLimitOverride = null;
    currentChangeScale = autoChangeScale;
    syncColourControls();
    renderChangeLegend(snapshot.proxies[$('#holo-lgm-proxy').value]);
    renderMap('CHANGE');
    $('#holo-lgm-change-colour-note').textContent = 'Change-map colour limits restored to Auto.';
  }

  function render() {
    if (!snapshot) return;
    const field = $('#holo-lgm-proxy').value;
    if (!field) {
      mapState['HOLO_0-4ka'].points = [];
      mapState['LGM_19-23ka'].points = [];
      mapState.CHANGE.points = [];
      autoStateScale = null;
      autoChangeScale = null;
      currentScale = null;
      currentChangeScale = null;
      syncColourControls();
      renderMetrics([], [], []);
      renderLegend(null);
      renderChangeLegend(null);
      renderMap('HOLO_0-4ka');
      renderMap('LGM_19-23ka');
      renderMap('CHANGE');
      fitMaps();
      $('#holo-lgm-download').disabled = true;
      return;
    }
    const holoPoints = pointsForInterval('HOLO_0-4ka', field);
    const lgmPoints = pointsForInterval('LGM_19-23ka', field);
    const comparisonPoints = strictComparisonPoints(field);
    mapState['HOLO_0-4ka'].points = holoPoints;
    mapState['LGM_19-23ka'].points = lgmPoints;
    mapState.CHANGE.points = comparisonPoints;
    const values = [...holoPoints, ...lgmPoints].map(point => point.value).filter(finite);
    autoStateScale = values.length
      ? {min: Math.min(...values), max: Math.max(...values)}
      : null;
    const deltas = comparisonPoints.map(point => point.delta).filter(finite);
    const maxAbsoluteDelta = deltas.length
      ? Math.max(...deltas.map(value => Math.abs(value)))
      : null;
    autoChangeScale = maxAbsoluteDelta
      ? {min: -maxAbsoluteDelta, max: maxAbsoluteDelta}
      : null;
    currentScale = stateLimitOverride || autoStateScale;
    currentChangeScale = changeLimitOverride || autoChangeScale;
    syncColourControls();
    renderMetrics(holoPoints, lgmPoints, comparisonPoints);
    renderLegend(snapshot.proxies[field]);
    renderChangeLegend(snapshot.proxies[field]);
    renderMap('HOLO_0-4ka');
    renderMap('LGM_19-23ka');
    renderMap('CHANGE');
    fitMaps();
    $('#holo-lgm-download').disabled = !comparisonPoints.length;
  }

  function renderMetrics(holoPoints, lgmPoints, comparisonPoints) {
    const holoCores = new Set(holoPoints.map(point => point.core));
    const lgmCores = new Set(lgmPoints.map(point => point.core));
    const pairedCores = new Set(comparisonPoints.map(point => point.core)).size;
    const pairedRecords = comparisonPoints.reduce((sum, point) => sum + point.pairCount, 0);
    const metrics = [
      ['Holocene cores', holoCores.size, 'Cores with this proxy in 0–4 ka BP', '#4b93ae'],
      ['LGM cores', lgmCores.size, 'Cores with this proxy in 19–23 ka BP', '#d99a48'],
      ['Paired cores', pairedCores, 'Same metadata record in both intervals', '#69a89f'],
      ['Paired records', pairedRecords, 'Strict proxy comparisons', '#6d83aa'],
    ];
    $('#holo-lgm-metrics').innerHTML = metrics.map(([label, value, foot, color]) =>
      `<div class="metric" style="--accent:${color}"><div class="metric-label">${esc(label)}</div><div class="metric-value">${fmt(value)}</div><div class="metric-foot">${esc(foot)}</div></div>`).join('');
  }

  function renderLegend(proxy) {
    const legend = $('#holo-lgm-legend');
    if (!currentScale) {
      legend.hidden = true;
      return;
    }
    legend.hidden = false;
    $('#holo-lgm-legend-min').textContent = measurementFmt(currentScale.min);
    $('#holo-lgm-legend-max').textContent = measurementFmt(currentScale.max);
    $('#holo-lgm-legend-unit').textContent = proxy?.unit || 'unit not specified';
  }

  function renderChangeLegend(proxy) {
    const legend = $('#holo-lgm-change-legend');
    if (!currentChangeScale) {
      legend.hidden = true;
      return;
    }
    legend.hidden = false;
    $('#holo-lgm-change-legend-min').textContent = measurementFmt(currentChangeScale.min);
    $('#holo-lgm-change-legend-max').textContent = measurementFmt(currentChangeScale.max);
    $('#holo-lgm-change-legend-unit').textContent =
      `${proxy?.unit || 'unit not specified'} · LGM − Holocene`;
  }

  function mixColour(start, end, fraction) {
    const parts = start.map((value, index) =>
      Math.round(value + (end[index] - value) * fraction));
    return `rgb(${parts.join(',')})`;
  }

  function colourFor(value) {
    if (!currentScale || !finite(value)) return '#7d929b';
    if (currentScale.max === currentScale.min) return '#5a9fb4';
    const fraction = Math.max(0, Math.min(1,
      (value - currentScale.min) / (currentScale.max - currentScale.min)));
    const low = [43, 112, 152];
    const middle = [102, 181, 177];
    const high = [232, 161, 72];
    return fraction <= 0.5
      ? mixColour(low, middle, fraction * 2)
      : mixColour(middle, high, (fraction - 0.5) * 2);
  }

  function changeColour(value) {
    if (!currentChangeScale || !finite(value)) return '#b6c2c6';
    const low = [43, 112, 152];
    const middle = [243, 241, 232];
    const high = [217, 101, 59];
    if (value < 0) {
      const extent = Math.abs(currentChangeScale.min);
      if (!extent) return `rgb(${middle.join(',')})`;
      const fraction = Math.min(1, Math.abs(value) / extent);
      return mixColour(middle, low, fraction);
    }
    if (!currentChangeScale.max) return `rgb(${middle.join(',')})`;
    const fraction = Math.min(1, value / currentChangeScale.max);
    return mixColour(middle, high, fraction);
  }

  function mapConfig(mapId) {
    return mapId === 'CHANGE' ? changeMap : intervals[mapId];
  }

  function ensureMap(intervalId) {
    const config = mapConfig(intervalId);
    const state = mapState[intervalId];
    if (state.map || !window.L) return state.map;
    const map = L.map(config.mapId, {
      minZoom: 2, maxZoom: 11, preferCanvas: true, scrollWheelZoom: false,
      maxBounds: [[-85, -180], [85, 180]], maxBoundsViscosity: 0.7,
    }).setView([18, 20], 2);
    const paneName = `holo-lgm-coastline-${intervalId}`;
    map.createPane(paneName);
    map.getPane(paneName).style.zIndex = 150;
    map.getPane(paneName).style.pointerEvents = 'none';
    if (window.PO2_LAND) {
      L.geoJSON(window.PO2_LAND, {
        pane: paneName, interactive: false,
        style: {color: '#9fb3b4', weight: 0.6, fillColor: '#e1e8df', fillOpacity: 1},
      }).addTo(map);
    }
    L.tileLayer(
      'https://services.arcgisonline.com/ArcGIS/rest/services/Ocean/World_Ocean_Base/MapServer/tile/{z}/{y}/{x}',
      {attribution: 'Ocean relief: Esri, Garmin, GEBCO, NOAA NGDC', maxNativeZoom: 11, maxZoom: 11, noWrap: true},
    ).addTo(map);
    state.map = map;
    state.markers = L.layerGroup().addTo(map);
    return map;
  }

  function renderMap(intervalId) {
    ensureMap(intervalId);
    const config = mapConfig(intervalId);
    const state = mapState[intervalId];
    const points = state.points;
    const mapped = points.filter(point => hasLocation(point.meta));
    if (intervalId === 'CHANGE') {
      const records = points.reduce((sum, point) => sum + point.pairCount, 0);
      $(config.summaryId).textContent =
        `${fmt(mapped.length)} of ${fmt(points.length)} paired cores mapped · ${fmt(records)} paired records`;
    } else {
      $(config.summaryId).textContent =
        `${fmt(mapped.length)} of ${fmt(points.length)} cores mapped`;
    }
    if (!state.map || !state.markers) return;
    state.markers.clearLayers();
    for (const point of mapped) {
      const selected = point.core === selectedCore;
      const value = intervalId === 'CHANGE' ? point.delta : point.value;
      const marker = L.circleMarker(
        [point.meta.latitude, point.meta.longitude],
        {
          radius: selected ? 9 : 6,
          color: selected ? '#102f43' : '#fff',
          weight: selected ? 3 : 1.8,
          fillColor: intervalId === 'CHANGE' ? changeColour(value) : colourFor(value),
          fillOpacity: 1,
        },
      ).addTo(state.markers);
      marker.bindTooltip(
        `${esc(point.core)} · ${measurementFmt(value)}`,
        {direction: 'auto'},
      );
      if (intervalId === 'CHANGE') {
        const direction = point.delta > 0
          ? 'Higher during LGM'
          : point.delta < 0 ? 'Lower during LGM' : 'No numerical change';
        marker.bindPopup(
          `<div class="holo-lgm-popup"><strong>${esc(point.core)}</strong>` +
          `<small>${esc(locationSummary(point.meta))}</small>` +
          `<small>${esc(config.label)} · ${esc(direction)}</small>` +
          `<small>Holocene ${measurementFmt(point.holoceneValue)} · LGM ${measurementFmt(point.lgmValue)} ${esc(point.unit || '')}</small>` +
          `<small>Δ (LGM − Holocene): ${measurementFmt(point.delta)} ${esc(point.unit || '')}</small>` +
          `<small>${fmt(point.holoceneSamples)} Holocene samples · ${fmt(point.lgmSamples)} LGM samples · ${fmt(point.pairCount)} paired record${point.pairCount === 1 ? '' : 's'}</small></div>`,
        );
      } else {
        marker.bindPopup(
          `<div class="holo-lgm-popup"><strong>${esc(point.core)}</strong>` +
          `<small>${esc(locationSummary(point.meta))}</small>` +
          `<small>${esc(config.label)}</small>` +
          `<small>${esc(fieldLabel($('#holo-lgm-proxy').value))}: ${measurementFmt(point.value)} ${esc(point.unit || '')}</small>` +
          `<small>${fmt(point.sourceCount)} source${point.sourceCount === 1 ? '' : 's'} · ${fmt(point.nSamples)} reported samples</small></div>`,
        );
      }
      marker.on('click', () => selectCore(point.core));
    }
  }

  function selectCore(core) {
    selectedCore = selectedCore === core ? null : core;
    renderMap('HOLO_0-4ka');
    renderMap('LGM_19-23ka');
    renderMap('CHANGE');
  }

  function syncMaps(maps) {
    for (const source of maps) {
      source.on('moveend', () => {
        if (syncingMaps) return;
        syncingMaps = true;
        for (const target of maps) {
          if (target !== source) {
            target.setView(source.getCenter(), source.getZoom(), {animate: false});
          }
        }
        setTimeout(() => { syncingMaps = false; }, 0);
      });
    }
  }

  function fitMaps() {
    const maps = Object.keys(mapState).map(intervalId => ensureMap(intervalId));
    if (maps.some(map => !map)) return;
    if (!mapState['HOLO_0-4ka'].map.__synced) {
      syncMaps(maps);
      mapState['HOLO_0-4ka'].map.__synced = true;
    }
    const locations = Object.keys(mapState).flatMap(intervalId =>
      mapState[intervalId].points
        .filter(point => hasLocation(point.meta))
        .map(point => [point.meta.latitude, point.meta.longitude]));
    syncingMaps = true;
    if (locations.length) {
      const bounds = L.latLngBounds(locations);
      for (const map of maps) map.fitBounds(bounds, {padding: [35, 35], maxZoom: 5});
    } else {
      for (const map of maps) map.setView([18, 20], 2);
    }
    setTimeout(() => { syncingMaps = false; }, 0);
  }

  function selectable(value) {
    let text = String(value ?? '');
    if (/^[=+@\t\r]/.test(text)) text = `'${text}`;
    return `"${text.replaceAll('"', '""')}"`;
  }

  function downloadSelectedProxy() {
    const field = $('#holo-lgm-proxy').value;
    const proxy = snapshot.proxies[field];
    if (!field || !proxy) return;
    const rows = [[
      'proxy', 'core', 'ocean', 'sea', 'latitude', 'longitude',
      'holocene_value', 'lgm_value', 'delta_lgm_minus_holocene', 'unit',
      'paired_records', 'metadata_ids', 'holocene_samples', 'lgm_samples',
      'quality_flags', 'resolution_flags',
    ]];
    for (const point of mapState.CHANGE.points) {
      rows.push([
        fieldLabel(field), point.core, point.meta.ocean || '',
        point.meta.sea || '', point.meta.latitude ?? '', point.meta.longitude ?? '',
        point.holoceneValue, point.lgmValue, point.delta, point.unit || '',
        point.pairCount, point.metadataIds.join('; '),
        point.holoceneSamples, point.lgmSamples,
        [...point.qualityFlags].join('; '),
        [...point.resolutionFlags].join('; '),
      ]);
    }
    const csv = rows.map(row => row.map(selectable).join(',')).join('\r\n');
    if (downloadUrl) URL.revokeObjectURL(downloadUrl);
    downloadUrl = URL.createObjectURL(new Blob([csv], {type: 'text/csv;charset=utf-8'}));
    const anchor = document.createElement('a');
    anchor.href = downloadUrl;
    anchor.download = `holo_lgm_${field.replace(/[^A-Za-z0-9._-]+/g, '_')}_comparison.csv`;
    document.body.append(anchor);
    anchor.click();
    anchor.remove();
  }

  return {
    available: () => true,
    show() {
      load().then(() => {
        requestAnimationFrame(() => {
          for (const state of Object.values(mapState)) state.map?.invalidateSize();
          fitMaps();
        });
      }).catch(error => {
        $('#holo-lgm-loading').hidden = false;
        $('#holo-lgm-loading').textContent =
          `The Holocene–LGM snapshot could not be loaded: ${error.message}`;
      });
    },
  };
})();
