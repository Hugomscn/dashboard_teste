import {normalize} from './utils.js';
import {palette} from './utils.js';
import {MONTH_FULL, MONTH_SHORT} from './trade-state.js';
import {PIVOT_DIMENSIONS} from './trade-compare-state.js';

const NON_STATE_UFS = new Set(['ND', 'EX', 'MN', 'CB', 'ZN', 'RE', 'ED']);
const DIM_LABEL = Object.fromEntries(PIVOT_DIMENSIONS.map(d => [d.key, d.label]));

const YEAR_COLORS = [
  'var(--c-blue)',
  'var(--c-ochre)',
  'var(--c-teal)',
  'var(--c-purple)',
];

/**
 * Determines the effective month cutoff so partial latest years are compared fairly when enabled.
 */
export function effectiveMonthCutoff(filters, metadata = {}) {
  if (filters.month !== 'all') {
    return {mode: 'single', maxMonth: +filters.month, month: +filters.month};
  }
  const latestYear = +metadata.latestYear;
  const latestMonth = +metadata.latestMonth;
  if (
    filters.comparable &&
    Number.isFinite(latestYear) &&
    Number.isFinite(latestMonth) &&
    latestMonth < 12 &&
    filters.years.includes(latestYear) &&
    filters.years.length > 1
  ) {
    return {mode: 'comparable', maxMonth: latestMonth};
  }
  return {mode: 'full', maxMonth: 12};
}

/**
 * Returns a human-readable Portuguese description of the active comparison period.
 */
export function describeComparePeriod(filters, metadata = {}) {
  const cutoff = effectiveMonthCutoff(filters, metadata);
  if (cutoff.mode === 'single') return MONTH_FULL[cutoff.month - 1];
  const latestMonth = +metadata.latestMonth;
  const latestYear = +metadata.latestYear;
  if (cutoff.mode === 'comparable') {
    return `Jan–${MONTH_SHORT[cutoff.maxMonth - 1]} (mesmo período)`;
  }
  if (filters.years.length === 1 && filters.years[0] === latestYear && latestMonth < 12) {
    return `Jan–${MONTH_SHORT[latestMonth - 1]}/${latestYear}`;
  }
  return 'Ano completo';
}

function rowMatchesPeriod(row, cutoff) {
  if (cutoff.mode === 'single') return row.month === cutoff.month;
  if (cutoff.mode === 'comparable') return row.month <= cutoff.maxMonth;
  return true;
}

function emptyCell() {
  return {
    exportKg: 0,
    exportFob: 0,
    importKg: 0,
    importFob: 0,
    hasAny: false,
  };
}

function addRowToCell(cell, row) {
  cell.hasAny = true;
  if (row.flow === 'export') {
    cell.exportKg += row.kg;
    cell.exportFob += row.fobUsd;
  } else if (row.flow === 'import') {
    cell.importKg += row.kg;
    cell.importFob += row.fobUsd;
  }
}

function finalizeCell(cell, metric = 'tonnes') {
  const exp = metric === 'fobUsd' ? cell.exportFob : cell.exportKg / 1000;
  const imp = metric === 'fobUsd' ? cell.importFob : cell.importKg / 1000;
  return {
    ...cell,
    exportTonnes: cell.exportKg / 1000,
    importTonnes: cell.importKg / 1000,
    balanceTonnes: (cell.exportKg - cell.importKg) / 1000,
    balanceFob: cell.exportFob - cell.importFob,
    export: exp,
    import: imp,
    balance: exp - imp,
  };
}

function dimValue(row, dimKey) {
  if (dimKey === 'group') return {key: row.group, label: row.group};
  if (dimKey === 'species') return {key: row.species, label: row.species};
  if (dimKey === 'product') return {key: row.product, label: row.product};
  if (dimKey === 'country') return {key: row.countryName, label: row.countryName};
  if (dimKey === 'uf') {
    const label = row.ufCode.length === 2 && !NON_STATE_UFS.has(row.ufCode)
      ? `${row.ufName} (${row.ufCode})`
      : row.ufName;
    return {key: row.ufCode, label};
  }
  return {key: row.species, label: row.species};
}

