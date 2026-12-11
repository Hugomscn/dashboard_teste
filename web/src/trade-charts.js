import {bindTimeBrush, hideTooltip} from './charts.js';
import {bindTimeCrosshair} from './time-interaction.js';
import {escapeHtml as e, palette} from './utils.js';
import {compact} from './model.js';
import {compactTrade, compactUsd, formatTrade, signedCompactTrade} from './trade-model.js';

const svgStart = (width, height, label) => `<svg class="chart-svg" viewBox="0 0 ${width} ${height}" role="group" aria-label="${e(label)}">`;
const tick = (x, y, text, anchor = 'middle') => `<text class="axis-text" x="${x}" y="${y}" text-anchor="${anchor}">${e(text)}</text>`;

function showTooltip(node, text, event) {
  const tip = document.getElementById('chart-tooltip');
  tip.textContent = text;
  tip.hidden = false;
  const box = node.getBoundingClientRect();
  tip.style.left = Math.max(8, Math.min(innerWidth - 280, event?.clientX ?? box.x + box.width / 2)) + 'px';
  tip.style.top = Math.max(8, Math.min(innerHeight - 85, (event?.clientY ?? box.y) - 65)) + 'px';
}

function bindMark(node, text, activate, sharedTooltip = false) {
  if (!sharedTooltip) {
    node.addEventListener('pointerenter', event => showTooltip(node, text, event));
    node.addEventListener('pointerleave', hideTooltip);
    node.addEventListener('focus', () => showTooltip(node, text));
    node.addEventListener('blur', hideTooltip);
  }
  node.addEventListener('click', event => {
    hideTooltip();
    activate(event);
  });
  node.addEventListener('keydown', event => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      hideTooltip();
      activate(event);
    }
  });
}

function niceSignedRange(values) {
  const rawMin = Math.min(0, ...values);
  const rawMax = Math.max(0, ...values);
  const span = (rawMax - rawMin) || 1;
  const rough = span / 4;
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 2.5, 5, 10].find(n => n * power >= rough) * power;
  const min = rawMin < 0 ? Math.floor(rawMin / step) * step : 0;
  const max = rawMax > 0 ? Math.ceil(rawMax / step) * step : (min < 0 ? 0 : step);
  return {min, max, step};
}

function formatAxisValue(value, metric) {
  if (Math.abs(value) < 1e-9) return metric === 'fobUsd' ? 'US$ 0' : '0';
  return metric === 'fobUsd' ? compactUsd(value) : (value < 0 ? '−' : '') + compact(Math.abs(value));
}

