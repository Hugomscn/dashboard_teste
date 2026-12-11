import {number, compact} from './model.js';
import {palette} from './utils.js';

const MONTHS_ABBR = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
const MONTHS_TITLE = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];
const MONTHS_FULL_LOCAL = [
  'Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho',
  'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro',
];

const decodedCache = new WeakMap();
const speciesByGroupCache = new WeakMap();
const productsByScopeCache = new WeakMap();

const intFmt = new Intl.NumberFormat('pt-BR', {maximumFractionDigits: 0});

export function usd(value) {
  if (!Number.isFinite(value)) return '—';
  const prefix = value < 0 ? '−US$ ' : 'US$ ';
  return prefix + intFmt.format(Math.abs(Math.round(value)));
}

export function compactUsd(value) {
  if (!Number.isFinite(value)) return '—';
  const prefix = value < 0 ? '−US$ ' : 'US$ ';
  return prefix + compact(Math.abs(value));
}

export function usdPerKg(value) {
  return Number.isFinite(value) ? 'US$ ' + number(value) + '/kg' : '—';
}

export function formatTrade(value, metric = 'tonnes') {
  if (!Number.isFinite(value)) return '—';
  if (metric === 'fobUsd') return usd(value);
  return (value < 0 ? '−' : '') + number(Math.abs(value)) + ' t';
}

export function compactTrade(value, metric = 'tonnes') {
  if (!Number.isFinite(value)) return '—';
  if (metric === 'fobUsd') return compactUsd(value);
  return (value < 0 ? '−' : '') + compact(Math.abs(value)) + ' t';
}

export function signedCompactTrade(value, metric = 'tonnes') {
  if (!Number.isFinite(value)) return '—';
  if (value === 0) return metric === 'fobUsd' ? 'US$ 0' : '0 t';
  if (value > 0) return '+' + compactTrade(value, metric);
  return compactTrade(value, metric);
}

export function decodeTradeRows(tradeData) {
  if (decodedCache.has(tradeData)) return decodedCache.get(tradeData);
  const {years, months, flows, groups, species, products = [], ufs, countries} = tradeData.dictionaries;
  const rows = tradeData.rows.map(([yIdx, mIdx, flIdx, gIdx, sIdx, pIdx, uIdx, cIdx, kg, fobUsd]) => ({
    year: years[yIdx],
    month: months[mIdx],
    flow: flows[flIdx],
    group: groups[gIdx],
    species: species[sIdx],
    product: products[pIdx] ?? 'Não informado',
    ufCode: ufs[uIdx].code,
    ufName: ufs[uIdx].name,
    countryId: countries[cIdx].id,
    countryName: countries[cIdx].name,
    kg,
    tonnes: kg / 1000,
    fobUsd,
  }));
  decodedCache.set(tradeData, rows);
  return rows;
}

export function availableSpeciesForGroup(tradeData, group = 'all') {
  if (!speciesByGroupCache.has(tradeData)) speciesByGroupCache.set(tradeData, new Map());
  const cache = speciesByGroupCache.get(tradeData);
  const key = group || 'all';
  if (cache.has(key)) return cache.get(key);

  const rows = decodeTradeRows(tradeData);
  const set = new Set();
  for (const row of rows) {
    if (key === 'all' || row.group === key) set.add(row.species);
  }
  const result = [...set].sort((a, b) => a.localeCompare(b, 'pt-BR'));
  cache.set(key, result);
  return result;
}

export function availableProductsForScope(tradeData, group = 'all', species = 'all') {
  if (!productsByScopeCache.has(tradeData)) productsByScopeCache.set(tradeData, new Map());
  const cache = productsByScopeCache.get(tradeData);
  const key = `${group || 'all'}|${species || 'all'}`;
  if (cache.has(key)) return cache.get(key);

  const rows = decodeTradeRows(tradeData);
  const set = new Set();
  for (const row of rows) {
    if ((group === 'all' || !group || row.group === group) && (species === 'all' || !species || row.species === species)) {
      set.add(row.product);
    }
  }
  const result = [...set].sort((a, b) => a.localeCompare(b, 'pt-BR'));
  cache.set(key, result);
  return result;
}