/**
 * Computes comparative KPI totals (only Toneladas or US$ FOB; no derived price metrics).
 */
export function compareSummaryKpis(rows, filters, metadata = {}) {
  const groupSet = new Set(filters.groups);
  const cutoff = effectiveMonthCutoff(filters, metadata);
  const sortedYears = [...filters.years].sort((a, b) => a - b);
  const primaryYear = sortedYears.at(-1);
  const refYear = sortedYears.length > 1 ? sortedYears[0] : (primaryYear - 1);
  const latestYear = +metadata.latestYear;
  const latestMonth = +metadata.latestMonth;

  // When single partial year is selected, compare against previous year's matching months.
  const singlePartialCutoff =
    filters.month === 'all' &&
    sortedYears.length === 1 &&
    primaryYear === latestYear &&
    latestMonth < 12
      ? {mode: 'comparable', maxMonth: latestMonth}
      : cutoff;

  const byYearMap = new Map();
  for (const y of [...new Set([...sortedYears, refYear])]) byYearMap.set(y, emptyCell());

  for (const row of rows) {
    if (!groupSet.has(row.group)) continue;
    if (!byYearMap.has(row.year)) continue;
    if (!rowMatchesPeriod(row, singlePartialCutoff)) continue;
    addRowToCell(byYearMap.get(row.year), row);
  }

  const byYear = {};
  for (const [y, cell] of byYearMap) {
    byYear[y] = finalizeCell(cell, filters.metric);
  }

  const primary = byYear[primaryYear] ?? finalizeCell(emptyCell(), filters.metric);
  const reference = byYear[refYear] ?? finalizeCell(emptyCell(), filters.metric);
  const hasRef = Boolean(reference.hasAny || sortedYears.includes(refYear));

  const pct = (curr, prev) => (hasRef && prev > 0 ? (curr - prev) / prev : null);

  return {
    primaryYear,
    refYear,
    hasRef,
    primary,
    reference,
    changes: {
      export: pct(primary.export, reference.export),
      import: pct(primary.import, reference.import),
    },
    balanceDiff: hasRef ? primary.balance - reference.balance : null,
    periodLabel: describeComparePeriod(filters, metadata),
    byYear,
  };
}

/**
 * Produces grouped Export/Import/Balance bar clusters either by group or by year.
 */
export function compareBalanceBarsData(rows, filters, metadata = {}) {
  const groupSet = new Set(filters.groups);
  const cutoff = effectiveMonthCutoff(filters, metadata);
  const sortedYears = [...filters.years].sort((a, b) => a - b);
  const primaryYear = sortedYears.at(-1);
  const byYearMode = filters.barMode === 'year' || (filters.groups.length === 1 && sortedYears.length > 1);

  const buckets = new Map();
  if (byYearMode) {
    for (const y of sortedYears) buckets.set(String(y), emptyCell());
    for (const row of rows) {
      if (!groupSet.has(row.group)) continue;
      if (!buckets.has(String(row.year))) continue;
      if (!rowMatchesPeriod(row, cutoff)) continue;
      addRowToCell(buckets.get(String(row.year)), row);
    }
  } else {
    for (const g of filters.groups) buckets.set(g, emptyCell());
    for (const row of rows) {
      if (row.year !== primaryYear) continue;
      if (!buckets.has(row.group)) continue;
      if (!rowMatchesPeriod(row, cutoff)) continue;
      addRowToCell(buckets.get(row.group), row);
    }
  }

  const clusters = [];
  for (const [key, cell] of buckets) {
    const fin = finalizeCell(cell, filters.metric);
    clusters.push({
      key,
      label: key,
      exportVal: fin.export,
      importVal: fin.import,
      balanceVal: fin.balance,
      exportTonnes: fin.exportTonnes,
      importTonnes: fin.importTonnes,
      balanceTonnes: fin.balanceTonnes,
      exportFob: fin.exportFob,
      importFob: fin.importFob,
      balanceFob: fin.balanceFob,
    });
  }

  return {
    mode: byYearMode ? 'year' : 'group',
    primaryYear,
    periodLabel: describeComparePeriod(filters, metadata),
    clusters,
  };
}

