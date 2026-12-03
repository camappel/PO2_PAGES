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
    ['Core–source records', records.length, 'Source records grouped by core', '#61a6bd'],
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
  const bins = Array.from({length: 20}, () => 0);
  let older = 0;
  let belowZero = 0;
  for (const record of records) {
    for (const [age, count] of Object.entries(record.ageBins || {})) {
      if (Number(age) < 0) belowZero += count;
      else if (Number(age) >= 200) older += count;
      else bins[Number(age) / 10] += count;
    }
  }
  const max = Math.max(...bins, 1);
  const targetStep = Math.max(1, max / 3);
  const magnitude = 10 ** Math.floor(Math.log10(targetStep));
  const step = [1, 2, 5, 10].map(unit => unit * magnitude).find(value => value >= targetStep);
  const intervals = Math.ceil(max / step);
  const axisMax = intervals * step;
  const ticks = Array.from({length: intervals + 1}, (_, i) =>
    `<div class="age-tick" style="bottom:${i / intervals * 100}%"><span>${fmt(i * step)}</span></div>`);
  const bars = bins.map((count, i) => {
    const age = i * 10;
    const label = `${age}–${age + 10} ka BP: ${fmt(count)} dated rows`;
    return `<div class="age-bin" role="img" aria-label="${label}" title="${label}">
      <div class="age-bar" style="height:${count / axisMax * 100}%"></div>
    </div>`;
  });
  $('#age-chart').innerHTML = `<div class="age-axis-title">Dated rows</div>
    <div class="age-plot"><div class="age-ticks" aria-hidden="true">${ticks.join('')}</div>
      <div class="age-bars" role="group" aria-label="Age coverage by 10,000-year interval">${bars.join('')}</div>
    </div>
    <div class="age-x-ticks" aria-hidden="true"><span>0</span><span>50</span><span>100</span><span>150</span><span>200</span></div>
    <div class="age-axis-title age-x-title">Age (ka BP)</div>
    <p class="age-coverage-note">${fmt(older)} dated rows at 200 ka BP or older${belowZero ? ` · ${fmt(belowZero)} below 0 ka BP` : ''}</p>`;
}

const compilationNames = new Map([
  ['10.1038/sdata.2017.109', 'ForCenS'],
  ['10.1038/s41597-024-03166-7', 'ForCenS-LGM'],
  ['10.1038/s41597-021-00942-7', 'Triton'],
  ['10.5194/bg-10-101-2013', 'NICOPP'],
]);

function sourceReferences(reference) {
  const citations = [];
  for (const part of (reference || '').split(/;\s+/u)) {
    const text = part.replace(/^Costa: recalculated from:\s*/iu, '').trim();
    if (!text) continue;
    const last = citations.at(-1);
    // Some references use a semicolon inside a title or between authors.
    const continuation = /^(?!van |von |de |del |da |di |doi:|https?:)[a-z]/u.test(text) ||
      /^[^,]+,\s*(?:[A-Z]\.?){1,5}$/u.test(last || '');
    if (last && continuation) citations[citations.length - 1] = `${last}; ${text}`;
    else citations.push(text);
  }
  return citations;
}

// These catalogue entries put the journal, institution or report number before the year.
const catalogueLabels = new Map([
  ['Ho, MS Thesis National Taiwan Ocean University Keelung 1998', 'Ho (1998)'],
  ['Yin, MS Thesis National Taiwan University Taipei 1991', 'Yin (1991)'],
  ['CLIMAP Project Members Geological Society of America 1981', 'CLIMAP Project Members (1981)'],
  ['Prell, W. L. Department of Energy 1985', 'Prell (1985)'],
  ['Coulbourn et al. Mar Micropaleontol 1980', 'Coulbourn et al. (1980)'],
  ['Shieh and Chen Bull Cent Geol Survey 1984', 'Shieh & Chen (1984)'],
  ['Williams et al. Geol Soc Am Bull 1985', 'Williams et al. (1985)'],
  ['Paterne et al. Tech Rep CLIVAMP-MAS3-CT95-0043 1998', 'Paterne et al. (1998)'],
  ['Chen and Kao Proc Natl Sci Counc Republic China 1986', 'Chen & Kao (1986)'],
  ['Huels, M. GEOMAR Report 95 2000', 'Huels (2000)'],
  ['Huang, C. K., MS Thesis National Taiwan Ocean University Taipei 1990', 'Huang (1990)'],
  ['Ye and Wang (Eds.) Contributions to late quaternary paleoceanography of the south China sea 1992', 'Ye & Wang (1992)'],
  ['Mix, A. C. Phd Thesis, Columbia University, New York 1986', 'Mix (1986)'],
  ['Howard et al. AGU abstract 2002', 'Howard et al. (2002)'],
]);