export function filterTradeRows(rows, filters = {}, ignore = {}) {
  const skip = Array.isArray(ignore)
    ? key => ignore.includes(key)
    : ignore instanceof Set
      ? key => ignore.has(key)
      : key => Boolean(ignore?.[key]);

  const useYear = !skip('year') && filters.year != null && filters.year !== 'all';
  const useMonth = !skip('month') && filters.month != null && filters.month !== 'all';
  const useGroup = !skip('group') && filters.group && filters.group !== 'all';
  const useSpecies = !skip('species') && filters.species && filters.species !== 'all';
  const useProduct = !skip('product') && filters.product && filters.product !== 'all';
  const useUf = !skip('uf') && filters.uf && filters.uf !== 'all';
  const useCountry = !skip('country') && filters.country && filters.country !== 'all';
  const useFlow = !skip('flow') && filters.flow && filters.flow !== 'all' && filters.flow !== 'balance';

  return rows.filter(row =>
    (!useYear || row.year === +filters.year) &&
    (!useMonth || row.month === +filters.month) &&
    (!useGroup || row.group === filters.group) &&
    (!useSpecies || row.species === filters.species) &&
    (!useProduct || row.product === filters.product) &&
    (!useUf || row.ufCode === filters.uf) &&
    (!useCountry || row.countryName === filters.country) &&
    (!useFlow || row.flow === filters.flow));
}

function accumulateFlows(rows) {
  let exportKg = 0;
  let exportFob = 0;
  let importKg = 0;
  let importFob = 0;
  for (const row of rows) {
    if (row.flow === 'export') {
      exportKg += row.kg;
      exportFob += row.fobUsd;
    } else if (row.flow === 'import') {
      importKg += row.kg;
      importFob += row.fobUsd;
    }
  }
  const balanceKg = exportKg - importKg;
  const balanceFob = exportFob - importFob;
  return {
    export: {
      kg: exportKg,
      tonnes: exportKg / 1000,
      fobUsd: exportFob,
      usdPerKg: exportKg > 0 ? exportFob / exportKg : null,
    },
    import: {
      kg: importKg,
      tonnes: importKg / 1000,
      fobUsd: importFob,
      usdPerKg: importKg > 0 ? importFob / importKg : null,
    },
    balance: {
      kg: balanceKg,
      tonnes: balanceKg / 1000,
      fobUsd: balanceFob,
      tonnesStatus: balanceKg >= 0 ? 'surplus' : 'deficit',
      fobStatus: balanceFob >= 0 ? 'surplus' : 'deficit',
      coverageTonnes: importKg > 0 ? exportKg / importKg : null,
      coverageFob: importFob > 0 ? exportFob / importFob : null,
    },
  };
}

