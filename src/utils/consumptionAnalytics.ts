import type { RenderIteration, ServiceCostEvent } from '../types/studio';

export type AnalyticsCurrency = 'USD' | 'EUR';
export type AnalyticsRange = '6m' | '12m' | 'all';
export type AnalyticsScope = 'project' | 'studio';

export interface MonthlyCostPoint {
  monthKey: string; // YYYY-MM
  shortLabel: string; // e.g. "Nov 26"
  fullLabel: string; // e.g. "Noviembre 2026"
  cost1K: number;
  cost2K: number;
  cost4K: number;
  cost8K: number;
  costServices: number; // Video, Video Extensions, Maps Grounding, Vision Ideas
  totalCost: number;
  cumulativeCost: number;
  savedCost: number;
  rendersCount: number;
  servicesCount: number;
  count1K: number;
  count2K: number;
  count4K: number;
  count8K: number;
  inputTokens: number;
  outputTokens: number;
  thinkingTokens: number;
  totalTokens: number;
  inputOutputRatio: number;
}

export interface ConsumptionAuditSummary {
  totalSpend: number;
  totalSaved: number;
  totalRenders: number;
  totalServiceCalls: number;
  avgCostPerRender: number;
  peakMonthLabel: string | null;
  peakMonthCost: number;
  activeMonthsCount: number;
  budgetLimit: number;
  budgetUsagePercent: number;
  exceedsBudget: boolean;
  totalInputTokens: number;
  totalOutputTokens: number;
  totalThinkingTokens: number;
  totalTokens: number;
  inputOutputRatio: number;
  inputSharePercent: number;
  outputSharePercent: number;
  thinkingSharePercent: number;
}

export interface TokenDistributionSegment {
  key: 'input' | 'output' | 'thinking';
  label: string;
  tokens: number;
  sharePercent: number;
  color: string;
}

const MONTH_SHORT_ES = [
  'Ene',
  'Feb',
  'Mar',
  'Abr',
  'May',
  'Jun',
  'Jul',
  'Ago',
  'Sep',
  'Oct',
  'Nov',
  'Dic',
];

const MONTH_FULL_ES = [
  'Enero',
  'Febrero',
  'Marzo',
  'Abril',
  'Mayo',
  'Junio',
  'Julio',
  'Agosto',
  'Septiembre',
  'Octubre',
  'Noviembre',
  'Diciembre',
];

function toMonthKey(year: number, monthIndex0: number): string {
  return `${year}-${String(monthIndex0 + 1).padStart(2, '0')}`;
}

function formatMonthLabels(year: number, monthIndex0: number): {
  shortLabel: string;
  fullLabel: string;
} {
  const shortYear = String(year).slice(-2);
  return {
    shortLabel: `${MONTH_SHORT_ES[monthIndex0]} ${shortYear}`,
    fullLabel: `${MONTH_FULL_ES[monthIndex0]} ${year}`,
  };
}

function roundCurrency(val: number): number {
  return Number(val.toFixed(6));
}

function roundRatio(val: number): number {
  return Number(val.toFixed(2));
}

export function formatCompactTokens(tokens: number): string {
  if (!Number.isFinite(tokens) || tokens <= 0) return '0';
  if (tokens >= 1_000_000) return `${(tokens / 1_000_000).toFixed(2)}M`;
  if (tokens >= 1_000) return `${(tokens / 1_000).toFixed(1)}k`;
  return String(Math.round(tokens));
}

function iterateMonthKeys(
  startYear: number,
  startMonth0: number,
  endYear: number,
  endMonth0: number
): Array<{ year: number; month0: number; key: string }> {
  const keys: Array<{ year: number; month0: number; key: string }> = [];
  let y = startYear;
  let m = startMonth0;
  let guard = 0;
  while ((y < endYear || (y === endYear && m <= endMonth0)) && guard < 120) {
    keys.push({ year: y, month0: m, key: toMonthKey(y, m) });
    m++;
    if (m > 11) {
      m = 0;
      y++;
    }
    guard++;
  }
  return keys;
}

function shiftMonth(
  year: number,
  month0: number,
  deltaMonths: number
): { year: number; month0: number } {
  const total = year * 12 + month0 + deltaMonths;
  return {
    year: Math.floor(total / 12),
    month0: ((total % 12) + 12) % 12,
  };
}

export interface BuildMonthlySeriesInput {
  iterations: RenderIteration[];
  costEvents?: ServiceCostEvent[];
  currency: AnalyticsCurrency;
  eurPerUsd: number;
  range: AnalyticsRange;
  referenceTimestamp?: number;
}

