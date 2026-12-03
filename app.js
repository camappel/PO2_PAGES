const $ = (selector) => document.querySelector(selector);
let dataset, records, recordsById;
const fmt = (n) => new Intl.NumberFormat('en-GB').format(n);
const esc = (value) => String(value ?? '').replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
const proxyLabel = (name) => name.replaceAll('_', ' ');
const activeProxies = record => [...new Set([
  ...Object.keys(record.series), ...Object.keys(record.undatedSeries || {}),
])].filter(name => record.series[name]?.length || record.undatedSeries?.[name]?.length);

function showView(name) {
  document.body.dataset.view = name;
  document.querySelectorAll('.view').forEach(el => { el.hidden = el.id !== name; el.classList.toggle('active', el.id === name); });
  document.querySelectorAll('.nav-item').forEach(el => {
    el.classList.toggle('active', el.dataset.view === name);
    if (el.dataset.view === name) el.setAttribute('aria-current', 'page');
    else el.removeAttribute('aria-current');
  });
  const hash = name === 'site-comparison' ? '#core-comparison' : `#${name}`;
  if (location.hash !== hash) history.replaceState(null, '', hash);
  window.scrollTo({top: 0, behavior: 'smooth'});
  if (name === 'holo-lgm') window.PO2HoloceneLGM?.show();
  if (name === 'groups' && typeof groupViewShown === 'function') groupViewShown();
  if (name === 'site-comparison') window.PO2SiteComparison?.show();
}

function renderMetrics() {
  const metrics = [
    ['Core–source records', records.length, 'One record per core and source workbook', '#61a6bd'],
    ['Core labels', dataset.registry.sites.length, 'Distinct core labels in the dataset', '#dc9e4a'],
    ['Dated rows', records.reduce((n,r) => n+r.dated,0), 'Age values with known units', '#84bcb1'],
    ['Numeric fields', new Set(records.flatMap(activeProxies)).size, 'Measurements and taxa with numeric values', '#577fad'],
  ];
  $('#metrics').innerHTML = metrics.map(([label,value,foot,color]) => `<div class="metric" style="--accent:${color}"><div class="metric-label">${label}</div><div class="metric-value">${fmt(value)}</div><div class="metric-foot">${foot}</div></div>`).join('');
}

function renderProxyCoverage() {
  const counts = {};
  for (const r of records) for (const name of activeProxies(r)) counts[name] = (counts[name] || 0) + 1;
  const top = Object.entries(counts).sort((a,b) => b[1]-a[1]).slice(0,12);
  const max = top[0]?.[1] || 1;
  $('#proxy-chart').innerHTML = top.map(([name,count]) => `<div class="bar-row" title="${esc(name)}: ${count} source records"><span>${esc(proxyLabel(name))}</span><div class="bar-track"><div class="bar-fill" style="width:${count/max*100}%"></div></div><span class="bar-number">${count}</span></div>`).join('');
}

function renderAgeCoverage() {
  const bins = Array.from({length:21}, (_,i) => i*10);
  const counts = Object.fromEntries(bins.map(x => [x,0]));
  for (const r of records) for (const [key,n] of Object.entries(r.ageBins || {})) counts[+key] += n;
  const max = Math.max(...Object.values(counts), 1);
  $('#age-chart').innerHTML = bins.map((age,i) => `<div class="age-col" title="${age === 200 ? 'Over 200 ka' : age+'–'+(age+10)+' ka'}: ${fmt(counts[age])} dated rows"><div class="age-bar" style="height:${Math.max(2,counts[age]/max*100)}%"></div><label>${age === 200 ? '200+' : age}</label></div>`).join('');
}

