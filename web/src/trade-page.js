import {percent, signedPercent} from './model.js';
import {escapeHtml as e} from './utils.js';
import {yearRangeMarkup} from './year-range.js';
import {drawBalanceBars, drawSignedLine, drawTradeBars} from './trade-charts.js';
import {bindWorldMap, renderWorldMapMarkup} from './world-map.js';
import {MONTH_FULL, MONTH_SHORT, tradeFlows} from './trade-state.js';
import {
  availableProductsForScope,
  availableSpeciesForGroup,
  compactTrade,
  decodeTradeRows,
  filterTradeRows,
  tradeHubSummary,
  tradeKpis,
  tradeMonthlySeries,
  tradeRanking,
  tradeSeries,
  usd,
  usdPerKg,
} from './trade-model.js';

function renderOption(choice, value) {
  const item = typeof choice === 'object' ? choice : {value: choice, label: choice};
  return `<option value="${e(item.value)}" ${String(item.value) === String(value) ? 'selected' : ''}>${e(item.label)}</option>`;
}

function selectField(id, label, choices, value, {attr = 'data-trade-filter', activeSet = null} = {}) {
  let optionsHtml = '';
  if (activeSet instanceof Set && choices.length > 1) {
    const allItem = choices[0];
    const rest = choices.slice(1);
    const activeChoices = [];
    const emptyChoices = [];
    for (const choice of rest) {
      const val = typeof choice === 'object' ? choice.value : choice;
      if (activeSet.has(val)) activeChoices.push(choice);
      else emptyChoices.push(choice);
    }
    if (activeChoices.length && emptyChoices.length) {
      optionsHtml = renderOption(allItem, value) +
        `<optgroup label="Com movimentação no recorte">${activeChoices.map(c => renderOption(c, value)).join('')}</optgroup>` +
        `<optgroup label="Sem registros no recorte">${emptyChoices.map(c => renderOption(c, value)).join('')}</optgroup>`;
    } else {
      optionsHtml = choices.map(c => renderOption(c, value)).join('');
    }
  } else {
    optionsHtml = choices.map(c => renderOption(c, value)).join('');
  }
  return `<label class="filter-field" for="${id}"><span>${e(label)}</span><select id="${id}" ${attr}="${id.replace(/^trade-/, '')}">${optionsHtml}</select></label>`;
}