export function drawBalanceBars(host, {exportValue, importValue, balanceValue, metric = 'tonnes', title, onSelect}) {
  const exp = Number.isFinite(exportValue) ? exportValue : 0;
  const imp = Number.isFinite(importValue) ? importValue : 0;
  const bal = Number.isFinite(balanceValue) ? balanceValue : (exp - imp);
  if (exp === 0 && imp === 0) {
    host.innerHTML = '<p class="empty">Não há movimentação registrada para este recorte.</p>';
    return;
  }

  const portal = host.ownerDocument.documentElement.hasAttribute('data-embed');
  const compactLayout = host.ownerDocument.documentElement.dataset.layout === 'compact';
  const width = Math.max(240, host.clientWidth);
  const height = compactLayout ? 255 : 290;
  const left = portal ? 74 : 62;
  const right = 14;
  const top = 24;
  const bottom = height - 46;
  const plotWidth = width - left - right;
  const shortLabels = (plotWidth / 3) < (portal ? 98 : 74);

  const bars = [
    {key: 'import', label: 'Importação', axisLabel: shortLabels ? 'Import.' : 'Importação', value: imp, color: 'var(--c-ochre)'},
    {key: 'export', label: 'Exportação', axisLabel: shortLabels ? 'Export.' : 'Exportação', value: exp, color: 'var(--c-blue)'},
    {key: 'balance', label: bal >= 0 ? 'Superávit' : 'Déficit', axisLabel: bal >= 0 ? (shortLabels ? 'Superáv.' : 'Superávit') : 'Déficit', value: bal, color: bal >= 0 ? 'var(--c-green)' : 'var(--c-deficit)'},
  ];

  const {min, max, step} = niceSignedRange(bars.map(b => b.value));
  const y = value => bottom - ((value - min) / ((max - min) || 1)) * (bottom - top);
  const yZero = y(0);

  let body = '';
  for (let v = min; v <= max + step * 0.001; v += step) {
    const isZero = Math.abs(v) < step * 0.001;
    const py = y(isZero ? 0 : v);
    body += `<line class="${isZero ? 'balance-zero-line' : 'grid-line'}" x1="${left}" y1="${py}" x2="${width - right}" y2="${py}"/>`;
    body += tick(left - 8, py + 4, formatAxisValue(isZero ? 0 : v, metric), 'end');
  }

  const barWidth = Math.min(62, Math.max(24, plotWidth / 5.2));
  bars.forEach((bar, index) => {
    const cx = left + ((index + 0.5) / bars.length) * plotWidth;
    const x = cx - barWidth / 2;
    const valY = y(bar.value);
    const rectY = bar.value >= 0 ? valY : yZero;
    const rectHeight = Math.max(2, Math.abs(valY - yZero));
    const displayValue = bar.key === 'balance' ? signedCompactTrade(bar.value, metric) : compactTrade(bar.value, metric);
    const fullText = `${bar.label}: ${bar.key === 'balance' ? (bar.value >= 0 ? '+' : '−') + formatTrade(Math.abs(bar.value), metric) : formatTrade(bar.value, metric)}`;
    const labelY = bar.value >= 0 ? Math.max(12, rectY - 6) : Math.min(bottom + 15, rectY + rectHeight + 14);

    body += `<g class="bar-mark mark" data-balance-index="${index}" role="button" tabindex="0" aria-label="${e(fullText)}"><title>${e(fullText)}</title>`;
    body += `<rect class="bar-hit" x="${cx - plotWidth / 6}" y="${top}" width="${plotWidth / 3}" height="${height - top - 24}" fill="transparent"/>`;
    body += `<rect x="${x}" y="${rectY}" width="${barWidth}" height="${rectHeight}" rx="0" fill="${bar.color}"/>`;
    body += `<text class="bar-value" x="${cx}" y="${labelY}" text-anchor="middle">${e(displayValue)}</text>`;
    body += tick(cx, height - 10, bar.axisLabel);
    body += '</g>';
  });

  host.innerHTML = svgStart(width, height, title) + body + '</svg>';
  host.querySelectorAll('[data-balance-index]').forEach(node => {
    const bar = bars[+node.dataset.balanceIndex];
    const text = `${bar.label} · ${bar.key === 'balance' ? (bar.value >= 0 ? '+' : '−') + formatTrade(Math.abs(bar.value), metric) : formatTrade(bar.value, metric)}`;
    bindMark(node, text, () => onSelect?.(bar.key));
  });
}