function shortCitation(reference, doi) {
  if (catalogueLabels.has(reference)) return catalogueLabels.get(reference);
  if (doi === '10.1038/ngeo411') return 'MARGO Project Members (2009)';
  if (doi === '10.1594/pangaea.702135') return 'Wang (1994), Appendix 2–4';
  if (reference.startsWith('Anne Fevang, Klimaendringer')) return 'Fevang (2001)';
  const match = reference.match(/^(.+?)\s*\(((?:18|19|20)\d{2}[a-z]?)\)/u) ||
    reference.match(/^(.+?),\s*((?:18|19|20)\d{2}[a-z]?)\.(?:\s|$)/u) ||
    reference.match(/^(.+?,\s*(?:[A-Z]\.\s*)+)\s*((?:18|19|20)\d{2})\.\s/u);
  if (!match) {
    const abbreviated = reference.match(/^(.+?\bet al\.)\s*((?:18|19|20)\d{2})\b/u);
    if (abbreviated) return `${abbreviated[1]} (${abbreviated[2]})`;
    return reference.split(/\s*,?\s*(?:https?:\/\/|doi:\s*)/iu)[0].trim() || 'Source publication';
  }
  const [, authors, year] = match;
  const [leadingAuthors, lastAuthor] = authors.split(/\s*(?:&|;|\band\b)\s*/u);
  const [firstName, , ...otherAuthors] = leadingAuthors.split(',');
  const first = firstName.trim();
  let label = first;
  if (otherAuthors.some(part => part.trim())) label = `${first} et al.`;
  else if (lastAuthor) label = `${first} & ${lastAuthor.split(',')[0].trim().replace(/^(?:[A-Z]\.\s*)+/u, '')}`;
  return `${label} (${year})`;
}

function overviewReference(reference) {
  reference = reference.replace(/QuaterN\/Ary/giu, 'Quaternary')
    .replace(/(10\.\d{4,9}\/)\s+(?=\S)/gu, '$1');
  // Both ForCenS spellings trace to the Brown database through the Atlantic and Indo-Pacific MARGO tables.
  if (/^Prell et al\.\s+1999(?:, IGBP PAGES\/World Data Center-A for Paleoclimatology)?$/iu.test(reference)) {
    reference = 'Prell, W. L., Martin, A., Cullen, J. L., & Trend, M. (1999). The Brown University Foraminiferal Data Base. IGBP PAGES/World Data Center-A, contribution 1999-027. https://doi.org/10.1594/PANGAEA.96900';
  }
  if (/^Kallel et al\. Oceanol Acta 1997$/iu.test(reference) ||
      /^Kallel, N\..*?\(1997\)\. Enhanced rainfall in the Mediterranean/iu.test(reference)) {
    reference = 'Kallel, N., Paterne, M., Duplessy, J.-C., Vergnaud-Grazzini, C., Pujol, C., Labeyrie, L., Arnold, M., Fontugne, M., & Pierre, C. (1997). Enhanced rainfall in the Mediterranean region during the last sapropel event. Oceanologica Acta, 20(5), 697–712. https://archimer.ifremer.fr/doc/00093/20427/';
  }
  if (/^Wang, L\.?\s*\(1994\):\s*\(Appendix 2[-–]4\).*?31-292/iu.test(reference) && !reference.includes('10.1594/')) {
    reference += '. https://doi.org/10.1594/PANGAEA.702135';
  }
  const doiPattern = /(?:https?:\/\/(?:dx\.)?doi\.org\/|doi:\s*)(10\.\d{4,9}\/\S+)/iu;
  const doi = reference.match(doiPattern)?.[1].replace(/[.,;]+$/u, '').toLowerCase();
  if (doi === '10.1017/rdc.2017.91') {
    reference = reference.replace('(2017)', '(2018)').replace(/Radiocarbon, 1[–-]23\./u, 'Radiocarbon, 60(1), 113–135.');
  }
  if (doi === '10.1016/j.quascirev.2010.06.042' || doi === '10.1038/ncomms1658') {
    reference = reference.replace(/Hillaire[‐-]Marcel(?: Claude)?/u, 'Hillaire-Marcel');
  }
  const match = reference.match(doiPattern);
  const citation = match ? reference.slice(0, match.index) : reference;
  const key = citation.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
  return {reference, doi, key};
}

