import {mkdir, readFile, writeFile} from 'node:fs/promises';
import {existsSync} from 'node:fs';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const GEO_URL = 'https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_50m_admin_0_countries.geojson';
const VIEW_WIDTH = 800;
const VIEW_HEIGHT = 400;
const PAD = 12;

// Clamped Miller Cylindrical projection (maintained per user specification).
function millerProject([lon, lat]) {
  const clampedLat = Math.max(-56, Math.min(82, lat));
  const x = (lon * Math.PI) / 180;
  const latRad = (clampedLat * Math.PI) / 180;
  const y = -1.25 * Math.log(Math.tan(Math.PI / 4 + 0.4 * latRad));
  return [x, y];
}

const MIN_X = millerProject([-180, 0])[0];
const MAX_X = millerProject([180, 0])[0];
const MIN_Y = millerProject([0, 82])[1];
const MAX_Y = millerProject([0, -56])[1];
const SCALE = Math.min((VIEW_WIDTH - PAD * 2) / (MAX_X - MIN_X), (VIEW_HEIGHT - PAD * 2) / (MAX_Y - MIN_Y));
const OFFSET_X = (VIEW_WIDTH - (MAX_X - MIN_X) * SCALE) / 2;
const OFFSET_Y = (VIEW_HEIGHT - (MAX_Y - MIN_Y) * SCALE) / 2;

function toSvgPoint(lonLat) {
  const [mx, my] = millerProject(lonLat);
  return [
    OFFSET_X + (mx - MIN_X) * SCALE,
    OFFSET_Y + (my - MIN_Y) * SCALE,
  ];
}

function perpDistSq(p, a, b) {
  let dx = b[0] - a[0];
  let dy = b[1] - a[1];
  if (dx !== 0 || dy !== 0) {
    const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy)));
    dx = p[0] - (a[0] + t * dx);
    dy = p[1] - (a[1] + t * dy);
    return dx * dx + dy * dy;
  }
  dx = p[0] - a[0];
  dy = p[1] - a[1];
  return dx * dx + dy * dy;
}

function simplifyDp(points, eps) {
  if (points.length <= 4) return points;
  const epsSq = eps * eps;
  const keep = new Uint8Array(points.length);
  keep[0] = 1;
  keep[points.length - 1] = 1;
  const stack = [[0, points.length - 1]];
  while (stack.length) {
    const [start, end] = stack.pop();
    let maxDist = 0;
    let index = -1;
    for (let i = start + 1; i < end; i++) {
      const d = perpDistSq(points[i], points[start], points[end]);
      if (d > maxDist) {
        maxDist = d;
        index = i;
      }
    }
    if (maxDist > epsSq && index > start) {
      keep[index] = 1;
      stack.push([start, index], [index, end]);
    }
  }
  const out = [];
  for (let i = 0; i < points.length; i++) {
    if (keep[i]) out.push(points[i]);
  }
  return out.length >= 3 ? out : points.slice(0, 3);
}

function ringCentroidAndArea(ring) {
  if (!ring.length) return {area: 0, cx: 0, cy: 0};
  let doubleArea = 0;
  let cxSum = 0;
  let cySum = 0;
  for (let i = 0; i < ring.length; i++) {
    const [x0, y0] = ring[i];
    const [x1, y1] = ring[(i + 1) % ring.length];
    const cross = x0 * y1 - x1 * y0;
    doubleArea += cross;
    cxSum += (x0 + x1) * cross;
    cySum += (y0 + y1) * cross;
  }
  const area = Math.abs(doubleArea) / 2;
  if (Math.abs(doubleArea) < 1e-6) {
    const avgX = ring.reduce((s, p) => s + p[0], 0) / ring.length;
    const avgY = ring.reduce((s, p) => s + p[1], 0) / ring.length;
    return {area: 0, cx: Number(avgX.toFixed(1)), cy: Number(avgY.toFixed(1))};
  }
  return {
    area,
    cx: Number((cxSum / (3 * doubleArea)).toFixed(1)),
    cy: Number((cySum / (3 * doubleArea)).toFixed(1)),
  };
}