/**
 * Pure deterministic monthly cost & token aggregation for Recharts audit charts.
 * Combines image renders (1K/2K/4K) with all auxiliary paid AI services (Video, Maps Grounding, Vision Ideas).
 */
export function buildMonthlyCostSeries(
  input: BuildMonthlySeriesInput
): MonthlyCostPoint[] {
  const {
    iterations,
    costEvents = [],
    currency,
    eurPerUsd,
    range,
    referenceTimestamp = Date.now(),
  } = input;

  const multiplier = currency === 'EUR' ? eurPerUsd : 1;

  const buckets = new Map<
    string,
    {
      cost1K: number;
      cost2K: number;
      cost4K: number;
      cost8K: number;
      costServices: number;
      savedCost: number;
      count1K: number;
      count2K: number;
      count4K: number;
      count8K: number;
      servicesCount: number;
      inputTokens: number;
      outputTokens: number;
      thinkingTokens: number;
    }
  >();

  let earliestTs = Number.POSITIVE_INFINITY;
  let latestTs = referenceTimestamp;

  const getOrCreateBucket = (ts: number) => {
    if (ts < earliestTs) earliestTs = ts;
    if (ts > latestTs) latestTs = ts;
    const d = new Date(ts);
    const key = toMonthKey(d.getFullYear(), d.getMonth());
    let current = buckets.get(key);
    if (!current) {
      current = {
        cost1K: 0,
        cost2K: 0,
        cost4K: 0,
        cost8K: 0,
        costServices: 0,
        savedCost: 0,
        count1K: 0,
        count2K: 0,
        count4K: 0,
        count8K: 0,
        servicesCount: 0,
        inputTokens: 0,
        outputTokens: 0,
        thinkingTokens: 0,
      };
      buckets.set(key, current);
    }
    return current;
  };

  for (const iter of iterations) {
    const ts = Number.isFinite(iter.createdAt) ? iter.createdAt : referenceTimestamp;
    const current = getOrCreateBucket(ts);

    const spend =
      currency === 'EUR'
        ? Number.isFinite(iter.realCostEur)
          ? iter.realCostEur
          : iter.realCostUsd * eurPerUsd
        : iter.realCostUsd;

    const saved = Math.max(0, (iter.estimatedSavingsUsd || 0) * multiplier);

    if (iter.resolution === '1K') {
      current.cost1K += spend;
      current.count1K += 1;
    } else if (iter.resolution === '2K') {
      current.cost2K += spend;
      current.count2K += 1;
    } else if (iter.resolution === '8K') {
      current.cost8K += spend;
      current.count8K += 1;
    } else {
      current.cost4K += spend;
      current.count4K += 1;
    }
    current.savedCost += saved;

    const usage = iter.usageMetadata;
    current.inputTokens += Math.max(0, usage?.promptTokenCount ?? 0);
    current.outputTokens += Math.max(0, usage?.candidatesTokenCount ?? 0);
    current.thinkingTokens += Math.max(0, usage?.thoughtsTokenCount ?? 0);
  }

  for (const ev of costEvents) {
    const ts = Number.isFinite(ev.createdAt) ? ev.createdAt : referenceTimestamp;
    const current = getOrCreateBucket(ts);

    const spend =
      currency === 'EUR'
        ? Number.isFinite(ev.realCostEur)
          ? ev.realCostEur
          : ev.realCostUsd * eurPerUsd
        : ev.realCostUsd;

    current.costServices += Math.max(0, spend);
    current.servicesCount += 1;
    current.inputTokens += Math.max(0, ev.inputTokens || 0);
    current.outputTokens += Math.max(0, ev.outputTokens || 0);
    current.thinkingTokens += Math.max(0, ev.thinkingTokens || 0);
  }

  const endDate = new Date(latestTs);
  const endYear = endDate.getFullYear();
  const endMonth0 = endDate.getMonth();

  let start: { year: number; month0: number };
  if (range === '6m') {
    start = shiftMonth(endYear, endMonth0, -5);
  } else if (range === '12m') {
    start = shiftMonth(endYear, endMonth0, -11);
  } else {
    if (Number.isFinite(earliestTs)) {
      const startDate = new Date(earliestTs);
      const minSpanStart = shiftMonth(endYear, endMonth0, -5);
      const earliestTotal = startDate.getFullYear() * 12 + startDate.getMonth();
      const minSpanTotal = minSpanStart.year * 12 + minSpanStart.month0;
      start =
        earliestTotal < minSpanTotal
          ? { year: startDate.getFullYear(), month0: startDate.getMonth() }
          : minSpanStart;
    } else {
      start = shiftMonth(endYear, endMonth0, -5);
    }
  }

  const timeline = iterateMonthKeys(start.year, start.month0, endYear, endMonth0);
  let runningCumulative = 0;

  const firstVisibleKey = timeline[0]?.key ?? '';
  if (firstVisibleKey) {
    for (const [key, bucket] of buckets.entries()) {
      if (key < firstVisibleKey) {
        runningCumulative +=
          bucket.cost1K + bucket.cost2K + bucket.cost4K + bucket.cost8K + bucket.costServices;
      }
    }
  }

  return timeline.map(({ year, month0, key }) => {
    const b = buckets.get(key);
    const cost1K = roundCurrency(b?.cost1K ?? 0);
    const cost2K = roundCurrency(b?.cost2K ?? 0);
    const cost4K = roundCurrency(b?.cost4K ?? 0);
    const cost8K = roundCurrency(b?.cost8K ?? 0);
    const costServices = roundCurrency(b?.costServices ?? 0);
    const totalCost = roundCurrency(cost1K + cost2K + cost4K + cost8K + costServices);
    runningCumulative = roundCurrency(runningCumulative + totalCost);
    const savedCost = roundCurrency(b?.savedCost ?? 0);
    const count1K = b?.count1K ?? 0;
    const count2K = b?.count2K ?? 0;
    const count4K = b?.count4K ?? 0;
    const count8K = b?.count8K ?? 0;
    const rendersCount = count1K + count2K + count4K + count8K;
    const servicesCount = b?.servicesCount ?? 0;
    const inputTokens = Math.round(b?.inputTokens ?? 0);
    const outputTokens = Math.round(b?.outputTokens ?? 0);
    const thinkingTokens = Math.round(b?.thinkingTokens ?? 0);
    const totalTokens = inputTokens + outputTokens + thinkingTokens;
    const inputOutputRatio =
      outputTokens > 0 ? roundRatio(inputTokens / outputTokens) : 0;
    const labels = formatMonthLabels(year, month0);

    return {
      monthKey: key,
      shortLabel: labels.shortLabel,
      fullLabel: labels.fullLabel,
      cost1K,
      cost2K,
      cost4K,
      cost8K,
      costServices,
      totalCost,
      cumulativeCost: runningCumulative,
      savedCost,
      rendersCount,
      servicesCount,
      count1K,
      count2K,
      count4K,
      count8K,
      inputTokens,
      outputTokens,
      thinkingTokens,
      totalTokens,
      inputOutputRatio,
    };
  });
}