export function drawTradeBars(host, {rows, metric = 'tonnes', flow = 'export', title, onSelect, selectedKey}) {
  if (!rows.length) {
    host.innerHTML = '<p class="empty">Não há observações para este recorte.</p>';
    return;
  }
  const portal = host.ownerDocument.documentElement.hasAttribute('data-embed');
  const textSize = portal ? parseFloat(getComputedStyle(host).fontSize) : 11;
  const width = Math.max(240, host.clientWidth);
  const height = Math.max(220, rows.length * 53 + 42);
  const left = 2;
  const right = 16;
  const bottom = height - 30;
  const plotWidth = width - left - right;
  const maximum = Math.max(...rows.map(row => Math.abs(row.value ?? 0)), 0);
  const max = maximum || 1;

  let body = '';
  for (let i = 0; i < 3; i++) {
    const x = left + (plotWidth * i) / 2;
    body += `<line class="grid-line" x1="${x}" y1="8" x2="${x}" y2="${bottom - 8}"/>`;
    body += tick(x, bottom + 20, formatAxisValue((maximum * i) / 2, metric), i === 0 ? 'start' : i === 2 ? 'end' : 'middle');
  }

  rows.forEach((row, index) => {
    const y = 20 + index * 53;
    const available = Math.floor(plotWidth / (textSize * 0.59));
    const label = row.label.length > available ? row.label.slice(0, available - 1) + '…' : row.label;
    const mag = Math.abs(row.value ?? 0);
    const barWidth = Math.max(0, (mag / max) * plotWidth);
    const displayValue = flow === 'balance'
      ? signedCompactTrade(row.value, metric)
      : compactTrade(row.value, metric);
    const inside = barWidth > displayValue.length * textSize * 0.64 + 18;
    const fill = flow === 'import'
      ? 'var(--c-ochre)'
      : flow === 'export'
        ? 'var(--c-blue)'
        : (row.value >= 0 ? 'var(--c-green)' : 'var(--c-deficit)');
    const selected = row.key === selectedKey;
    const fullText = flow === 'balance'
      ? `${row.label} · ${row.value >= 0 ? 'Superávit' : 'Déficit'} ${formatTrade(Math.abs(row.value), metric)}`
      : `${row.label} · ${formatTrade(row.value, metric)}`;

    body += `<g class="bar-mark mark ${selected ? 'selected-mark' : ''}" data-trade-bar="${index}" role="button" tabindex="0" aria-pressed="${selected}" aria-label="${e(fullText)}. Selecionar">`;
    body += `<title>${e(fullText)}</title>`;
    body += `<rect class="bar-hit" x="0" y="${y - 14}" width="${width}" height="50" fill="transparent"/>`;
    body += tick(left, y - 3, label, 'start');
    body += `<rect x="${left}" y="${y + 4}" width="${barWidth}" height="23" rx="0" fill="${fill}"/>`;
    body += `<text class="bar-value ${inside ? 'inside' : ''}" x="${inside ? left + barWidth - 7 : left + barWidth + 7}" y="${y + 20}" text-anchor="${inside ? 'end' : 'start'}">${e(displayValue)}</text></g>`;
  });

  host.innerHTML = svgStart(width, height, title) + body + '</svg>';
  host.querySelectorAll('[data-trade-bar]').forEach(node => {
    const row = rows[+node.dataset.tradeBar];
    const text = flow === 'balance'
      ? `${row.label} · ${row.value >= 0 ? '+' : '−'}${formatTrade(Math.abs(row.value), metric)}`
      : `${row.label} · ${formatTrade(row.value, metric)}`;
    bindMark(node, text, event => onSelect?.(row, event));
  });
}