function buildSvgPath(polygons, eps) {
  const ringsInfo = [];
  for (const polygon of polygons) {
    for (let rIdx = 0; rIdx < polygon.length; rIdx++) {
      const rawRing = polygon[rIdx];
      // Split across antimeridian jumps if any exist
      const segments = [[]];
      for (let i = 0; i < rawRing.length; i++) {
        if (i > 0 && Math.abs(rawRing[i][0] - rawRing[i - 1][0]) > 180) {
          segments.push([]);
        }
        segments[segments.length - 1].push(toSvgPoint(rawRing[i]));
      }
      for (const seg of segments) {
        if (seg.length < 3) continue;
        const simplified = simplifyDp(seg, eps).map(([x, y]) => [Number(x.toFixed(1)), Number(y.toFixed(1))]);
        const stats = ringCentroidAndArea(simplified);
        ringsInfo.push({ring: simplified, isOuter: rIdx === 0, ...stats});
      }
    }
  }
  if (!ringsInfo.length) return {path: '', bestRing: {area: 0, cx: 0, cy: 0}, points: []};

  const maxArea = Math.max(...ringsInfo.map(r => r.area));
  // Drop tiny islands (< 0.45 px^2) only when the feature already has meaningful larger polygons
  const kept = maxArea > 4
    ? ringsInfo.filter(r => r.area >= 0.45 || r.area === maxArea)
    : ringsInfo;

  let bestRing = {area: -1, cx: 0, cy: 0};
  const pathParts = [];
  const allPts = [];
  for (const r of kept) {
    if (r.isOuter && r.area > bestRing.area) bestRing = {area: r.area, cx: r.cx, cy: r.cy};
    const cmd = r.ring.map(([x, y], idx) => `${idx === 0 ? 'M' : 'L'}${x},${y}`).join(' ') + ' Z';
    pathParts.push(cmd);
    allPts.push(...r.ring);
  }
  return {path: pathParts.join(' '), bestRing, points: allPts};
}

const IBGE_UF = {
  '11': ['RO', 'Rondônia'], '12': ['AC', 'Acre'], '13': ['AM', 'Amazonas'], '14': ['RR', 'Roraima'],
  '15': ['PA', 'Pará'], '16': ['AP', 'Amapá'], '17': ['TO', 'Tocantins'], '21': ['MA', 'Maranhão'],
  '22': ['PI', 'Piauí'], '23': ['CE', 'Ceará'], '24': ['RN', 'Rio Grande do Norte'], '25': ['PB', 'Paraíba'],
  '26': ['PE', 'Pernambuco'], '27': ['AL', 'Alagoas'], '28': ['SE', 'Sergipe'], '29': ['BA', 'Bahia'],
  '31': ['MG', 'Minas Gerais'], '32': ['ES', 'Espírito Santo'], '33': ['RJ', 'Rio de Janeiro'], '35': ['SP', 'São Paulo'],
  '41': ['PR', 'Paraná'], '42': ['SC', 'Santa Catarina'], '43': ['RS', 'Rio Grande do Sul'],
  '50': ['MS', 'Mato Grosso do Sul'], '51': ['MT', 'Mato Grosso'], '52': ['GO', 'Goiás'], '53': ['DF', 'Distrito Federal'],
};

