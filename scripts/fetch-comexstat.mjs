import {readFile, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const API_BASE = 'https://api-comexstat.mdic.gov.br';
const START_YEAR = 2020;
const CHUNK_SIZE = 60;
const REQUEST_DELAY_MS = 350;

const MONTHS_PT = [
  'Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho',
  'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro',
];

const BRAZIL_UFS = new Map([
  ['acre', 'AC'], ['alagoas', 'AL'], ['amapa', 'AP'], ['amazonas', 'AM'],
  ['bahia', 'BA'], ['ceara', 'CE'], ['distrito federal', 'DF'], ['espirito santo', 'ES'],
  ['goias', 'GO'], ['maranhao', 'MA'], ['mato grosso', 'MT'], ['mato grosso do sul', 'MS'],
  ['minas gerais', 'MG'], ['para', 'PA'], ['paraiba', 'PB'], ['parana', 'PR'],
  ['pernambuco', 'PE'], ['piaui', 'PI'], ['rio de janeiro', 'RJ'], ['rio grande do norte', 'RN'],
  ['rio grande do sul', 'RS'], ['rondonia', 'RO'], ['roraima', 'RR'], ['santa catarina', 'SC'],
  ['sao paulo', 'SP'], ['sergipe', 'SE'], ['tocantins', 'TO'],
]);

const SPECIAL_UFS = new Map([
  ['consumo de bordo', 'CB'],
  ['estados diversos - cafe', 'ED'],
  ['exterior', 'EX'],
  ['mercadoria nacionalizada', 'MN'],
  ['nao declarada', 'ND'],
  ['reexportacao', 'RE'],
  ['zona nao declarada', 'ZN'],
]);

const normalizeKey = value => String(value ?? '')
  .normalize('NFD')
  .replace(/[\u0300-\u036f]/g, '')
  .trim()
  .toLowerCase();

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function requestJson(path, options = {}, attempt = 1) {
  const url = `${API_BASE}${path}`;
  try {
    const response = await fetch(url, {
      ...options,
      headers: {
        Accept: 'application/json',
        ...(options.body ? {'Content-Type': 'application/json'} : {}),
        ...options.headers,
      },
    });
    if ((response.status === 429 || response.status >= 500) && attempt < 4) {
      await sleep(750 * 2 ** (attempt - 1));
      return requestJson(path, options, attempt + 1);
    }
    if (!response.ok) {
      const text = await response.text().catch(() => '');
      throw new Error(`HTTP ${response.status} em ${path}: ${text.slice(0, 200)}`);
    }
    return response.json();
  } catch (error) {
    if (attempt < 4 && !/HTTP 4\d\d/.test(error.message)) {
      await sleep(750 * 2 ** (attempt - 1));
      return requestJson(path, options, attempt + 1);
    }
    throw error;
  }
}

function extractFilterList(payload) {
  if (Array.isArray(payload?.data?.[0])) return payload.data[0];
  if (Array.isArray(payload?.data?.list)) return payload.data.list;
  if (Array.isArray(payload?.data)) return payload.data;
  throw new Error('Formato inesperado na resposta de filtros da API ComexStat.');
}

function resolveUfEntry(name, idFallback = '') {
  const key = normalizeKey(name);
  if (BRAZIL_UFS.has(key)) return {code: BRAZIL_UFS.get(key), name, isOfficialUf: true};
  if (SPECIAL_UFS.has(key)) return {code: SPECIAL_UFS.get(key), name, isOfficialUf: false};
  return {code: `X${String(idFallback || key.slice(0, 2)).toUpperCase()}`, name, isOfficialUf: false};
}

function chunkArray(items, size) {
  const chunks = [];
  for (let i = 0; i < items.length; i += size) chunks.push(items.slice(i, i + size));
  return chunks;
}

async function main() {
  const clsPath = join(ROOT, 'data', 'comex-ncm-classification.json');
  const classification = JSON.parse(await readFile(clsPath, 'utf8'));

  console.log('Consultando metadados e dicionários oficiais na API ComexStat...');
  const [updatedResp, statesResp, countriesResp] = await Promise.all([
    requestJson('/general/dates/updated'),
    requestJson('/general/filters/state?language=pt'),
    requestJson('/general/filters/country?language=pt'),
  ]);

  const updatedAt = String(updatedResp.data.updated);
  const latestYear = Number(updatedResp.data.year);
  const latestMonth = Number(updatedResp.data.monthNumber);
  const latestMonthName = MONTHS_PT[latestMonth - 1] ?? String(latestMonth);

  const stateDictByName = new Map();
  for (const item of extractFilterList(statesResp)) {
    stateDictByName.set(normalizeKey(item.text), resolveUfEntry(item.text, item.id));
  }
  const countryIdByName = new Map();
  for (const item of extractFilterList(countriesResp)) {
    countryIdByName.set(normalizeKey(item.text), String(item.id));
  }

  const aggregated = new Map();
  const years = Array.from({length: latestYear - START_YEAR + 1}, (_, i) => START_YEAR + i);

  for (const flow of ['export', 'import']) {
    const byNcm = new Map(classification[flow].map(entry => [String(entry.ncm).padStart(8, '0'), entry]));
    const ncms = [...byNcm.keys()];
    const chunks = chunkArray(ncms, CHUNK_SIZE);

    for (const year of years) {
      for (const ncmBatch of chunks) {
        const resp = await requestJson('/general?language=pt', {
          method: 'POST',
          body: JSON.stringify({
            flow,
            monthDetail: true,
            period: {from: `${year}-01`, to: `${year}-12`},
            filters: [{filter: 'ncm', values: ncmBatch}],
            details: ['ncm', 'country', 'state'],
            metrics: ['metricFOB', 'metricKG'],
          }),
        });

        const rows = resp?.data?.list ?? [];
        for (const item of rows) {
          const ncm = String(item.coNcm ?? '').padStart(8, '0');
          const mapping = byNcm.get(ncm);
          if (!mapping) continue;
          const rowYear = Number(item.year);
          const rowMonth = Number(item.monthNumber);
          const kg = Math.round(Number(item.metricKG) || 0);
          const fobUsd = Math.round(Number(item.metricFOB) || 0);
          if (kg <= 0 && fobUsd <= 0) continue;

          const ufName = String(item.state || 'Não Declarada').trim();
          const ufInfo = stateDictByName.get(normalizeKey(ufName)) ?? resolveUfEntry(ufName);
          const countryName = String(item.country || 'A Designar').trim();
          const countryId = countryIdByName.get(normalizeKey(countryName)) ?? '';

          const key = `${rowYear}|${rowMonth}|${flow}|${mapping.group}|${mapping.species}|${mapping.product}|${ufInfo.code}|${countryName}`;
          const prev = aggregated.get(key);
          if (prev) {
            prev.kg += kg;
            prev.fobUsd += fobUsd;
          } else {
            aggregated.set(key, {
              year: rowYear,
              month: rowMonth,
              flow,
              group: mapping.group,
              species: mapping.species,
              product: mapping.product,
              ufCode: ufInfo.code,
              ufName: ufInfo.name,
              isOfficialUf: ufInfo.isOfficialUf,
              countryId,
              countryName,
              kg,
              fobUsd,
            });
          }
        }
        await sleep(REQUEST_DELAY_MS);
      }
    }
    console.log(`Fluxo ${flow} concluído (${years[0]}–${latestYear}).`);
  }

  const records = [...aggregated.values()].filter(r => r.kg > 0 || r.fobUsd > 0);
  const months = Array.from({length: 12}, (_, i) => i + 1);
  const flows = ['export', 'import'];

  const groupSet = new Set(records.map(r => r.group));
  const groups = [
    ...(groupSet.has('Piscicultura') ? ['Piscicultura'] : []),
    ...[...groupSet].filter(g => g !== 'Piscicultura').sort((a, b) => a.localeCompare(b, 'pt-BR')),
  ];

  const species = [...new Set(records.map(r => r.species))].sort((a, b) => a.localeCompare(b, 'pt-BR'));
  const products = [...new Set(records.map(r => r.product))].sort((a, b) => a.localeCompare(b, 'pt-BR'));

  const ufMap = new Map();
  for (const r of records) {
    if (!ufMap.has(r.ufCode)) ufMap.set(r.ufCode, {code: r.ufCode, name: r.ufName, isOfficialUf: r.isOfficialUf});
  }
  const ufs = [...ufMap.values()]
    .sort((a, b) => {
      if (a.isOfficialUf !== b.isOfficialUf) return a.isOfficialUf ? -1 : 1;
      return a.name.localeCompare(b.name, 'pt-BR');
    })
    .map(({code, name}) => ({code, name}));

  const countryMap = new Map();
  for (const r of records) {
    if (!countryMap.has(r.countryName)) countryMap.set(r.countryName, {id: r.countryId, name: r.countryName});
  }
  const countries = [...countryMap.values()].sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));

  const yearIndex = new Map(years.map((y, i) => [y, i]));
  const monthIndex = new Map(months.map((m, i) => [m, i]));
  const flowIndex = new Map(flows.map((f, i) => [f, i]));
  const groupIndex = new Map(groups.map((g, i) => [g, i]));
  const speciesIndex = new Map(species.map((s, i) => [s, i]));
  const productIndex = new Map(products.map((p, i) => [p, i]));
  const ufIndex = new Map(ufs.map((u, i) => [u.code, i]));
  const countryIndex = new Map(countries.map((c, i) => [c.name, i]));

  const compactRows = records
    .map(r => [
      yearIndex.get(r.year),
      monthIndex.get(r.month),
      flowIndex.get(r.flow),
      groupIndex.get(r.group),
      speciesIndex.get(r.species),
      productIndex.get(r.product),
      ufIndex.get(r.ufCode),
      countryIndex.get(r.countryName),
      r.kg,
      r.fobUsd,
    ])
    .sort((a, b) => (a[0] - b[0]) || (a[1] - b[1]) || (a[2] - b[2]) || (a[3] - b[3]) || (a[4] - b[4]) || (a[5] - b[5]) || (a[6] - b[6]) || (a[7] - b[7]));

  const output = {
    id: 'comercio-exterior',
    generatedAt: new Date().toISOString(),
    metadata: {
      updatedAt,
      latestYear,
      latestMonth,
      latestMonthName,
      years,
      availableGroups: classification.availableGroups,
      plannedGroups: classification.plannedGroups,
      differencesFromSpreadsheet: classification.differencesFromSpreadsheet,
      recordCount: compactRows.length,
      ncmCounts: {
        import: classification.import.length,
        export: classification.export.length,
        exportPiscicultura: classification.export.filter(x => x.group === 'Piscicultura').length,
        exportReexportacao: classification.export.filter(x => x.group === 'Reexportação').length,
        excludedFromPisciculturaExport: classification.excludedFromPisciculturaExport.length,
      },
    },
    source: {
      label: 'MDIC · Comex Stat · Comércio exterior da aquicultura',
      provider: 'Ministério do Desenvolvimento, Indústria, Comércio e Serviços (MDIC) / Embrapa Pesca e Aquicultura',
      executedAt: updatedAt,
      metricDefinitions: [
        {label: 'Quantidade (t)', definition: 'Peso líquido em quilogramas (metricKG) convertido para toneladas (kg / 1.000).'},
        {label: 'Valor FOB (US$)', definition: 'Valor estatístico em dólares americanos (metricFOB), Free On Board.'},
        {label: 'Preço médio (US$/kg)', definition: 'Razão de somas entre valor FOB total e peso líquido total em quilogramas (US$ FOB / kg).'},
        {label: 'Saldo da balança comercial', definition: 'Diferença entre Exportação e Importação (Superávit quando positivo, Déficit quando negativo).'},
      ],
      caveats: [
        `Dados de ${latestYear} são parciais até ${latestMonthName}, conforme atualização oficial do Comex Stat em ${updatedAt.split('-').reverse().join('/')}.`,
        'Nesta etapa, a base cobre os grupos Piscicultura (importação e exportação) e Reexportação (salmões exportados). Os demais grupos (Camarões, Ostras e Mexilhões, Peixes e Ostras vivos, Pesca e Algas) serão incorporados após definição das respectivas tabelas NCM.',
        ...classification.differencesFromSpreadsheet,
        'Registros com UF "Não Declarada" (ou categorias especiais de despacho) e países como "A Designar" são preservados separadamente nos rankings e totais.',
      ],
      evidenceFlow: [
        {title: 'Extração na API', detail: `Consultas por ano (${START_YEAR}–${latestYear}) e fluxo (export/import) no endpoint POST /general da API oficial Comex Stat com detalhamento ncm, country e state.`},
        {title: 'Classificação NCM', detail: 'Aplicação de data/comex-ncm-classification.json derivada de "NCMs utilizados no Informe COMEX Piscicultura_Embrapa.xlsx" com ajustes documentados para conciliação com o painel CIAqui/Tableau.'},
        {title: 'Agregação e unidades', detail: 'Soma inteira por (ano, mês, fluxo, grupo, espécie, produto, UF, país); cálculo de toneladas (kg / 1.000) e US$/kg em tempo de exibição sem arredondamentos intermediários.'},
      ],
      files: ['data/comex-ncm-classification.json'],
      links: [
        {label: 'Comex Stat · MDIC', href: 'https://comexstat.mdic.gov.br/'},
        {label: 'API Comex Stat', href: 'https://api-comexstat.mdic.gov.br/docs'},
      ],
    },
    dictionaries: {years, months, flows, groups, species, products, ufs, countries},
    rows: compactRows,
  };

  const outPath = join(ROOT, 'data', 'comercio-exterior.json');
  const jsonText = JSON.stringify(output);
  await writeFile(outPath, jsonText, 'utf8');

  console.log(`\nArquivo gerado: ${outPath}`);
  console.log(`Registros: ${compactRows.length} | Tamanho: ${(Buffer.byteLength(jsonText) / 1024).toFixed(1)} KB`);
  console.log(`Anos: ${years[0]}–${latestYear} (corte ${latestMonthName}/${latestYear}, atualizado em ${updatedAt})`);
  console.log(`Espécies (${species.length}): ${species.join(', ')}`);
  console.log(`Produtos (${products.length}): ${products.join(', ')}`);
  console.log(`UFs (${ufs.length}): ${ufs.map(u => u.code).join(', ')} | Países: ${countries.length}`);

  // Reconciliation summary
  const sumBy = (pred, dimKey) => {
    const map = new Map();
    for (const r of records) {
      if (!pred(r)) continue;
      const k = r[dimKey];
      const cur = map.get(k) ?? {kg: 0, fobUsd: 0};
      cur.kg += r.kg;
      cur.fobUsd += r.fobUsd;
      map.set(k, cur);
    }
    return map;
  };

  console.log('\n=== Conciliação 2026-10 Exportação Piscicultura (Hub Variação das Exportações, US$ FOB) ===');
  const octExp = sumBy(r => r.year === 2026 && r.month === 10 && r.flow === 'export' && r.group === 'Piscicultura', 'species');
  for (const [sp, v] of [...octExp.entries()].sort((a, b) => b[1].fobUsd - a[1].fobUsd)) {
    console.log(`  ${sp}: US$ ${v.fobUsd.toLocaleString('pt-BR')} (${(v.kg / 1000).toFixed(1)} t)`);
  }

  console.log('\n=== Conciliação 2026-07 Importação Piscicultura (Tableau Por espécies, t) ===');
  const julImp = sumBy(r => r.year === 2026 && r.month === 7 && r.flow === 'import' && r.group === 'Piscicultura', 'species');
  for (const [sp, v] of [...julImp.entries()].sort((a, b) => b[1].kg - a[1].kg)) {
    console.log(`  ${sp}: ${(v.kg / 1000).toFixed(1)} t`);
  }

  console.log('\n=== Conciliação 2026-09 Balança Piscicultura (Tableau Balança Comercial, t) ===');
  const sepExp = records.filter(r => r.year === 2026 && r.month === 9 && r.flow === 'export' && r.group === 'Piscicultura').reduce((s, r) => s + r.kg, 0);
  const sepImp = records.filter(r => r.year === 2026 && r.month === 9 && r.flow === 'import' && r.group === 'Piscicultura').reduce((s, r) => s + r.kg, 0);
  console.log(`  Exportação: ${(sepExp / 1000).toFixed(1)} t | Importação: ${(sepImp / 1000).toFixed(1)} t | Saldo: ${((sepExp - sepImp) / 1000).toFixed(1)} t`);
}

main().catch(err => {
  console.error(err);
  process.exitCode = 1;
});