export function drawSignedLine(host, {rows, series, title, metric = 'tonnes', onSelect, onRange, highlightIndex = null, hideHint = false}) {
  const values = rows.flatMap(row => series.map(s => row[s.key])).filter(Number.isFinite);
  if (!values.length || !series.length) {
    host.innerHTML = '<p class="empty">Não há observações para este período.</p>';
    return;
  }

  const portal = host.ownerDocument.documentElement.hasAttribute('data-embed');
  const compactLayout = host.ownerDocument.documentElement.dataset.layout === 'compact';
  const width = Math.max(260, host.clientWidth);
  const height = compactLayout ? 245 : 295;
  const left = portal ? 84 : 62;
  const right = portal ? 22 : 16;
  const top = 18;
  const bottom = height - 42;
  const plotWidth = width - left - right;

  const {min, max, step} = niceSignedRange(values);
  const x = index => left + (rows.length === 1 ? plotWidth / 2 : (index / (rows.length - 1)) * plotWidth);
  const y = value => bottom - ((value - min) / ((max - min) || 1)) * (bottom - top);

  let body = `<rect class="plot-background" x="${left}" y="${top}" width="${plotWidth}" height="${bottom - top}" fill="transparent"/>`;
  if (Number.isInteger(highlightIndex) && highlightIndex >= 0 && highlightIndex < rows.length) {
    const hx = x(highlightIndex);
    body += `<line class="month-highlight-line" x1="${hx}" y1="${top}" x2="${hx}" y2="${bottom}"/>`;
  }
  for (let v = min; v <= max + step * 0.001; v += step) {
    const isZero = Math.abs(v) < step * 0.001;
    const py = y(isZero ? 0 : v);
    body += `<line class="${isZero && min < 0 ? 'balance-zero-line' : 'grid-line'}" x1="${left}" y1="${py}" x2="${width - right}" y2="${py}"/>`;
    body += tick(left - 8, py + 4, formatAxisValue(isZero ? 0 : v, metric), 'end');
  }

  const minLabelGap = portal ? (rows.length > 8 ? 38 : 60) : (rows.length > 8 ? 32 : 45);
  const interval = Math.max(1, Math.ceil(rows.length / Math.max(2, plotWidth / minLabelGap)));
  rows.forEach((row, i) => {
    if (i === rows.length - 1 || (i % interval === 0 && rows.length - 1 - i >= interval * 0.65)) {
      body += tick(x(i), bottom + 23, row.xLabel ?? row.year);
    }
  });

  series.forEach((s, seriesIndex) => {
    const color = s.color ?? palette[seriesIndex % palette.length];
    let path = '';
    let connected = false;
    rows.forEach((row, i) => {
      if (!Number.isFinite(row[s.key])) {
        connected = false;
        return;
      }
      path += `${connected ? 'L' : 'M'} ${x(i)} ${y(row[s.key])} `;
      connected = true;
    });
    const dashAttr = s.dashed ? 'stroke-dasharray="5 4" stroke-opacity="0.85"' : '';
    const strokeW = s.dashed ? '2' : '2.5';
    body += `<path class="line-path" data-motion-points="${e(JSON.stringify(rows.filter(row => Number.isFinite(row[s.key])).map(row => `line:${seriesIndex}:${row.xLabel ?? row.year}`)))}" d="${path}" fill="none" stroke="${color}" stroke-width="${strokeW}" ${dashAttr} stroke-linecap="round" stroke-linejoin="round"/>`;
    rows.forEach((row, i) => {
      if (Number.isFinite(row[s.key])) {
        const isNeg = s.signed || s.key === 'balance' || s.key === 'prevBalance';
        const valText = isNeg
          ? (row[s.key] >= 0 ? '+' : '−') + formatTrade(Math.abs(row[s.key]), metric)
          : formatTrade(row[s.key], metric);
        const pointLabel = row.tooltipTitle ?? row.year;
        const rSize = s.dashed ? '3.8' : '5';
        body += `<circle class="line-point mark${rows.length === 1 ? ' single-point' : ''}" data-motion-key="line:${seriesIndex}:${row.xLabel ?? row.year}" data-row="${i}" data-series="${seriesIndex}" role="button" tabindex="0" aria-label="${e(pointLabel)}: ${e(s.label)} · ${e(valText)}. Abrir ações" cx="${x(i)}" cy="${y(row[s.key])}" r="${rSize}" fill="${color}"><title>${e(pointLabel)} · ${e(s.label)} · ${e(valText)}</title></circle>`;
      }
    });
  });

  body += `<rect class="brush-selection" x="0" y="${top}" width="0" height="${bottom - top}"/>`;
  const legendMarkup = series.length > 1
    ? `<div class="chart-legend">${series.map((s, i) => `<span><i class="legend-dot ${s.dashed ? 'is-dashed' : ''}" style="background:${s.color ?? palette[i % palette.length]}"></i>${e(s.label)}</span>`).join('')}</div>`
    : '';
  const isMonthlyRows = rows[0]?.month != null;
  const defaultHint = onRange
    ? 'Arraste sobre a série para selecionar anos. Clique em um ponto para abrir ações.'
    : (isMonthlyRows
      ? 'Clique em um mês na série para filtrar os painéis.'
      : 'Clique em um ponto da série para abrir ações.');
  const hintMarkup = hideHint ? '' : `<p class="chart-hint">${defaultHint}</p>`;

  host.innerHTML = svgStart(width, height, title) + body + '</svg>' + legendMarkup + hintMarkup;

  if (typeof onRange === 'function') bindTimeBrush(host, rows, {width, height, left, right, top, bottom}, onRange);
  host.querySelectorAll('[data-row]').forEach(node => {
    const row = rows[+node.dataset.row];
    const s = series[+node.dataset.series];
    bindMark(node, `${row.tooltipTitle ?? row.year} · ${s.label}`, event => onSelect?.(row, s, event), true);
  });

  bindTimeCrosshair(host, {
    rows,
    positions: rows.map((_, i) => x(i)),
    width,
    height,
    left,
    right,
    top,
    bottom,
    series: series.map((s, i) => ({
      ...s,
      color: s.color ?? palette[i % palette.length],
      format: value => ((s.signed || s.key === 'balance' || s.key === 'prevBalance')
        ? (value >= 0 ? '+' : '−') + formatTrade(Math.abs(value), metric)
        : formatTrade(value, metric)),
    })),
    axes: [{
      minimum: min,
      maximum: max,
      format: value => formatAxisValue(value, metric),
    }],
  });
}