/**
 * Produces simple multi-line annual or monthly series comparing selected groups or years.
 */
export function compareSeriesData(rows, filters, metadata = {}) {
  const groupSet = new Set(filters.groups);
  const allYears = [...(metadata.years ?? [2020, 2021, 2022, 2023, 2024, 2025, 2026])].sort((a, b) => a - b);
  const latestYear = +metadata.latestYear;
  const latestMonth = +metadata.latestMonth;
  const metric = filters.metric;

  if (filters.granularity === 'monthly') {
    const selectedYears = [...filters.years].sort((a, b) => a - b);
    const grid = Array.from({length: 12}, () => Object.fromEntries(selectedYears.map(y => [y, emptyCell()])));

    for (const row of rows) {
      if (!groupSet.has(row.group)) continue;
      if (!selectedYears.includes(row.year)) continue;
      addRowToCell(grid[row.month - 1][row.year], row);
    }

    const signed = filters.lineFlow === 'balance';
    const series = selectedYears.map((y, idx) => ({
      key: `y_${y}`,
      label: String(y),
      color: idx === selectedYears.length - 1 ? YEAR_COLORS[0] : YEAR_COLORS[(idx + 1) % YEAR_COLORS.length],
      dashed: selectedYears.length > 1 && idx < selectedYears.length - 1,
      signed,
    }));

    const outRows = grid.map((byY, mIdx) => {
      const m = mIdx + 1;
      const point = {
        month: m,
        xLabel: MONTH_SHORT[mIdx],
        tooltipTitle: MONTH_FULL[mIdx],
      };
      for (const y of selectedYears) {
        if (y === latestYear && Number.isFinite(latestMonth) && m > latestMonth) {
          point[`y_${y}`] = null;
        } else {
          const fin = finalizeCell(byY[y], metric);
          point[`y_${y}`] = filters.lineFlow === 'export'
            ? fin.export
            : filters.lineFlow === 'import'
              ? fin.import
              : fin.balance;
        }
      }
      return point;
    });

    return {
      granularity: 'monthly',
      rows: outRows,
      series,
      periodLabel: `Jan–Dez (${selectedYears.join(', ')})`,
    };
  }

  // Annual series across all available years
  const cutoff = effectiveMonthCutoff(filters, metadata);
  const multiGroup = filters.groups.length >= 2;

  if (multiGroup) {
    const grid = new Map(allYears.map(y => [y, Object.fromEntries(filters.groups.map(g => [g, emptyCell()]))]));
    for (const row of rows) {
      if (!groupSet.has(row.group)) continue;
      if (!grid.has(row.year)) continue;
      if (!rowMatchesPeriod(row, cutoff)) continue;
      addRowToCell(grid.get(row.year)[row.group], row);
    }

    const signed = filters.lineFlow === 'balance';
    const series = filters.groups.map((g, idx) => ({
      key: `g_${idx}`,
      label: g,
      color: palette[idx % palette.length],
      signed,
    }));

    const outRows = allYears.map(y => {
      const point = {year: String(y), tooltipTitle: String(y)};
      filters.groups.forEach((g, idx) => {
        const fin = finalizeCell(grid.get(y)[g], metric);
        point[`g_${idx}`] = filters.lineFlow === 'export'
          ? fin.export
          : filters.lineFlow === 'import'
            ? fin.import
            : fin.balance;
      });
      return point;
    });

    return {
      granularity: 'annual',
      rows: outRows,
      series,
      periodLabel: describeComparePeriod(filters, metadata),
    };
  }

  // Single group selected: show Exportação, Importação, Saldo (or chosen flow)
  const onlyGroup = filters.groups[0];
  const grid = new Map(allYears.map(y => [y, emptyCell()]));
  for (const row of rows) {
    if (row.group !== onlyGroup) continue;
    if (!grid.has(row.year)) continue;
    if (!rowMatchesPeriod(row, cutoff)) continue;
    addRowToCell(grid.get(row.year), row);
  }

  const allSeries = [
    {key: 'export', label: 'Exportação', color: 'var(--c-blue)', signed: false},
    {key: 'import', label: 'Importação', color: 'var(--c-ochre)', signed: false},
    {key: 'balance', label: 'Saldo', color: 'var(--c-green)', signed: true},
  ];
  const series = filters.lineFlow === 'balance'
    ? allSeries
    : allSeries.filter(s => s.key === filters.lineFlow);

  const outRows = allYears.map(y => {
    const fin = finalizeCell(grid.get(y), metric);
    return {
      year: String(y),
      tooltipTitle: String(y),
      export: fin.export,
      import: fin.import,
      balance: fin.balance,
    };
  });

  return {
    granularity: 'annual',
    rows: outRows,
    series,
    periodLabel: describeComparePeriod(filters, metadata),
  };
}