const ISO3_TO_PT = {
  ABW: 'Aruba', AFG: 'Afeganistão', AGO: 'Angola', ALB: 'Albânia', AND: 'Andorra', ARE: 'Emirados Árabes Unidos',
  ARG: 'Argentina', ARM: 'Armênia', ATG: 'Antígua e Barbuda', AUS: 'Austrália', AUT: 'Áustria', AZE: 'Azerbaijão',
  BDI: 'Burundi', BEL: 'Bélgica', BEN: 'Benin', BFA: 'Burkina Faso', BGD: 'Bangladesh', BGR: 'Bulgária',
  BHR: 'Barein', BHS: 'Bahamas', BIH: 'Bósnia-Herzegovina', BLR: 'Belarus', BLZ: 'Belize', BMU: 'Bermudas',
  BOL: 'Bolívia', BRA: 'Brasil', BRB: 'Barbados', BRN: 'Brunei', BTN: 'Butão', BWA: 'Botsuana',
  CAF: 'República Centro-Africana', CAN: 'Canadá', CHE: 'Suíça', CHL: 'Chile', CHN: 'China', CIV: 'Costa do Marfim',
  CMR: 'Camarões', COD: 'República Democrática do Congo', COG: 'Congo', COK: 'Ilhas Cook', COL: 'Colômbia',
  COM: 'Comores', CPV: 'Cabo Verde', CRI: 'Costa Rica', CUB: 'Cuba', CUW: 'Curaçao', CYM: 'Ilhas Cayman',
  CYN: 'Chipre do Norte', CYP: 'Chipre', CZE: 'República Tcheca', DEU: 'Alemanha', DJI: 'Djibuti', DMA: 'Dominica',
  DNK: 'Dinamarca', DOM: 'República Dominicana', DZA: 'Argélia', ECU: 'Equador', EGY: 'Egito', ERI: 'Eritreia',
  ESH: 'Saara Ocidental', ESP: 'Espanha', EST: 'Estônia', ETH: 'Etiópia', FIN: 'Finlândia', FJI: 'Fiji',
  FLK: 'Ilhas Falkland (Malvinas)', FRA: 'França', FRO: 'Ilhas Faroe', GAB: 'Gabão', GBR: 'Reino Unido',
  GEO: 'Geórgia', GHA: 'Gana', GIN: 'Guiné', GMB: 'Gâmbia', GNB: 'Guiné-Bissau', GNQ: 'Guiné Equatorial',
  GRC: 'Grécia', GRD: 'Granada', GRL: 'Groenlândia', GTM: 'Guatemala', GUY: 'Guiana', HKG: 'Hong Kong',
  HND: 'Honduras', HRV: 'Croácia', HTI: 'Haiti', HUN: 'Hungria', IDN: 'Indonésia', IMN: 'Ilha de Man',
  IND: 'Índia', IRL: 'Irlanda', IRN: 'Irã', IRQ: 'Iraque', ISL: 'Islândia', ISR: 'Israel', ITA: 'Itália',
  JAM: 'Jamaica', JOR: 'Jordânia', JPN: 'Japão', KAZ: 'Cazaquistão', KEN: 'Quênia', KGZ: 'Quirguistão',
  KHM: 'Camboja', KNA: 'São Cristóvão e Névis', KOR: 'Coreia do Sul', KOS: 'Kosovo', KWT: 'Kuwait',
  LAO: 'Laos', LBN: 'Líbano', LBR: 'Libéria', LBY: 'Líbia', LCA: 'Santa Lúcia', LKA: 'Sri Lanka',
  LSO: 'Lesoto', LTU: 'Lituânia', LUX: 'Luxemburgo', LVA: 'Letônia', MAC: 'Macau', MAR: 'Marrocos',
  MCO: 'Mônaco', MDA: 'Moldávia', MDG: 'Madagascar', MDV: 'Maldivas', MEX: 'México', MHL: 'Ilhas Marshall',
  MKD: 'Macedônia do Norte', MLI: 'Mali', MLT: 'Malta', MMR: 'Mianmar', MNE: 'Montenegro', MNG: 'Mongólia',
  MNP: 'Ilhas Marianas do Norte', MOZ: 'Moçambique', MRT: 'Mauritânia', MUS: 'Maurício', MWI: 'Malawi',
  MYS: 'Malásia', NAM: 'Namíbia', NCL: 'Nova Caledônia', NER: 'Níger', NGA: 'Nigéria', NIC: 'Nicarágua',
  NIU: 'Niue', NLD: 'Países Baixos (Holanda)', NOR: 'Noruega', NPL: 'Nepal', NZL: 'Nova Zelândia', OMN: 'Omã',
  PAK: 'Paquistão', PAN: 'Panamá', PCN: 'Pitcairn', PER: 'Peru', PHL: 'Filipinas', PLW: 'Palau',
  PNG: 'Papua-Nova Guiné', POL: 'Polônia', PRI: 'Porto Rico', PRK: 'Coreia do Norte', PRT: 'Portugal',
  PRY: 'Paraguai', PSE: 'Palestina', QAT: 'Catar', ROU: 'Romênia', RUS: 'Rússia', RWA: 'Ruanda',
  SAU: 'Arábia Saudita', SDN: 'Sudão', SEN: 'Senegal', SGP: 'Singapura', SLB: 'Ilhas Salomão',
  SLE: 'Serra Leoa', SLV: 'El Salvador', SMR: 'San Marino', SOL: 'Somalilândia', SOM: 'Somália',
  SRB: 'Sérvia', SSD: 'Sudão do Sul', STP: 'São Tomé e Príncipe', SUR: 'Suriname', SVK: 'Eslováquia',
  SVN: 'Eslovênia', SWE: 'Suécia', SWZ: 'Essuatíni (Suazilândia)', SXM: 'Sint Maarten', SYC: 'Seicheles',
  SYR: 'Síria', TCD: 'Chade', TGO: 'Togo', THA: 'Tailândia', TJK: 'Tajiquistão', TKM: 'Turcomenistão',
  TLS: 'Timor-Leste', TON: 'Tonga', TTO: 'Trinidad e Tobago', TUN: 'Tunísia', TUR: 'Turquia',
  TWN: 'Taiwan (Formosa)', TZA: 'Tanzânia', UGA: 'Uganda', UKR: 'Ucrânia', URY: 'Uruguai',
  USA: 'Estados Unidos', UZB: 'Uzbequistão', VAT: 'Vaticano', VCT: 'São Vicente e Granadinas',
  VEN: 'Venezuela', VNM: 'Vietnã', VUT: 'Vanuatu', YEM: 'Iêmen', ZAF: 'África do Sul', ZMB: 'Zâmbia', ZWE: 'Zimbábue',
};

