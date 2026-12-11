import {signedPercent} from './model.js';
import {escapeHtml as e} from './utils.js';
import {MONTH_SHORT} from './trade-state.js';
import {compactTrade, decodeTradeRows, formatTrade, signedCompactTrade} from './trade-model.js';
import {drawGroupedBalanceBars, drawSignedLine} from './trade-charts.js';
import {PIVOT_DIMENSIONS} from './trade-compare-state.js';
import {
  collectPivotLeafRows,
  compareBalanceBarsData,
  comparePivotTree,
  compareSeriesData,
  describeComparePeriod,
  flattenPivotTree,
  pivotCsvColumns,
  pivotCsvRows,
} from './trade-compare-model.js';

const DIM_LABEL = Object.fromEntries(PIVOT_DIMENSIONS.map(d => [d.key, d.label]));

const signedExactTrade = (value, metric) => (
  !Number.isFinite(value)
    ? '—'
    : value === 0
      ? (metric === 'fobUsd' ? 'US$ 0' : '0 t')
      : (value > 0 ? '+' : '−') + formatTrade(Math.abs(value), metric)
);

function formatCellValue(cell, flowKey, metric) {
  if (!cell || !cell.hasAny) return {text: '—', title: 'Sem registros', cls: 'muted'};
  const raw = flowKey === 'export' ? cell.export : flowKey === 'import' ? cell.import : cell.balance;
  if (flowKey === 'balance') {
    const text = signedCompactTrade(raw, metric);
    const title = signedExactTrade(raw, metric);
    const cls = raw > 0 ? 'trade-status-surplus' : raw < 0 ? 'trade-status-deficit' : '';
    return {text, title, cls};
  }
  return {
    text: compactTrade(raw, metric),
    title: formatTrade(raw, metric),
    cls: '',
  };
}

/**
 * Renders the top comparative filter bar without dropdown fatigue.
 */
export function renderTradeCompareFilterBar(f, tradeData) {
  const {years, groups} = tradeData.dictionaries;
  const meta = tradeData.metadata ?? {};
  const latestYear = +meta.latestYear;
  const latestMonth = +meta.latestMonth;
  const sortedActiveYears = [...f.years].sort((a, b) => a - b);
  const atYearLimit = sortedActiveYears.length >= 4;

  const measureControl = `<div class="measure-switch" role="group" aria-label="Unidade">${[['tonnes', 'Toneladas (t)'], ['fobUsd', 'Valor FOB (US$)']].map(([id, label]) => `<button type="button" id="compare-measure-${id}" data-compare-measure="${id}" aria-pressed="${f.metric === id}">${label}</button>`).join('')}</div>`;

  const groupChecks = `<fieldset class="compare-control-group"><legend>Grupos</legend><div class="compare-pill-checks">${groups.map((g, idx) => {
    const checked = f.groups.includes(g);
    const disabled = checked && f.groups.length === 1;
    return `<label class="compare-check-pill ${checked ? 'is-checked' : ''}" for="compare-group-${idx}"><input type="checkbox" id="compare-group-${idx}" data-compare-group="${e(g)}" ${checked ? 'checked' : ''} ${disabled ? 'disabled' : ''}><span>${e(g)}</span></label>`;
  }).join('')}</div></fieldset>`;

  const yearPills = `<fieldset class="compare-control-group"><legend>Anos (1–4)</legend><div class="compare-year-pills">${years.map(y => {
    const active = f.years.includes(y);
    const disabled = active && f.years.length === 1;
    const tip = !active && atYearLimit
      ? ` title="Substituirá o ano mais antigo (${sortedActiveYears[0]})"`
      : disabled
        ? ' title="Mantenha pelo menos um ano selecionado"'
        : '';
    return `<button type="button" data-compare-year="${y}" aria-pressed="${active}"${disabled ? ' disabled' : ''}${tip}>${y}</button>`;
  }).join('')}</div></fieldset>`;

  const showComparableToggle = f.month === 'all' && Number.isFinite(latestMonth) && latestMonth < 12 && f.years.includes(latestYear) && f.years.length > 1;
  const comparableToggle = showComparableToggle
    ? `<label class="compare-comparable-toggle" for="compare-comparable"><input type="checkbox" id="compare-comparable" data-compare-comparable ${f.comparable ? 'checked' : ''}><span>Mesmo período (Jan–${e(MONTH_SHORT[latestMonth - 1])})</span></label>`
    : '';

  const monthButtons = [
    `<button type="button" data-compare-month="all" aria-pressed="${f.month === 'all'}">Acumulado</button>`,
    ...MONTH_SHORT.map((label, idx) => `<button type="button" data-compare-month="${idx + 1}" aria-pressed="${f.month === idx + 1}">${label}</button>`),
  ].join('');

  return `<section class="filter-bar trade-compare-bar" aria-label="Filtros do comparativo de comércio exterior"><div class="compare-bar-top">${measureControl}${groupChecks}${yearPills}<button type="button" class="reset-button" data-action="compare-reset">Restaurar</button></div><div class="compare-bar-months"><div class="compare-month-strip" role="group" aria-label="Recorte mensal">${monthButtons}</div>${comparableToggle}</div></section>`;
}