function getMetricValue(cell, flow, metric) {
  if (!cell || !cell.hasAny) return null;
  if (flow === 'export') return metric === 'fobUsd' ? cell.exportFob : cell.exportTonnes;
  if (flow === 'import') return metric === 'fobUsd' ? cell.importFob : cell.importTonnes;
  return metric === 'fobUsd' ? cell.balanceFob : cell.balanceTonnes;
}

function sortNumericValue(node, filters, sortKey) {
  const sortedYears = [...filters.years].sort((a, b) => a - b);
  const primaryYear = sortedYears.at(-1);
  const firstYear = sortedYears[0];
  const metric = filters.metric;
  const activeFlow = filters.tableFlow === 'all' ? 'balance' : filters.tableFlow;

  if (sortKey === 'export' || sortKey === 'import' || sortKey === 'balance') {
    const val = getMetricValue(node.byYear[primaryYear], sortKey, metric);
    return val ?? -Infinity;
  }
  if (sortKey.startsWith('y:')) {
    const [, yearStr, explicitFlow] = sortKey.split(':');
    const y = Number(yearStr);
    const flowForSort = ['export', 'import', 'balance'].includes(explicitFlow) ? explicitFlow : activeFlow;
    const val = getMetricValue(node.byYear[y], flowForSort, metric);
    return val ?? -Infinity;
  }
  if (sortKey === 'diff') {
    if (sortedYears.length < 2) return -Infinity;
    const prev = getMetricValue(node.byYear[firstYear], activeFlow, metric);
    const curr = getMetricValue(node.byYear[primaryYear], activeFlow, metric);
    if (prev == null || curr == null) return -Infinity;
    if (activeFlow === 'balance') return curr - prev;
    return prev > 0 ? (curr - prev) / prev : -Infinity;
  }
  // 'latest' default: magnitude descending for balance/all, value for export/import
  const cell = node.byYear[primaryYear];
  const val = getMetricValue(cell, activeFlow, metric);
  if (val == null) return -Infinity;
  return activeFlow === 'balance' ? Math.max(cell.export, cell.import, Math.abs(val)) : val;
}

function createTreeNode(id, depth, dimKey, label, pathLabels, years) {
  const byYear = {};
  for (const y of years) byYear[y] = emptyCell();
  return {
    id,
    depth,
    dimKey,
    label,
    pathLabels,
    byYear,
    childrenMap: new Map(),
    children: [],
  };
}

function finalizeTreeNode(node, filters) {
  const finalizedYears = {};
  for (const y of filters.years) {
    finalizedYears[y] = finalizeCell(node.byYear[y], filters.metric);
  }
  node.byYear = finalizedYears;
  node.children = [...node.childrenMap.values()].map(child => finalizeTreeNode(child, filters));
  delete node.childrenMap;
  node.childCount = node.children.length;
  return node;
}