export function tradeKpis(rows, filters, metadata = {}) {
  const sliced = filterTradeRows(rows, filters, {year: true, month: true, flow: true});
  const year = +filters.year;
  const prevYear = year - 1;
  const latestYear = +metadata.latestYear;
  const latestMonth = +metadata.latestMonth;
  const isPartialYear = Number.isFinite(latestYear) && Number.isFinite(latestMonth) && year === latestYear && latestMonth < 12;

  const monthMatch = filters.month !== 'all'
    ? month => month === +filters.month
    : (isPartialYear ? month => month <= latestMonth : () => true);

  const currentRows = sliced.filter(r => r.year === year && monthMatch(r.month));
  const hasPreviousYear = !Array.isArray(metadata.years) || metadata.years.includes(prevYear);
  const previousRows = hasPreviousYear ? sliced.filter(r => r.year === prevYear && monthMatch(r.month)) : [];

  const current = accumulateFlows(currentRows);
  const previous = accumulateFlows(previousRows);
  const activeBalance = filters.metric === 'fobUsd' ? current.balance.fobUsd : current.balance.tonnes;
  current.balance.status = activeBalance >= 0 ? 'surplus' : 'deficit';

  const yoy = (curr, prev) => (hasPreviousYear && prev > 0 ? (curr - prev) / prev : null);
  const comparableLabel = filters.month !== 'all'
    ? `${MONTHS_ABBR[+filters.month - 1]}/${prevYear}`
    : (isPartialYear ? `jan–${MONTHS_ABBR[latestMonth - 1]} de ${prevYear}` : String(prevYear));

  return {
    current,
    previous,
    hasPreviousYear,
    isPartialYear,
    comparableLabel,
    changes: {
      exportTonnes: yoy(current.export.kg, previous.export.kg),
      exportFob: yoy(current.export.fobUsd, previous.export.fobUsd),
      importTonnes: yoy(current.import.kg, previous.import.kg),
      importFob: yoy(current.import.fobUsd, previous.import.fobUsd),
    },
  };
}

export function tradeRanking(rows, dimension, flow = 'balance', metric = 'tonnes') {
  const groups = new Map();
  for (const row of rows) {
    let key;
    let label;
    if (dimension === 'uf') {
      key = row.ufCode;
      label = row.ufName;
    } else if (dimension === 'country') {
      key = row.countryName;
      label = row.countryName;
    } else if (dimension === 'product') {
      key = row.product;
      label = row.product;
    } else if (dimension === 'group') {
      key = row.group;
      label = row.group;
    } else {
      key = row.species;
      label = row.species;
    }

    let acc = groups.get(key);
    if (!acc) {
      acc = {
        key,
        label,
        ...(dimension === 'uf' ? {ufCode: row.ufCode, ufName: row.ufName} : {}),
        ...(dimension === 'country' ? {countryId: row.countryId, countryName: row.countryName} : {}),
        exportKg: 0,
        exportFob: 0,
        importKg: 0,
        importFob: 0,
      };
      groups.set(key, acc);
    }
    if (row.flow === 'export') {
      acc.exportKg += row.kg;
      acc.exportFob += row.fobUsd;
    } else if (row.flow === 'import') {
      acc.importKg += row.kg;
      acc.importFob += row.fobUsd;
    }
  }

  const items = [...groups.values()].map(item => {
    const exportTonnes = item.exportKg / 1000;
    const importTonnes = item.importKg / 1000;
    const balanceKg = item.exportKg - item.importKg;
    const balanceTonnes = balanceKg / 1000;
    const balanceFob = item.exportFob - item.importFob;

    const kg = flow === 'export' ? item.exportKg : flow === 'import' ? item.importKg : balanceKg;
    const tonnes = kg / 1000;
    const fobUsd = flow === 'export' ? item.exportFob : flow === 'import' ? item.importFob : balanceFob;
    const value = metric === 'fobUsd' ? fobUsd : tonnes;
    const itemUsdPerKg = flow === 'export'
      ? (item.exportKg > 0 ? item.exportFob / item.exportKg : null)
      : flow === 'import'
        ? (item.importKg > 0 ? item.importFob / item.importKg : null)
        : null;

    return {
      ...item,
      exportTonnes,
      importTonnes,
      balanceKg,
      balanceTonnes,
      balanceFob,
      kg,
      tonnes,
      fobUsd,
      value,
      usdPerKg: itemUsdPerKg,
      share: null,
    };
  });

  if (flow !== 'balance') {
    const filtered = items.filter(item => item.kg > 0 || item.fobUsd > 0);
    const total = filtered.reduce((sum, item) => sum + item.value, 0);
    for (const item of filtered) item.share = total > 0 ? item.value / total : null;
    return filtered.sort((a, b) => (b.value - a.value) || a.label.localeCompare(b.label, 'pt-BR'));
  }

  return items.sort((a, b) => (Math.abs(b.value) - Math.abs(a.value)) || a.label.localeCompare(b.label, 'pt-BR'));
}