const COMEX_TO_ISO3 = {
  'África do Sul': 'ZAF', 'Albânia': 'ALB', 'Alemanha': 'DEU', 'Angola': 'AGO',
  'Antígua e Barbuda': 'ATG', 'Arábia Saudita': 'SAU', 'Argentina': 'ARG', 'Aruba': 'ABW',
  'Austrália': 'AUS', 'Áustria': 'AUT', 'Bahamas': 'BHS', 'Bangladesh': 'BGD',
  'Barbados': 'BRB', 'Barein': 'BHR', 'Bélgica': 'BEL', 'Belize': 'BLZ',
  'Bermudas': 'BMU', 'Bolívia': 'BOL', 'Bósnia-Herzegovina': 'BIH', 'Brasil': 'BRA',
  'Bulgária': 'BGR', 'Camarões': 'CMR', 'Canadá': 'CAN', 'Catar': 'QAT',
  'Cayman, Ilhas': 'CYM', 'Chile': 'CHL', 'China': 'CHN', 'Chipre': 'CYP',
  'Colômbia': 'COL', 'Comores': 'COM', 'Congo': 'COG', 'Congo, República Democrática': 'COD',
  'Cook, Ilhas': 'COK', 'Coreia do Sul': 'KOR', 'Costa do Marfim': 'CIV', 'Coveite (Kuweit)': 'KWT',
  'Croácia': 'HRV', 'Cuba': 'CUB', 'Curaçao': 'CUW', 'Dinamarca': 'DNK',
  'Djibuti': 'DJI', 'Egito': 'EGY', 'Emirados Árabes Unidos': 'ARE', 'Espanha': 'ESP',
  'Estados Unidos': 'USA', 'Estônia': 'EST', 'Falkland (Malvinas)': 'FLK', 'Faroe, Ilhas': 'FRO',
  'Filipinas': 'PHL', 'Finlândia': 'FIN', 'França': 'FRA', 'Gabão': 'GAB',
  'Gibraltar': 'GIB', 'Grécia': 'GRC', 'Guiana': 'GUY', 'Guiné': 'GIN',
  'Guiné-Bissau': 'GNB', 'Honduras': 'HND', 'Hong Kong': 'HKG', 'Ilha de Man': 'IMN',
  'Índia': 'IND', 'Indonésia': 'IDN', 'Irã': 'IRN', 'Iraque': 'IRQ',
  'Irlanda': 'IRL', 'Islândia': 'ISL', 'Itália': 'ITA', 'Japão': 'JPN',
  'Letônia': 'LVA', 'Líbano': 'LBN', 'Libéria': 'LBR', 'Líbia': 'LBY',
  'Lituânia': 'LTU', 'Luxemburgo': 'LUX', 'Malásia': 'MYS', 'Malta': 'MLT',
  'Marianas do Norte, Ilhas': 'MNP', 'Marrocos': 'MAR', 'Marshall, Ilhas': 'MHL', 'Martinica': 'MTQ',
  'México': 'MEX', 'Mônaco': 'MCO', 'Montenegro': 'MNE', 'Nigéria': 'NGA',
  'Niue': 'NIU', 'Noruega': 'NOR', 'Nova Caledônia': 'NCL', 'Nova Zelândia': 'NZL',
  'Países Baixos (Holanda)': 'NLD', 'Palau': 'PLW', 'Palestina': 'PSE', 'Panamá': 'PAN',
  'Paquistão': 'PAK', 'Paraguai': 'PRY', 'Peru': 'PER', 'Pitcairn': 'PCN',
  'Polônia': 'POL', 'Porto Rico': 'PRI', 'Portugal': 'PRT', 'Quirguistão': 'KGZ',
  'Reino Unido': 'GBR', 'República Dominicana': 'DOM', 'Rússia': 'RUS', 'San Marino': 'SMR',
  'São Cristóvão e Névis': 'KNA', 'São Tomé e Príncipe': 'STP', 'São Vicente e Granadinas': 'VCT',
  'Serra Leoa': 'SLE', 'Singapura': 'SGP', 'Sint Maarten': 'SXM', 'Suazilândia': 'SWZ',
  'Suécia': 'SWE', 'Suíça': 'CHE', 'Suriname': 'SUR', 'Tailândia': 'THA',
  'Taiwan (Formosa)': 'TWN', 'Tanzânia': 'TZA', 'Timor Leste': 'TLS', 'Togo': 'TGO',
  'Toquelau': 'TKL', 'Trinidad e Tobago': 'TTO', 'Turquia': 'TUR', 'Uruguai': 'URY',
  'Vanuatu': 'VUT', 'Vaticano': 'VAT', 'Vietnã': 'VNM',
  'Cabo Verde': 'CPV', 'Granada': 'GRD', 'Macau': 'MAC', 'Maldivas': 'MDV',
  'Maurício': 'MUS', 'Santa Lúcia': 'LCA', 'Seicheles': 'SYC', 'Equador': 'ECU',
  'Venezuela': 'VEN', 'Costa Rica': 'CRI', 'Guatemala': 'GTM', 'El Salvador': 'SLV',
  'Nicarágua': 'NIC', 'Jamaica': 'JAM', 'Haiti': 'HTI', 'Ucrânia': 'UKR',
  'Romênia': 'ROU', 'Hungria': 'HUN', 'Eslováquia': 'SVK', 'Eslovênia': 'SVN',
  'Israel': 'ISR', 'Jordânia': 'JOR', 'Omã': 'OMN', 'Iêmen': 'YEM',
  'Mianmar': 'MMR', 'Sri Lanka': 'LKA', 'Senegal': 'SEN', 'Gana': 'GHA',
  'Moçambique': 'MOZ', 'Namíbia': 'NAM', 'Quênia': 'KEN',
};