export function computeConsumptionSummary(
  series: MonthlyCostPoint[],
  budgetAlertUsd: number,
  currency: AnalyticsCurrency,
  eurPerUsd: number
): ConsumptionAuditSummary {
  let totalSpend = 0;
  let totalSaved = 0;
  let totalRenders = 0;
  let totalServiceCalls = 0;
  let peakMonthLabel: string | null = null;
  let peakMonthCost = 0;
  let activeMonthsCount = 0;
  let totalInputTokens = 0;
  let totalOutputTokens = 0;
  let totalThinkingTokens = 0;

  for (const pt of series) {
    totalSpend += pt.totalCost;
    totalSaved += pt.savedCost;
    totalRenders += pt.rendersCount;
    totalServiceCalls += pt.servicesCount;
    totalInputTokens += pt.inputTokens;
    totalOutputTokens += pt.outputTokens;
    totalThinkingTokens += pt.thinkingTokens;
    if (pt.rendersCount > 0 || pt.servicesCount > 0) activeMonthsCount++;
    if (pt.totalCost > peakMonthCost) {
      peakMonthCost = pt.totalCost;
      peakMonthLabel = pt.shortLabel;
    }
  }

  const totalTokens = totalInputTokens + totalOutputTokens + totalThinkingTokens;
  const inputOutputRatio =
    totalOutputTokens > 0 ? roundRatio(totalInputTokens / totalOutputTokens) : 0;

  const inputSharePercent =
    totalTokens > 0 ? Math.round((totalInputTokens / totalTokens) * 100) : 0;
  const outputSharePercent =
    totalTokens > 0 ? Math.round((totalOutputTokens / totalTokens) * 100) : 0;
  const thinkingSharePercent =
    totalTokens > 0
      ? Math.max(0, 100 - inputSharePercent - outputSharePercent)
      : 0;

  const budgetLimit =
    currency === 'EUR' ? budgetAlertUsd * eurPerUsd : budgetAlertUsd;
  const budgetUsagePercent =
    budgetLimit > 0 ? Math.round((totalSpend / budgetLimit) * 100) : 0;

  return {
    totalSpend: roundCurrency(totalSpend),
    totalSaved: roundCurrency(totalSaved),
    totalRenders,
    totalServiceCalls,
    avgCostPerRender:
      totalRenders > 0 ? roundCurrency(totalSpend / totalRenders) : 0,
    peakMonthLabel,
    peakMonthCost: roundCurrency(peakMonthCost),
    activeMonthsCount,
    budgetLimit: roundCurrency(budgetLimit),
    budgetUsagePercent,
    exceedsBudget: totalSpend > budgetLimit && budgetLimit > 0,
    totalInputTokens,
    totalOutputTokens,
    totalThinkingTokens,
    totalTokens,
    inputOutputRatio,
    inputSharePercent,
    outputSharePercent,
    thinkingSharePercent,
  };
}

