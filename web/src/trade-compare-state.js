export const PIVOT_DIMENSIONS = [
  {key: 'group', label: 'Grupo'},
  {key: 'species', label: 'Espécie'},
  {key: 'product', label: 'Produto'},
  {key: 'uf', label: 'Estado/UF'},
  {key: 'country', label: 'País'},
];

export const VALID_DIM_KEYS = PIVOT_DIMENSIONS.map(d => d.key);

function parseList(input, parseItem = v => v) {
  if (Array.isArray(input)) return input.map(parseItem);
  if (typeof input === 'string' && input.trim()) {
    return input.split(',').map(v => parseItem(v.trim()));
  }
  return [];
}

/**
 * Default filters for the parallel comparative foreign-trade page.
 */
export function defaultCompareFilters(tradeData) {
  const allYears = [...tradeData.dictionaries.years].sort((a, b) => a - b);
  const latestYear = tradeData.metadata?.latestYear && allYears.includes(tradeData.metadata.latestYear)
    ? tradeData.metadata.latestYear
    : allYears.at(-1);
  const years = allYears.includes(latestYear - 1) ? [latestYear - 1, latestYear] : [latestYear];

  return {
    years,
    month: 'all',
    comparable: true,
    groups: [...tradeData.dictionaries.groups],
    metric: 'tonnes',
    barMode: 'group',
    lineFlow: 'balance',
    granularity: 'annual',
    cols: ['group', 'species'],
    tableFlow: 'balance',
    sortKey: 'latest',
    sortDir: 'desc',
  };
}

/**
 * Normalizes and validates comparative trade filters from UI controls or URL parameters.
 */
export function normalizeCompareFilters(input = {}, tradeData) {
  const defaults = defaultCompareFilters(tradeData);
  const dictYears = [...tradeData.dictionaries.years].sort((a, b) => a - b);
  const yearSet = new Set(dictYears);
  const dictGroups = tradeData.dictionaries.groups;
  const groupSet = new Set(dictGroups);

  let years = [...new Set(parseList(input.years, Number).filter(y => yearSet.has(y)))].sort((a, b) => a - b);
  if (!years.length) years = [...defaults.years];
  if (years.length > 4) years = years.slice(-4);

  let month = defaults.month;
  if (input.month === 'all' || input.month === '' || input.month == null) {
    month = 'all';
  } else {
    const m = Number(input.month);
    if (Number.isInteger(m) && m >= 1 && m <= 12) month = m;
  }

  let comparable = defaults.comparable;
  if (input.comparable === false || input.comparable === '0' || input.comparable === 'false') {
    comparable = false;
  } else if (input.comparable === true || input.comparable === '1' || input.comparable === 'true') {
    comparable = true;
  }

  const parsedGroups = new Set(parseList(input.groups, String).filter(g => groupSet.has(g)));
  const groups = dictGroups.filter(g => parsedGroups.has(g));
  const finalGroups = groups.length ? groups : [...defaults.groups];

  const cols = [];
  for (const key of parseList(input.cols, String)) {
    if (VALID_DIM_KEYS.includes(key) && !cols.includes(key)) cols.push(key);
  }
  const finalCols = cols.length ? cols.slice(0, VALID_DIM_KEYS.length) : [...defaults.cols];

  const metric = input.metric === 'fobUsd' ? 'fobUsd' : 'tonnes';
  const barMode = ['group', 'year'].includes(input.barMode) ? input.barMode : defaults.barMode;
  const lineFlow = ['balance', 'export', 'import'].includes(input.lineFlow) ? input.lineFlow : defaults.lineFlow;
  const granularity = input.granularity === 'monthly' ? 'monthly' : 'annual';
  const tableFlow = ['balance', 'export', 'import', 'all'].includes(input.tableFlow) ? input.tableFlow : defaults.tableFlow;
  const sortKey = typeof input.sortKey === 'string' && input.sortKey ? input.sortKey : defaults.sortKey;
  const sortDir = input.sortDir === 'asc' ? 'asc' : 'desc';

  return {
    years,
    month,
    comparable,
    groups: finalGroups,
    metric,
    barMode,
    lineFlow,
    granularity,
    cols: finalCols,
    tableFlow,
    sortKey,
    sortDir,
  };
}
