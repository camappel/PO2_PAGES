/* The atlas uses harmonized Category groups and registry-assigned sample rows. */
let groupMap, groupMarkers, groupIndex = [], groupChoices = [], groupSelectedSite = null;
let groupId = 'bulk-redox-metals', groupField = '', groupAxis = 'age', groupWindow = null;
let groupPlotted = [], groupReady = false;
let groupMeasurementChoices = [], groupPlotFields = null, groupAgeZoom = null;
let groupMapFramed = false;
const groupPanelLimit = 6;
const molybdenumFields = {
  Mo: 'Mo concentration',
  Mo_Al: 'Mo/Al ratio',
  MoEF_Al: 'Mo enrichment factor (Al)',
  d98Mo: 'δ⁹⁸Mo',
};
const groupCoreColor = '#267a98';
const groupAxisLabels = {
  age: {range:'Age range (ka BP)', availability:'dated data'},
  depth: {range:'Sample-depth range (source units)', availability:'depth-linked data'},
  row: {range:'Source row range', availability:'numeric data'},
};
const groupFormColors = ['#16758c','#9d4f20','#72509d','#29734e','#ad416d','#4c639b'];
const groupSourceSymbols = ['circle','diamond','square','triangle-up','cross','x'];
const groupFieldKey = (field, unit) => JSON.stringify([field, unit]);
const groupFinite = value => typeof value === 'number' && Number.isFinite(value);
const groupSectionLabel = id => groupChoices.find(group => group.id === id)?.label || id;
const elementDerivative = /^([A-Z][a-z]?)(EF)?_Al$/;
const derivedFieldParents = new Map([
  ['Al_salt_corr', 'Al'],
  ['alkenone flux', 'C37'],
  ['Alkenone_flux', 'C37'],
]);

function groupMeasurementLabel(field) {
  if (Object.hasOwn(molybdenumFields, field)) return molybdenumFields[field];
  if (field === 'Al_salt_corr') return 'Aluminium (salt corrected)';
  if (field === 'C37') return 'C₃₇ alkenone concentration';
  if (field === 'Alkenone_flux') return 'Alkenone flux';
  if (field === 'N_content') return 'Nitrogen content';
  if (field === 'BHT_isomer') return 'BHT isomer';
  if (field === 'BHT_isomer_peakarea') return 'BHT isomer peak area';
  if (field === 'Low_O2_indicator_benthics') return 'Low-O₂ indicator benthics';
  if (field === 'BWO_index') return 'BWO index';
  if (field === 'Ba') return 'Barium (Ba)';
  const ladderane = /^(C\d+-\d+)_Ladderane_FA$/i.exec(field);
  if (ladderane) return `${ladderane[1]} ladderane fatty acid`;
  const derivative = elementDerivative.exec(field);
  if (!derivative) return proxyLabel(field);
  const [, element, enrichment] = derivative;
  return enrichment ? `${element} enrichment factor (Al)` : `${element}/Al ratio`;
}

function groupParentMeasurement(field) {
  return derivedFieldParents.get(field) || elementDerivative.exec(field)?.[1] || field;
}

function groupPanelLabel(field) {
  return field === 'Mo' ? 'Molybdenum (Mo)' : groupMeasurementLabel(field);
}