export function buildTokenDistribution(
  summary: ConsumptionAuditSummary
): TokenDistributionSegment[] {
  return [
    {
      key: 'input',
      label: 'Entrada (Prompt + Img)',
      tokens: summary.totalInputTokens,
      sharePercent: summary.inputSharePercent,
      color: '#22D3EE',
    },
    {
      key: 'output',
      label: 'Salida (Imagen / Vídeo)',
      tokens: summary.totalOutputTokens,
      sharePercent: summary.outputSharePercent,
      color: '#F59E0B',
    },
    {
      key: 'thinking',
      label: 'Razonamiento (Thinking)',
      tokens: summary.totalThinkingTokens,
      sharePercent: summary.thinkingSharePercent,
      color: '#A78BFA',
    },
  ];
}

function escapeCsvCell(val: string | number): string {
  const s = String(val ?? '');
  if (/[",\n\r]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

function escapeReportHtml(val: string): string {
  return String(val ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Generates an RFC-4180 CSV spreadsheet of monthly AI spend, render tiers, auxiliary services, and tokens.
 */
export function buildConsumptionAuditCsv(params: {
  series: MonthlyCostPoint[];
  summary: ConsumptionAuditSummary;
  projectName: string;
  currency: AnalyticsCurrency;
}): string {
  const { series, summary, projectName, currency } = params;
  const header = [
    'Proyecto',
    'Mes',
    `Coste 1K (${currency})`,
    `Coste 2K (${currency})`,
    `Coste 4K (${currency})`,
    `Coste 8K (${currency})`,
    `Servicios IA/Video (${currency})`,
    `Total Mes (${currency})`,
    `Acumulado (${currency})`,
    `Ahorro Optimizacion (${currency})`,
    'Renders',
    'Llamadas Servicios IA',
    'Tokens Entrada',
    'Tokens Salida',
    'Tokens Razonamiento',
  ];

  const rows = series.map((pt) => [
    projectName,
    pt.fullLabel,
    pt.cost1K.toFixed(4),
    pt.cost2K.toFixed(4),
    pt.cost4K.toFixed(4),
    pt.cost8K.toFixed(4),
    pt.costServices.toFixed(4),
    pt.totalCost.toFixed(4),
    pt.cumulativeCost.toFixed(4),
    pt.savedCost.toFixed(4),
    pt.rendersCount,
    pt.servicesCount,
    pt.inputTokens,
    pt.outputTokens,
    pt.thinkingTokens,
  ]);

  rows.push([
    projectName,
    'TOTAL PERIODO',
    '',
    '',
    '',
    '',
    '',
    summary.totalSpend.toFixed(4),
    summary.totalSpend.toFixed(4),
    summary.totalSaved.toFixed(4),
    summary.totalRenders,
    summary.totalServiceCalls,
    summary.totalInputTokens,
    summary.totalOutputTokens,
    summary.totalThinkingTokens,
  ]);

  return [header, ...rows].map((row) => row.map(escapeCsvCell).join(',')).join('\r\n');
}

/**
 * Generates a clean printable A4 HTML audit report suitable for client project cost billing.
 */
export function buildPrintableConsumptionReportHtml(params: {
  series: MonthlyCostPoint[];
  summary: ConsumptionAuditSummary;
  projectName: string;
  currency: AnalyticsCurrency;
}): string {
  const { series, summary, projectName, currency } = params;
  const sym = currency === 'EUR' ? '€' : '$';
  const fmt = (n: number) => `${sym}${n.toFixed(4)}`;
  const dateStr = new Date().toLocaleDateString('es-ES', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });

  const rowsHtml = series
    .map(
      (pt) => `<tr>
      <td>${escapeReportHtml(pt.fullLabel)}</td>
      <td class="num">${pt.rendersCount}</td>
      <td class="num">${pt.servicesCount}</td>
      <td class="num">${fmt(pt.cost1K + pt.cost2K + pt.cost4K + pt.cost8K)}</td>
      <td class="num">${fmt(pt.costServices)}</td>
      <td class="num strong">${fmt(pt.totalCost)}</td>
      <td class="num">${fmt(pt.cumulativeCost)}</td>
      <td class="num">${formatCompactTokens(pt.inputTokens)} / ${formatCompactTokens(pt.outputTokens)}</td>
    </tr>`
    )
    .join('');

  return `<!doctype html>
<html lang="es">
<head>
  <meta charset="UTF-8" />
  <title>Informe de Auditoría de Consumo IA — ${escapeReportHtml(projectName)}</title>
  <style>
    @page { size: A4 landscape; margin: 14mm; }
    body { font-family: system-ui, -apple-system, sans-serif; color: #111827; margin: 0; padding: 20px; }
    header { display: flex; justify-content: space-between; align-items: flex-end; border-bottom: 2px solid #111827; padding-bottom: 12px; margin-bottom: 18px; }
    h1 { font-size: 20px; margin: 0 0 4px; }
    .sub { font-size: 12px; color: #4B5563; }
    .kpis { display: grid; grid-template-columns: repeat(4, 1fr); gap: 12px; margin-bottom: 18px; }
    .kpi { border: 1px solid #D1D5DB; border-radius: 6px; padding: 10px 12px; background: #F9FAFB; }
    .kpi small { display: block; font-size: 10px; text-transform: uppercase; color: #6B7280; letter-spacing: 0.06em; margin-bottom: 4px; }
    .kpi strong { font-size: 18px; font-variant-numeric: tabular-nums; }
    table { width: 100%; border-collapse: collapse; font-size: 12px; }
    th, td { border-bottom: 1px solid #E5E7EB; padding: 7px 8px; text-align: left; }
    th { background: #F3F4F6; font-size: 11px; text-transform: uppercase; letter-spacing: 0.04em; color: #374151; }
    .num { text-align: right; font-variant-numeric: tabular-nums; font-family: ui-monospace, monospace; }
    .strong { font-weight: 700; }
    footer { margin-top: 18px; font-size: 11px; color: #6B7280; display: flex; justify-content: space-between; }
  </style>
</head>
<body>
  <header>
    <div>
      <h1>Informe de Auditoría de Consumo IA — ${escapeReportHtml(projectName)}</h1>
      <div class="sub">Desglose mensual de renders arquitectónicos, vídeo cinematográfico y servicios IA auxiliares</div>
    </div>
    <div class="sub">Emitido el ${escapeReportHtml(dateStr)} · Divisa: ${currency}</div>
  </header>
  <div class="kpis">
    <div class="kpi"><small>Gasto Total Periodo</small><strong>${fmt(summary.totalSpend)}</strong></div>
    <div class="kpi"><small>Presupuesto Límite (${summary.budgetUsagePercent}%)</small><strong>${fmt(summary.budgetLimit)}</strong></div>
    <div class="kpi"><small>Renders / Servicios IA</small><strong>${summary.totalRenders} / ${summary.totalServiceCalls}</strong></div>
    <div class="kpi"><small>Ahorro por Optimización</small><strong>${fmt(summary.totalSaved)}</strong></div>
  </div>
  <table>
    <thead>
      <tr>
        <th>Mes</th>
        <th class="num">Renders</th>
        <th class="num">Serv. IA</th>
        <th class="num">Coste Renders</th>
        <th class="num">Vídeo / IA Aux</th>
        <th class="num">Total Mes</th>
        <th class="num">Acumulado</th>
        <th class="num">Tokens In / Out</th>
      </tr>
    </thead>
    <tbody>${rowsHtml}</tbody>
  </table>
  <footer>
    <span>AI Render Engine Studio · Control de Costes</span>
    <span>Tokens totales: ${formatCompactTokens(summary.totalTokens)} (Ratio In/Out: ${summary.inputOutputRatio}x)</span>
  </footer>
</body>
</html>`;
}