export function tradeSeries(rows, filters, mode = 'balance', metric = 'tonnes', metadata = {}) {
  const allYears = metadata.years ?? [...new Set(rows.map(r => r.year))].sort((a, b) => a - b);
  const start = +filters.start;
  const end = +filters.end;
  const years = allYears.filter(y => y >= start && y <= end);

  const base = filterTradeRows(rows, filters, {
    year: true,
    flow: true,
    ...(mode === 'species' ? {species: true} : {}),
    ...(mode === 'products' ? {product: true} : {}),
    ...(mode === 'countries' ? {country: true} : {}),
  });

  const val = (kg, fobUsd) => (metric === 'fobUsd' ? fobUsd : kg / 1000);

  if (mode === 'balance') {
    const byYear = new Map(years.map(y => [y, {exportKg: 0, exportFob: 0, importKg: 0, importFob: 0}]));
    for (const row of base) {
      const bucket = byYear.get(row.year);
      if (!bucket) continue;
      if (row.flow === 'export') {
        bucket.exportKg += row.kg;
        bucket.exportFob += row.fobUsd;
      } else if (row.flow === 'import') {
        bucket.importKg += row.kg;
        bucket.importFob += row.fobUsd;
      }
    }
    return {
      flow: 'balance',
      rows: years.map(y => {
        const b = byYear.get(y);
        const exp = val(b.exportKg, b.exportFob);
        const imp = val(b.importKg, b.importFob);
        return {year: String(y), xLabel: String(y), tooltipTitle: `Ano: ${y}`, export: exp, import: imp, balance: exp - imp};
      }),
      series: [
        {key: 'export', label: 'Exportação', color: 'var(--c-blue)'},
        {key: 'import', label: 'Importação', color: 'var(--c-ochre)'},
        {key: 'balance', label: 'Saldo', color: 'var(--c-green)'},
      ],
    };
  }

  const activeFlow = mode === 'countries'
    ? (filters.flow === 'import' ? 'import' : 'export')
    : (filters.flow === 'export' ? 'export' : 'import');

  const dim = mode === 'species' ? 'species' : mode === 'products' ? 'product' : 'countryName';
  const flowRows = base.filter(r => r.flow === activeFlow);

  const endRows = flowRows.filter(r => r.year === end);
  const rankSource = endRows.length ? endRows : flowRows;
  const totals = new Map();
  for (const row of rankSource) {
    totals.set(row[dim], (totals.get(row[dim]) ?? 0) + val(row.kg, row.fobUsd));
  }
  const topLabels = [...totals.entries()]
    .filter(([, total]) => total > 0)
    .sort((a, b) => (b[1] - a[1]) || a[0].localeCompare(b[0], 'pt-BR'))
    .slice(0, 5)
    .map(([label]) => label);

  const series = topLabels.map((label, index) => ({
    key: `series${index}`,
    label,
    color: palette[index % palette.length],
  }));

  const labelToKey = new Map(series.map(s => [s.label, s.key]));
  const byYear = new Map(years.map(y => [y, Object.fromEntries(series.map(s => [s.key, 0]))]));
  for (const row of flowRows) {
    const key = labelToKey.get(row[dim]);
    const bucket = key ? byYear.get(row.year) : null;
    if (!bucket) continue;
    bucket[key] += val(row.kg, row.fobUsd);
  }

  return {
    flow: activeFlow,
    rows: years.map(y => ({year: String(y), xLabel: String(y), tooltipTitle: `Ano: ${y}`, ...byYear.get(y)})),
    series,
  };
}