export function renderTradeFilterBar(f, tradeData, {compactMode = false, showAdvanced = true} = {}) {
  const {years, groups, ufs, countries} = tradeData.dictionaries;
  const rows = decodeTradeRows(tradeData);

  const activeSpecies = new Set(filterTradeRows(rows, f, {species: true}).map(r => r.species));
  const activeProducts = new Set(filterTradeRows(rows, f, {product: true}).map(r => r.product));
  const activeUfs = new Set(filterTradeRows(rows, f, {uf: true}).map(r => r.ufCode));
  const activeCountries = new Set(filterTradeRows(rows, f, {country: true}).map(r => r.countryName));

  const yearChoices = [...years].sort((a, b) => b - a);
  const monthChoices = [
    {value: 'all', label: 'Acumulado'},
    ...MONTH_SHORT.map((label, i) => ({value: i + 1, label})),
  ];
  const groupChoices = [...groups, {value: 'all', label: 'Todos'}];
  const speciesChoices = [{value: 'all', label: 'Todas'}, ...availableSpeciesForGroup(tradeData, f.group)];
  const productChoices = [{value: 'all', label: 'Todos'}, ...availableProductsForScope(tradeData, f.group, f.species)];
  const ufChoices = [{value: 'all', label: 'Todas'}, ...ufs.map(u => ({value: u.code, label: u.code.length === 2 && !['ND', 'EX', 'MN', 'CB', 'ZN', 'RE', 'ED'].includes(u.code) ? `${u.name} (${u.code})` : u.name}))];
  const countryChoices = [{value: 'all', label: 'Todos'}, ...countries.map(c => c.name)];
  const flowChoices = Object.entries(tradeFlows).map(([value, label]) => ({value, label}));

  const measureControl = `<div class="measure-switch" role="group" aria-label="Unidade">${[['tonnes', 'Toneladas (t)'], ['fobUsd', 'Valor FOB (US$)']].map(([id, label]) => `<button type="button" id="trade-measure-${id}" data-trade-measure="${id}" aria-pressed="${f.metric === id}">${label}</button>`).join('')}</div>`;

  const advancedCount = [f.species !== 'all', f.product !== 'all', f.uf !== 'all', f.country !== 'all'].filter(Boolean).length;
  const advancedToggle = `<button type="button" class="advanced-filter-toggle" data-action="trade-toggle-advanced" aria-expanded="${showAdvanced}" aria-controls="trade-advanced-filters">${showAdvanced ? 'Menos filtros' : 'Mais filtros'}${advancedCount ? ` <span class="filter-count-badge">${advancedCount}</span>` : ''}</button>`;

  const primaryRow = `<div class="trade-filter-row trade-filter-primary">${selectField('trade-year', 'Ano', yearChoices, f.year)}${selectField('trade-month', 'Mês', monthChoices, f.month)}${selectField('trade-group', 'Grupo', groupChoices, f.group)}${selectField('trade-flow', 'Fluxo', flowChoices, f.flow)}${measureControl}${advancedToggle}<button type="button" class="reset-button" data-action="trade-reset">Limpar</button></div>`;
  const advancedRow = `<div id="trade-advanced-filters" class="trade-filter-row trade-filter-secondary" ${showAdvanced ? '' : 'hidden'}>${selectField('trade-species', 'Espécie', speciesChoices, f.species, {activeSet: activeSpecies})}${selectField('trade-product', 'Produto', productChoices, f.product, {activeSet: activeProducts})}${selectField('trade-uf', 'UF', ufChoices, f.uf, {activeSet: activeUfs})}${selectField('trade-country', 'País', countryChoices, f.country, {activeSet: activeCountries})}</div>`;

  return `<section class="filter-bar trade-filter-bar" aria-label="Filtros de comércio exterior">${primaryRow}${advancedRow}</section>`;
}

export function renderTradeContext(f, tradeData) {
  const meta = tradeData.metadata ?? {};
  const ufEntry = f.uf === 'all' ? null : tradeData.dictionaries.ufs.find(u => u.code === f.uf);
  const periodText = f.month === 'all'
    ? (f.year === meta.latestYear && meta.latestMonth < 12 ? `Jan–${MONTH_SHORT[meta.latestMonth - 1]}/${f.year}` : `Ano ${f.year}`)
    : `${MONTH_SHORT[f.month - 1]}/${f.year}`;
  const scopeParts = [
    ufEntry ? ufEntry.name : 'Brasil',
    f.country === 'all' ? 'Todos os países' : f.country,
    f.group === 'all' ? 'Todos os grupos' : f.group,
    f.species === 'all' ? 'Todas as espécies' : f.species,
    ...(f.product !== 'all' ? [f.product] : []),
    periodText,
  ];

  const chips = [];
  const defaultGroup = tradeData.dictionaries.groups.includes('Piscicultura') ? 'Piscicultura' : 'all';
  if (f.month !== 'all') chips.push({key: 'month', label: `Mês: ${MONTH_SHORT[f.month - 1]}`, title: 'Alternar para acumulado anual'});
  if (f.group !== defaultGroup) chips.push({key: 'group', label: `Grupo: ${f.group === 'all' ? 'Todos' : f.group}`});
  if (f.flow !== 'balance') chips.push({key: 'flow', label: tradeFlows[f.flow]});
  if (f.species !== 'all') chips.push({key: 'species', label: f.species});
  if (f.product !== 'all') chips.push({key: 'product', label: f.product});
  if (f.uf !== 'all') chips.push({key: 'uf', label: ufEntry ? `${ufEntry.name} (${f.uf})` : f.uf});
  if (f.country !== 'all') chips.push({key: 'country', label: f.country});

  const chipsHtml = chips.length
    ? `<div class="filter-chips" aria-label="Filtros ativos">${chips.map(c => `<button type="button" class="filter-chip" data-trade-clear="${e(c.key)}" title="${e(c.title ?? `Remover filtro ${c.label}`)}">${e(c.label)} <span aria-hidden="true">×</span></button>`).join('')}</div>`
    : '';
  const partialBadge = f.year === meta.latestYear && meta.latestMonth < 12
    ? `<span class="preliminary">Dados de ${meta.latestYear} até ${e(meta.latestMonthName)}</span>`
    : '';

  return `<div class="view-context" aria-live="polite"><div class="context-main"><p>${e(scopeParts.join(' · '))}</p>${chipsHtml}</div>${partialBadge}</div>`;
}

