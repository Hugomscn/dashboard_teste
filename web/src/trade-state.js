import {normalizeYearRange} from './year-range.js';
import {availableProductsForScope, availableSpeciesForGroup} from './trade-model.js';

export const MONTH_SHORT = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];
export const MONTH_FULL = [
  'Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho',
  'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro',
];

export const tradeFlows = {
  balance: 'Balança Comercial',
  export: 'Exportação',
  import: 'Importação',
};

export function defaultTradeFilters(tradeData) {
  const years = tradeData.dictionaries.years;
  const minYear = Math.min(...years);
  const maxYear = Math.max(...years);
  const meta = tradeData.metadata ?? {};
  const defaultGroup = tradeData.dictionaries.groups.includes('Piscicultura') ? 'Piscicultura' : 'all';
  return {
    year: meta.latestYear && years.includes(meta.latestYear) ? meta.latestYear : maxYear,
    month: meta.latestMonth >= 1 && meta.latestMonth <= 12 ? meta.latestMonth : 12,
    start: minYear,
    end: maxYear,
    group: defaultGroup,
    species: 'all',
    product: 'all',
    uf: 'all',
    country: 'all',
    flow: 'balance',
    metric: 'tonnes',
    seriesMode: 'balance',
    granularity: 'annual',
  };
}

export function normalizeTradeFilters(input = {}, tradeData) {
  const defaults = defaultTradeFilters(tradeData);
  const {years, groups, ufs, countries} = tradeData.dictionaries;
  const year = years.includes(+input.year) ? +input.year : defaults.year;
  const {start, end} = normalizeYearRange(input.start ?? defaults.start, input.end ?? defaults.end, years);

  let month = defaults.month;
  if (input.month === 'all') {
    month = 'all';
  } else if (input.month != null && input.month !== '') {
    const m = Number(input.month);
    if (Number.isInteger(m) && m >= 1 && m <= 12) month = m;
  }

  const group = input.group === 'all' ? 'all' : (groups.includes(input.group) ? input.group : defaults.group);
  const validSpecies = availableSpeciesForGroup(tradeData, group);
  const species = input.species && validSpecies.includes(input.species) ? input.species : 'all';

  const validProducts = availableProductsForScope(tradeData, group, species);
  const product = input.product && validProducts.includes(input.product) ? input.product : 'all';

  const ufCodes = new Set(ufs.map(u => u.code));
  const uf = input.uf && ufCodes.has(input.uf) ? input.uf : 'all';

  const countryNames = new Set(countries.map(c => c.name));
  const country = input.country && countryNames.has(input.country) ? input.country : 'all';

  const flow = ['balance', 'export', 'import'].includes(input.flow) ? input.flow : defaults.flow;
  const metric = input.metric === 'fobUsd' ? 'fobUsd' : 'tonnes';
  const seriesMode = ['balance', 'species', 'countries', 'products'].includes(input.seriesMode) ? input.seriesMode : defaults.seriesMode;
  const granularity = input.granularity === 'monthly' ? 'monthly' : 'annual';

  return {year, month, start, end, group, species, product, uf, country, flow, metric, seriesMode, granularity};
}