export function tradeMonthlySeries(rows, filters, mode = 'balance', metric = 'tonnes', metadata = {}) {
  const year = +filters.year;
  const prevYear = year - 1;
  const hasPrevYear = !Array.isArray(metadata.years) || metadata.years.includes(prevYear);
  const latestYear = +metadata.latestYear;
  const latestMonth = +metadata.latestMonth;
  const maxMonthForYear = Number.isFinite(latestYear) && Number.isFinite(latestMonth) && year === latestYear
    ? latestMonth
    : 12;

  const base = filterTradeRows(rows, filters, {
    year: true,
    month: true,
    flow: true,
    ...(mode === 'species' ? {species: true} : {}),
    ...(mode === 'products' ? {product: true} : {}),
    ...(mode === 'countries' ? {country: true} : {}),
  });

  const val = (kg, fobUsd) => (metric === 'fobUsd' ? fobUsd : kg / 1000);
  const months = Array.from({length: 12}, (_, i) => i + 1);

  if (mode === 'balance') {
    const curByMonth = new Map(months.map(m => [m, {exportKg: 0, exportFob: 0, importKg: 0, importFob: 0}]));
    const prevByMonth = new Map(months.map(m => [m, {exportKg: 0, exportFob: 0, importKg: 0, importFob: 0}]));
    for (const row of base) {
      const target = row.year === year ? curByMonth.get(row.month) : row.year === prevYear ? prevByMonth.get(row.month) : null;
      if (!target) continue;
      if (row.flow === 'export') {
        target.exportKg += row.kg;
        target.exportFob += row.fobUsd;
      } else if (row.flow === 'import') {
        target.importKg += row.kg;
        target.importFob += row.fobUsd;
      }
    }

    const activeFlow = filters.flow ?? 'balance';
    const series = [];
    if (activeFlow === 'export') {
      series.push({key: 'export', label: `Exportação (${year})`, color: 'var(--c-blue)'});
      if (hasPrevYear) series.push({key: 'prevExport', label: `Exportação (${prevYear})`, color: 'var(--c-slate)', dashed: true});
    } else if (activeFlow === 'import') {
      series.push({key: 'import', label: `Importação (${year})`, color: 'var(--c-ochre)'});
      if (hasPrevYear) series.push({key: 'prevImport', label: `Importação (${prevYear})`, color: 'var(--c-slate)', dashed: true});
    } else {
      series.push({key: 'export', label: `Exportação (${year})`, color: 'var(--c-blue)'});
      series.push({key: 'import', label: `Importação (${year})`, color: 'var(--c-ochre)'});
      series.push({key: 'balance', label: `Saldo (${year})`, color: 'var(--c-green)'});
      if (hasPrevYear) series.push({key: 'prevBalance', label: `Saldo (${prevYear})`, color: 'var(--c-slate)', dashed: true});
    }

    const outRows = months.map(m => {
      const c = curByMonth.get(m);
      const p = prevByMonth.get(m);
      const inBounds = m <= maxMonthForYear;
      const curExp = inBounds ? val(c.exportKg, c.exportFob) : null;
      const curImp = inBounds ? val(c.importKg, c.importFob) : null;
      const curBal = inBounds ? curExp - curImp : null;
      const prevExp = hasPrevYear ? val(p.exportKg, p.exportFob) : null;
      const prevImp = hasPrevYear ? val(p.importKg, p.importFob) : null;
      const prevBal = hasPrevYear ? prevExp - prevImp : null;

      return {
        year: String(year),
        month: m,
        xLabel: MONTHS_TITLE[m - 1],
        tooltipTitle: `${MONTHS_FULL_LOCAL[m - 1]} de ${year}`,
        export: curExp,
        import: curImp,
        balance: curBal,
        prevExport: prevExp,
        prevImport: prevImp,
        prevBalance: prevBal,
      };
    });

    return {flow: activeFlow, rows: outRows, series};
  }

  const activeFlow = mode === 'countries'
    ? (filters.flow === 'import' ? 'import' : 'export')
    : (filters.flow === 'export' ? 'export' : 'import');

  const dim = mode === 'species' ? 'species' : mode === 'products' ? 'product' : 'countryName';
  const yearRows = base.filter(r => r.year === year && r.flow === activeFlow);

  const totals = new Map();
  for (const row of yearRows) {
    totals.set(row[dim], (totals.get(row[dim]) ?? 0) + val(row.kg, row.fobUsd));
  }
  const topLabels = [...totals.entries()]
    .filter(([, total]) => total > 0)
    .sort((a, b) => (b[1] - a[1]) || a[0].localeCompare(b[0], 'pt-BR'))
    .slice(0, 5)
    .map(([label]) => label);

  const series = topLabels.map((label, index) => ({
    key: `series${index}`,
    label,
    color: palette[index % palette.length],
  }));

  const labelToKey = new Map(series.map(s => [s.label, s.key]));
  const byMonth = new Map(months.map(m => [
    m,
    Object.fromEntries(series.map(s => [s.key, m <= maxMonthForYear ? 0 : null])),
  ]));

  for (const row of yearRows) {
    if (row.month > maxMonthForYear) continue;
    const key = labelToKey.get(row[dim]);
    const bucket = key ? byMonth.get(row.month) : null;
    if (!bucket) continue;
    bucket[key] += val(row.kg, row.fobUsd);
  }

  return {
    flow: activeFlow,
    rows: months.map(m => ({
      year: String(year),
      month: m,
      xLabel: MONTHS_TITLE[m - 1],
      tooltipTitle: `${MONTHS_FULL_LOCAL[m - 1]} de ${year}`,
      ...byMonth.get(m),
    })),
    series,
  };
}