/**
 * Renders the summary context bar for the comparative trade page.
 */
export function renderTradeCompareContext(f, tradeData) {
  const meta = tradeData.metadata ?? {};
  const periodLabel = describeComparePeriod(f, meta);
  const yearsText = [...f.years].sort((a, b) => a - b).join(' × ');
  const groupsText = f.groups.join(' + ');
  const dimsText = f.cols.map(k => DIM_LABEL[k] ?? k).join(' › ');
  const partialBadge = f.years.includes(meta.latestYear) && meta.latestMonth < 12
    ? `<span class="preliminary">Dados de ${meta.latestYear} até ${e(meta.latestMonthName)}</span>`
    : '';

  return `<div class="view-context" aria-live="polite"><div class="context-main"><p>${e(groupsText)} · Anos: ${e(yearsText)} · ${e(periodLabel)} · Tabela: ${e(dimsText)}</p></div>${partialBadge}</div>`;
}

/**
 * Renders the dynamic expandable pivot card (also used for partial live-search updates).
 */
export function renderComparePivotCard(f, {
  tradeData,
  expandedNodes = new Set(),
  tableSearch = '',
  card,
}) {
  const rows = decodeTradeRows(tradeData);
  const meta = tradeData.metadata ?? {};
  const metric = f.metric;

  const pivotTree = comparePivotTree(rows, f, meta, {search: tableSearch});
  const {rows: flatRows, truncated} = flattenPivotTree(pivotTree, expandedNodes, {forceExpand: pivotTree.hasSearch});
  const sortedYears = pivotTree.years;
  const singleYear = sortedYears.length === 1;
  const hasMultiLevel = f.cols.length > 1;
  const anyParent = flatRows.some(r => !r.isLeaf);
  const anyExpanded = flatRows.some(r => !r.isLeaf && r.isExpanded);

  const dimCheckboxes = `<fieldset class="pivot-col-picker"><legend>Colunas da tabela (ordem dos níveis)</legend><div class="pivot-col-list">${PIVOT_DIMENSIONS.map(dim => {
    const orderIdx = f.cols.indexOf(dim.key);
    const checked = orderIdx !== -1;
    const disabled = checked && f.cols.length === 1;
    return `<label class="compare-check-pill ${checked ? 'is-checked' : ''}" for="pivot-col-${dim.key}"><input type="checkbox" id="pivot-col-${dim.key}" data-compare-col="${dim.key}" ${checked ? 'checked' : ''} ${disabled ? 'disabled' : ''}><span>${e(dim.label)}</span>${checked ? `<span class="pivot-col-badge" aria-label="nível ${orderIdx + 1}">${orderIdx + 1}</span>` : ''}</label>`;
  }).join('')}</div></fieldset>`;

  const tableFlowSwitch = singleYear
    ? ''
    : `<div class="segmented" role="group" aria-label="Valores por ano">${[['balance', 'Saldo'], ['export', 'Exportação'], ['import', 'Importação'], ['all', 'Todos']].map(([id, label]) => `<button type="button" data-compare-table-flow="${id}" aria-pressed="${f.tableFlow === id}">${label}</button>`).join('')}</div>`;

  const expandButton = hasMultiLevel && anyParent && !pivotTree.hasSearch
    ? `<button type="button" class="reset-button" data-action="compare-expand-toggle" data-expand-mode="${anyExpanded ? 'collapse' : 'expand'}">${anyExpanded ? 'Recolher tudo' : 'Expandir tudo'}</button>`
    : '';

  const sortArrow = key => (f.sortKey === key ? (f.sortDir === 'asc' ? '↑' : '↓') : '↕');
  const sortAria = key => (f.sortKey === key ? (f.sortDir === 'asc' ? 'ascending' : 'descending') : 'none');

  const dimHeaderCells = f.cols.map((colKey, idx) => (
    idx === 0
      ? `<th scope="col" ${!singleYear && f.tableFlow === 'all' ? 'rowspan="2"' : ''} aria-sort="${sortAria('label')}"><button type="button" data-compare-sort="label">${e(DIM_LABEL[colKey] ?? colKey)} ${sortArrow('label')}</button></th>`
      : `<th scope="col" ${!singleYear && f.tableFlow === 'all' ? 'rowspan="2"' : ''}>${e(DIM_LABEL[colKey] ?? colKey)}</th>`
  )).join('');

  let valueHeaderMarkup = '';
  if (singleYear) {
    valueHeaderMarkup = `<tr>${dimHeaderCells}<th scope="col" class="numeric" aria-sort="${sortAria('export')}"><button type="button" data-compare-sort="export">Exportação ${sortArrow('export')}</button></th><th scope="col" class="numeric" aria-sort="${sortAria('import')}"><button type="button" data-compare-sort="import">Importação ${sortArrow('import')}</button></th><th scope="col" class="numeric" aria-sort="${sortAria('balance')}"><button type="button" data-compare-sort="balance">Saldo ${sortArrow('balance')}</button></th></tr>`;
  } else if (f.tableFlow === 'all') {
    const yearGroups = sortedYears.map(y => `<th scope="colgroup" colspan="3" class="numeric pivot-year-group">${y}</th>`).join('');
    const subCols = sortedYears.map(y => (
      `<th scope="col" class="numeric pivot-year-start" aria-sort="${sortAria(`y:${y}:export`)}"><button type="button" data-compare-sort="y:${y}:export">Exp. ${sortArrow(`y:${y}:export`)}</button></th>` +
      `<th scope="col" class="numeric" aria-sort="${sortAria(`y:${y}:import`)}"><button type="button" data-compare-sort="y:${y}:import">Imp. ${sortArrow(`y:${y}:import`)}</button></th>` +
      `<th scope="col" class="numeric" aria-sort="${sortAria(`y:${y}:balance`)}"><button type="button" data-compare-sort="y:${y}:balance">Saldo ${sortArrow(`y:${y}:balance`)}</button></th>`
    )).join('');
    valueHeaderMarkup = `<tr>${dimHeaderCells}${yearGroups}</tr><tr>${subCols}</tr>`;
  } else {
    const yearCols = sortedYears.map(y => `<th scope="col" class="numeric" aria-sort="${sortAria(`y:${y}`)}"><button type="button" data-compare-sort="y:${y}">${y} ${sortArrow(`y:${y}`)}</button></th>`).join('');
    const diffCol = sortedYears.length === 2
      ? `<th scope="col" class="numeric" aria-sort="${sortAria('diff')}"><button type="button" data-compare-sort="diff">${f.tableFlow === 'balance' ? 'Dif.' : 'Var. %'} ${sortArrow('diff')}</button></th>`
      : '';
    valueHeaderMarkup = `<tr>${dimHeaderCells}${yearCols}${diffCol}</tr>`;
  }

  const renderNumericCells = byYear => {
    if (singleYear) {
      const cell = byYear[sortedYears[0]];
      const expC = formatCellValue(cell, 'export', metric);
      const impC = formatCellValue(cell, 'import', metric);
      const balC = formatCellValue(cell, 'balance', metric);
      return `<td class="numeric ${expC.cls}" title="${e(expC.title)}">${e(expC.text)}</td><td class="numeric ${impC.cls}" title="${e(impC.title)}">${e(impC.text)}</td><td class="numeric ${balC.cls}" title="${e(balC.title)}">${e(balC.text)}</td>`;
    }
    if (f.tableFlow === 'all') {
      return sortedYears.map(y => {
        const cell = byYear[y];
        const expC = formatCellValue(cell, 'export', metric);
        const impC = formatCellValue(cell, 'import', metric);
        const balC = formatCellValue(cell, 'balance', metric);
        return `<td class="numeric pivot-year-start ${expC.cls}" title="${e(expC.title)}">${e(expC.text)}</td><td class="numeric ${impC.cls}" title="${e(impC.title)}">${e(impC.text)}</td><td class="numeric ${balC.cls}" title="${e(balC.title)}">${e(balC.text)}</td>`;
      }).join('');
    }
    const yearTds = sortedYears.map(y => {
      const valC = formatCellValue(byYear[y], f.tableFlow, metric);
      return `<td class="numeric ${valC.cls}" title="${e(valC.title)}">${e(valC.text)}</td>`;
    }).join('');
    if (sortedYears.length !== 2) return yearTds;

    const cPrev = byYear[sortedYears[0]];
    const cCurr = byYear[sortedYears[1]];
    if (!cPrev?.hasAny || !cCurr?.hasAny) {
      return `${yearTds}<td class="numeric muted">—</td>`;
    }
    if (f.tableFlow === 'balance') {
      const diff = cCurr.balance - cPrev.balance;
      const cls = diff > 0 ? 'trade-status-surplus' : diff < 0 ? 'trade-status-deficit' : '';
      return `${yearTds}<td class="numeric ${cls}" title="${e(signedExactTrade(diff, metric))}">${e(signedCompactTrade(diff, metric))}</td>`;
    }
    const vPrev = f.tableFlow === 'export' ? cPrev.export : cPrev.import;
    const vCurr = f.tableFlow === 'export' ? cCurr.export : cCurr.import;
    const pct = vPrev > 0 ? (vCurr - vPrev) / vPrev : null;
    return `${yearTds}<td class="numeric">${e(signedPercent(pct))}</td>`;
  };

  const bodyRowsMarkup = flatRows.length
    ? flatRows.map(({node, isLeaf, isExpanded}) => {
      const dimTds = f.cols.map((_, idx) => {
        if (idx < node.depth) return '<td class="pivot-guide-cell" aria-hidden="true"></td>';
        if (idx === node.depth) {
          if (isLeaf) return `<td class="pivot-dim-cell">${e(node.label)}</td>`;
          return `<td class="pivot-dim-cell"><button type="button" class="pivot-toggle" data-compare-toggle="${e(node.id)}" aria-expanded="${isExpanded}" aria-label="${isExpanded ? 'Recolher' : 'Expandir'} ${e(node.label)}"><span aria-hidden="true">${isExpanded ? '▾' : '▸'}</span><strong>${e(node.label)}</strong></button></td>`;
        }
        if (idx === node.depth + 1 && !isLeaf) {
          return `<td class="pivot-count-cell"><span class="pivot-child-count">${node.childCount} ${node.childCount === 1 ? 'item' : 'itens'}</span></td>`;
        }
        return '<td class="pivot-empty-dim"></td>';
      }).join('');
      return `<tr class="${isLeaf ? 'pivot-leaf-row' : 'pivot-group-row'}" data-depth="${node.depth}">${dimTds}${renderNumericCells(node.byYear)}</tr>`;
    }).join('')
    : `<tr><td colspan="${f.cols.length + (singleYear ? 3 : f.tableFlow === 'all' ? sortedYears.length * 3 : sortedYears.length + (sortedYears.length === 2 ? 1 : 0))}">Nenhum registro encontrado para este recorte.</td></tr>`;

  const totalLabel = pivotTree.hasSearch ? 'Total filtrado' : 'Total selecionado';
  const totalSource = pivotTree.hasSearch ? pivotTree.filteredTotal.byYear : pivotTree.grandTotal.byYear;
  const footerDimTds = f.cols.map((_, idx) => (idx === 0 ? `<th scope="row">${totalLabel}</th>` : '<td></td>')).join('');
  const footerMarkup = flatRows.length
    ? `<tfoot><tr class="pivot-total-row">${footerDimTds}${renderNumericCells(totalSource)}</tr></tfoot>`
    : '';

  const sortBadge = f.sortKey === 'latest'
    ? ` · Ordem: maior volume (${sortedYears.at(-1)})`
    : '';
  const clearSearchBtn = tableSearch
    ? '<button type="button" class="search-clear-button" data-action="compare-search-clear" aria-label="Limpar busca na tabela" title="Limpar busca">×</button>'
    : '';

  const pivotToolbar = `<div class="pivot-toolbar">${dimCheckboxes}<div class="pivot-actions-row">${tableFlowSwitch}<label class="search-field" for="compare-search"><span>Filtrar</span><input type="search" id="compare-search" data-compare-search value="${e(tableSearch)}" placeholder="Filtrar na tabela…">${clearSearchBtn}</label>${expandButton}<span class="muted table-count">${flatRows.length} linhas visíveis${truncated ? ' (limite de exibição; o CSV exporta tudo)' : ''}${sortBadge}</span></div></div>`;

  const pivotTableHtml = `${pivotToolbar}<div class="table-scroll pivot-table-scroll"><table class="pivot-table"><caption class="sr-only">Tabela dinâmica comparativa · ${e(pivotTree.periodLabel)}</caption><thead>${valueHeaderMarkup}</thead><tbody>${bodyRowsMarkup}</tbody>${footerMarkup}</table></div>`;

  const leafRows = collectPivotLeafRows(pivotTree);
  const csvDataRows = pivotCsvRows(leafRows, f);
  const csvCols = pivotCsvColumns(f);
  return card('compare-pivot-table', 'Detalhamento em tabela dinâmica', pivotTableHtml, {
    rows: csvDataRows,
    columns: csvCols,
    note: `Marque ou desmarque colunas acima na ordem desejada (${f.cols.map(k => DIM_LABEL[k]).join(' › ')}). Valores agrupados em ${e(pivotTree.periodLabel)}. CSV exporta todas as ${csvDataRows.length} combinações detalhadas sem dupla contagem.`,
    queryIds: ['trade'],
  });
}