function renderTable(sourceFile = null) {
  const term = $('#record-search').value.trim().toLowerCase();
  const listed = records.filter(record => sourceFile === null
    ? `${record.core} ${record.file}`.toLowerCase().includes(term)
    : record.file === sourceFile)
    .sort((a,b) => b.dated-a.dated || a.file.localeCompare(b.file));
  const sources = new Map((dataset.registry?.source_records || []).map(record => [record.record_id,record]));
  $('#record-rows').innerHTML = listed.map(record => {
    const fields = activeProxies(record).length;
    const ages = record.ageMin == null ? '—' : `${fmt(record.ageMin)}–${fmt(record.ageMax)} ka`;
    const links = (sources.get(record.id)?.source_urls || '').split('; ');
    const link = links.map(url => externalLink(url, 'Source')).find(Boolean) || '—';
    return `<tr><td>${esc(record.core)}<small>${esc(record.file)}</small></td>
      <td>${fmt(record.dated)}</td><td>${ages}</td>
      <td><span class="chip">${fmt(fields)} ${fields===1?'type':'types'}</span></td><td>${link}</td></tr>`;
  }).join('') || '<tr><td colspan="5">No source records match this search.</td></tr>';
  $('#record-count').textContent = term
    ? `${fmt(listed.length)} of ${fmt(records.length)} core–source records`
    : `${fmt(records.length)} core–source records`;
}

function initSourceTable() {
  const sources = new Map();
  for (const record of records) {
    if (!sources.has(record.file)) {
      sources.set(record.file, {name: record.file, cores: new Set(), dated: 0});
    }
    const source = sources.get(record.file);
    for (const core of record.coreLabels?.length ? record.coreLabels : [record.core]) {
      source.cores.add(core);
    }
    source.dated += record.dated;
  }

  const search = $('#source-workbook-search');
  const sort = $('#source-workbook-sort');
  const rows = $('#source-workbook-rows');
  const render = () => {
    const term = search.value.trim().toLowerCase();
    const listed = [...sources.values()].filter(source =>
      source.name.toLowerCase().includes(term) ||
      [...source.cores].some(core => core.toLowerCase().includes(term)));
    listed.sort((a, b) => {
      if (sort.value === 'cores' && a.cores.size !== b.cores.size) return b.cores.size - a.cores.size;
      if (sort.value === 'dated' && a.dated !== b.dated) return b.dated - a.dated;
      return a.name.localeCompare(b.name);
    });
    rows.innerHTML = listed.map(({name, cores, dated}) => `<tr>
      <th scope="row">${esc(name)}</th>
      <td>${fmt(cores.size)}</td>
      <td>${fmt(dated)}</td>
      <td><button type="button" class="text-button" data-source-workbook="${esc(name)}"
        aria-label="View core records for ${esc(name)}">View core records</button></td>
    </tr>`).join('') || '<tr><td colspan="4">No workbooks match this search.</td></tr>';
    const count = term ? `${fmt(listed.length)} of ${fmt(sources.size)}` : fmt(sources.size);
    $('#source-workbook-count').textContent = `${count} source workbook${sources.size === 1 ? '' : 's'}`;
  };

  search.addEventListener('input', render);
  sort.addEventListener('change', render);
  rows.addEventListener('click', event => {
    const button = event.target.closest('button[data-source-workbook]');
    if (!button) return;
    const coreSearch = $('#record-search');
    coreSearch.value = button.dataset.sourceWorkbook;
    renderTable(coreSearch.value);
    coreSearch.focus();
  });
  render();
}

const statusLabel = value => ({archive_matched:'Archive matched',missing:'Missing location',conflict:'Location conflict',reviewed:'Reviewed',needs_review:'Identity needs review',provisional:'Provisional identity'}[value] || value);
function externalLink(url, label) {
  try { const u = new URL(url); if (['http:','https:'].includes(u.protocol)) return `<a href="${esc(u.href)}" target="_blank" rel="noopener noreferrer">${esc(label)} ↗</a>`; } catch (_) {}
  return '';
}
const sourceLink = url => externalLink(url, 'Location source') || (url ? esc(url) : 'No location source yet');
function depthCorrectionNote(record) {
  const correction = record.depthCorrection;
  if (!correction) return '';
  const reference = externalLink(correction.source, 'Published depth units');
  return `<p>Sample depths converted from ${esc(correction.originalUnit)} to ${esc(record.depthUnit)}. The workbook header says ${esc(correction.workbookUnit)}. ${reference}</p>`;
}

