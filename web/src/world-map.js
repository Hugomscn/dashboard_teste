import {escapeHtml as e} from './utils.js';
import {percent} from './model.js';
import {compactTrade, formatTrade, signedCompactTrade, usdPerKg} from './trade-model.js';

const SHORT_LABELS = {
  'Estados Unidos': 'EUA',
  'Emirados Árabes Unidos': 'EAU',
  'Países Baixos (Holanda)': 'Holanda',
  'Coreia do Sul': 'Coreia do Sul',
  'República Dominicana': 'Rep. Dom.',
  'Taiwan (Formosa)': 'Taiwan',
  'Congo, República Democrática': 'RD Congo',
};

const shortCountryName = name => SHORT_LABELS[name] ?? name;

function rampColor(value, maximum, kind) {
  if (!Number.isFinite(value) || value <= 0) return 'var(--world-land)';
  const weight = Math.max(12, Math.min(100, Math.sqrt(value / (maximum || 1)) * 100)).toFixed(1);
  return kind === 'import'
    ? `color-mix(in srgb, var(--map-imp-low) ${100 - weight}%, var(--map-imp-high) ${weight}%)`
    : `color-mix(in srgb, var(--map-low) ${100 - weight}%, var(--map-high) ${weight}%)`;
}

function aggregateCountries(countryRows, comexToGeo, metric) {
  const byGeo = new Map();
  for (const row of countryRows) {
    const iso3 = comexToGeo?.[row.countryName];
    if (!iso3 || iso3 === 'BRA') continue;
    let entry = byGeo.get(iso3);
    if (!entry) {
      entry = {
        iso3,
        names: [],
        exportKg: 0,
        exportFob: 0,
        importKg: 0,
        importFob: 0,
      };
      byGeo.set(iso3, entry);
    }
    entry.exportKg += row.exportKg ?? 0;
    entry.exportFob += row.exportFob ?? 0;
    entry.importKg += row.importKg ?? 0;
    entry.importFob += row.importFob ?? 0;
    const expVal = metric === 'fobUsd' ? (row.exportFob ?? 0) : (row.exportKg ?? 0) / 1000;
    const impVal = metric === 'fobUsd' ? (row.importFob ?? 0) : (row.importKg ?? 0) / 1000;
    entry.names.push({name: row.countryName, mag: expVal + impVal});
  }

  for (const entry of byGeo.values()) {
    entry.exportVal = metric === 'fobUsd' ? entry.exportFob : entry.exportKg / 1000;
    entry.importVal = metric === 'fobUsd' ? entry.importFob : entry.importKg / 1000;
    entry.balanceVal = entry.exportVal - entry.importVal;
    entry.totalMag = entry.exportVal + entry.importVal;
    entry.names.sort((a, b) => b.mag - a.mag);
    entry.primaryName = entry.names[0]?.name ?? '';
  }
  return byGeo;
}

function directionalArc(from, to, bowSign = 1) {
  const dx = to.cx - from.cx;
  const dy = to.cy - from.cy;
  const dist = Math.hypot(dx, dy);
  if (dist < 2) return null;

  let nx = -dy / dist;
  let ny = dx / dist;
  if (ny > 0.25) {
    nx = -nx;
    ny = -ny;
  }
  const bend = Math.min(60, Math.max(9, dist * 0.21)) * bowSign;
  const cx = Math.max(6, Math.min(794, (from.cx + to.cx) / 2 + nx * bend));
  const cy = Math.max(8, Math.min(392, (from.cy + to.cy) / 2 + ny * bend));

  // Trim 4.5px before arrival so arrowhead terminates cleanly at destination node
  const tdx = to.cx - cx;
  const tdy = to.cy - cy;
  const tLen = Math.hypot(tdx, tdy) || 1;
  const trim = Math.min(4.5, tLen * 0.35);
  const ex = to.cx - (tdx / tLen) * trim;
  const ey = to.cy - (tdy / tLen) * trim;

  return {
    d: `M ${from.cx} ${from.cy} Q ${cx.toFixed(1)} ${cy.toFixed(1)} ${ex.toFixed(1)} ${ey.toFixed(1)}`,
    ex,
    ey,
  };
}