/**
 * Draws grouped Importação / Exportação / Saldo vertical bars for 1..4 groups or years.
 */
export function drawGroupedBalanceBars(host, {clusters = [], metric = 'tonnes', title, onSelect}) {
  const activeClusters = clusters.filter(c => c.exportVal !== 0 || c.importVal !== 0 || c.balanceVal !== 0);
  if (!activeClusters.length) {
    host.innerHTML = '<p class="empty">Não há movimentação registrada para este recorte.</p>';
    return;
  }

  const portal = host.ownerDocument.documentElement.hasAttribute('data-embed');
  const compactLayout = host.ownerDocument.documentElement.dataset.layout === 'compact';
  const width = Math.max(250, host.clientWidth);
  const height = compactLayout ? 235 : 275;
  const left = portal ? 76 : 62;
  const right = 14;
  const top = 22;
  const bottom = height - 46;
  const plotWidth = width - left - right;

  const allVals = activeClusters.flatMap(c => [c.importVal, c.exportVal, c.balanceVal]);
  const {min, max, step} = niceSignedRange(allVals);
  const y = value => bottom - ((value - min) / ((max - min) || 1)) * (bottom - top);
  const yZero = y(0);

  let body = '';
  for (let v = min; v <= max + step * 0.001; v += step) {
    const isZero = Math.abs(v) < step * 0.001;
    const py = y(isZero ? 0 : v);
    body += `<line class="${isZero ? 'balance-zero-line' : 'grid-line'}" x1="${left}" y1="${py}" x2="${width - right}" y2="${py}"/>`;
    body += tick(left - 8, py + 4, formatAxisValue(isZero ? 0 : v, metric), 'end');
  }

  const n = activeClusters.length;
  const clusterWidth = plotWidth / n;
  const innerPad = Math.min(18, clusterWidth * 0.14);
  const groupSpan = Math.max(24, clusterWidth - innerPad * 2);
  const barGap = Math.max(2, Math.min(6, groupSpan * 0.06));
  const barWidth = Math.max(8, Math.min(34, (groupSpan - barGap * 2) / 3));
  const totalBarsW = barWidth * 3 + barGap * 2;
  const showValueLabels = barWidth >= 32 || (n <= 2 && clusterWidth >= 140);
  const labelCharBudget = Math.max(7, Math.floor(clusterWidth / (portal ? 9.5 : 7.2)));

  activeClusters.forEach((cluster, cIdx) => {
    const cx = left + (cIdx + 0.5) * clusterWidth;
    const startX = cx - totalBarsW / 2;
    const shortName = cluster.label.length > labelCharBudget
      ? cluster.label.slice(0, labelCharBudget - 1) + '…'
      : cluster.label;

    const specs = [
      {key: 'import', label: 'Importação', value: cluster.importVal, color: 'var(--c-ochre)'},
      {key: 'export', label: 'Exportação', value: cluster.exportVal, color: 'var(--c-blue)'},
      {key: 'balance', label: cluster.balanceVal >= 0 ? 'Superávit' : 'Déficit', value: cluster.balanceVal, color: cluster.balanceVal >= 0 ? 'var(--c-green)' : 'var(--c-deficit)'},
    ];

    const fullSummary = `${cluster.label} · Exp: ${formatTrade(cluster.exportVal, metric)} · Imp: ${formatTrade(cluster.importVal, metric)} · Saldo: ${(cluster.balanceVal >= 0 ? '+' : '−') + formatTrade(Math.abs(cluster.balanceVal), metric)}`;

    body += `<g class="bar-mark mark" data-grouped-cluster="${cIdx}" role="button" tabindex="0" aria-label="${e(fullSummary)}"><title>${e(fullSummary)}</title>`;
    body += `<rect class="bar-hit" x="${left + cIdx * clusterWidth}" y="${top}" width="${clusterWidth}" height="${height - top - 22}" fill="transparent"/>`;

    specs.forEach((bar, bIdx) => {
      const bx = startX + bIdx * (barWidth + barGap);
      const valY = y(bar.value);
      const rectY = bar.value >= 0 ? valY : yZero;
      const rectH = bar.value === 0 ? 1.5 : Math.max(2, Math.abs(valY - yZero));
      body += `<rect x="${bx}" y="${rectY}" width="${barWidth}" height="${rectH}" rx="0" fill="${bar.color}"/>`;
      if (showValueLabels) {
        const displayValue = bar.key === 'balance'
          ? signedCompactTrade(bar.value, metric)
          : compactTrade(bar.value, metric);
        const labelY = bar.value >= 0
          ? Math.max(12, rectY - 5)
          : Math.min(bottom + 14, rectY + rectH + 13);
        body += `<text class="bar-value" x="${bx + barWidth / 2}" y="${labelY}" text-anchor="middle">${e(displayValue)}</text>`;
      }
    });

    body += tick(cx, height - 10, shortName);
    body += '</g>';
  });

  const legendMarkup = `<div class="chart-legend"><span><i class="legend-dot" style="background:var(--c-ochre)"></i>Importação</span><span><i class="legend-dot" style="background:var(--c-blue)"></i>Exportação</span><span><i class="legend-dot" style="background:var(--c-green)"></i>Superávit</span><span><i class="legend-dot" style="background:var(--c-deficit)"></i>Déficit</span></div>`;

  host.innerHTML = svgStart(width, height, title) + body + '</svg>' + legendMarkup;

  const tip = document.getElementById('chart-tooltip');
  host.querySelectorAll('[data-grouped-cluster]').forEach(node => {
    const cluster = activeClusters[+node.dataset.groupedCluster];
    const showRichTip = event => {
      if (!tip) return;
      const rowsList = [
        {color: 'var(--c-ochre)', label: 'Importação', value: formatTrade(cluster.importVal, metric)},
        {color: 'var(--c-blue)', label: 'Exportação', value: formatTrade(cluster.exportVal, metric)},
        {
          color: cluster.balanceVal >= 0 ? 'var(--c-green)' : 'var(--c-deficit)',
          label: cluster.balanceVal >= 0 ? 'Superávit' : 'Déficit',
          value: (cluster.balanceVal >= 0 ? '+' : '−') + formatTrade(Math.abs(cluster.balanceVal), metric),
        },
      ];
      tip.innerHTML = `<strong>${e(cluster.label)}</strong>${rowsList.map(r => `<div class="time-tooltip-row"><i style="background:${r.color}"></i><span>${e(r.label)}</span><strong>${e(r.value)}</strong></div>`).join('')}`;
      tip.classList.add('time-tooltip');
      tip.hidden = false;
      const box = node.getBoundingClientRect();
      tip.style.left = Math.max(8, Math.min(innerWidth - 280, event?.clientX ?? box.x + box.width / 2)) + 'px';
      tip.style.top = Math.max(8, Math.min(innerHeight - 110, (event?.clientY ?? box.y) - 85)) + 'px';
    };
    const hideRichTip = () => {
      if (!tip) return;
      tip.hidden = true;
      tip.classList.remove('time-tooltip');
    };
    node.addEventListener('pointerenter', showRichTip);
    node.addEventListener('pointermove', showRichTip);
    node.addEventListener('focus', () => showRichTip());
    node.addEventListener('pointerleave', hideRichTip);
    node.addEventListener('blur', hideRichTip);
    node.addEventListener('click', () => {
      hideRichTip();
      onSelect?.(cluster);
    });
    node.addEventListener('keydown', event => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        hideRichTip();
        onSelect?.(cluster);
      }
    });
  });
}