function sumNodeYears(nodes, years, metric) {
  const byYear = {};
  for (const y of years) {
    const raw = emptyCell();
    for (const node of nodes) {
      const cell = node.byYear[y];
      if (!cell || !cell.hasAny) continue;
      raw.hasAny = true;
      raw.exportKg += cell.exportKg;
      raw.exportFob += cell.exportFob;
      raw.importKg += cell.importKg;
      raw.importFob += cell.importFob;
    }
    byYear[y] = finalizeCell(raw, metric);
  }
  return byYear;
}

function hasFlowActivity(node, years, tableFlow) {
  for (const y of years) {
    const cell = node.byYear[y];
    if (!cell || !cell.hasAny) continue;
    if (tableFlow === 'export' && (cell.exportKg > 0 || cell.exportFob > 0)) return true;
    if (tableFlow === 'import' && (cell.importKg > 0 || cell.importFob > 0)) return true;
  }
  return false;
}

function filterTreeByFlow(nodes, years, tableFlow) {
  if (years.length <= 1 || (tableFlow !== 'export' && tableFlow !== 'import')) return nodes;
  const kept = [];
  for (const node of nodes) {
    if (!hasFlowActivity(node, years, tableFlow)) continue;
    const children = filterTreeByFlow(node.children, years, tableFlow);
    kept.push({
      ...node,
      children,
      childCount: children.length,
    });
  }
  return kept;
}

function filterTreeByQuery(nodes, queryNorm, years, metric) {
  if (!queryNorm) return nodes;
  const kept = [];
  for (const node of nodes) {
    const selfMatch = normalize(node.label).includes(queryNorm);
    const matchingChildren = filterTreeByQuery(node.children, queryNorm, years, metric);
    if (selfMatch) {
      kept.push(node);
    } else if (matchingChildren.length) {
      kept.push({
        ...node,
        children: matchingChildren,
        childCount: matchingChildren.length,
        byYear: sumNodeYears(matchingChildren, years, metric),
      });
    }
  }
  return kept;
}

function sortTreeNodes(nodes, filters) {
  const {sortKey, sortDir} = filters;
  const sign = sortDir === 'asc' ? 1 : -1;
  return [...nodes]
    .map(node => ({
      ...node,
      children: sortTreeNodes(node.children, filters),
    }))
    .sort((a, b) => {
      if (sortKey === 'label') {
        return a.label.localeCompare(b.label, 'pt-BR', {numeric: true}) * sign;
      }
      const va = sortNumericValue(a, filters, sortKey);
      const vb = sortNumericValue(b, filters, sortKey);
      if (va === vb) return a.label.localeCompare(b.label, 'pt-BR');
      return (va - vb) * sign;
    });
}

/**
 * Builds a multi-level pivot hierarchy ordered by filters.cols with year totals on every node.
 */
export function comparePivotTree(rows, filters, metadata = {}, {search = ''} = {}) {
  const groupSet = new Set(filters.groups);
  const yearSet = new Set(filters.years);
  const cutoff = effectiveMonthCutoff(filters, metadata);
  const cols = filters.cols;

  const rootMap = new Map();
  const grandRaw = {};
  for (const y of filters.years) grandRaw[y] = emptyCell();

  for (const row of rows) {
    if (!yearSet.has(row.year) || !groupSet.has(row.group)) continue;
    if (!rowMatchesPeriod(row, cutoff)) continue;

    addRowToCell(grandRaw[row.year], row);

    let currentMap = rootMap;
    const pathLabels = [];
    const pathIds = [];

    for (let depth = 0; depth < cols.length; depth++) {
      const dimKey = cols[depth];
      const {key, label} = dimValue(row, dimKey);
      pathIds.push(key);
      pathLabels.push(label);
      const id = pathIds.join('||');

      let node = currentMap.get(key);
      if (!node) {
        node = createTreeNode(id, depth, dimKey, label, [...pathLabels], filters.years);
        currentMap.set(key, node);
      }
      addRowToCell(node.byYear[row.year], row);
      currentMap = node.childrenMap;
    }
  }

  let nodes = [...rootMap.values()].map(node => finalizeTreeNode(node, filters));
  nodes = filterTreeByFlow(nodes, filters.years, filters.tableFlow);
  const queryNorm = normalize(search);
  const hasSearch = Boolean(queryNorm);
  if (hasSearch) nodes = filterTreeByQuery(nodes, queryNorm, filters.years, filters.metric);
  nodes = sortTreeNodes(nodes, filters);

  const grandTotal = {byYear: {}};
  for (const y of filters.years) {
    grandTotal.byYear[y] = finalizeCell(grandRaw[y], filters.metric);
  }
  const filteredTotal = hasSearch
    ? {byYear: sumNodeYears(nodes, filters.years, filters.metric)}
    : grandTotal;

  return {
    cols,
    years: [...filters.years].sort((a, b) => a - b),
    nodes,
    grandTotal,
    filteredTotal,
    hasSearch,
    periodLabel: describeComparePeriod(filters, metadata),
  };
}