export function renderWorldMapMarkup({
  worldGeo,
  countryRows,
  ufRows,
  flow = 'balance',
  metric = 'tonnes',
  selectedCountry = 'all',
  selectedUf = 'all',
  scopeLabel = '',
  showArcs = true,
}) {
  const byGeo = aggregateCountries(countryRows, worldGeo.comexToGeo, metric);
  const ufByCode = new Map((ufRows ?? []).map(r => [r.ufCode, r]));
  const selectedIso = selectedCountry !== 'all' ? worldGeo.comexToGeo?.[selectedCountry] : null;

  let maxCountryExp = 0;
  let maxCountryImp = 0;
  let totalCountryExp = 0;
  let totalCountryImp = 0;
  for (const stat of byGeo.values()) {
    maxCountryExp = Math.max(maxCountryExp, stat.exportVal);
    maxCountryImp = Math.max(maxCountryImp, stat.importVal);
    totalCountryExp += stat.exportVal;
    totalCountryImp += stat.importVal;
  }
  const countryMax = flow === 'export' ? maxCountryExp : flow === 'import' ? maxCountryImp : Math.max(maxCountryExp, maxCountryImp);

  let maxUfMag = 0;
  const ufStatsMap = new Map();
  for (const st of worldGeo.brazilStates ?? []) {
    const rec = ufByCode.get(st.uf);
    const expVal = metric === 'fobUsd' ? (rec?.exportFob ?? 0) : (rec?.exportTonnes ?? 0);
    const impVal = metric === 'fobUsd' ? (rec?.importFob ?? 0) : (rec?.importTonnes ?? 0);
    const balVal = expVal - impVal;
    const activeVal = flow === 'export' ? expVal : flow === 'import' ? impVal : balVal;
    const mag = flow === 'export' ? expVal : flow === 'import' ? impVal : Math.max(expVal, impVal);
    maxUfMag = Math.max(maxUfMag, mag);
    ufStatsMap.set(st.uf, {
      uf: st.uf,
      name: st.name,
      cx: st.cx,
      cy: st.cy,
      exportKg: rec?.exportKg ?? 0,
      exportFob: rec?.exportFob ?? 0,
      importKg: rec?.importKg ?? 0,
      importFob: rec?.importFob ?? 0,
      exportVal: expVal,
      importVal: impVal,
      balanceVal: balVal,
      activeVal,
      mag,
    });
  }

  const nonUfRows = (ufRows ?? []).filter(r => !ufStatsMap.has(r.ufCode) && (r.exportKg > 0 || r.importKg > 0));
  const nonUfVal = nonUfRows.reduce((s, r) => s + (flow === 'export' ? (metric === 'fobUsd' ? r.exportFob : r.exportTonnes) : flow === 'import' ? (metric === 'fobUsd' ? r.importFob : r.importTonnes) : (metric === 'fobUsd' ? r.balanceFob : r.balanceTonnes)), 0);

  const nonGeoRows = (countryRows ?? []).filter(r => {
    const iso3 = worldGeo.comexToGeo?.[r.countryName];
    return (!iso3 || iso3 === 'BRA') && (r.exportKg > 0 || r.importKg > 0);
  });
  const nonGeoVal = nonGeoRows.reduce((s, r) => s + (flow === 'export' ? (metric === 'fobUsd' ? r.exportFob : r.exportTonnes) : flow === 'import' ? (metric === 'fobUsd' ? r.importFob : r.importTonnes) : (metric === 'fobUsd' ? r.balanceFob : r.balanceTonnes)), 0);

  // Country polygons
  const countriesMarkup = worldGeo.rows.map(feature => {
    const stat = byGeo.get(feature.iso3);
    const activeVal = stat
      ? (flow === 'export' ? stat.exportVal : flow === 'import' ? stat.importVal : (stat.exportVal + stat.importVal))
      : 0;
    const active = Boolean(stat && activeVal > 0);
    const selected = selectedIso === feature.iso3;

    let fill = 'var(--world-land)';
    if (active) {
      if (flow === 'export') fill = rampColor(stat.exportVal, countryMax, 'export');
      else if (flow === 'import') fill = rampColor(stat.importVal, countryMax, 'import');
      else fill = stat.exportVal >= stat.importVal
        ? rampColor(stat.exportVal, countryMax, 'export')
        : rampColor(stat.importVal, countryMax, 'import');
    }

    const classes = [
      'world-country',
      active ? 'is-active map-shape' : '',
      selected ? 'selected-area' : '',
    ].filter(Boolean).join(' ');

    const tip = active
      ? `${stat.names.length > 1 ? feature.namePt : stat.primaryName} · ${flow === 'balance' ? 'Saldo ' + signedCompactTrade(stat.balanceVal, metric) : formatTrade(activeVal, metric)}`
      : feature.namePt;

    return `<path class="${classes}" d="${e(feature.path)}" fill="${fill}" fill-rule="evenodd" ${active ? `data-world-country="${e(stat.primaryName)}" data-geo-iso="${e(feature.iso3)}" role="button" tabindex="0" aria-pressed="${selected}" aria-label="${e(tip)}. Filtrar país"` : ''}><title>${e(tip)}</title></path>`;
  }).join('');

  // Embedded 27 Brazilian UFs
  const ufMarkup = (worldGeo.brazilStates ?? []).map(st => {
    const stat = ufStatsMap.get(st.uf);
    const active = stat && stat.mag > 0;
    const selected = selectedUf === st.uf;
    let fill = 'var(--map-zero)';
    if (active) {
      if (flow === 'export') fill = rampColor(stat.exportVal, maxUfMag, 'export');
      else if (flow === 'import') fill = rampColor(stat.importVal, maxUfMag, 'import');
      else fill = stat.exportVal >= stat.importVal
        ? rampColor(stat.exportVal, maxUfMag, 'export')
        : rampColor(stat.importVal, maxUfMag, 'import');
    }
    const tip = active
      ? `${st.name} (${st.uf}) · ${flow === 'balance' ? 'Saldo ' + signedCompactTrade(stat.balanceVal, metric) : formatTrade(stat.activeVal, metric)}`
      : `${st.name} (${st.uf})`;
    return `<path class="world-uf map-shape ${selected ? 'selected-area' : ''}" d="${e(st.path)}" fill="${fill}" fill-rule="evenodd" data-world-uf="${e(st.uf)}" role="button" tabindex="0" aria-pressed="${selected}" aria-label="${e(tip)}. Filtrar UF"><title>${e(tip)}</title></path>`;
  }).join('');

  const brazilOutlineMarkup = worldGeo.brazilOutline
    ? `<path class="world-brazil-outline" d="${e(worldGeo.brazilOutline)}" fill="none" fill-rule="evenodd" pointer-events="none"/>`
    : '';

  // Flow anchor: selected UF or Brazil centroid
  const selectedUfObj = selectedUf !== 'all' ? ufStatsMap.get(selectedUf) : null;
  const anchor = selectedUfObj ? {cx: selectedUfObj.cx, cy: selectedUfObj.cy} : worldGeo.brazil;

  const featureByIso = new Map(worldGeo.rows.map(f => [f.iso3, f]));
  const pointByIso = new Map((worldGeo.points ?? []).map(p => [p.id, p]));
  const locateGeo = iso => featureByIso.get(iso) ?? pointByIso.get(iso);

  // Build directional arcs
  const arcSpecs = [];
  if (flow === 'export' || flow === 'balance') {
    const list = [...byGeo.values()]
      .filter(s => s.exportVal > 0)
      .sort((a, b) => b.exportVal - a.exportVal);
    const limit = flow === 'export' ? 18 : 12;
    const picked = new Set(list.slice(0, limit).map(s => s.iso3));
    if (selectedIso && list.some(s => s.iso3 === selectedIso)) picked.add(selectedIso);
    for (const s of list) {
      if (!picked.has(s.iso3)) continue;
      const target = locateGeo(s.iso3);
      if (!target) continue;
      arcSpecs.push({stat: s, target, arcFlow: 'export', val: s.exportVal, from: anchor, to: target, bowSign: 1});
    }
  }
  if (flow === 'import' || flow === 'balance') {
    const list = [...byGeo.values()]
      .filter(s => s.importVal > 0)
      .sort((a, b) => b.importVal - a.importVal);
    const limit = flow === 'import' ? 18 : 12;
    const picked = new Set(list.slice(0, limit).map(s => s.iso3));
    if (selectedIso && list.some(s => s.iso3 === selectedIso)) picked.add(selectedIso);
    for (const s of list) {
      if (!picked.has(s.iso3)) continue;
      const target = locateGeo(s.iso3);
      if (!target) continue;
      arcSpecs.push({stat: s, target, arcFlow: 'import', val: s.importVal, from: target, to: anchor, bowSign: flow === 'balance' ? -1 : 1});
    }
  }

  arcSpecs.sort((a, b) => a.val - b.val);
  const arcMax = Math.max(1, ...arcSpecs.map(a => a.val));

  const halosMarkup = [];
  const arcsMarkup = [];
  const drawnPoints = new Map();

  for (const spec of arcSpecs) {
    const geom = directionalArc(spec.from, spec.to, spec.bowSign);
    if (!geom) continue;
    const ratio = Math.max(0, spec.val / arcMax);
    const strokeW = (1.1 + Math.sqrt(ratio) * 3.6).toFixed(1);
    const selected = selectedIso === spec.stat.iso3;
    const dimmed = selectedIso && !selected;
    const labelName = spec.stat.names.length > 1 ? spec.target.namePt : spec.stat.primaryName;
    const tip = `${labelName} (${spec.arcFlow === 'import' ? 'Importação' : 'Exportação'}): ${formatTrade(spec.val, metric)}`;

    halosMarkup.push(`<path class="world-arc-halo" d="${geom.d}" stroke-width="${(Number(strokeW) + 2).toFixed(1)}" stroke-opacity="${dimmed ? '0.18' : '0.65'}" data-geo-iso="${e(spec.stat.iso3)}" data-arc-flow="${spec.arcFlow}"/>`);
    arcsMarkup.push(`<path class="world-arc world-arc-${spec.arcFlow} ${selected ? 'is-selected' : ''}" d="${geom.d}" stroke-width="${strokeW}" stroke-opacity="${dimmed ? '0.2' : '0.88'}" marker-end="url(#world-arrow-${spec.arcFlow})" data-world-country="${e(spec.stat.primaryName)}" data-geo-iso="${e(spec.stat.iso3)}" data-arc-flow="${spec.arcFlow}" data-base-width="${strokeW}"><title>${e(tip)}</title></path>`);

    const ptKey = `${spec.stat.iso3}:${spec.arcFlow}`;
    if (!drawnPoints.has(ptKey)) {
      drawnPoints.set(ptKey, {
        iso3: spec.stat.iso3,
        primaryName: spec.stat.primaryName,
        displayName: labelName,
        cx: spec.target.cx,
        cy: spec.target.cy,
        arcFlow: spec.arcFlow,
        val: spec.val,
        isFallback: pointByIso.has(spec.stat.iso3),
      });
    }
  }

  // Also include active island fallback points even if outside top N arcs
  for (const [iso, pt] of pointByIso) {
    const stat = byGeo.get(iso);
    if (!stat) continue;
    const val = flow === 'export' ? stat.exportVal : flow === 'import' ? stat.importVal : stat.totalMag;
    if (val <= 0) continue;
    const arcFlow = flow === 'import' ? 'import' : flow === 'export' ? 'export' : (stat.exportVal >= stat.importVal ? 'export' : 'import');
    if (!drawnPoints.has(`${iso}:${arcFlow}`)) {
      drawnPoints.set(`${iso}:${arcFlow}`, {
        iso3: iso,
        primaryName: stat.primaryName,
        displayName: pt.namePt,
        cx: pt.cx,
        cy: pt.cy,
        arcFlow,
        val,
        isFallback: true,
      });
    }
  }

  const pointsMarkup = [...drawnPoints.values()].map(pt => {
    const ratio = Math.max(0, pt.val / arcMax);
    const r = ((pt.isFallback ? 2.8 : 2.1) + Math.sqrt(ratio) * 2.4).toFixed(1);
    const selected = selectedIso === pt.iso3;
    const tip = `${pt.displayName}: ${formatTrade(pt.val, metric)}`;
    return `<circle class="world-point world-point-${pt.arcFlow} mark ${selected ? 'selected-area' : ''}" cx="${pt.cx}" cy="${pt.cy}" r="${r}" data-world-country="${e(pt.primaryName)}" data-geo-iso="${e(pt.iso3)}" ${pt.isFallback ? `role="button" tabindex="0" aria-pressed="${selected}" aria-label="${e(tip)}. Filtrar país"` : ''}><title>${e(tip)}</title></circle>`;
  }).join('');

  // Top 5 non-overlapping partner labels
  const labelCandidates = [...byGeo.values()]
    .map(stat => ({
      stat,
      target: locateGeo(stat.iso3),
      mag: flow === 'export' ? stat.exportVal : flow === 'import' ? stat.importVal : stat.totalMag,
    }))
    .filter(item => item.target && item.mag > 0)
    .sort((a, b) => b.mag - a.mag);

  const placedLabels = [];
  const labelsMarkup = [];
  for (const item of labelCandidates) {
    if (placedLabels.length >= 5) break;
    const lx = item.target.cx;
    const ly = item.target.cy - 6;
    if (Math.abs(lx - anchor.cx) < 38 && Math.abs(ly - anchor.cy) < 22) continue;
    if (placedLabels.some(p => Math.abs(p.x - lx) < 46 && Math.abs(p.y - ly) < 13)) continue;
    placedLabels.push({x: lx, y: ly});
    const text = shortCountryName(item.stat.names.length > 1 ? item.target.namePt : item.stat.primaryName);
    labelsMarkup.push(`<text class="world-label" x="${lx}" y="${ly}" text-anchor="middle">${e(text)}</text>`);
  }

  const anchorPin = `<circle class="world-origin-pin" cx="${anchor.cx}" cy="${anchor.cy}" r="3.6"><title>${e(selectedUfObj ? selectedUfObj.name : 'Brasil')}</title></circle>`;

  const flowLabel = flow === 'export' ? 'Exportação' : flow === 'import' ? 'Importação' : 'Balança Comercial';
  const nonUfNote = nonUfRows.length ? ` · Sem UF declarada: ${e(flow === 'balance' ? signedCompactTrade(nonUfVal, metric) : formatTrade(nonUfVal, metric))}` : '';
  const nonGeoNote = nonGeoRows.length ? ` · Sem país mapeável: ${e(flow === 'balance' ? signedCompactTrade(nonGeoVal, metric) : formatTrade(nonGeoVal, metric))}` : '';
  const defaultReadout = `<strong>${e(flowLabel)} · ${e(scopeLabel || 'Mundo')}</strong><span>${selectedCountry !== 'all' ? `País: ${e(selectedCountry)}` : selectedUfObj ? `UF: ${e(selectedUfObj.name)} (${e(selectedUfObj.uf)})` : 'Passe o cursor sobre países, arcos ou UFs; clique para filtrar (Ctrl + scroll para zoom).'}${nonUfNote}${nonGeoNote}</span>`;

  const scaleRamps = [];
  if (flow !== 'import' && maxCountryExp > 0) {
    scaleRamps.push(`<div class="world-scale-item"><span class="world-scale-title">Exportação</span><div class="world-scale-ramp world-scale-export"></div><div class="world-scale-labels"><span>0</span><strong>${e(compactTrade(maxCountryExp, metric))}</strong></div></div>`);
  }
  if (flow !== 'export' && maxCountryImp > 0) {
    scaleRamps.push(`<div class="world-scale-item"><span class="world-scale-title">Importação</span><div class="world-scale-ramp world-scale-import"></div><div class="world-scale-labels"><span>0</span><strong>${e(compactTrade(maxCountryImp, metric))}</strong></div></div>`);
  }
  const scaleNote = flow === 'balance'
    ? 'Cor indica o fluxo predominante · países e UFs usam escalas independentes.'
    : 'Escala de países · UFs do Brasil usam escala independente.';
  const scaleMarkup = scaleRamps.length
    ? `<div class="world-map-scale"><div class="world-scale-ramps">${scaleRamps.join('')}</div><p class="world-scale-note">${e(scaleNote)}</p></div>`
    : '';

  const legendItems = [
    ...(flow !== 'import' ? ['<span><i class="map-key world-exp-key"></i>Exportação (Brasil → País)</span>'] : []),
    ...(flow !== 'export' ? ['<span><i class="map-key world-imp-key"></i>Importação (País → Brasil)</span>'] : []),
    '<span><i class="map-key world-uf-key"></i>Estados/UF do Brasil (clicáveis)</span>',
    '<span><i class="map-key world-zero"></i>Sem movimentação</span>',
  ].join('');

  return {
    byGeo,
    ufStatsMap,
    totalCountryExp,
    totalCountryImp,
    defaultReadout,
    markup: `
      <div class="world-map-toolbar" role="toolbar" aria-label="Navegação do mapa">
        <div class="segmented" role="group" aria-label="Regiões do mapa">
          <button type="button" data-world-preset="world" aria-pressed="true">Mundo</button>
          <button type="button" data-world-preset="brazil" aria-pressed="false">Brasil</button>
          <button type="button" data-world-preset="americas" aria-pressed="false">Américas</button>
          <button type="button" data-world-preset="europe" aria-pressed="false">Europa</button>
          <button type="button" data-world-preset="asia" aria-pressed="false">Ásia</button>
        </div>
        <div class="world-map-actions">
          <button type="button" class="world-arcs-toggle" data-world-arcs aria-pressed="${showArcs}" title="Mostrar ou ocultar setas de fluxo">Fluxos</button>
          <div class="world-zoom-controls" role="group" aria-label="Zoom do mapa">
            <button type="button" data-world-zoom="in" aria-label="Aproximar mapa" title="Aproximar (ou Ctrl + scroll)">+</button>
            <button type="button" data-world-zoom="out" aria-label="Afastar mapa" title="Afastar (ou Ctrl + scroll)">−</button>
            <button type="button" data-world-zoom="reset" aria-label="Resetar enquadramento" title="Resetar enquadramento">↺</button>
          </div>
        </div>
      </div>
      <div class="world-map-stage">
        <svg class="world-map" viewBox="${e(worldGeo.viewBox)}" preserveAspectRatio="xMidYMid meet" role="group" aria-label="Mapa mundial e UFs do Brasil · ${e(flowLabel)}">
          <defs>
            <marker id="world-arrow-export" viewBox="0 0 7 7" refX="6.2" refY="3.5" markerWidth="6.5" markerHeight="6.5" markerUnits="userSpaceOnUse" orient="auto">
              <path d="M 0 0.8 L 6.5 3.5 L 0 6.2 z" fill="var(--c-blue)"/>
            </marker>
            <marker id="world-arrow-import" viewBox="0 0 7 7" refX="6.2" refY="3.5" markerWidth="6.5" markerHeight="6.5" markerUnits="userSpaceOnUse" orient="auto">
              <path d="M 0 0.8 L 6.5 3.5 L 0 6.2 z" fill="var(--c-ochre)"/>
            </marker>
            <marker id="world-arrow-export-hover" viewBox="0 0 8 8" refX="7.0" refY="4.0" markerWidth="8" markerHeight="8" markerUnits="userSpaceOnUse" orient="auto">
              <path d="M 0 0.7 L 7.6 4.0 L 0 7.3 z" fill="var(--c-blue)" stroke="var(--card)" stroke-width="0.6" stroke-linejoin="round"/>
            </marker>
            <marker id="world-arrow-import-hover" viewBox="0 0 8 8" refX="7.0" refY="4.0" markerWidth="8" markerHeight="8" markerUnits="userSpaceOnUse" orient="auto">
              <path d="M 0 0.7 L 7.6 4.0 L 0 7.3 z" fill="var(--c-ochre)" stroke="var(--card)" stroke-width="0.6" stroke-linejoin="round"/>
            </marker>
          </defs>
          <rect class="world-ocean" x="0" y="0" width="800" height="400"/>
          ${worldGeo.graticule ? `<path class="world-graticule" d="${e(worldGeo.graticule)}"/>` : ''}
          ${worldGeo.equator ? `<path class="world-equator" d="${e(worldGeo.equator)}"/>` : ''}
          ${countriesMarkup}
          ${brazilOutlineMarkup}
          ${ufMarkup}
          <g class="world-flows-layer ${showArcs ? '' : 'arcs-hidden'}"><g class="world-arcs-group">${halosMarkup.join('')}${arcsMarkup.join('')}</g>${pointsMarkup}${anchorPin}${labelsMarkup.join('')}</g>
        </svg>
      </div>
      <div class="map-readout" id="world-map-readout" role="status">${defaultReadout}</div>
      ${scaleMarkup}
      <div class="map-status-legend">${legendItems}</div>`,
  };
}