// Fallback points only for tiny territories/overseas departments not present as polygons in NE 50m
const FALLBACK_POINTS = [
  {iso3: 'GIB', namePt: 'Gibraltar', lon: -5.35, lat: 36.14},
  {iso3: 'MTQ', namePt: 'Martinica', lon: -61.02, lat: 14.64},
  {iso3: 'TKL', namePt: 'Toquelau', lon: -171.85, lat: -9.20},
  {iso3: 'COK', namePt: 'Ilhas Cook', lon: -159.78, lat: -21.24},
  {iso3: 'NIU', namePt: 'Niue', lon: -169.87, lat: -19.05},
  {iso3: 'PCN', namePt: 'Pitcairn', lon: -130.10, lat: -25.07},
  {iso3: 'MHL', namePt: 'Ilhas Marshall', lon: 171.18, lat: 7.13},
  {iso3: 'MNP', namePt: 'Ilhas Marianas do Norte', lon: 145.75, lat: 15.18},
  {iso3: 'PLW', namePt: 'Palau', lon: 134.58, lat: 7.51},
  {iso3: 'SXM', namePt: 'Sint Maarten', lon: -63.05, lat: 18.04},
  {iso3: 'ABW', namePt: 'Aruba', lon: -69.97, lat: 12.52},
  {iso3: 'CUW', namePt: 'Curaçao', lon: -68.99, lat: 12.17},
  {iso3: 'BRB', namePt: 'Barbados', lon: -59.54, lat: 13.19},
  {iso3: 'ATG', namePt: 'Antígua e Barbuda', lon: -61.80, lat: 17.07},
  {iso3: 'CYM', namePt: 'Ilhas Cayman', lon: -81.25, lat: 19.31},
  {iso3: 'BMU', namePt: 'Bermudas', lon: -64.75, lat: 32.31},
  {iso3: 'MLT', namePt: 'Malta', lon: 14.38, lat: 35.94},
  {iso3: 'SGP', namePt: 'Singapura', lon: 103.82, lat: 1.35},
  {iso3: 'HKG', namePt: 'Hong Kong', lon: 114.17, lat: 22.32},
  {iso3: 'BHR', namePt: 'Barein', lon: 50.56, lat: 26.07},
  {iso3: 'COM', namePt: 'Comores', lon: 43.33, lat: -11.65},
  {iso3: 'FRO', namePt: 'Ilhas Faroe', lon: -6.91, lat: 61.89},
  {iso3: 'IMN', namePt: 'Ilha de Man', lon: -4.55, lat: 54.24},
  {iso3: 'MCO', namePt: 'Mônaco', lon: 7.42, lat: 43.74},
  {iso3: 'SMR', namePt: 'San Marino', lon: 12.46, lat: 43.94},
  {iso3: 'VAT', namePt: 'Vaticano', lon: 12.45, lat: 41.90},
  {iso3: 'KNA', namePt: 'São Cristóvão e Névis', lon: -62.78, lat: 17.36},
  {iso3: 'STP', namePt: 'São Tomé e Príncipe', lon: 6.61, lat: 0.19},
  {iso3: 'VCT', namePt: 'São Vicente e Granadinas', lon: -61.29, lat: 13.25},
];