function groupMeasurementUnit(unit) {
  if (/^(?:[uµμ]g\/g|mg\/kg)$/iu.test(unit)) return 'µg/g';
  if (/^no unit$/i.test(unit)) return 'No unit';
  return unit.replace(/ \(add lithogenic background info to Column.*$/i, '');
}

function groupInScope(entry) {
  const scope = groupChoices.find(choice => choice.id === groupId);
  return scope?.fields ? scope.fields.includes(entry.field) :
    entry.workbookGroups.has(groupId) ||
      (groupId === 'bulk-redox-metals' && elementDerivative.test(entry.field));
}

function groupPointSite(record, coreIndex) {
  return record.siteIds?.length === 1 ? record.siteIds[0] : record.coreSiteIds?.[coreIndex];
}

function initGroupExplorer() {
  const sites = new Map((dataset.registry?.sites || []).map(site => [site.site_id,site]));
  for (const record of records) {
    const fields = new Set([...Object.keys(record.series || {}),...Object.keys(record.undatedSeries || {})]);
    const parentGroups = new Map();
    for (const field of fields) {
      const id = record.fieldGroups?.[field];
      if (!id) continue;
      const parent = groupParentMeasurement(field);
      if (!parentGroups.has(parent)) parentGroups.set(parent, new Set());
      parentGroups.get(parent).add(id);
    }
    for (const field of fields) {
      const id = record.fieldGroups?.[field];
      if (!id) continue;
      const bySite = new Map();
      const add = (siteId, point) => {
        if (!sites.has(siteId)) return;
        if (!bySite.has(siteId)) bySite.set(siteId,[]);
        bySite.get(siteId).push(point);
      };
      for (const p of record.series?.[field] || []) {
        const meta = record.pointMeta?.[p[2]];
        if (!meta) continue;
        add(groupPointSite(record,meta[3]),{age:p[0],value:p[1],depth:meta[1],row:meta[2],core:record.coreLabels?.[meta[3]] || record.core,ageRaw:meta[4],hole:meta[5],sampleLabel:meta[6],sampleId:meta[7],error:p[3] ?? null});
      }
      for (const p of record.undatedSeries?.[field] || []) {
        add(groupPointSite(record,p[3]),{age:null,depth:p[0],value:p[1],row:p[2],core:record.coreLabels?.[p[3]] || record.core,ageRaw:null,hole:p[5],sampleLabel:p[6],sampleId:p[7],error:p[4] ?? null});
      }
      const sourceUnit = record.proxyUnits?.[field] || '';
      const unit = groupMeasurementUnit(sourceUnit);
      const workbookGroups = parentGroups.get(groupParentMeasurement(field));
      for (const [siteId,points] of bySite) groupIndex.push({groupId:id,workbookGroups,field,unit,sourceUnit,key:groupFieldKey(field,unit),site:sites.get(siteId),record,points});
    }
  }
  const populated = new Set(groupIndex.map(entry => entry.groupId));
  groupChoices = (dataset.borderGroups || []).slice();
  if (!groupChoices.some(group => group.id === groupId)) {
    groupId = groupChoices.find(group => populated.has(group.id))?.id || groupChoices[0]?.id || '';
  }
  $('#group-select').innerHTML = groupChoices.map(group => `<option value="${esc(group.id)}">${esc(group.label)}</option>`).join('');
  $('#group-select').value = groupId;
  $('#group-select').addEventListener('change', () => {
    groupId = $('#group-select').value;
    groupField = '';
    groupSelectedSite = null;
    $('#group-search').value = '';
    resetGroupPlotSelection();
    refreshGroupExplorer(true);
  });
  $('#group-measurement').addEventListener('change', () => {
    groupField = $('#group-measurement').value;
    resetGroupPlotSelection();
    refreshGroupExplorer();
  });
  $('#group-axis').addEventListener('change', () => {
    groupAxis = $('#group-axis').value;
    groupWindow = groupAgeZoom = null;
    refreshGroupExplorer();
  });
  $('#group-measurement-search').addEventListener('input', renderGroupMeasurementPicker);
  $('#group-measurement-reset').addEventListener('click', () => {
    groupPlotFields = null;
    $('#group-measurement-search').value = '';
    renderGroupPlots();
  });
  $('#group-measurement-toggles').addEventListener('change', ({target}) => {
    const key = target.dataset.groupMeasurement;
    if (!key) return;
    groupPlotFields = activeGroupMeasurementKeys();
    if (target.checked) groupPlotFields.add(key);
    else groupPlotFields.delete(key);
    renderGroupPlots();
  });
  $('#group-search').addEventListener('input',renderGroupCoverage);
  $('#group-core-list').addEventListener('change', ({target}) => {
    if (target.checked && target.dataset.groupSite) selectGroupSite(target.dataset.groupSite);
  });
  $('#group-clear').addEventListener('click', () => selectGroupSite(null));
  $('#group-fit').addEventListener('click',fitGroupMap);
  $('#group-download').addEventListener('click',downloadGroupObservations);
  $('#group-range-apply').addEventListener('click',() => {
    const lo=$('#group-from').value.trim(),hi=$('#group-to').value.trim();
    if ((lo && !Number.isFinite(Number(lo))) || (hi && !Number.isFinite(Number(hi))) || (lo && hi && Number(hi)<=Number(lo))) {
      $('#group-range-note').textContent='Enter a start value smaller than the end value.';return;
    }
    groupWindow=lo || hi ? [lo?Number(lo):null,hi?Number(hi):null] : null;
    groupAgeZoom=null;renderGroupPlots();
  });
  $('#group-range-reset').addEventListener('click',() => {groupWindow=groupAgeZoom=null;$('#group-from').value='';$('#group-to').value='';renderGroupPlots();});
  groupReady=true;refreshGroupExplorer(true);
}

function resetGroupPlotSelection() {
  groupPlotFields = groupWindow = groupAgeZoom = null;
  $('#group-measurement-search').value = '';
}

function groupScopedEntries() {
  return groupIndex.filter(entry => groupInScope(entry) && entry.points.some(point => groupFinite(point[groupAxis])));
}
function groupAvailableEntries() {
  return groupScopedEntries().filter(entry => !groupField || entry.key === groupField);
}
function groupVisibleSites() {
  const term=$('#group-search').value.trim().toLowerCase(),sites=new Map();
  for (const entry of groupAvailableEntries()) {
    const site=entry.site;
    if (!`${site.canonical_label} ${site.aliases.join(' ')} ${site.region} ${site.basin} ${site.record_ids.join(' ')}`.toLowerCase().includes(term)) continue;
    if (!sites.has(site.site_id)) sites.set(site.site_id,{site,entries:[]});
    sites.get(site.site_id).entries.push(entry);
  }
  return [...sites.values()].sort((a,b)=>a.site.canonical_label.localeCompare(b.site.canonical_label));
}
function groupHasLocation(site) {
  return site.map_ready && groupFinite(site.latitude) && groupFinite(site.longitude) && Math.abs(site.latitude)<=90 && Math.abs(site.longitude)<=180;
}
function refreshGroupExplorer(selectFirst=false) {
  const group=groupChoices.find(item=>item.id===groupId),fields=new Map();
  for (const entry of groupIndex.filter(entry=>groupInScope(entry) && entry.points.some(point=>groupFinite(point[groupAxis])))) {
    if (!fields.has(entry.key)) fields.set(entry.key,{field:entry.field,unit:entry.unit,count:0});
    fields.get(entry.key).count+=entry.points.filter(point=>groupFinite(point[groupAxis])).length;
  }
  if (!fields.has(groupField)) groupField='';
  $('#group-measurement').innerHTML='<option value="">Any measurement</option>'+[...fields].sort((a,b)=>b[1].count-a[1].count || a[1].field.localeCompare(b[1].field)).map(([key,item])=>`<option value="${esc(key)}">${esc(groupMeasurementLabel(item.field))} · ${esc(item.unit || 'unit not specified')}</option>`).join('');
  $('#group-measurement').value=groupField;
  const description = group?.description || '';
  $('#group-description').textContent = group?.fields ? description : groupId === 'bulk-redox-metals' ?
    `${description}. Ratios and enrichment factors appear with their parent element.` :
    `${description}. Fields use the harmonized Category column from Wide_format_allsamples.xlsx.`;
  $('#group-from').value=groupWindow?.[0] ?? '';$('#group-to').value=groupWindow?.[1] ?? '';
  const activeMatches = groupAvailableEntries().some(entry => entry.site.site_id === groupSelectedSite);
  if (selectFirst || (groupSelectedSite && !activeMatches)) {
    const available=groupVisibleSites();
    const first=available.find(item=>groupHasLocation(item.site)) || available[0];
    groupSelectedSite = first?.site.site_id ?? null;
    groupPlotFields = groupAgeZoom = null;
  }
  renderGroupCoverage();renderGroupPlots();
}

function ensureGroupMap() {
  if (groupMap || !window.L) return;
  groupMap=L.map('group-map',{minZoom:2,maxZoom:12,scrollWheelZoom:false,maxBounds:[[-85,-180],[85,180]],maxBoundsViscosity:0.7}).setView([33,29],5);
  // Keep the bundled coastline underneath the tiles as a network-independent fallback.
  groupMap.createPane('group-coastline');
  groupMap.getPane('group-coastline').style.zIndex=150;
  groupMap.getPane('group-coastline').style.pointerEvents='none';
  if (window.PO2_LAND) L.geoJSON(window.PO2_LAND,{pane:'group-coastline',interactive:false,style:{color:'#a0b4b5',weight:0.6,fillColor:'#e1e8df',fillOpacity:1}}).addTo(groupMap);
  L.tileLayer('https://services.arcgisonline.com/ArcGIS/rest/services/Ocean/World_Ocean_Base/MapServer/tile/{z}/{y}/{x}',{attribution:'Ocean relief: Esri, Garmin, GEBCO, NOAA NGDC',maxNativeZoom:12,maxZoom:12,noWrap:true}).addTo(groupMap);
  groupMarkers=L.layerGroup().addTo(groupMap);
  L.control.scale({imperial:false,position:'bottomleft'}).addTo(groupMap);
}
function groupViewShown() {
  if (!groupReady) return;
  requestAnimationFrame(()=>{ensureGroupMap();groupMap?.invalidateSize();renderGroupMap();if (groupMap && !groupMapFramed) {fitGroupMap();groupMapFramed=true;}document.querySelectorAll('#group-plots .group-plot').forEach(node=>window.Plotly?.Plots.resize(node));});
}
function selectGroupSite(id) {
  if (groupSelectedSite === id) return;
  groupSelectedSite = id;
  groupPlotFields = groupAgeZoom = null;
  $('#group-measurement-search').value = '';
  renderGroupCoverage();renderGroupPlots();
}
function renderGroupCoverage() {
  const visible=groupVisibleSites(),located=visible.filter(item=>groupHasLocation(item.site));
  const list = $('#group-core-list');
  const focusedSite = document.activeElement?.dataset.groupSite;
  $('#group-counts').textContent=`${fmt(visible.length)} ${visible.length===1?'core':'cores'} with ${groupAxisLabels[groupAxis].availability} · ${fmt(located.length)} on the map · ${fmt(visible.length-located.length)} without a map location`;
  list.innerHTML=visible.map(({site,entries})=>{
    const count=entries.reduce((n,entry)=>n+entry.points.filter(point=>groupFinite(point[groupAxis])).length,0);
    const sources=new Set(entries.map(entry=>entry.record.id));
    const selected = site.site_id === groupSelectedSite;
    return `<label class="group-core-option ${selected?'selected':''}"><input type="radio" name="group-core" data-group-site="${esc(site.site_id)}" ${selected?'checked':''}><span><strong>${esc(site.canonical_label)}</strong><small>${fmt(sources.size)} ${sources.size===1?'source':'sources'} · ${fmt(count)} values · ${groupHasLocation(site)?'On map':site.location_status==='conflict'?'Conflicting coordinates':'Location unavailable'}</small></span></label>`;
  }).join('') || `<p class="chart-empty">No observations for ${esc(groupSectionLabel(groupId))} in the current public records.</p>`;
  if (focusedSite) [...list.querySelectorAll('[data-group-site]')]
    .find(input => input.dataset.groupSite === focusedSite)?.focus({preventScroll:true});
  const active = dataset.registry?.sites.find(site => site.site_id === groupSelectedSite);
  $('#group-selection-count').textContent = active ? `Showing ${active.canonical_label}` : 'No core selected';
  $('#group-clear').disabled = !active;
  if (!$('#groups').hidden) {ensureGroupMap();renderGroupMap();}
}
function renderGroupMap() {
  if (!groupMap) return;
  groupMarkers.clearLayers();
  const positions=new Map();
  for (const {site} of groupVisibleSites()) if (groupHasLocation(site)) {
    const key=`${site.latitude},${site.longitude}`;
    if (!positions.has(key)) positions.set(key,[]);
    positions.get(key).push(site);
  }
  for (const sites of positions.values()) {
    const selected=sites.some(site=>site.site_id === groupSelectedSite);
    const marker=L.circleMarker([sites[0].latitude,sites[0].longitude],{radius:selected?8:5.5,color:'#fff',weight:2.5,fillColor:selected?'#eca749':'#3b9bad',fillOpacity:1,className:'group-core-marker'}).addTo(groupMarkers);
    marker.bindTooltip(sites.map(site=>esc(site.canonical_label)).join('<br>'),{permanent:selected,direction:'auto',className:'group-core-label'});
    const popup=document.createElement('div');popup.className='group-map-popup';
    popup.innerHTML=sites.map(site=>`<strong>${esc(site.canonical_label)}</strong><small>${esc(statusLabel(site.location_status))}${site.water_depth_m==null?'':` · ${fmt(site.water_depth_m)} m water depth`}</small><button type="button" data-map-site="${esc(site.site_id)}"${site.site_id === groupSelectedSite ? ' disabled' : ''}>${site.site_id === groupSelectedSite ? 'Current core' : 'View core'}</button>`).join('');
    popup.querySelectorAll('[data-map-site]').forEach(button=>button.addEventListener('click',()=>selectGroupSite(button.dataset.mapSite)));
    marker.bindPopup(popup);
    if (sites.length===1) marker.on('click',()=>selectGroupSite(sites[0].site_id));
  }
}
function fitGroupMap() {
  ensureGroupMap();
  const located=groupVisibleSites().filter(item=>groupHasLocation(item.site));
  if (located.length) groupMap?.fitBounds(L.latLngBounds(located.map(({site})=>[site.latitude,site.longitude])),{padding:[40,40],maxZoom:5});
  else groupMap?.fitBounds([[-60,-160],[75,160]]);
}

function groupFilteredPoints(entry) {
  return entry.points.filter(point=>groupFinite(point[groupAxis]) && (!groupWindow || ((groupWindow[0]==null || point[groupAxis]>=groupWindow[0]) && (groupWindow[1]==null || point[groupAxis]<=groupWindow[1]))));
}
function activeGroupMeasurementKeys() {
  if (groupPlotFields !== null) {
    return new Set(groupMeasurementChoices.map(choice => choice.key).filter(key => groupPlotFields.has(key)));
  }
  const defaults = new Map();
  for (const choice of groupMeasurementChoices) {
    const parent = groupParentMeasurement(choice.field);
    const current = defaults.get(parent);
    if (current ? groupFormOrder(choice.field) < groupFormOrder(current.field) : defaults.size < groupPanelLimit) {
      defaults.set(parent, choice);
    }
  }
  return new Set([...defaults.values()].map(choice => choice.key));
}

function renderGroupMeasurementPicker() {
  const picker = $('#group-measurement-picker');
  picker.hidden = groupMeasurementChoices.length === 0;
  if (picker.hidden) return;
  const toggles = $('#group-measurement-toggles');
  const term = $('#group-measurement-search').value.trim().toLowerCase();
  const activeKey = document.activeElement?.dataset.groupMeasurement;
  const checked = activeGroupMeasurementKeys();
  $('#group-measurement-count').textContent = `${checked.size} of ${groupMeasurementChoices.length} selected`;
  $('#group-measurement-reset').disabled = groupPlotFields === null;
  const families = new Map();
  for (const choice of groupMeasurementChoices) {
    const parent = groupParentMeasurement(choice.field);
    if (!families.has(parent)) families.set(parent, []);
    families.get(parent).push(choice);
  }
  const activeParents = new Set([...families].filter(([, choices]) =>
    choices.some(choice => checked.has(choice.key))).map(([parent]) => parent));
  const atLimit = activeParents.size >= groupPanelLimit;
  $('#group-measurement-note').textContent = families.size > groupPanelLimit ?
    `Show up to ${groupPanelLimit} panels. Turn off all forms of a measurement to make room for another panel.` : '';
  const checkbox = ({key, field, unit}, parent) => `<label class="group-measurement-toggle">
      <input type="checkbox" data-group-measurement="${esc(key)}"${checked.has(key) ?
        ' checked' : atLimit && !activeParents.has(parent) ? ' disabled' : ''}>
      <span>${esc(groupMeasurementLabel(field))}<small>${esc(unit || 'Unit not specified')}</small></span>
    </label>`;
  toggles.innerHTML = [...families].map(([parent, choices]) => {
    const visible = choices.filter(({field, unit}) =>
      `${groupPanelLabel(parent)} ${groupMeasurementLabel(field)} ${field} ${unit}`.toLowerCase().includes(term));
    if (!visible.length) return '';
    const controls = visible.map(choice => checkbox(choice, parent)).join('');
    return choices.length > 1 ?
      `<fieldset class="group-measurement-family"><legend>${esc(groupPanelLabel(parent))}</legend>${controls}</fieldset>` : controls;
  }).join('') || '<p class="chart-count">No measurements match this search.</p>';
  if (activeKey) [...toggles.querySelectorAll('input')]
    .find(input => input.dataset.groupMeasurement === activeKey)?.focus({preventScroll:true});
}

function renderGroupPlots() {
  const container = $('#group-plots');
  if (window.Plotly) container.querySelectorAll('.group-plot').forEach(node => Plotly.purge(node));
  container.replaceChildren();
  $('#group-observation').textContent = 'Select a point to see its source row and sample details.';

  const selected = groupScopedEntries().filter(entry => entry.site.site_id === groupSelectedSite);
  const choices = new Map();
  for (const {key, field, unit, points} of selected) {
    if (!choices.has(key)) choices.set(key, {key, field, unit, count:0});
    choices.get(key).count += points.filter(point => groupFinite(point[groupAxis])).length;
  }
  groupMeasurementChoices = [...choices.values()].sort((a, b) =>
    b.count - a.count || groupMeasurementLabel(a.field).localeCompare(groupMeasurementLabel(b.field)));
  if (groupPlotFields !== null) {
    groupPlotFields = choices.size ? new Set([...groupPlotFields].filter(key => choices.has(key))) : null;
  }
  renderGroupMeasurementPicker();

  const checked = activeGroupMeasurementKeys();
  const facets = new Map();
  groupPlotted = [];
  for (const entry of selected) {
    if (!checked.has(entry.key)) continue;
    const points = groupFilteredPoints(entry);
    if (!points.length) continue;
    const parent = groupParentMeasurement(entry.field);
    const key = groupAxis === 'depth' ? JSON.stringify([parent, entry.record.depthUnit || '']) : parent;
    const series = {...entry, points};
    if (!facets.has(key)) facets.set(key, []);
    facets.get(key).push(series);
    groupPlotted.push(series);
  }
  $('#group-download').disabled = !groupPlotted.length;
  $('#group-range-label').textContent = groupAxisLabels[groupAxis].range;
  $('#group-range-note').textContent = groupWindow ? 'Range applied to the figure and download.' :
    groupAxis === 'age' ? 'Zoom and pan move all age panels together. Double-click to reset.' :
      'Drag within a panel to zoom. Double-click to reset.';
  const total = groupPlotted.reduce((n, entry) => n + entry.points.length, 0);
  const empty = !groupSelectedSite ? 'Choose a core on the map or in the list to view its measurements.' :
    !checked.size ? 'Turn on a measurement to plot it.' :
      'No observations for the enabled measurements in this range.';
  $('#group-plot-summary').textContent = total ?
    `${fmt(total)} observations across ${fmt(groupPlotted.length)} source and measurement series.` : empty;

  renderGroupSources();
  if (!facets.size) {
    container.innerHTML = `<div class="group-empty">${empty}</div>`;
    return;
  }
  const panels = [...facets.values()].map(measurementForms);
  const sharedAge = groupAxis === 'age';
  const maxForms = Math.max(...panels.map(forms => forms.length));
  const scaleSpacing = .14;
  const view = {
    sharedAge, scaleSpacing, charts:[], syncing:false,
    fullAgeRange:sharedAge ? groupFullAgeRange() : null,
    domain:[scaleSpacing * Math.floor((maxForms - 1) / 2),
      1 - scaleSpacing * Math.max(0, Math.floor(maxForms / 2) - 1)],
    rightMargin:maxForms > 1 ? 94 : 22,
  };
  for (const forms of panels) renderGroupPanel(container, forms, view);
}

function groupFullAgeRange() {
  let low = Infinity, high = -Infinity;
  for (const {points} of groupPlotted) {
    for (const {age} of points) {
      low = Math.min(low, age);
      high = Math.max(high, age);
    }
  }
  const padding = Math.max((high - low) * .03, .001);
  return [groupWindow?.[0] ?? low - padding, groupWindow?.[1] ?? high + padding];
}

function renderGroupPanel(container, forms, view) {
  const first = forms[0][0];
  const parent = groupParentMeasurement(first.field);
  const label = groupPanelLabel(parent);
  const count = forms.flat().reduce((n, entry) => n + entry.points.length, 0);
  const panel = document.createElement('article');
  panel.className = 'panel group-chart-panel';
  panel.innerHTML = `<div class="panel-heading"><div><h3>${esc(label)}</h3>
    <p>${fmt(count)} observations</p></div></div>
    <div class="group-plot" aria-label="${esc(label)} measurements"></div>
    <p class="group-chart-caption"></p>`;
  container.append(panel);
  const node = panel.querySelector('.group-plot');
  if (!window.Plotly) {
    node.textContent = 'The chart library is unavailable. You can still download the selected observations.';
    return;
  }

  const {sharedAge, domain, scaleSpacing, rightMargin} = view;
  const axisStyle = {gridcolor:'#e8eff2',zeroline:false,automargin:true};
  const layout = {
    autosize:true, height:360, margin:{l:88,r:rightMargin,t:18,b:64},
    font:{family:'Inter, system-ui, sans-serif',size:11,color:'#446575'},
    paper_bgcolor:'#fff', plot_bgcolor:'#fff',
    legend:{orientation:'h',yref:'container',y:0,yanchor:'bottom',x:0,xanchor:'left',font:{size:9}},
    hovermode:'closest', dragmode:'zoom',
    xaxis:{
      ...axisStyle, domain, title:{text:sharedAge ? 'Age (ka BP)' : groupAxis === 'row' ? 'Source workbook row' :
        `Sample depth (${esc(first.record.depthUnit || 'unit not specified')})`},
      ...(sharedAge ? {range:groupAgeZoom || view.fullAgeRange} : {}),
    },
  };
  const familyKeys = groupMeasurementChoices
    .filter(choice => groupParentMeasurement(choice.field) === parent).map(choice => choice.key);
  const distinguishForms = familyKeys.length > 1;
  const traces = [];
  let clipped = false, hasErrorBars = false;
  forms.forEach((entries, formIndex) => {
    const form = entries[0];
    const color = groupFormColors[familyKeys.indexOf(form.key) % groupFormColors.length];
    const suffix = formIndex ? String(formIndex + 1) : '';
    const side = formIndex % 2 ? 'right' : 'left';
    const offset = Math.floor(formIndex / 2) * scaleSpacing;
    const position = side === 'right' ? domain[1] + offset : domain[0] - offset;
    layout[`yaxis${suffix}`] = {
      ...axisStyle, anchor:offset ? 'free' : 'x', side,
      ...(offset ? {position:Math.max(0, Math.min(1, position))} : {}),
      ...(formIndex ? {overlaying:'y',showgrid:false} : {}),
      title:{text:esc(groupFormAxisLabel(form, distinguishForms)), ...(distinguishForms ? {font:{color}} : {})},
      ...(distinguishForms ? {tickfont:{color}} : {}),
    };

    for (const entry of entries) {
      const sourceIndex = Math.max(0, entry.site.record_ids.indexOf(entry.record.id));
      const symbol = distinguishForms ? groupSourceSymbols[sourceIndex % groupSourceSymbols.length] : 'circle';
      const trace = groupTrace(entry, distinguishForms ? color : groupCoreColor, 'x', `y${suffix}`);
      trace.marker.symbol = symbol;
      if (distinguishForms) trace.name = `${groupMeasurementLabel(entry.field)} · ${trace.name}`;
      clipped ||= trace.x.length < entry.points.length;
      hasErrorBars ||= Boolean(trace.error_y);
      traces.push(trace);
    }
  });

  Plotly.newPlot(node, traces, layout, {
    responsive:true, displaylogo:false,
    ...(sharedAge ? {doubleClick:'autosize'} : {}),
    modeBarButtonsToRemove:['lasso2d','select2d'],
    toImageButtonOptions:{filename:`PO2-${parent}`,format:'png',scale:2},
  }).then(() => {
    if (!node.isConnected) return;
    if (sharedAge) {
      view.charts.push(node);
      const range = node.layout.xaxis.range;
      const currentRange = groupAgeZoom || view.fullAgeRange;
      if (!range || range[0] !== currentRange[0] || range[1] !== currentRange[1]) {
        Plotly.relayout(node, {'xaxis.range':currentRange,'xaxis.autorange':false});
      }
      node.on('plotly_relayout', event => syncGroupAgeZoom(view, node, event));
    }
    node.on('plotly_click', ({points: [point]}) => {
      const [file,row,core,age,depth,depthUnit,field,sourceUnit] = point.customdata;
      $('#group-observation').innerHTML = `<strong>${core}</strong> · ${file} · source row ${esc(row)}
        · ${field} = ${esc(point.y)} ${sourceUnit} · age ${age == null ? 'unavailable' : esc(age)+' ka BP'}
        · sample depth ${depth == null ? 'unavailable' : esc(depth)+' '+depthUnit}`;
    });
  });
  panel.querySelector('.group-chart-caption').textContent =
    `${clipped ? 'Dense series show sampled points. The download includes every observation from the enabled measurements. ' : ''}` +
    (hasErrorBars ? 'Error bars use the reported SD or SE. ' : '') +
    'Dots are source measurements.';
}

function measurementForms(entries) {
  const forms = new Map();
  for (const entry of entries) {
    if (!forms.has(entry.key)) forms.set(entry.key, []);
    forms.get(entry.key).push(entry);
  }
  return [...forms.values()].sort((a, b) =>
    groupFormOrder(a[0].field) - groupFormOrder(b[0].field) || a[0].unit.localeCompare(b[0].unit));
}

function groupFormOrder(field) {
  if (groupParentMeasurement(field) === field) return 0;
  return elementDerivative.exec(field)?.[2] ? 2 : 1;
}

function groupFormAxisLabel({field, unit}, mixed) {
  const derivative = elementDerivative.exec(field);
  if (derivative?.[2]) return mixed ? `${derivative[1]} enrichment factor (Al)` : 'Enrichment factor';
  if (derivative && (!unit || unit === 'No unit')) return `${derivative[1]}/Al (unit unspecified)`;
  const label = unit || 'Unit unspecified';
  return mixed ? `${groupMeasurementLabel(field)} (${label})` : label;
}

function groupTrace(entry, color, xaxis, yaxis) {
  const ordered = [...entry.points].sort((a, b) => a[groupAxis] - b[groupAxis]);
  const stride = Math.max(1, Math.ceil(ordered.length / 2500));
  const points = ordered.filter((_, i) => i % stride === 0 || i === ordered.length - 1);
  const {record, field, unit, sourceUnit} = entry;
  const uncertainty = record.proxyErrors?.[field];
  const xValue = groupAxis === 'age' ? 'Age: %{x} ka BP' : groupAxis === 'row' ?
    'Source row: %{x}' : `Depth: %{x} ${esc(record.depthUnit || '')}`;
  const sourceLabel = sourceUnit === unit ? '' : '<br>Workbook unit: %{customdata[7]}';
  const trace = {
    type:'scatter',mode:'markers',xaxis,yaxis,
    name:`${entry.site.canonical_label} · ${record.file.replace(/\.xlsx$/,'')}`,
    x:points.map(point => point[groupAxis]),y:points.map(point => point.value),
    marker:{color,size:5,opacity:.8},
    customdata:points.map(point => [esc(record.file),point.row,esc(point.core),point.age,point.depth,
      esc(record.depthUnit || ''),esc(field),esc(sourceUnit || '')]),
    hovertemplate:`<b>%{customdata[2]}</b><br>${xValue}<br>${esc(groupMeasurementLabel(field))}: %{y} ${esc(unit)}${sourceLabel}<br>%{customdata[0]} · row %{customdata[1]}<extra></extra>`,
  };
  if (uncertainty && /^(1\s*sd|1\s*se|2\s*sd|sd|se)$/i.test((uncertainty.unit || '').trim()) &&
      points.some(point => groupFinite(point.error) && point.error >= 0)) {
    trace.error_y = {type:'data',array:points.map(point => groupFinite(point.error) && point.error >= 0 ?
      point.error : 0),visible:true,thickness:.7,width:2,color};
  }
  return trace;
}

function syncGroupAgeZoom(view, source, event) {
  if (view.syncing || !source.isConnected) return;
  const reset = event['xaxis.autorange'] === true;
  const range = reset ? view.fullAgeRange :
    event['xaxis.range'] || [event['xaxis.range[0]'], event['xaxis.range[1]']];
  if (!Array.isArray(range) || range.length !== 2 || !range.every(groupFinite)) return;
  groupAgeZoom = reset ? null : range;
  view.syncing = true;
  const changed = view.charts.filter(node => node.isConnected && (reset || node !== source));
  Promise.allSettled(changed.map(node => Plotly.relayout(node, {
    'xaxis.range':range, 'xaxis.autorange':false,
  }))).then(() => {view.syncing = false;});
}

function renderGroupSources() {
  const sources = new Map();
  for (const {record,field,groupId} of groupPlotted) {
    if (!sources.has(record.id)) sources.set(record.id, {record, sections:new Set()});
    const column = record.fieldColumns?.[field];
    const section = record.borderSections?.find(item => item.groupId === groupId && column > item.start && column <= item.end);
    sources.get(record.id).sections.add(section ? `${groupSectionLabel(groupId)} (${section.columns})` : groupSectionLabel(groupId));
  }
  $('#group-sources').innerHTML = [...sources.values()].map(({record,sections}) => {
    const warning = sampleDepthWarning(record);
    return `<article><strong>${esc(record.file)}</strong><p>${esc(record.reference || 'No reference entered in the source workbook.')}</p>
      <small>${record.sourceNote ? esc(record.sourceNote) : `Workbook sections · ${esc([...sections].join('; '))}`}${warning ? ` · ${esc(warning)}` : ''}</small>
      ${depthCorrectionNote(record)}</article>`;
  }).join('');
}

function downloadGroupObservations() {
  const headers=['proxy_group','core','site_id','source_workbook','source_row','source_column','field','unit','value','reported_error','error_definition','age_ka_BP','source_age','source_age_unit','sample_depth','sample_depth_unit','core_hole','core_sample_label','sample_id','reference'];
  const rows=[];
  for (const entry of groupPlotted) for (const point of entry.points) rows.push([groupSectionLabel(entry.groupId),point.core,entry.site.site_id,entry.record.file,point.row,entry.record.fieldColumns?.[entry.field],entry.field,entry.sourceUnit ?? entry.unit,point.value,point.error,entry.record.proxyErrors?.[entry.field]?.unit,point.age,point.ageRaw,entry.record.ageUnit,point.depth,entry.record.depthUnit,point.hole,point.sampleLabel,point.sampleId,entry.record.reference]);
  const cell=value=>{let text=String(value??'');if (/^[=+@\t\r]/.test(text)) text="'"+text;return '"'+text.replaceAll('"','""')+'"';};
  const csv='\uFEFF'+[headers,...rows].map(row=>row.map(cell).join(',')).join('\r\n');
  const url=URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8'})),link=document.createElement('a');
  link.href=url;link.download=`PO2-${groupId}-${groupAxis}.csv`;document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