export function renderTradePage(f, {
  tradeData,
  worldGeo,
  compactMode = false,
  col1Mode = 'balance',
  col2Mode = 'species',
  col2FlowPref = 'auto',
  worldMapState = null,
  disclosureAttributes,
  disclosureOpen = () => false,
  card,
  tableCard,
  charts,
  onWorldMapViewChange,
  onWorldMapToggleArcs,
  onSelectCountry,
  onSelectSpecies,
  onSelectProduct,
  onSelectUf,
  onSelectFlow,
  onSelectLine,
  onRange,
}) {
  const rows = decodeTradeRows(tradeData);
  const meta = tradeData.metadata ?? {};
  const metric = f.metric;
  const kpis = tradeKpis(rows, f, meta);
  const cur = kpis.current;

  const expChange = signedPercent(metric === 'fobUsd' ? kpis.changes.exportFob : kpis.changes.exportTonnes);
  const impChange = signedPercent(metric === 'fobUsd' ? kpis.changes.importFob : kpis.changes.importTonnes);
  const expVal = metric === 'fobUsd' ? cur.export.fobUsd : cur.export.tonnes;
  const impVal = metric === 'fobUsd' ? cur.import.fobUsd : cur.import.tonnes;
  const balVal = metric === 'fobUsd' ? cur.balance.fobUsd : cur.balance.tonnes;
  const isSurplus = balVal >= 0;
  const cov = metric === 'fobUsd' ? cur.balance.coverageFob : cur.balance.coverageTonnes;

  const kpiColumns = [
    {key: 'flow', label: 'Indicador'},
    {key: 'tonnes', label: 'Quantidade (t)'},
    {key: 'fobUsd', label: 'Valor FOB (US$)'},
    {key: 'usdPerKg', label: 'Preço médio (US$/kg)'},
  ];
  const kpiRows = [
    {flow: 'Exportação', tonnes: cur.export.tonnes, fobUsd: cur.export.fobUsd, usdPerKg: cur.export.usdPerKg},
    {flow: 'Importação', tonnes: cur.import.tonnes, fobUsd: cur.import.fobUsd, usdPerKg: cur.import.usdPerKg},
    {flow: isSurplus ? 'Saldo (Superávit)' : 'Saldo (Déficit)', tonnes: cur.balance.tonnes, fobUsd: cur.balance.fobUsd, usdPerKg: null},
  ];

  const kpiHtml = `<div class="metric-grid">
    ${card('trade-kpi-export', 'Exportação', `<p class="metric-value">${e(compactTrade(expVal, metric))}</p><p class="metric-change">${e(expChange)} <span>em relação a ${e(kpis.comparableLabel)} · ${e(usdPerKg(cur.export.usdPerKg))}</span></p>`, {rows: [kpiRows[0]], columns: kpiColumns, queryIds: ['trade'], className: 'metric-card'})}
    ${card('trade-kpi-import', 'Importação', `<p class="metric-value">${e(compactTrade(impVal, metric))}</p><p class="metric-change">${e(impChange)} <span>em relação a ${e(kpis.comparableLabel)} · ${e(usdPerKg(cur.import.usdPerKg))}</span></p>`, {rows: [kpiRows[1]], columns: kpiColumns, queryIds: ['trade'], className: 'metric-card'})}
    ${card('trade-kpi-balance', 'Saldo da balança comercial', `<p class="metric-value ${isSurplus ? 'trade-status-surplus' : 'trade-status-deficit'}">${e(compactTrade(balVal, metric).replace(/^([^−])/, '+$1'))}</p><p class="metric-change"><span class="${isSurplus ? 'trade-status-surplus' : 'trade-status-deficit'}">${isSurplus ? 'Superávit' : 'Déficit'}</span> <span>${cov != null ? `· cobertura Exp/Imp ${e(percent(cov))}` : '· Exportação − Importação'}</span></p>`, {rows: [kpiRows[2]], columns: kpiColumns, queryIds: ['trade'], className: 'metric-card'})}
  </div>`;

  // Unified Map (top hero, full width)
  const worldCountryRows = tradeRanking(filterTradeRows(rows, f, {flow: true, country: true}), 'country', 'balance', metric);
  const worldUfRows = tradeRanking(filterTradeRows(rows, f, {flow: true, uf: true}), 'uf', 'balance', metric);
  const showArcs = worldMapState?.showArcs ?? true;
  const mapRender = renderWorldMapMarkup({
    worldGeo,
    countryRows: worldCountryRows,
    ufRows: worldUfRows,
    flow: f.flow,
    metric,
    selectedCountry: f.country,
    selectedUf: f.uf,
    scopeLabel: f.group === 'all' ? 'Todos os grupos' : f.group,
    showArcs,
  });

  charts.push(() => {
    const host = document.getElementById('trade-world-map');
    if (host) {
      bindWorldMap(host, {
        worldGeo,
        byGeo: mapRender.byGeo,
        ufStatsMap: mapRender.ufStatsMap,
        totalCountryExp: mapRender.totalCountryExp,
        totalCountryImp: mapRender.totalCountryImp,
        defaultReadout: mapRender.defaultReadout,
        flow: f.flow,
        metric,
        initialView: worldMapState,
        showArcs,
        onViewChange: onWorldMapViewChange,
        onToggleArcs: onWorldMapToggleArcs,
        onSelectCountry,
        onSelectUf,
      });
    }
  });

  const mapCard = card(
    'trade-world-map',
    `Mapa de comércio exterior · ${tradeFlows[f.flow]}`,
    `<div id="trade-world-map">${mapRender.markup}</div>`,
    {
      rows: worldCountryRows.map(r => ({
        countryName: r.countryName,
        exportTonnes: r.exportTonnes,
        importTonnes: r.importTonnes,
        balanceTonnes: r.balanceTonnes,
        exportFob: r.exportFob,
        importFob: r.importFob,
        balanceFob: r.balanceFob,
      })),
      queryIds: ['trade', 'worldGeography'],
      columns: [
        {key: 'countryName', label: 'País'},
        {key: 'exportTonnes', label: 'Exportação (t)'},
        {key: 'importTonnes', label: 'Importação (t)'},
        {key: 'balanceTonnes', label: 'Saldo (t)'},
        {key: 'exportFob', label: 'Exportação (US$)'},
        {key: 'importFob', label: 'Importação (US$)'},
        {key: 'balanceFob', label: 'Saldo (US$)'},
      ],
    },
  );

  // Lower Column 1: Balança | Países | UFs
  const col1Switch = `<div class="segmented" role="group" aria-label="Dimensão do quadro">${[['balance', 'Balança'], ['countries', 'Países'], ['ufs', 'UFs']].map(([id, label]) => `<button type="button" data-trade-col1="${id}" aria-pressed="${col1Mode === id}">${label}</button>`).join('')}</div>`;
  let col1;
  if (col1Mode === 'countries') {
    const countrySlice = filterTradeRows(rows, f, {country: true});
    const countryRanking = tradeRanking(countrySlice, 'country', f.flow, metric);
    charts.push(() => {
      const host = document.getElementById('trade-col1-bars');
      if (host) {
        drawTradeBars(host, {
          rows: countryRanking,
          metric,
          flow: f.flow,
          title: `Países · ${tradeFlows[f.flow]}`,
          selectedKey: f.country,
          onSelect: row => onSelectCountry?.(row.countryName),
        });
      }
    });
    col1 = card('trade-col1-bars', 'Países parceiros', '<div id="trade-col1-bars" class="chart-host bar-host"></div>', {
      rows: countryRanking,
      headerControls: col1Switch,
      queryIds: ['trade'],
      columns: [
        {key: 'countryName', label: 'País'},
        {key: 'tonnes', label: 'Quantidade (t)'},
        {key: 'fobUsd', label: 'Valor FOB (US$)'},
      ],
    });
  } else if (col1Mode === 'ufs') {
    const ufSlice = filterTradeRows(rows, f, {uf: true});
    const ufRanking = tradeRanking(ufSlice, 'uf', f.flow, metric);
    charts.push(() => {
      const host = document.getElementById('trade-col1-bars');
      if (host) {
        drawTradeBars(host, {
          rows: ufRanking,
          metric,
          flow: f.flow,
          title: `Estados/UF · ${tradeFlows[f.flow]}`,
          selectedKey: f.uf,
          onSelect: row => onSelectUf?.(row.ufCode),
        });
      }
    });
    col1 = card('trade-col1-bars', 'Estados/UF', '<div id="trade-col1-bars" class="chart-host bar-host"></div>', {
      rows: ufRanking,
      headerControls: col1Switch,
      queryIds: ['trade'],
      columns: [
        {key: 'label', label: 'Estado/UF'},
        {key: 'ufCode', label: 'UF'},
        {key: 'tonnes', label: 'Quantidade (t)'},
        {key: 'fobUsd', label: 'Valor FOB (US$)'},
      ],
    });
  } else {
    charts.push(() => {
      const host = document.getElementById('trade-col1-bars');
      if (host) {
        drawBalanceBars(host, {
          exportValue: expVal,
          importValue: impVal,
          balanceValue: balVal,
          metric,
          title: 'Balança comercial',
          onSelect: barKey => {
            if (barKey === 'export' || barKey === 'import' || barKey === 'balance') onSelectFlow?.(barKey);
          },
        });
      }
    });
    col1 = card('trade-col1-bars', 'Balança comercial', '<div id="trade-col1-bars" class="chart-host"></div><p class="temporal-note">Clique em uma barra para detalhar países.</p>', {
      rows: kpiRows,
      columns: kpiColumns,
      headerControls: col1Switch,
      queryIds: ['trade'],
    });
  }

  // Lower Column 2: Espécies | Produtos (+ alternador local Imp. | Exp. quando Fluxo = Balança)
  const col2Switch = `<div class="segmented" role="group" aria-label="Detalhamento">${[['species', 'Espécies'], ['products', 'Produtos']].map(([id, label]) => `<button type="button" data-trade-col2="${id}" aria-pressed="${col2Mode === id}">${label}</button>`).join('')}</div>`;
  const hasImp = cur.import.kg > 0 || cur.import.fobUsd > 0;
  const col2Flow = f.flow !== 'balance'
    ? f.flow
    : (col2FlowPref === 'export' || col2FlowPref === 'import' ? col2FlowPref : (hasImp ? 'import' : 'export'));
  const col2FlowSwitch = f.flow === 'balance'
    ? `<div class="segmented" role="group" aria-label="Fluxo do detalhamento">${[['import', 'Imp.'], ['export', 'Exp.']].map(([id, label]) => `<button type="button" data-trade-col2-flow="${id}" aria-pressed="${col2Flow === id}">${label}</button>`).join('')}</div>`
    : '';
  const col2Dim = col2Mode === 'products' ? 'product' : 'species';
  const col2Slice = filterTradeRows(rows, f, {flow: true, ...(col2Mode === 'products' ? {product: true} : {species: true})})
    .filter(r => r.flow === col2Flow);
  const col2Ranking = tradeRanking(col2Slice, col2Dim, col2Flow, metric);
  const col2Title = `${col2Mode === 'products' ? 'Produtos' : 'Espécies'} · ${col2Flow === 'import' ? 'Importação' : 'Exportação'}`;

  charts.push(() => {
    const host = document.getElementById('trade-col2-bars');
    if (host) {
      drawTradeBars(host, {
        rows: col2Ranking,
        metric,
        flow: col2Flow,
        title: col2Title,
        selectedKey: col2Mode === 'products' ? f.product : f.species,
        onSelect: row => (col2Mode === 'products' ? onSelectProduct?.(row.label) : onSelectSpecies?.(row.label)),
      });
    }
  });
  const col2 = card('trade-col2-bars', col2Title, '<div id="trade-col2-bars" class="chart-host bar-host"></div>', {
    rows: col2Ranking,
    headerControls: `${col2Switch}${col2FlowSwitch}`,
    queryIds: ['trade'],
    columns: [
      {key: 'label', label: col2Mode === 'products' ? 'Produto' : 'Espécie'},
      {key: 'tonnes', label: 'Quantidade (t)'},
      {key: 'fobUsd', label: 'Valor FOB (US$)'},
      {key: 'usdPerKg', label: 'US$/kg'},
    ],
  });

  // Lower Column 3: Série Temporal (Anual | Mensal)
  const isMonthly = f.granularity === 'monthly';
  const seriesResult = isMonthly
    ? tradeMonthlySeries(rows, f, f.seriesMode, metric, meta)
    : tradeSeries(rows, f, f.seriesMode, metric, meta);

  const unitLabel = metric === 'fobUsd' ? 'US$ FOB' : 't';
  const flowWord = seriesResult.flow === 'import' ? 'Importação' : 'Exportação';
  const annualMonthSuffix = !isMonthly && f.month !== 'all' ? ` · ${MONTH_FULL[f.month - 1]}` : '';
  const seriesTitles = isMonthly
    ? {
        balance: `Sazonalidade mensal · ${f.year} (${unitLabel})`,
        species: `Sazonalidade · Principais espécies · ${flowWord} (${unitLabel})`,
        countries: `Sazonalidade · Principais países · ${flowWord} (${unitLabel})`,
        products: `Sazonalidade · Principais produtos · ${flowWord} (${unitLabel})`,
      }
    : {
        balance: `Evolução da balança${annualMonthSuffix} (${unitLabel})`,
        species: `Principais espécies · ${flowWord}${annualMonthSuffix} (${unitLabel})`,
        countries: `Principais países · ${flowWord}${annualMonthSuffix} (${unitLabel})`,
        products: `Principais produtos · ${flowWord}${annualMonthSuffix} (${unitLabel})`,
      };

  const granularitySwitch = `<div class="segmented" role="group" aria-label="Periodicidade">${[['annual', 'Anual'], ['monthly', 'Mensal']].map(([id, label]) => `<button type="button" data-trade-granularity="${id}" aria-pressed="${f.granularity === id}">${label}</button>`).join('')}</div>`;
  const seriesSelector = `<label class="filter-field" for="trade-series-mode"><span>Série</span><select id="trade-series-mode" data-trade-series-mode><option value="balance" ${f.seriesMode === 'balance' ? 'selected' : ''}>Balança comercial</option><option value="species" ${f.seriesMode === 'species' ? 'selected' : ''}>Principais espécies</option><option value="countries" ${f.seriesMode === 'countries' ? 'selected' : ''}>Principais países</option><option value="products" ${f.seriesMode === 'products' ? 'selected' : ''}>Principais produtos</option></select></label>`;

  const highlightIndex = isMonthly && f.month !== 'all' ? (f.month - 1) : null;
  const sliderNote = isMonthly
    ? `Meses de Jan a Dez em ${f.year}${f.year === meta.latestYear && meta.latestMonth < 12 ? ` (dados até ${meta.latestMonthName})` : ''}. Clique em um ponto para filtrar o mês.`
    : (f.month === 'all' && meta.latestMonth < 12
      ? `Série anual (${f.start}–${f.end}); ${meta.latestYear} considera dados até ${meta.latestMonthName}.`
      : `Comparação no mês de ${f.month === 'all' ? 'todo o ano' : MONTH_FULL[f.month - 1]} (${f.start}–${f.end}).`);

  const afterTemporal = isMonthly
    ? `<p class="${compactMode ? 'comparison-note' : 'temporal-note'}">${e(sliderNote)}</p>`
    : `<div class="range-under-chart">${yearRangeMarkup(f, tradeData.dictionaries.years, {compact: compactMode})}</div>${compactMode ? `<p class="comparison-note">${e(sliderNote)}</p><p class="compact-chart-footnote">Arraste sobre a série para selecionar anos. Clique em um ponto para ações.</p>` : `<p class="temporal-note">${e(sliderNote)}</p>`}`;

  charts.push(() => {
    const host = document.getElementById('trade-history');
    if (host) {
      drawSignedLine(host, {
        rows: seriesResult.rows,
        series: seriesResult.series,
        title: seriesTitles[f.seriesMode],
        metric,
        highlightIndex,
        hideHint: compactMode,
        onSelect: onSelectLine,
        onRange: isMonthly ? null : onRange,
      });
    }
  });

  const seriesColumns = [
    {key: isMonthly ? 'xLabel' : 'year', label: isMonthly ? 'Mês' : 'Ano'},
    ...seriesResult.series.map(s => ({key: s.key, label: s.label})),
  ];
  const col3 = card(
    'trade-history',
    seriesTitles[f.seriesMode],
    `<div id="trade-history" class="chart-host"></div>${afterTemporal}`,
    {
      rows: seriesResult.rows,
      columns: seriesColumns,
      queryIds: ['trade'],
      className: 'temporal-chart',
      headerControls: `${granularitySwitch}${seriesSelector}`,
    },
  );

  const panelHtml = `${kpiHtml}<section class="production-panel trade-panel"><div class="trade-map-hero">${mapCard}</div><div class="trade-lower-grid">${col1}${col2}${col3}</div></section>`;

  if (compactMode) return panelHtml;

  // Full / trade-full expandable detailed tables (lazy-computed only when opened!)
  const formatTableRows = list => list.map(r => ({
    label: r.label,
    exportTonnes: r.exportTonnes,
    importTonnes: r.importTonnes,
    balanceTonnes: r.balanceTonnes,
    exportFob: r.exportFob,
    importFob: r.importFob,
    balanceFob: r.balanceFob,
  }));
  const detailCols = [
    {key: 'label', label: 'Item'},
    {key: 'exportTonnes', label: 'Exp. (t)'},
    {key: 'importTonnes', label: 'Imp. (t)'},
    {key: 'balanceTonnes', label: 'Saldo (t)'},
    {key: 'exportFob', label: 'Exp. (US$)'},
    {key: 'importFob', label: 'Imp. (US$)'},
    {key: 'balanceFob', label: 'Saldo (US$)'},
  ];

  const lazyDetail = (disclosureId, tableId, summaryLabel, buildBody) => {
    const isOpen = disclosureOpen(disclosureId);
    return `<details class="species-table-details" data-lazy-trade-table ${disclosureAttributes(disclosureId)}><summary>${e(summaryLabel)}</summary>${isOpen ? buildBody() : '<p class="muted lazy-table-placeholder">Carregando indicadores…</p>'}</details>`;
  };

  const detailsHtml = [
    lazyDetail('trade-species-table', 'trade-species-indicators', 'Indicadores por espécie', () => {
      const list = tradeRanking(filterTradeRows(rows, f, {flow: true, species: true}), 'species', 'balance', metric);
      return tableCard('trade-species-indicators', 'Indicadores por espécie', formatTableRows(list), detailCols, {queryIds: ['trade'], onSelect: row => onSelectSpecies?.(row.label)});
    }),
    lazyDetail('trade-product-table', 'trade-product-indicators', 'Indicadores por produto', () => {
      const list = tradeRanking(filterTradeRows(rows, f, {flow: true, product: true}), 'product', 'balance', metric);
      return tableCard('trade-product-indicators', 'Indicadores por produto', formatTableRows(list), detailCols, {queryIds: ['trade'], onSelect: row => onSelectProduct?.(row.label)});
    }),
    lazyDetail('trade-uf-table', 'trade-uf-indicators', 'Indicadores por Estado/UF', () => {
      const list = tradeRanking(filterTradeRows(rows, f, {flow: true, uf: true}), 'uf', 'balance', metric);
      return tableCard('trade-uf-indicators', 'Indicadores por Estado/UF', formatTableRows(list), detailCols, {queryIds: ['trade'], onSelect: row => {const u = list.find(x => x.label === row.label); if (u) onSelectUf?.(u.ufCode);}});
    }),
    lazyDetail('trade-country-table', 'trade-country-indicators', 'Indicadores por país parceiro', () => {
      const list = tradeRanking(filterTradeRows(rows, f, {flow: true, country: true}), 'country', 'balance', metric);
      return tableCard('trade-country-indicators', 'Indicadores por país parceiro', formatTableRows(list), detailCols, {queryIds: ['trade'], onSelect: row => onSelectCountry?.(row.label)});
    }),
  ].join('');

  return panelHtml + detailsHtml;
}