const NON_GEOGRAPHIC_COUNTRIES = new Set([
  'A Designar', 'Não Declarado', 'Provisão de Navios e Aeronaves', 'Bancos Centrais', 'Organizações Internacionais',
]);

function buildGraticule() {
  const lines = [];
  for (let lon = -150; lon <= 150; lon += 30) {
    const [x1, y1] = toSvgPoint([lon, 82]);
    const [x2, y2] = toSvgPoint([lon, -56]);
    lines.push(`M${x1.toFixed(1)},${y1.toFixed(1)} L${x2.toFixed(1)},${y2.toFixed(1)}`);
  }
  for (const lat of [-30, 30, 60]) {
    const [x1, y1] = toSvgPoint([-180, lat]);
    const [x2, y2] = toSvgPoint([180, lat]);
    lines.push(`M${x1.toFixed(1)},${y1.toFixed(1)} L${x2.toFixed(1)},${y2.toFixed(1)}`);
  }
  const [ex1, ey1] = toSvgPoint([-180, 0]);
  const [ex2, ey2] = toSvgPoint([180, 0]);
  return {
    graticule: lines.join(' '),
    equator: `M${ex1.toFixed(1)},${ey1.toFixed(1)} L${ex2.toFixed(1)},${ey2.toFixed(1)}`,
  };
}

function fitAspectBox(minX, minY, maxX, maxY, padFrac = 0.2) {
  const w = maxX - minX;
  const h = maxY - minY;
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  let boxH = h * (1 + padFrac * 2);
  let boxW = Math.max(w * (1 + padFrac * 2), boxH * 2);
  boxH = boxW / 2;
  boxW = Math.min(VIEW_WIDTH, boxW);
  boxH = boxW / 2;
  const x = Math.max(0, Math.min(VIEW_WIDTH - boxW, cx - boxW / 2));
  const y = Math.max(0, Math.min(VIEW_HEIGHT - boxH, cy - boxH / 2));
  return [Number(x.toFixed(1)), Number(y.toFixed(1)), Number(boxW.toFixed(1)), Number(boxH.toFixed(1))];
}