function sampleDepthWarning(record) {
  const unit = (record.depthUnit || '').trim().toLowerCase();
  if (['m','metre','metres','meter','meters'].includes(unit) && record.depthMax > 12000) return 'Recorded sample depths are implausible for metres. Check the workbook depth unit or scale.';
  if (record.depthMin != null && record.depthMin < 0) return 'Some sample depths are negative. Check the workbook depth reference and units.';
  return '';
}
function linkedSourceRecords(site) {
  return (site?.record_ids || []).map(id => recordsById.get(id)).filter(Boolean);
}
function pointBelongsToSite(record, pointIndex, siteId) {
  if ((record.siteIds || []).length === 1) return record.siteIds[0] === siteId;
  const meta = record.pointMeta?.[pointIndex];
  return !!meta && record.coreSiteIds?.[meta[3]] === siteId;
}
function siteMeasurementSeries(record, siteId, field) {
  return (record.series?.[field] || []).filter(point => pointBelongsToSite(record, point[2], siteId)).map(point => {
    const meta = record.pointMeta?.[point[2]] || [];
    return {age:point[0], value:point[1], depth:meta[1], row:meta[2], core:record.coreLabels?.[meta[3]] || record.core, ageRaw:meta[4], record, field, unit:record.proxyUnits?.[field] || '', kind:'measurement'};
  });
}
function siteSampleRows(record, siteId) {
  if ((record.siteIds || []).length === 1) return (record.pointMeta || []).map(meta => ({meta, record}));
  return (record.pointMeta || []).filter(meta => record.coreSiteIds?.[meta[3]] === siteId).map(meta => ({meta, record}));
}

function followRoute() {
  const path = location.hash.slice(1);
  if (['holo-lgm', 'holocene'].includes(path)) showView('holo-lgm');
  else if (path === 'groups') showView('groups');
  else if (['glossary','download','about'].includes(path)) showView(path);
  else if (['compare','site-comparison','core-comparison'].includes(path) && window.PO2SiteComparison?.available()) showView('site-comparison');
  else showView('overview');
}

async function start() {
  document.querySelectorAll('.nav-item').forEach(button => button.addEventListener('click', () => showView(button.dataset.view)));
  // These tabs need no data, so show them without waiting for the snapshot.
  if (['#glossary','#download','#about'].includes(location.hash)) followRoute();
  window.addEventListener('hashchange', followRoute);
  try {
    const embedded = document.getElementById('po2-data');
    if (embedded) dataset = JSON.parse(embedded.textContent);
    else {
      const response = await fetch('./data.json?v=harmonization-v2');
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const snapshot = await response.json();
      if (snapshot.parts) {
        const parts = await Promise.all(snapshot.parts.map(async path => {
          const part = await fetch('./' + path);
          if (!part.ok) throw new Error(`Snapshot part: HTTP ${part.status}`);
          return part.text();
        }));
        dataset = JSON.parse(parts.join(''));
      } else dataset = snapshot;
      if (snapshot.additionalCore) {
        const extraResponse = await fetch('./' + snapshot.additionalCore);
        if (!extraResponse.ok) throw new Error(`Additional core: HTTP ${extraResponse.status}`);
        const extra = await extraResponse.json();
        dataset.records.push(extra.record);
        dataset.registry.sites.push(extra.site);
        dataset.registry.source_records.push(extra.sourceRecord);
        Object.assign(dataset.proxyGroups,extra.proxyGroups);
        for (const key of ['source_workbooks','registry_entries','archive_matched','sourced_locations','map_ready']) dataset.registry.summary[key]+=1;
        dataset.source='Public preview: 64PE406-E1 and DSDP-90-593; four source records';
        dataset.publicationScope={cores:dataset.registry.sites.map(site=>site.canonical_label),siteIds:dataset.registry.sites.map(site=>site.site_id),recordIds:dataset.records.map(record=>record.id)};
      }
    }
    records = dataset.records;
    recordsById = new Map(records.map(record => [record.id, record]));
    initGroupExplorer();
    renderMetrics();
    renderProxyCoverage();
    renderAgeCoverage();
    renderTable();
    initSourceTable();
    window.PO2SiteComparison?.init();
    $('#record-search').addEventListener('input', () => renderTable());
    $('#loading').hidden = true;
    followRoute();
  } catch (error) {
    $('#loading').textContent = `The source snapshot could not be loaded: ${error.message}`;
  }
}
start();