function initOverviewTables() {
  const sources = new Map();
  const sourcesByRecord = new Map();
  const sourceLinks = new Map(dataset.registry.source_records.map(record => [record.record_id, record.source_urls]));
  const referencesByRecord = new Map(records.map(record => [
    record.id, sourceReferences(record.reference).map(overviewReference),
  ]));
  const knownDois = new Map();
  for (const references of referencesByRecord.values()) {
    for (const {doi, key} of references) {
      if (!doi || !key) continue;
      if (!knownDois.has(key)) knownDois.set(key, doi);
      else if (knownDois.get(key) !== doi) knownDois.set(key, null);
    }
  }
  for (const record of records) {
    const linked = new Set();
    for (const {reference, doi, key} of referencesByRecord.get(record.id)) {
      const publicationDoi = doi || knownDois.get(key);
      const sourceKey = publicationDoi || key;
      if (!sources.has(sourceKey)) {
        sources.set(sourceKey, {id: sources.size, doi: publicationDoi, reference, cores: new Set(), dated: 0});
      }
      const source = sources.get(sourceKey);
      if (reference.length > source.reference.length) source.reference = reference;
      if (linked.has(source)) continue;
      linked.add(source);
      for (const core of record.coreLabels?.length ? record.coreLabels : [record.core]) source.cores.add(core);
      source.dated += record.dated;
    }
    sourcesByRecord.set(record.id, linked);
  }

  const studies = [...sources.values()];
  const sameLabel = new Map();
  for (const study of studies) {
    const compilation = compilationNames.get(study.doi);
    const citation = shortCitation(study.reference, study.doi);
    study.label = compilation ? `${compilation} · ${citation}` : citation;
    if (!sameLabel.has(study.label)) sameLabel.set(study.label, []);
    sameLabel.get(study.label).push(study);
  }
  for (const group of sameLabel.values()) {
    if (group.length < 2 || !group.every(study => study.doi && /\(\d{4}\)$/u.test(study.label))) continue;
    // Alphabetise by the title following the publication year, independently of table sort and search.
    const title = study => study.reference.replace(/^.*?\(\d{4}\)\s*[.:]?\s*/u, '');
    group.sort((a, b) => title(a).localeCompare(title(b), 'en') || a.doi.localeCompare(b.doi));
    group.forEach((study, i) => {
      study.label = study.label.replace(/\)$/u, `${String.fromCharCode(97 + i)})`);
    });
  }
  for (const study of studies) {
    study.link = (study.doi && externalLink(`https://doi.org/${study.doi}`, study.label)) || esc(study.label);
  }
  const search = $('#source-search');
  const sort = $('#source-sort');
  const rows = $('#source-rows');
  const coreSearch = $('#record-search');
  const sourceFilter = $('#record-source-filter');
  let selectedSource = null;

  function renderSources() {
    const term = search.value.trim().toLowerCase();
    const listed = studies.filter(source =>
      source.label.toLowerCase().includes(term) ||
      [...source.cores].some(core => core.toLowerCase().includes(term)) ||
      source.reference.toLowerCase().includes(term));
    listed.sort((a, b) => {
      if (sort.value === 'cores' && a.cores.size !== b.cores.size) return b.cores.size - a.cores.size;
      if (sort.value === 'dated' && a.dated !== b.dated) return b.dated - a.dated;
      return a.label.localeCompare(b.label);
    });
    rows.innerHTML = listed.map(({id, label, link, reference, cores, dated}) => `<tr>
      <th scope="row" class="overview-source" title="${esc(reference)}">${link}</th>
      <td>${fmt(cores.size)}</td>
      <td>${fmt(dated)}</td>
      <td><button type="button" class="text-button" data-overview-source="${id}"
        aria-label="View cores for ${esc(label)}">View cores</button></td>
    </tr>`).join('') || '<tr><td colspan="4">No sources match this search.</td></tr>';
    const count = term ? `${fmt(listed.length)} of ${fmt(studies.length)}` : fmt(studies.length);
    $('#source-count').textContent = `${count} cited source${studies.length === 1 ? '' : 's'}`;
  }

  function renderCoreRecords() {
    const term = coreSearch.value.trim().toLowerCase();
    const listed = records.filter(record => {
      const linked = sourcesByRecord.get(record.id);
      return (!selectedSource || linked.has(selectedSource)) &&
        (record.core.toLowerCase().includes(term) || (record.reference || '').toLowerCase().includes(term) ||
          [...linked].some(source => source.label.toLowerCase().includes(term)));
    }).sort((a, b) => b.dated - a.dated || a.core.localeCompare(b.core));
    $('#record-rows').innerHTML = listed.map(record => {
      const fields = activeProxies(record).length;
      const ages = record.ageMin == null ? '—' : `${fmt(record.ageMin)}–${fmt(record.ageMax)} ka`;
      const urls = record.sourceUrls || sourceLinks.get(record.id) || '';
      const link = urls.split('; ').map(url => externalLink(url, 'Data')).find(Boolean) || '—';
      const source = selectedSource || sourcesByRecord.get(record.id).values().next().value;
      return `<tr><th scope="row">${esc(record.core)}</th><td class="overview-source" title="${esc(source?.reference)}">${source?.link || '—'}</td>
        <td>${fmt(record.dated)}</td><td>${ages}</td>
        <td><span class="chip">${fmt(fields)} ${fields === 1 ? 'type' : 'types'}</span></td><td>${link}</td></tr>`;
    }).join('') || '<tr><td colspan="6">No source records match this search.</td></tr>';
    sourceFilter.hidden = !selectedSource;
    $('#record-source-label').textContent = selectedSource?.label || '';
    $('#record-table').scrollTop = 0;
    const count = term || selectedSource ? `${fmt(listed.length)} of ${fmt(records.length)}` : fmt(records.length);
    $('#record-count').textContent = `${count} core–source record${records.length === 1 ? '' : 's'}`;
  }

  search.addEventListener('input', renderSources);
  sort.addEventListener('change', renderSources);
  coreSearch.addEventListener('input', renderCoreRecords);
  rows.addEventListener('click', event => {
    const button = event.target.closest('button[data-overview-source]');
    if (!button) return;
    selectedSource = studies[Number(button.dataset.overviewSource)];
    coreSearch.value = '';
    renderCoreRecords();
    $('#records-by-core').scrollIntoView({block: 'start'});
    coreSearch.focus({preventScroll: true});
  });
  $('#record-source-clear').addEventListener('click', () => {
    selectedSource = null;
    renderCoreRecords();
    coreSearch.focus();
  });
  renderSources();
  renderCoreRecords();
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
    initOverviewTables();
    window.PO2SiteComparison?.init();
    $('#loading').hidden = true;
    followRoute();
  } catch (error) {
    $('#loading').textContent = `The source snapshot could not be loaded: ${error.message}`;
  }
}
start();