async function main() {
  const geoDir = join(ROOT, 'data', 'geography');
  const ne50Path = join(geoDir, 'world-countries-50m.geojson');
  const brStatesPath = join(geoDir, 'brazil-states.geojson');
  await mkdir(geoDir, {recursive: true});

  if (!existsSync(ne50Path)) {
    console.log('Baixando Natural Earth 50m...');
    const res = await fetch(GEO_URL);
    if (!res.ok) throw new Error(`Falha ao baixar Natural Earth 50m: HTTP ${res.status}`);
    await writeFile(ne50Path, await res.text(), 'utf8');
  }

  const worldJson = JSON.parse(await readFile(ne50Path, 'utf8'));
  const brJson = JSON.parse(await readFile(brStatesPath, 'utf8'));

  const features = [];
  const featureIsoSet = new Set();
  let brazil = {iso3: 'BRA', cx: 285, cy: 274};
  let brazilOutline = '';

  for (const feature of worldJson.features) {
    const p = feature.properties ?? {};
    const iso3 = p.ISO_A3 && p.ISO_A3 !== '-99'
      ? p.ISO_A3
      : (p.ISO_A3_EH && p.ISO_A3_EH !== '-99' ? p.ISO_A3_EH : p.ADM0_A3);
    if (!iso3 || iso3 === 'ATA' || p.ADMIN === 'Antarctica') continue;

    const polygons = feature.geometry.type === 'Polygon'
      ? [feature.geometry.coordinates]
      : feature.geometry.coordinates;

    const {path, bestRing} = buildSvgPath(polygons, iso3 === 'BRA' ? 0.25 : 0.34);
    if (!path) continue;

    if (iso3 === 'BRA') {
      brazil = {iso3: 'BRA', cx: bestRing.cx, cy: bestRing.cy};
      brazilOutline = path;
      continue;
    }

    featureIsoSet.add(iso3);
    features.push({
      iso3,
      nameEn: p.ADMIN,
      namePt: ISO3_TO_PT[iso3] ?? p.ADMIN,
      cx: bestRing.cx,
      cy: bestRing.cy,
      path,
    });
  }

  features.sort((a, b) => a.namePt.localeCompare(b.namePt, 'pt-BR'));

  // Project 27 Brazilian UFs into the exact same SVG coordinate space
  const brazilStates = [];
  const brPts = [];
  for (const feature of brJson.features) {
    const code = String(feature.properties.codarea);
    const meta = IBGE_UF[code];
    if (!meta) continue;
    const [uf, name] = meta;
    const polygons = feature.geometry.type === 'Polygon'
      ? [feature.geometry.coordinates]
      : feature.geometry.coordinates;
    const {path, bestRing, points} = buildSvgPath(polygons, 0.14);
    if (!path) continue;
    brPts.push(...points);
    brazilStates.push({code, uf, name, cx: bestRing.cx, cy: bestRing.cy, path});
  }
  brazilStates.sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
  if (brazilStates.length !== 27) throw new Error(`Esperado 27 UFs brasileiras, encontrado ${brazilStates.length}`);

  const brMinX = Math.min(...brPts.map(p => p[0]));
  const brMaxX = Math.max(...brPts.map(p => p[0]));
  const brMinY = Math.min(...brPts.map(p => p[1]));
  const brMaxY = Math.max(...brPts.map(p => p[1]));

  const points = FALLBACK_POINTS
    .filter(pt => !featureIsoSet.has(pt.iso3))
    .map(pt => {
      const [cx, cy] = toSvgPoint([pt.lon, pt.lat]);
      return {id: pt.iso3, namePt: pt.namePt, cx: Number(cx.toFixed(1)), cy: Number(cy.toFixed(1))};
    });

  const comexPath = join(ROOT, 'data', 'comercio-exterior.json');
  const comex = JSON.parse(await readFile(comexPath, 'utf8'));
  const validGeoIds = new Set([...featureIsoSet, ...points.map(pt => pt.id), 'BRA']);

  const activeComexToGeo = {};
  const unmapped = [];
  for (const country of comex.dictionaries.countries) {
    if (NON_GEOGRAPHIC_COUNTRIES.has(country.name)) continue;
    const targetIso = COMEX_TO_ISO3[country.name];
    if (targetIso && validGeoIds.has(targetIso)) {
      activeComexToGeo[country.name] = targetIso;
    } else {
      unmapped.push(country.name);
    }
  }

  const {graticule, equator} = buildGraticule();
  const [amX1, amY1] = toSvgPoint([-145, 62]);
  const [amX2, amY2] = toSvgPoint([-34, -55]);
  const [euX1, euY1] = toSvgPoint([-15, 70]);
  const [euX2, euY2] = toSvgPoint([42, 34]);
  const [asX1, asY1] = toSvgPoint([45, 58]);
  const [asX2, asY2] = toSvgPoint([155, -15]);

  const presets = {
    world: [0, 0, VIEW_WIDTH, VIEW_HEIGHT],
    brazil: fitAspectBox(brMinX, brMinY, brMaxX, brMaxY, 0.22),
    americas: [
      Number(Math.max(0, amX1 - 18).toFixed(1)),
      Number(Math.max(0, amY1 - 10).toFixed(1)),
      Number((amX2 - amX1 + 50).toFixed(1)),
      Number((amY2 - amY1 + 20).toFixed(1)),
    ],
    europe: fitAspectBox(euX1, euY1, euX2, euY2, 0.12),
    asia: fitAspectBox(asX1, asY1, asX2, asY2, 0.1),
  };

  const output = {
    viewBox: `0 0 ${VIEW_WIDTH} ${VIEW_HEIGHT}`,
    brazil,
    brazilOutline,
    brazilStates,
    graticule,
    equator,
    presets,
    features,
    points,
    comexToGeo: {...COMEX_TO_ISO3, ...activeComexToGeo},
    source: {
      label: 'Natural Earth 50m & IBGE · Mapa mundial e UFs do Brasil',
      provider: 'Natural Earth (domínio público) / IBGE',
      executedAt: new Date().toISOString().slice(0, 10),
      files: ['data/world-geography.json'],
      caveats: [
        'Malha mundial simplificada (Natural Earth 1:50m, sem Antártida) combinada às 27 UFs do IBGE exclusivamente para visualização temática e fluxos comerciais.',
        'Pequenas ilhas e territórios sem polígono na escala 1:50m são representados como pontos de destino/origem pelas respectivas coordenadas geográficas.',
        'Centroides calculados sobre o polígono principal de cada país/UF para ancorar arcos de fluxo.',
      ],
      evidenceFlow: [
        {title: 'Geometria base', detail: 'Natural Earth 50m Admin 0 Countries e malha estadual IBGE (data/geography/), simplificados com Douglas-Peucker no espaço projetado.'},
        {title: 'Projeção', detail: `Projeção Cilíndrica de Miller limitada a [-56°, 82°] de latitude e ajustada ao viewport ${VIEW_WIDTH} × ${VIEW_HEIGHT}.`},
      ],
      links: [{label: 'Natural Earth Data', href: 'https://www.naturalearthdata.com/'}],
    },
  };

  const outPath = join(ROOT, 'data', 'world-geography.json');
  const outText = JSON.stringify(output);
  await writeFile(outPath, outText, 'utf8');

  console.log(`Arquivo gerado: ${outPath}`);
  console.log(`Polígonos mundo: ${features.length} | UFs Brasil: ${brazilStates.length} | Pontos fallback: ${points.length}`);
  console.log(`Tamanho: ${(Buffer.byteLength(outText) / 1024).toFixed(1)} KB`);
  console.log(`Presets:`, JSON.stringify(presets));
  console.log(`Países ComexStat mapeados: ${Object.keys(activeComexToGeo).length} | Não mapeados: ${unmapped.length}`);
  if (unmapped.length) console.log('ATENÇÃO não mapeados:', unmapped);
}

main().catch(err => {
  console.error(err);
  process.exitCode = 1;
});