export function bindWorldMap(root, {
  worldGeo,
  byGeo,
  ufStatsMap,
  totalCountryExp,
  totalCountryImp,
  defaultReadout,
  flow,
  metric,
  initialView = null,
  showArcs = true,
  onViewChange,
  onToggleArcs,
  onSelectCountry,
  onSelectUf,
}) {
  const svg = root.querySelector('.world-map');
  const readout = root.querySelector('#world-map-readout');
  const tip = document.getElementById('chart-tooltip');
  if (!svg || !readout) return;

  const presets = worldGeo.presets ?? {world: [0, 0, 800, 400]};
  const startBox = Array.isArray(initialView?.box) && initialView.box.length === 4
    ? [...initialView.box]
    : [...(presets.world ?? [0, 0, 800, 400])];
  const startPreset = initialView?.box ? (initialView.preset ?? null) : 'world';
  let box = startBox;

  const applyViewBox = (next, activePreset = null, notify = true) => {
    const w = Math.max(115, Math.min(800, next[2]));
    const h = Math.max(57.5, Math.min(400, next[3]));
    const x = Math.max(0, Math.min(800 - w, next[0]));
    const y = Math.max(0, Math.min(400 - h, next[1]));
    box = [x, y, w, h];
    svg.setAttribute('viewBox', box.map(n => n.toFixed(1)).join(' '));
    svg.style.setProperty('--map-inv-zoom', String(Math.max(0.2, w / 800)));
    svg.classList.toggle('is-zoomed', w < 790);

    root.querySelectorAll('[data-world-preset]').forEach(btn => {
      btn.setAttribute('aria-pressed', String(btn.dataset.worldPreset === activePreset));
    });
    if (notify) onViewChange?.({box: [...box], preset: activePreset});
  };
  applyViewBox(box, startPreset, false);

  const arcsBtn = root.querySelector('[data-world-arcs]');
  let arcsVisible = Boolean(showArcs);
  if (arcsBtn) {
    arcsBtn.onclick = () => {
      arcsVisible = !arcsVisible;
      arcsBtn.setAttribute('aria-pressed', String(arcsVisible));
      svg.querySelector('.world-flows-layer')?.classList.toggle('arcs-hidden', !arcsVisible);
      onToggleArcs?.(arcsVisible);
    };
  }

  root.querySelectorAll('[data-world-preset]').forEach(btn => {
    btn.onclick = () => {
      const key = btn.dataset.worldPreset;
      if (presets[key]) applyViewBox(presets[key], key);
    };
  });

  root.querySelectorAll('[data-world-zoom]').forEach(btn => {
    btn.onclick = () => {
      const action = btn.dataset.worldZoom;
      if (action === 'reset') {
        applyViewBox(presets.world, 'world');
        return;
      }
      const factor = action === 'in' ? 1 / 1.45 : 1.45;
      const nw = Math.max(120, Math.min(800, box[2] * factor));
      const nh = Math.max(60, Math.min(400, box[3] * factor));
      const cx = box[0] + box[2] / 2;
      const cy = box[1] + box[3] / 2;
      applyViewBox([cx - nw / 2, cy - nh / 2, nw, nh], nw >= 798 ? 'world' : null);
    };
  });

  // Ctrl + wheel zoom only (preserves normal page scroll on Liferay/desktop)
  svg.addEventListener('wheel', event => {
    if (!event.ctrlKey) return;
    event.preventDefault();
    const factor = event.deltaY < 0 ? 1 / 1.25 : 1.25;
    const nw = Math.max(120, Math.min(800, box[2] * factor));
    const nh = Math.max(60, Math.min(400, box[3] * factor));
    const rect = svg.getBoundingClientRect();
    const px = box[0] + ((event.clientX - rect.x) / rect.width) * box[2];
    const py = box[1] + ((event.clientY - rect.y) / rect.height) * box[3];
    const rx = (event.clientX - rect.x) / rect.width;
    const ry = (event.clientY - rect.y) / rect.height;
    applyViewBox([px - rx * nw, py - ry * nh, nw, nh], nw >= 798 ? 'world' : null);
  }, {passive: false});

  // Pointer drag pan when zoomed
  let pan = null;
  let suppressClick = false;
  svg.addEventListener('pointerdown', event => {
    if (event.button !== 0 || box[2] >= 795) return;
    pan = {startX: event.clientX, startY: event.clientY, startBox: [...box], moved: false};
  });
  svg.addEventListener('pointermove', event => {
    if (!pan) return;
    const dxPx = event.clientX - pan.startX;
    const dyPx = event.clientY - pan.startY;
    if (!pan.moved && Math.hypot(dxPx, dyPx) < 5) return;
    if (!pan.moved) {
      pan.moved = true;
      svg.setPointerCapture?.(event.pointerId);
    }
    const rect = svg.getBoundingClientRect();
    const dxSvg = (dxPx / rect.width) * pan.startBox[2];
    const dySvg = (dyPx / rect.height) * pan.startBox[3];
    applyViewBox([pan.startBox[0] - dxSvg, pan.startBox[1] - dySvg, pan.startBox[2], pan.startBox[3]], null);
  });
  const endPan = () => {
    if (pan?.moved) {
      suppressClick = true;
      setTimeout(() => {suppressClick = false;}, 0);
    }
    pan = null;
  };
  svg.addEventListener('pointerup', endPan);
  svg.addEventListener('pointercancel', endPan);

  const showFloatingTooltip = (title, rowsList, event) => {
    if (!tip) return;
    tip.innerHTML = `<strong>${e(title)}</strong>${rowsList.map(r => `<div class="time-tooltip-row"><i style="background:${r.color}"></i><span>${e(r.label)}</span><strong>${e(r.value)}</strong></div>`).join('')}`;
    tip.classList.add('time-tooltip');
    tip.hidden = false;
    const clientX = event?.clientX ?? (svg.getBoundingClientRect().x + 120);
    const clientY = event?.clientY ?? (svg.getBoundingClientRect().y + 60);
    const tBox = tip.getBoundingClientRect();
    tip.style.left = Math.max(8, Math.min(innerWidth - tBox.width - 8, clientX + 14)) + 'px';
    tip.style.top = Math.max(8, Math.min(innerHeight - tBox.height - 8, clientY + 14)) + 'px';
  };

  const hideFloatingTooltip = () => {
    if (!tip) return;
    tip.hidden = true;
    tip.classList.remove('time-tooltip');
  };

  const buildRows = (stat, isCountry) => {
    const list = [];
    if (flow !== 'import') {
      const share = isCountry && totalCountryExp > 0 ? ` (${percent(stat.exportVal / totalCountryExp)})` : '';
      list.push({color: 'var(--c-blue)', label: 'Exportação', value: formatTrade(stat.exportVal, metric) + share});
    }
    if (flow !== 'export') {
      const share = isCountry && totalCountryImp > 0 ? ` (${percent(stat.importVal / totalCountryImp)})` : '';
      list.push({color: 'var(--c-ochre)', label: 'Importação', value: formatTrade(stat.importVal, metric) + share});
    }
    if (flow === 'balance') {
      list.push({
        color: stat.balanceVal >= 0 ? 'var(--c-green)' : 'var(--c-deficit)',
        label: stat.balanceVal >= 0 ? 'Superávit' : 'Déficit',
        value: signedCompactTrade(stat.balanceVal, metric),
      });
    } else {
      const kg = flow === 'export' ? stat.exportKg : stat.importKg;
      const fob = flow === 'export' ? stat.exportFob : stat.importFob;
      if (kg > 0) list.push({color: 'var(--muted)', label: 'Preço médio', value: usdPerKg(fob / kg)});
    }
    return list;
  };

  const flowsLayer = svg.querySelector('.world-flows-layer');
  const allArcs = [...svg.querySelectorAll('.world-arc')];
  const allHalos = [...svg.querySelectorAll('.world-arc-halo')];
  const allPoints = [...svg.querySelectorAll('.world-point')];
  const allCountries = [...svg.querySelectorAll('.world-country.is-active')];

  const setHoveredGeo = (iso, hoveredArc = null) => {
    if (!iso) {
      flowsLayer?.classList.remove('has-arc-hover');
      for (const arc of allArcs) {
        arc.classList.remove('is-hovered');
        if (arc.dataset.baseWidth) arc.setAttribute('stroke-width', arc.dataset.baseWidth);
        if (arc.dataset.arcFlow) arc.setAttribute('marker-end', `url(#world-arrow-${arc.dataset.arcFlow})`);
      }
      for (const halo of allHalos) halo.classList.remove('is-hovered');
      for (const pt of allPoints) pt.classList.remove('is-hovered');
      for (const c of allCountries) c.classList.remove('is-hovered');
      return;
    }

    const hasMatchingArc = hoveredArc ? true : allArcs.some(arc => arc.dataset.geoIso === iso);
    flowsLayer?.classList.toggle('has-arc-hover', hasMatchingArc);

    for (const arc of allArcs) {
      const active = hoveredArc ? arc === hoveredArc : arc.dataset.geoIso === iso;
      arc.classList.toggle('is-hovered', active);
      if (active) {
        arc.setAttribute('stroke-width', (Number(arc.dataset.baseWidth) + 1.1).toFixed(1));
        arc.setAttribute('marker-end', `url(#world-arrow-${arc.dataset.arcFlow}-hover)`);
      } else {
        if (arc.dataset.baseWidth) arc.setAttribute('stroke-width', arc.dataset.baseWidth);
        if (arc.dataset.arcFlow) arc.setAttribute('marker-end', `url(#world-arrow-${arc.dataset.arcFlow})`);
      }
    }
    for (const halo of allHalos) {
      const active = hoveredArc
        ? (halo.dataset.geoIso === hoveredArc.dataset.geoIso && halo.dataset.arcFlow === hoveredArc.dataset.arcFlow)
        : halo.dataset.geoIso === iso;
      halo.classList.toggle('is-hovered', active);
    }
    for (const pt of allPoints) pt.classList.toggle('is-hovered', pt.dataset.geoIso === iso);
    for (const c of allCountries) c.classList.toggle('is-hovered', c.dataset.geoIso === iso);
  };

  root.querySelectorAll('[data-world-country]').forEach(node => {
    const countryName = node.dataset.worldCountry;
    const geoIso = node.dataset.geoIso;
    const stat = byGeo.get(geoIso);
    if (!stat) return;
    const label = stat.names.length > 1 ? `${countryName} (+${stat.names.length - 1})` : countryName;
    const activeVal = flow === 'export' ? stat.exportVal : flow === 'import' ? stat.importVal : stat.balanceVal;

    const show = event => {
      setHoveredGeo(geoIso, node.classList.contains('world-arc') ? node : null);
      readout.innerHTML = `<strong>${e(label)}</strong><span>${flow === 'balance' ? `Exp: ${e(compactTrade(stat.exportVal, metric))} · Imp: ${e(compactTrade(stat.importVal, metric))} · Saldo: ${e(signedCompactTrade(stat.balanceVal, metric))}` : e(formatTrade(activeVal, metric))}</span>`;
      showFloatingTooltip(label, buildRows(stat, true), event);
    };
    const reset = () => {
      setHoveredGeo(null);
      readout.innerHTML = defaultReadout;
      hideFloatingTooltip();
    };

    node.addEventListener('pointerenter', show);
    node.addEventListener('pointermove', event => {if (!pan?.moved) show(event);});
    node.addEventListener('focus', () => show());
    node.addEventListener('pointerleave', reset);
    node.addEventListener('blur', reset);
    node.addEventListener('click', () => {
      if (suppressClick) return;
      setHoveredGeo(null);
      hideFloatingTooltip();
      onSelectCountry?.(countryName);
    });
    if (node.hasAttribute('tabindex')) {
      node.addEventListener('keydown', event => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          hideFloatingTooltip();
          onSelectCountry?.(countryName);
        }
      });
    }
  });

  root.querySelectorAll('[data-world-uf]').forEach(node => {
    const uf = node.dataset.worldUf;
    const stat = ufStatsMap.get(uf);
    if (!stat) return;
    const label = `${stat.name} (${uf})`;

    const show = event => {
      readout.innerHTML = `<strong>${e(label)}</strong><span>${stat.mag > 0 ? (flow === 'balance' ? `Exp: ${e(compactTrade(stat.exportVal, metric))} · Imp: ${e(compactTrade(stat.importVal, metric))} · Saldo: ${e(signedCompactTrade(stat.balanceVal, metric))}` : e(formatTrade(stat.activeVal, metric))) : 'Sem movimentação no recorte'}</span>`;
      showFloatingTooltip(label, stat.mag > 0 ? buildRows(stat, false) : [{color: 'var(--border)', label: 'Movimentação', value: 'Sem registros'}], event);
    };
    const reset = () => {
      readout.innerHTML = defaultReadout;
      hideFloatingTooltip();
    };

    node.addEventListener('pointerenter', show);
    node.addEventListener('pointermove', event => {if (!pan?.moved) show(event);});
    node.addEventListener('focus', () => show());
    node.addEventListener('pointerleave', reset);
    node.addEventListener('blur', reset);
    node.addEventListener('click', () => {
      if (suppressClick) return;
      hideFloatingTooltip();
      onSelectUf?.(uf);
    });
    node.addEventListener('keydown', event => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        hideFloatingTooltip();
        onSelectUf?.(uf);
      }
    });
  });
}