export function renderTradeSummaryEmbed(tradeData, {card}) {
  const rows = decodeTradeRows(tradeData);
  const summary = tradeHubSummary(rows, tradeData.metadata);
  const fullUrl = new URL(location.href);
  fullUrl.search = '';
  fullUrl.searchParams.set('embed', 'trade-full');

  const exportRows = [
    ...summary.items.map(item => ({
      species: item.species,
      fobUsd: item.fobUsd,
      tonnes: item.tonnes,
      yoyChange: item.yoyChange,
    })),
    {
      species: 'Total',
      fobUsd: summary.total.fobUsd,
      tonnes: summary.total.tonnes,
      yoyChange: summary.total.yoyChange,
    },
  ];

  const table = `<div class="table-scroll trade-summary-scroll"><table class="trade-summary-table"><caption class="sr-only">Variação das exportações da piscicultura · ${e(summary.monthName)} de ${summary.year}</caption><thead><tr><th scope="col">Espécie</th><th scope="col" class="numeric">FOB (US$)</th><th scope="col" class="numeric summary-yoy-col">Var. anual</th></tr></thead><tbody>${summary.items.map(item => `<tr><td>${e(item.species)}</td><td class="numeric">${e(usd(item.fobUsd))}</td><td class="numeric summary-yoy-col">${e(signedPercent(item.yoyChange))}</td></tr>`).join('')}</tbody><tfoot><tr class="summary-total-row"><th scope="row">Total</th><td class="numeric">${e(usd(summary.total.fobUsd))}</td><td class="numeric summary-yoy-col">${e(signedPercent(summary.total.yoyChange))}</td></tr></tfoot></table></div><p class="trade-summary-footer"><a href="${e(fullUrl.href)}" target="_blank" rel="noopener noreferrer">Ver painel completo ↗</a></p>`;

  return card(
    'trade-hub-summary',
    `Exportações · ${summary.monthName}/${summary.year}`,
    table,
    {
      rows: exportRows,
      queryIds: ['trade'],
      className: 'trade-summary-card',
      note: 'Piscicultura · valor FOB em dólares americanos',
      columns: [
        {key: 'species', label: 'Espécie'},
        {key: 'fobUsd', label: 'Valor FOB (US$)'},
        {key: 'tonnes', label: 'Quantidade (t)'},
        {key: 'yoyChange', label: 'Variação anual'},
      ],
    },
  );
}