/**
 * Collects all leaf nodes of a pivot tree (ignoring collapse state and display cap)
 * so CSV export has complete records without double-counting parent subtotals.
 */
export function collectPivotLeafRows(tree) {
  const leaves = [];
  const walk = nodes => {
    for (const node of nodes) {
      if (!node.children.length) {
        leaves.push({node, isLeaf: true, isExpanded: false});
      } else {
        walk(node.children);
      }
    }
  };
  walk(tree.nodes);
  return leaves;
}

/**
 * Flattens visible nodes of a pivot tree respecting expanded IDs and optional search auto-expand.
 */
export function flattenPivotTree(tree, expandedSet = new Set(), {forceExpand = false, maxVisibleRows = 450} = {}) {
  const flat = [];
  let truncated = false;

  const walk = nodes => {
    for (const node of nodes) {
      if (flat.length >= maxVisibleRows) {
        truncated = true;
        return;
      }
      const isLeaf = node.children.length === 0;
      const isExpanded = !isLeaf && (forceExpand || expandedSet.has(node.id));
      flat.push({
        node,
        isLeaf,
        isExpanded,
      });
      if (isExpanded) walk(node.children);
    }
  };

  walk(tree.nodes);
  return {rows: flat, truncated};
}

/**
 * Converts flattened pivot rows into complete flat records with all dimension columns populated for CSV export.
 */
export function pivotCsvRows(flatRows, filters) {
  const sortedYears = [...filters.years].sort((a, b) => a - b);
  return flatRows.map(({node}) => {
    const out = {};
    filters.cols.forEach((colKey, idx) => {
      out[`dim_${colKey}`] = node.pathLabels[idx] ?? '';
    });
    for (const y of sortedYears) {
      const cell = node.byYear[y];
      if (!cell || !cell.hasAny) {
        out[`y_${y}_export`] = null;
        out[`y_${y}_import`] = null;
        out[`y_${y}_balance`] = null;
      } else {
        out[`y_${y}_export`] = filters.metric === 'fobUsd' ? cell.exportFob : cell.exportTonnes;
        out[`y_${y}_import`] = filters.metric === 'fobUsd' ? cell.importFob : cell.importTonnes;
        out[`y_${y}_balance`] = filters.metric === 'fobUsd' ? cell.balanceFob : cell.balanceTonnes;
      }
    }
    return out;
  });
}

export function pivotCsvColumns(filters) {
  const sortedYears = [...filters.years].sort((a, b) => a - b);
  const unit = filters.metric === 'fobUsd' ? 'US$' : 't';
  const cols = filters.cols.map(colKey => ({
    key: `dim_${colKey}`,
    label: DIM_LABEL[colKey] ?? colKey,
  }));
  for (const y of sortedYears) {
    cols.push({key: `y_${y}_export`, label: `Exp. ${y} (${unit})`});
    cols.push({key: `y_${y}_import`, label: `Imp. ${y} (${unit})`});
    cols.push({key: `y_${y}_balance`, label: `Saldo ${y} (${unit})`});
  }
  return cols;
}