/**
 * Renders the parallel comparative foreign-trade workspace: Balança Comparativa and Pivot Table (no KPIs).
 */
export function renderTradeComparePage(f, {
  tradeData,
  compactMode = false,
  expandedNodes = new Set(),
  tableSearch = '',
  card,
  charts,
  onSelectGroupFromBars,
  onSelectYearFromBars,
  onSelectLinePoint,
}) {
  const rows = decodeTradeRows(tradeData);
  const meta = tradeData.metadata ?? {};
  const metric = f.metric;

  // Bloco 1 — Balança Comercial Comparativa (gráficos simples, sem mapa e sem KPIs)
  const barsData = compareBalanceBarsData(rows, f, meta);
  const singleGroupMultiYear = f.groups.length === 1 && f.years.length > 1;
  const barModeSwitch = `<div class="segmented" role="group" aria-label="Agrupamento das barras">${[['group', 'Por grupo'], ['year', 'Por ano']].map(([id, label]) => {
    const disabled = id === 'group' && singleGroupMultiYear;
    const tip = disabled ? ' title="Selecione 2 ou mais grupos para comparar por grupo"' : '';
    return `<button type="button" data-compare-bar-mode="${id}" aria-pressed="${barsData.mode === id}"${disabled ? ' disabled' : ''}${tip}>${label}</button>`;
  }).join('')}</div>`;
  const barsTitle = barsData.mode === 'year'
    ? `Balança por ano (${f.groups.join(' + ')})`
    : `Balança por grupo · ${barsData.primaryYear}`;

  charts.push(() => {
    const host = document.getElementById('compare-balance-bars');
    if (host) {
      drawGroupedBalanceBars(host, {
        clusters: barsData.clusters,
        metric,
        title: barsTitle,
        onSelect: cluster => {
          if (barsData.mode === 'year') onSelectYearFromBars?.(Number(cluster.key));
          else onSelectGroupFromBars?.(cluster.key);
        },
      });
    }
  });

  const balanceBarsCard = card('compare-balance-bars', barsTitle, `<div id="compare-balance-bars" class="chart-host"></div><p class="temporal-note">${e(barsData.periodLabel)} · ${barsData.mode === 'group' ? 'Clique em um grupo para alternar seleção.' : 'Clique em um ano para alternar comparação.'}</p>`, {
    rows: barsData.clusters.map(c => ({
      label: c.label,
      exportTonnes: c.exportTonnes,
      importTonnes: c.importTonnes,
      balanceTonnes: c.balanceTonnes,
      exportFob: c.exportFob,
      importFob: c.importFob,
      balanceFob: c.balanceFob,
    })),
    columns: [
      {key: 'label', label: barsData.mode === 'year' ? 'Ano' : 'Grupo'},
      {key: 'exportTonnes', label: 'Exportação (t)'},
      {key: 'importTonnes', label: 'Importação (t)'},
      {key: 'balanceTonnes', label: 'Saldo (t)'},
      {key: 'exportFob', label: 'Exportação (US$)'},
      {key: 'importFob', label: 'Importação (US$)'},
      {key: 'balanceFob', label: 'Saldo (US$)'},
    ],
    headerControls: barModeSwitch,
    queryIds: ['trade'],
  });

  const seriesData = compareSeriesData(rows, f, meta);
  const lineFlowSwitch = `<div class="segmented" role="group" aria-label="Fluxo da série">${[['balance', 'Saldo'], ['export', 'Exp.'], ['import', 'Imp.']].map(([id, label]) => `<button type="button" data-compare-line-flow="${id}" aria-pressed="${f.lineFlow === id}">${label}</button>`).join('')}</div>`;
  const granSwitch = `<div class="segmented" role="group" aria-label="Periodicidade">${[['annual', 'Anual'], ['monthly', 'Mensal']].map(([id, label]) => `<button type="button" data-compare-granularity="${id}" aria-pressed="${f.granularity === id}">${label}</button>`).join('')}</div>`;
  const unitLabel = metric === 'fobUsd' ? 'US$ FOB' : 't';
  const flowWord = f.lineFlow === 'export' ? 'Exportação' : f.lineFlow === 'import' ? 'Importação' : 'Saldo';
  const shortPeriodTag = seriesData.periodLabel.replace(/\s*\(mesmo período\)/i, '');
  const annualPeriodSuffix = seriesData.granularity === 'annual' && seriesData.periodLabel !== 'Ano completo'
    ? ` · ${shortPeriodTag}`
    : '';
  const seriesTitle = seriesData.granularity === 'monthly'
    ? `Sazonalidade mensal · ${flowWord} (${unitLabel})`
    : `${f.groups.length > 1 ? 'Evolução por grupo' : f.groups[0]} · ${flowWord}${annualPeriodSuffix} (${unitLabel})`;

  charts.push(() => {
    const host = document.getElementById('compare-series');
    if (host) {
      drawSignedLine(host, {
        rows: seriesData.rows,
        series: seriesData.series,
        title: seriesTitle,
        metric,
        highlightIndex: seriesData.granularity === 'monthly' && f.month !== 'all' ? (f.month - 1) : null,
        hideHint: compactMode,
        onSelect: onSelectLinePoint,
      });
    }
  });

  const seriesCard = card('compare-series', seriesTitle, `<div id="compare-series" class="chart-host"></div><p class="temporal-note">${e(seriesData.periodLabel)}. ${seriesData.granularity === 'monthly' ? 'Meses sem fechamento permanecem em aberto.' : 'Comparação ao longo de toda a série histórica.'}</p>`, {
    rows: seriesData.rows,
    columns: [
      {key: seriesData.granularity === 'monthly' ? 'xLabel' : 'year', label: seriesData.granularity === 'monthly' ? 'Mês' : 'Ano'},
      ...seriesData.series.map(s => ({key: s.key, label: s.label})),
    ],
    headerControls: `${lineFlowSwitch}${granSwitch}`,
    className: 'temporal-chart',
    queryIds: ['trade'],
  });

  // Bloco 2 — Tabela Dinâmica Expansível (separada da balança)
  const pivotCard = renderComparePivotCard(f, {tradeData, expandedNodes, tableSearch, card});

  return `<section class="production-panel trade-compare-panel"><div class="trade-compare-charts">${balanceBarsCard}${seriesCard}</div><div class="trade-compare-pivot">${pivotCard}</div></section>`;
}