export function renderTradeMethodologySection(tradeData) {
  const meta = tradeData.metadata ?? {};
  const diffs = meta.differencesFromSpreadsheet ?? [];
  return `<section class="card trade-methodology-card"><h3>Comércio exterior (MDIC · Comex Stat)</h3><dl>
    <dt>Cobertura e atualização</dt><dd>Série mensal de 2020 a ${meta.latestYear ?? 2026}, atualizada em ${e((meta.updatedAt ?? '').split('-').reverse().join('/'))} (dados de ${meta.latestYear ?? 2026} até ${e(meta.latestMonthName ?? 'Outubro')}). Grupos ativos: ${e((meta.availableGroups ?? ['Piscicultura', 'Reexportação']).join(', '))}.</dd>
    <dt>Padrão de abertura e filtros</dt><dd>Inicia no grupo Piscicultura, unidade Toneladas, ano e mês mais recentes fechados em Balança Comercial, com detalhamento adicional por forma de apresentação do produto (filés congelados, inteiros frescos/congelados, subprodutos etc.).</dd>
    <dt>Sazonalidade mensal e variação comparável</dt><dd>A série temporal alterna entre evolução anual e sazonalidade mensal (Jan–Dez, com referência tracejada do ano anterior). Nos KPIs de anos parciais sem filtro de mês, a variação compara o mesmo intervalo de meses acumulados do ano anterior.</dd>
    <dt>Preço médio (US$/kg)</dt><dd>Calculado pela razão entre a soma do valor FOB (US$) e a soma do peso líquido em quilogramas do recorte selecionado.</dd>
    <dt>Conciliação NCM com o painel CIAqui/Tableau</dt><dd>${diffs.length ? `<ul>${diffs.map(d => `<li>${e(d)}</li>`).join('')}</ul>` : 'Classificação NCM alinhada ao painel CIAqui.'}</dd>
  </dl></section>`;
}