export function tradeHubSummary(rows, metadata = {}) {
  const year = +metadata.latestYear;
  const month = +metadata.latestMonth;
  const monthName = metadata.latestMonthName ?? MONTHS_FULL_LOCAL[month - 1] ?? String(month);
  const current = new Map();
  const previous = new Map();

  for (const row of rows) {
    if (row.flow !== 'export' || row.group !== 'Piscicultura' || row.month !== month) continue;
    if (row.year === year) {
      const acc = current.get(row.species) ?? {species: row.species, kg: 0, fobUsd: 0};
      acc.kg += row.kg;
      acc.fobUsd += row.fobUsd;
      current.set(row.species, acc);
    } else if (row.year === year - 1) {
      const acc = previous.get(row.species) ?? {kg: 0, fobUsd: 0};
      acc.kg += row.kg;
      acc.fobUsd += row.fobUsd;
      previous.set(row.species, acc);
    }
  }

  const hasPreviousYear = !Array.isArray(metadata.years) || metadata.years.includes(year - 1);
  const items = [...current.values()]
    .filter(item => item.fobUsd > 0)
    .sort((a, b) => (b.fobUsd - a.fobUsd) || a.species.localeCompare(b.species, 'pt-BR'))
    .map(item => {
      const prevFobUsd = previous.get(item.species)?.fobUsd ?? 0;
      return {
        species: item.species,
        kg: item.kg,
        tonnes: item.kg / 1000,
        fobUsd: item.fobUsd,
        prevFobUsd,
        yoyChange: hasPreviousYear && prevFobUsd > 0 ? (item.fobUsd - prevFobUsd) / prevFobUsd : null,
      };
    });

  const totalKg = items.reduce((s, item) => s + item.kg, 0);
  const totalFob = items.reduce((s, item) => s + item.fobUsd, 0);
  const prevTotalFob = [...previous.values()].reduce((s, item) => s + item.fobUsd, 0);

  return {
    year,
    month,
    monthName,
    items,
    total: {
      kg: totalKg,
      tonnes: totalKg / 1000,
      fobUsd: totalFob,
      prevFobUsd: prevTotalFob,
      yoyChange: hasPreviousYear && prevTotalFob > 0 ? (totalFob - prevTotalFob) / prevTotalFob : null,
    },
  };
}
