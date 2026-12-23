import React, { useEffect, useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  AlertTriangle,
  ArrowRightLeft,
  BarChart3,
  DollarSign,
  Download,
  Printer,
  TrendingUp,
  X,
} from 'lucide-react';
import type { RenderIteration, ServiceCostEvent, TariffConfig } from '../types/studio';
import {
  buildConsumptionAuditCsv,
  buildMonthlyCostSeries,
  buildTokenDistribution,
  computeConsumptionSummary,
  formatCompactTokens,
  type AnalyticsCurrency,
  type AnalyticsRange,
  type AnalyticsScope,
  type MonthlyCostPoint,
} from '../utils/consumptionAnalytics';
import { formatCurrency } from '../utils/costCalculator';
import { buildConsumptionAuditPdfBlob } from '../utils/pdfGenerator';
import { triggerBrowserDownload } from '../utils/exportStudioPack';

export interface ConsumptionAnalyticsProps {
  projectIterations: RenderIteration[];
  allIterations: RenderIteration[];
  projectCostEvents?: ServiceCostEvent[];
  allCostEvents?: ServiceCostEvent[];
  activeProjectName: string;
  tariffs: TariffConfig;
  variant?: 'dock' | 'modal';
}

interface TooltipPayloadEntry {
  payload?: MonthlyCostPoint;
}

const CHART_COLORS = {
  res1K: '#0284C7',
  res2K: '#2563EB',
  res4K: '#D97706',
  res8K: '#DC2626',
  services: '#059669',
  cumulative: '#059669',
  input: '#0284C7',
  output: '#D97706',
  thinking: '#7C3AED',
} as const;

const TOKEN_SEGMENT_COLOR: Record<string, string> = {
  input: CHART_COLORS.input,
  output: CHART_COLORS.output,
  thinking: CHART_COLORS.thinking,
};

const CostAuditTooltip: React.FC<{
  active?: boolean;
  payload?: TooltipPayloadEntry[];
  currency: AnalyticsCurrency;
}> = ({ active, payload, currency }) => {
  if (!active || !payload || payload.length === 0) return null;
  const pt = payload[0]?.payload;
  if (!pt) return null;

  return (
    <div className="bg-white border border-[#D0D5DD] rounded-lg px-3 py-2.5 shadow-[0_8px_24px_rgba(15,23,42,0.12)] text-[11px] font-mono tabular-nums space-y-1.5 min-w-[224px]">
      <div className="flex items-center justify-between gap-3 border-b border-[#EEF0F4] pb-1.5">
        <span className="font-sans font-semibold text-[#111827]">{pt.fullLabel}</span>
        <span className="text-[#667085]">{pt.rendersCount} renders</span>
      </div>

      <div className="space-y-0.5">
        <div className="flex items-center justify-between gap-3">
          <span className="flex items-center gap-1.5 text-[#475467]">
            <span className="w-2 h-2 rounded-xs bg-[#0284C7] inline-block" />
            Draft 1K ({pt.count1K})
          </span>
          <span className="text-[#111827]">{formatCurrency(pt.cost1K, currency, 4)}</span>
        </div>
        <div className="flex items-center justify-between gap-3">
          <span className="flex items-center gap-1.5 text-[#475467]">
            <span className="w-2 h-2 rounded-xs bg-[#2563EB] inline-block" />
            Prod 2K ({pt.count2K})
          </span>
          <span className="text-[#111827]">{formatCurrency(pt.cost2K, currency, 4)}</span>
        </div>
        <div className="flex items-center justify-between gap-3">
          <span className="flex items-center gap-1.5 text-[#475467]">
            <span className="w-2 h-2 rounded-xs bg-[#D97706] inline-block" />
            Master 4K ({pt.count4K})
          </span>
          <span className="text-[#111827]">{formatCurrency(pt.cost4K, currency, 4)}</span>
        </div>
        {pt.count8K > 0 && (
          <div className="flex items-center justify-between gap-3">
            <span className="flex items-center gap-1.5 text-[#475467]">
              <span className="w-2 h-2 rounded-xs bg-[#DC2626] inline-block" />
              Ultra 8K ({pt.count8K})
            </span>
            <span className="text-[#111827]">{formatCurrency(pt.cost8K, currency, 4)}</span>
          </div>
        )}
        {pt.servicesCount > 0 && (
          <div className="flex items-center justify-between gap-3">
            <span className="flex items-center gap-1.5 text-[#475467]">
              <span className="w-2 h-2 rounded-xs bg-[#059669] inline-block" />
              Vídeo / IA Aux ({pt.servicesCount})
            </span>
            <span className="text-[#111827]">{formatCurrency(pt.costServices, currency, 4)}</span>
          </div>
        )}
      </div>

      <div className="pt-1.5 border-t border-[#EEF0F4] space-y-0.5">
        <div className="flex items-center justify-between gap-3 font-semibold">
          <span className="text-[#344054]">Total mes</span>
          <span className="text-[#1D4ED8]">{formatCurrency(pt.totalCost, currency, 4)}</span>
        </div>
        <div className="flex items-center justify-between gap-3 text-[10px]">
          <span className="text-[#667085]">Acumulado</span>
          <span className="text-[#047857] font-medium">
            {formatCurrency(pt.cumulativeCost, currency, 4)}
          </span>
        </div>
        <div className="flex items-center justify-between gap-3 text-[10px]">
          <span className="text-[#667085]">Tokens In / Out</span>
          <span className="text-[#344054]">
            {formatCompactTokens(pt.inputTokens)} / {formatCompactTokens(pt.outputTokens)}
            {pt.inputOutputRatio > 0 ? ` (${pt.inputOutputRatio.toFixed(2)}:1)` : ''}
          </span>
        </div>
      </div>
    </div>
  );
};

const TokenRatioTooltip: React.FC<{
  active?: boolean;
  payload?: TooltipPayloadEntry[];
}> = ({ active, payload }) => {
  if (!active || !payload || payload.length === 0) return null;
  const pt = payload[0]?.payload;
  if (!pt) return null;

  return (
    <div className="bg-white border border-[#D0D5DD] rounded-lg px-3 py-2.5 shadow-[0_8px_24px_rgba(15,23,42,0.12)] text-[11px] font-mono tabular-nums space-y-1.5 min-w-[228px]">
      <div className="flex items-center justify-between gap-3 border-b border-[#EEF0F4] pb-1.5">
        <span className="font-sans font-semibold text-[#111827]">{pt.fullLabel}</span>
        <span className="text-[#667085]">{formatCompactTokens(pt.totalTokens)} tok</span>
      </div>

      <div className="space-y-0.5">
        <div className="flex items-center justify-between gap-3">
          <span className="flex items-center gap-1.5 text-[#475467]">
            <span className="w-2 h-2 rounded-xs bg-[#0284C7] inline-block" />
            Entrada (Prompt/Img)
          </span>
          <span className="text-[#111827]">{pt.inputTokens.toLocaleString('es-ES')}</span>
        </div>
        <div className="flex items-center justify-between gap-3">
          <span className="flex items-center gap-1.5 text-[#475467]">
            <span className="w-2 h-2 rounded-xs bg-[#D97706] inline-block" />
            Salida (Render Img)
          </span>
          <span className="text-[#111827]">{pt.outputTokens.toLocaleString('es-ES')}</span>
        </div>
        <div className="flex items-center justify-between gap-3">
          <span className="flex items-center gap-1.5 text-[#475467]">
            <span className="w-2 h-2 rounded-xs bg-[#7C3AED] inline-block" />
            Razonamiento
          </span>
          <span className="text-[#111827]">{pt.thinkingTokens.toLocaleString('es-ES')}</span>
        </div>
      </div>

      <div className="pt-1.5 border-t border-[#EEF0F4] flex items-center justify-between gap-3">
        <span className="text-[#667085]">Relación Entrada / Salida</span>
        <span className="text-[#1D4ED8] font-semibold">
          {pt.inputOutputRatio > 0 ? `${pt.inputOutputRatio.toFixed(2)}:1` : '—'}
        </span>
      </div>
    </div>
  );
};

export const ConsumptionAnalytics: React.FC<ConsumptionAnalyticsProps> = ({
  projectIterations,
  allIterations,
  projectCostEvents = [],
  allCostEvents = [],
  activeProjectName,
  tariffs,
  variant = 'dock',
}) => {
  const [scope, setScope] = useState<AnalyticsScope>('project');
  const [range, setRange] = useState<AnalyticsRange>('6m');
  const [currency, setCurrency] = useState<AnalyticsCurrency>('USD');
  const [dockChartMode, setDockChartMode] = useState<'cost' | 'tokens'>('cost');

  const targetIterations = scope === 'project' ? projectIterations : allIterations;
  const targetCostEvents = scope === 'project' ? projectCostEvents : allCostEvents;

  const series = useMemo(
    () =>
      buildMonthlyCostSeries({
        iterations: targetIterations,
        costEvents: targetCostEvents,
        currency,
        eurPerUsd: tariffs.eurPerUsd,
        range,
      }),
    [targetIterations, targetCostEvents, currency, tariffs.eurPerUsd, range]
  );

  const summary = useMemo(
    () =>
      computeConsumptionSummary(
        series,
        tariffs.budgetAlertUsd,
        currency,
        tariffs.eurPerUsd
      ),
    [series, tariffs.budgetAlertUsd, currency, tariffs.eurPerUsd]
  );

  const tokenDistribution = useMemo(
    () => buildTokenDistribution(summary),
    [summary]
  );

  const activeMonths = useMemo(
    () => series.filter((pt) => pt.rendersCount > 0 || pt.servicesCount > 0).reverse(),
    [series]
  );

  const symbol = currency === 'USD' ? '$' : '€';

  const renderFilterControls = () => (
    <div className="flex flex-wrap items-center gap-1.5">
      {/* Scope Toggle */}
      <div
        role="group"
        aria-label="Alcance de analítica"
        className="flex items-center bg-[#F1F3F6] border border-[#E2E6EC] rounded-md p-0.5 text-[10px]"
      >
        <button
          type="button"
          onClick={() => setScope('project')}
          className={`px-2 py-0.5 rounded cursor-pointer transition-colors ${
            scope === 'project'
              ? 'bg-white text-[#111827] font-medium shadow-[0_1px_2px_rgba(15,23,42,0.06)]'
              : 'text-[#667085] hover:text-[#111827]'
          }`}
        >
          Proyecto
        </button>
        <button
          type="button"
          onClick={() => setScope('studio')}
          className={`px-2 py-0.5 rounded cursor-pointer transition-colors ${
            scope === 'studio'
              ? 'bg-white text-[#111827] font-medium shadow-[0_1px_2px_rgba(15,23,42,0.06)]'
              : 'text-[#667085] hover:text-[#111827]'
          }`}
        >
          Estudio ({allIterations.length})
        </button>
      </div>

      {/* Time Range Toggle */}
      <div
        role="group"
        aria-label="Ventana temporal"
        className="flex items-center bg-[#F1F3F6] border border-[#E2E6EC] rounded-md p-0.5 text-[10px] font-mono"
      >
        {(
          [
            { id: '6m', label: '6M' },
            { id: '12m', label: '12M' },
            { id: 'all', label: 'Todo' },
          ] as Array<{ id: AnalyticsRange; label: string }>
        ).map((r) => (
          <button
            key={r.id}
            type="button"
            onClick={() => setRange(r.id)}
            className={`px-1.5 py-0.5 rounded cursor-pointer transition-colors ${
              range === r.id
                ? 'bg-white text-[#1D4ED8] font-semibold shadow-[0_1px_2px_rgba(15,23,42,0.06)]'
                : 'text-[#667085] hover:text-[#111827]'
            }`}
          >
            {r.label}
          </button>
        ))}
      </div>

      {/* Currency Toggle */}
      <div
        role="group"
        aria-label="Moneda de auditoría"
        className="flex items-center bg-[#F1F3F6] border border-[#E2E6EC] rounded-md p-0.5 text-[10px] font-mono"
      >
        {(['USD', 'EUR'] as AnalyticsCurrency[]).map((cur) => (
          <button
            key={cur}
            type="button"
            onClick={() => setCurrency(cur)}
            className={`px-1.5 py-0.5 rounded cursor-pointer transition-colors ${
              currency === cur
                ? 'bg-white text-[#111827] font-semibold shadow-[0_1px_2px_rgba(15,23,42,0.06)]'
                : 'text-[#667085] hover:text-[#111827]'
            }`}
          >
            {cur}
          </button>
        ))}
      </div>

      {/* Export CSV & Printable Billing Report */}
      <button
        type="button"
        data-testid="analytics-export-csv-btn"
        title="Exportar auditoría de costes en CSV para Excel / Facturación"
        onClick={() => {
          const scopeName =
            scope === 'project' ? activeProjectName : 'Estudio-Completo';
          const csv = buildConsumptionAuditCsv({
            series,
            summary,
            projectName: scopeName,
            currency,
          });
          const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url;
          a.download = `auditoria-consumo-${scopeName.toLowerCase().replace(/[^a-z0-9]+/gi, '-')}.csv`;
          a.click();
          window.setTimeout(() => URL.revokeObjectURL(url), 1000);
        }}
        className="h-6.5 px-2 rounded-md bg-white border border-[#E2E6EC] hover:border-[#CBD2DC] text-[10px] font-medium text-[#344054] hover:text-[#111827] flex items-center gap-1 cursor-pointer transition-colors whitespace-nowrap"
      >
        <Download className="w-3 h-3 text-[#1D4ED8]" aria-hidden="true" />
        <span>CSV</span>
      </button>
      <button
        type="button"
        data-testid="analytics-print-report-btn"
        title="Descargar informe de auditoría A4 en PDF"
        onClick={() => {
          const scopeName =
            scope === 'project' ? activeProjectName : 'Todos los proyectos del estudio';
          const pdf = buildConsumptionAuditPdfBlob({
            series,
            summary,
            projectName: scopeName,
            currency,
          });
          triggerBrowserDownload(pdf.blob, pdf.filename);
        }}
        className="h-6.5 px-2 rounded-md bg-white border border-[#E2E6EC] hover:border-[#CBD2DC] text-[10px] font-medium text-[#344054] hover:text-[#111827] flex items-center gap-1 cursor-pointer transition-colors whitespace-nowrap"
      >
        <Printer className="w-3 h-3 text-[#047857]" aria-hidden="true" />
        <span>Informe PDF</span>
      </button>
    </div>
  );

  // Full Dedicated Audit Modal Layout
  if (variant === 'modal') {
    return (
      <div
        data-testid="consumption-analytics-modal-body"
        className="flex flex-col gap-4 text-[#111827]"
      >
        {/* Top Filter Row */}
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[#EEF0F4]">
          <div className="text-xs text-[#667085]">
            Alcance activo:{' '}
            <span className="text-[#111827] font-semibold">
              {scope === 'project' ? activeProjectName : 'Todos los proyectos del estudio'}
            </span>
          </div>
          {renderFilterControls()}
        </div>

        {/* 4 Compact KPI Audit Summary Cards */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 font-mono tabular-nums">
          <div className="bg-[#F8F9FB] border border-[#E2E6EC] rounded-xl p-3.5 space-y-1.5">
            <div className="flex items-center justify-between text-[10px] font-sans uppercase tracking-wider text-[#667085]">
              <span>Gasto Acumulado ({currency})</span>
              {summary.exceedsBudget && (
                <AlertTriangle className="w-3.5 h-3.5 text-[#B45309]" aria-hidden="true" />
              )}
            </div>
            <div
              data-testid="modal-analytics-total-spend"
              className="text-xl font-semibold text-[#111827]"
            >
              {formatCurrency(summary.totalSpend, currency, 4)}
            </div>
            <div className="space-y-1">
              <div className="h-1.5 w-full rounded-full bg-[#E2E6EC] overflow-hidden">
                <div
                  className={`h-full ${
                    summary.exceedsBudget
                      ? 'bg-[#DC2626]'
                      : summary.budgetUsagePercent > 75
                        ? 'bg-[#D97706]'
                        : 'bg-[#1D4ED8]'
                  }`}
                  style={{
                    width: `${Math.min(100, Math.max(summary.totalSpend > 0 ? 3 : 0, summary.budgetUsagePercent))}%`,
                  }}
                />
              </div>
              <div className="text-[10px] text-[#667085]">
                Límite {formatCurrency(summary.budgetLimit, currency, 2)} ({summary.budgetUsagePercent}%)
              </div>
            </div>
          </div>

          <div className="bg-[#F8F9FB] border border-[#E2E6EC] rounded-xl p-3.5 space-y-1.5">
            <div className="text-[10px] font-sans uppercase tracking-wider text-[#667085]">
              Relación Tokens Entrada / Salida
            </div>
            <div
              data-testid="modal-analytics-token-ratio"
              className="text-xl font-semibold text-[#0284C7]"
            >
              {summary.inputOutputRatio > 0 ? `${summary.inputOutputRatio.toFixed(2)}:1` : '—'}
            </div>
            <div className="text-[10px] text-[#475467]">
              In {formatCompactTokens(summary.totalInputTokens)} · Out{' '}
              {formatCompactTokens(summary.totalOutputTokens)} · Think{' '}
              {formatCompactTokens(summary.totalThinkingTokens)}
            </div>
          </div>

          <div className="bg-[#F8F9FB] border border-[#E2E6EC] rounded-xl p-3.5 space-y-1.5">
            <div className="text-[10px] font-sans uppercase tracking-wider text-[#667085]">
              Ahorro Pre-Procesador
            </div>
            <div className="text-xl font-semibold text-[#047857]">
              {formatCurrency(summary.totalSaved, currency, 3)}
            </div>
            <div className="text-[10px] text-[#475467]">
              {summary.totalRenders} renders · Media{' '}
              {formatCurrency(summary.avgCostPerRender, currency, 3)}/img
            </div>
          </div>

          <div className="bg-[#F8F9FB] border border-[#E2E6EC] rounded-xl p-3.5 space-y-1.5">
            <div className="text-[10px] font-sans uppercase tracking-wider text-[#667085]">
              Mes Pico de Consumo
            </div>
            <div className="text-xl font-semibold text-[#1D4ED8]">
              {summary.peakMonthLabel ?? '—'}
            </div>
            <div className="text-[10px] text-[#475467]">
              {summary.peakMonthLabel
                ? `${formatCurrency(summary.peakMonthCost, currency, 4)} · ${summary.activeMonthsCount} meses activos`
                : 'Sin actividad en el periodo'}
            </div>
          </div>
        </div>

        {/* Dual Side-by-Side Recharts Visualizations */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          {/* Chart 1: Monthly Historical Spend + Cumulative Line */}
          <div className="lg:col-span-7 bg-[#F8F9FB] border border-[#E2E6EC] rounded-xl p-4 flex flex-col gap-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-[#111827]">
                <DollarSign className="w-3.5 h-3.5 text-[#1D4ED8]" aria-hidden="true" />
                <span>Gasto Histórico Mensual ({currency}) y Acumulado</span>
              </div>
              <div className="flex items-center gap-2.5 text-[10px] font-mono text-[#475467]">
                <span className="flex items-center gap-1">
                  <span className="w-2 h-2 rounded-xs bg-[#0284C7] inline-block" />
                  1K
                </span>
                <span className="flex items-center gap-1">
                  <span className="w-2 h-2 rounded-xs bg-[#2563EB] inline-block" />
                  2K
                </span>
                <span className="flex items-center gap-1">
                  <span className="w-2 h-2 rounded-xs bg-[#D97706] inline-block" />
                  4K
                </span>
                <span className="flex items-center gap-1">
                  <span className="w-2 h-2 rounded-xs bg-[#DC2626] inline-block" />
                  8K
                </span>
                <span className="flex items-center gap-1">
                  <span className="w-2 h-2 rounded-xs bg-[#059669] inline-block" />
                  Vídeo/IA
                </span>
                <span className="flex items-center gap-1">
                  <span className="w-2.5 h-0.5 bg-[#059669] inline-block" />
                  Acum.
                </span>
              </div>
            </div>

            <div data-testid="modal-cost-chart" className="h-[230px] w-full">
              {summary.totalRenders === 0 && summary.totalServiceCalls === 0 ? (
                <div className="w-full h-full flex items-center justify-center text-xs text-[#667085] border border-dashed border-[#D0D5DD] rounded-lg bg-white">
                  Sin consumo registrado en el periodo seleccionado.
                </div>
              ) : (
                <ResponsiveContainer width="100%" height="100%">
                  <ComposedChart
                    data={series}
                    margin={{ top: 10, right: 8, left: 0, bottom: 0 }}
                    barCategoryGap="24%"
                  >
                    <CartesianGrid stroke="#E2E6EC" strokeDasharray="3 3" vertical={false} />
                    <XAxis
                      dataKey="shortLabel"
                      tick={{ fill: '#667085', fontSize: 10, fontFamily: 'JetBrains Mono, monospace' }}
                      axisLine={{ stroke: '#E2E6EC' }}
                      tickLine={false}
                    />
                    <YAxis
                      yAxisId="monthly"
                      width={52}
                      tick={{ fill: '#667085', fontSize: 10, fontFamily: 'JetBrains Mono, monospace' }}
                      axisLine={false}
                      tickLine={false}
                      tickFormatter={(v: number) =>
                        v === 0 ? `${symbol}0` : `${symbol}${v < 1 ? v.toFixed(3) : v.toFixed(2)}`
                      }
                    />
                    <YAxis
                      yAxisId="cumulative"
                      orientation="right"
                      width={52}
                      tick={{ fill: '#059669', fontSize: 10, fontFamily: 'JetBrains Mono, monospace' }}
                      axisLine={false}
                      tickLine={false}
                      tickFormatter={(v: number) =>
                        v === 0 ? `${symbol}0` : `${symbol}${v < 1 ? v.toFixed(2) : v.toFixed(1)}`
                      }
                    />
                    <Tooltip
                      cursor={{ fill: 'rgba(17, 24, 39, 0.04)' }}
                      content={<CostAuditTooltip currency={currency} />}
                    />
                    <Bar
                      yAxisId="monthly"
                      dataKey="cost1K"
                      name="Draft 1K"
                      stackId="monthlyCost"
                      fill={CHART_COLORS.res1K}
                      maxBarSize={36}
                    />
                    <Bar
                      yAxisId="monthly"
                      dataKey="cost2K"
                      name="Prod 2K"
                      stackId="monthlyCost"
                      fill={CHART_COLORS.res2K}
                      maxBarSize={36}
                    />
                    <Bar
                      yAxisId="monthly"
                      dataKey="cost4K"
                      name="Master 4K"
                      stackId="monthlyCost"
                      fill={CHART_COLORS.res4K}
                      maxBarSize={36}
                    />
                    <Bar
                      yAxisId="monthly"
                      dataKey="cost8K"
                      name="Ultra 8K"
                      stackId="monthlyCost"
                      fill={CHART_COLORS.res8K}
                      maxBarSize={36}
                    />
                    <Bar
                      yAxisId="monthly"
                      dataKey="costServices"
                      name="Vídeo / IA Aux"
                      stackId="monthlyCost"
                      fill={CHART_COLORS.services}
                      radius={[3, 3, 0, 0]}
                      maxBarSize={36}
                    />
                    <Line
                      yAxisId="cumulative"
                      type="monotone"
                      dataKey="cumulativeCost"
                      name="Acumulado"
                      stroke={CHART_COLORS.cumulative}
                      strokeWidth={2}
                      isAnimationActive={false}
                      dot={{ r: 3, fill: '#FFFFFF', stroke: CHART_COLORS.cumulative, strokeWidth: 1.5 }}
                      activeDot={{ r: 4, fill: CHART_COLORS.cumulative }}
                    />
                  </ComposedChart>
                </ResponsiveContainer>
              )}
            </div>
          </div>

          {/* Chart 2: Input vs Output vs Thinking Tokens */}
          <div className="lg:col-span-5 bg-[#F8F9FB] border border-[#E2E6EC] rounded-xl p-4 flex flex-col gap-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-[#111827]">
                <ArrowRightLeft className="w-3.5 h-3.5 text-[#0284C7]" aria-hidden="true" />
                <span>Tokens Entrada vs. Salida</span>
              </div>
              <div className="flex items-center gap-2.5 text-[10px] font-mono text-[#475467]">
                <span className="flex items-center gap-1">
                  <span className="w-2 h-2 rounded-xs bg-[#0284C7] inline-block" />
                  Entrada
                </span>
                <span className="flex items-center gap-1">
                  <span className="w-2 h-2 rounded-xs bg-[#D97706] inline-block" />
                  Salida
                </span>
                <span className="flex items-center gap-1">
                  <span className="w-2 h-2 rounded-xs bg-[#7C3AED] inline-block" />
                  Think
                </span>
              </div>
            </div>

            <div data-testid="modal-tokens-chart" className="h-[178px] w-full">
              {summary.totalTokens === 0 ? (
                <div className="w-full h-full flex items-center justify-center text-xs text-[#667085] border border-dashed border-[#D0D5DD] rounded-lg bg-white">
                  Sin telemetría de tokens registrada.
                </div>
              ) : (
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={series}
                    margin={{ top: 10, right: 8, left: 0, bottom: 0 }}
                    barGap={2}
                    barCategoryGap="22%"
                  >
                    <CartesianGrid stroke="#E2E6EC" strokeDasharray="3 3" vertical={false} />
                    <XAxis
                      dataKey="shortLabel"
                      tick={{ fill: '#667085', fontSize: 10, fontFamily: 'JetBrains Mono, monospace' }}
                      axisLine={{ stroke: '#E2E6EC' }}
                      tickLine={false}
                    />
                    <YAxis
                      width={44}
                      tick={{ fill: '#667085', fontSize: 10, fontFamily: 'JetBrains Mono, monospace' }}
                      axisLine={false}
                      tickLine={false}
                      tickFormatter={(v: number) => formatCompactTokens(v)}
                    />
                    <Tooltip
                      cursor={{ fill: 'rgba(17, 24, 39, 0.04)' }}
                      content={<TokenRatioTooltip />}
                    />
                    <Bar
                      dataKey="inputTokens"
                      name="Entrada"
                      fill={CHART_COLORS.input}
                      radius={[2, 2, 0, 0]}
                      maxBarSize={18}
                    />
                    <Bar
                      dataKey="outputTokens"
                      name="Salida"
                      fill={CHART_COLORS.output}
                      radius={[2, 2, 0, 0]}
                      maxBarSize={18}
                    />
                    <Bar
                      dataKey="thinkingTokens"
                      name="Razonamiento"
                      fill={CHART_COLORS.thinking}
                      radius={[2, 2, 0, 0]}
                      maxBarSize={18}
                    />
                  </BarChart>
                </ResponsiveContainer>
              )}
            </div>

            {/* Proportional Input / Output / Thinking Breakdown Bar */}
            <div className="pt-2 border-t border-[#E2E6EC] space-y-1.5">
              <div className="h-2 w-full rounded-full bg-[#E2E6EC] overflow-hidden flex">
                {tokenDistribution.map((seg) => (
                  <div
                    key={seg.key}
                    style={{
                      width: `${seg.sharePercent}%`,
                      backgroundColor: TOKEN_SEGMENT_COLOR[seg.key] ?? seg.color,
                    }}
                    title={`${seg.label}: ${seg.tokens.toLocaleString('es-ES')} (${seg.sharePercent}%)`}
                  />
                ))}
              </div>
              <div className="grid grid-cols-3 divide-x divide-[#E2E6EC] text-[10px] font-mono tabular-nums">
                {tokenDistribution.map((seg, idx) => (
                  <div
                    key={seg.key}
                    className={`flex items-center justify-between gap-1.5 text-[#667085] ${
                      idx === 0 ? 'pr-2.5' : idx === 1 ? 'px-2.5' : 'pl-2.5'
                    }`}
                  >
                    <span className="truncate">
                      {seg.key === 'input' ? 'In' : seg.key === 'output' ? 'Out' : 'Think'}{' '}
                      <strong className="text-[#111827]">{seg.sharePercent}%</strong>
                    </span>
                    <span className="text-[#344054]">{formatCompactTokens(seg.tokens)}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>

        {/* Monthly Ledger Table */}
        {activeMonths.length > 0 && (
          <div className="bg-white border border-[#E2E6EC] rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-[11px] font-mono tabular-nums">
                <thead className="bg-[#F8F9FB] text-[#667085] border-b border-[#E2E6EC] text-[10px] uppercase">
                  <tr>
                    <th className="px-3.5 py-2.5 font-sans font-semibold">Mes</th>
                    <th className="px-3.5 py-2.5 text-right">Renders</th>
                    <th className="px-3.5 py-2.5 text-right">1K / 2K / 4K / 8K</th>
                    <th className="px-3.5 py-2.5 text-right">Tokens In</th>
                    <th className="px-3.5 py-2.5 text-right">Tokens Out</th>
                    <th className="px-3.5 py-2.5 text-right">Ratio In/Out</th>
                    <th className="px-3.5 py-2.5 text-right">Gasto Mes</th>
                    <th className="px-3.5 py-2.5 text-right">Acumulado</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EEF0F4]">
                  {activeMonths.map((pt) => (
                    <tr key={pt.monthKey} className="hover:bg-[#F8F9FB]">
                      <td className="px-3.5 py-2 font-sans font-medium text-[#111827]">
                        {pt.fullLabel}
                      </td>
                      <td className="px-3.5 py-2 text-right text-[#344054]">{pt.rendersCount}</td>
                      <td className="px-3.5 py-2 text-right text-[#667085]">
                        {pt.count1K} / {pt.count2K} / {pt.count4K} / {pt.count8K}
                      </td>
                      <td className="px-3.5 py-2 text-right text-[#0284C7]">
                        {pt.inputTokens.toLocaleString('es-ES')}
                      </td>
                      <td className="px-3.5 py-2 text-right text-[#B45309]">
                        {pt.outputTokens.toLocaleString('es-ES')}
                      </td>
                      <td className="px-3.5 py-2 text-right text-[#344054]">
                        {pt.inputOutputRatio > 0 ? `${pt.inputOutputRatio.toFixed(2)}:1` : '—'}
                      </td>
                      <td className="px-3.5 py-2 text-right font-semibold text-[#111827]">
                        {formatCurrency(pt.totalCost, currency, 4)}
                      </td>
                      <td className="px-3.5 py-2 text-right text-[#047857] font-medium">
                        {formatCurrency(pt.cumulativeCost, currency, 4)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    );
  }

  // Dock Mode (Embedded at bottom of HistoryFilmstrip)
  return (
    <div
      data-testid="consumption-analytics-panel"
      className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-hidden bg-white"
    >
      {/* Left Audit KPI Strip */}
      <div className="w-full lg:w-[292px] shrink-0 px-3.5 py-2.5 border-b lg:border-b-0 lg:border-r border-[#E2E6EC] flex flex-col justify-between gap-2 bg-[#F8F9FB]">
        {/* Cumulative Spend + Budget Progress */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[10px] font-mono uppercase tracking-wider text-[#667085]">
              Gasto Acumulado ({scope === 'project' ? 'Proyecto' : 'Estudio'})
            </span>
            {summary.exceedsBudget && (
              <AlertTriangle
                className="w-3.5 h-3.5 text-[#B45309] shrink-0"
                aria-label="Presupuesto excedido"
              />
            )}
          </div>

          <div className="flex items-baseline justify-between gap-2 font-mono tabular-nums">
            <span
              data-testid="analytics-total-spend"
              className="text-lg font-semibold text-[#111827] leading-none"
            >
              {formatCurrency(summary.totalSpend, currency, 4)}
            </span>
            <span className="text-[10px] text-[#667085]">
              límite {formatCurrency(summary.budgetLimit, currency, 2)} ({summary.budgetUsagePercent}%)
            </span>
          </div>

          <div className="h-1.5 w-full rounded-full bg-[#E2E6EC] overflow-hidden">
            <div
              className={`h-full transition-all ${
                summary.exceedsBudget
                  ? 'bg-[#DC2626]'
                  : summary.budgetUsagePercent > 75
                    ? 'bg-[#D97706]'
                    : 'bg-[#1D4ED8]'
              }`}
              style={{
                width: `${Math.min(100, Math.max(summary.totalSpend > 0 ? 3 : 0, summary.budgetUsagePercent))}%`,
              }}
            />
          </div>
        </div>

        {/* 4 Compact Tabular Audit Metrics */}
        <div className="grid grid-cols-4 gap-1.5 pt-2 border-t border-[#E2E6EC] font-mono tabular-nums">
          <div>
            <div className="text-[9.5px] font-sans text-[#667085]">Renders</div>
            <div className="text-xs font-semibold text-[#111827]">{summary.totalRenders}</div>
          </div>
          <div>
            <div className="text-[9.5px] font-sans text-[#667085]">Media/Img</div>
            <div className="text-xs font-semibold text-[#111827]">
              {formatCurrency(summary.avgCostPerRender, currency, 3)}
            </div>
          </div>
          <div>
            <div className="text-[9.5px] font-sans text-[#667085]">Ahorro</div>
            <div className="text-xs font-semibold text-[#047857]">
              {formatCurrency(summary.totalSaved, currency, 3)}
            </div>
          </div>
          <div>
            <div className="text-[9.5px] font-sans text-[#667085]">In / Out</div>
            <div
              data-testid="analytics-token-ratio"
              className="text-xs font-semibold text-[#0284C7]"
            >
              {summary.inputOutputRatio > 0 ? `${summary.inputOutputRatio.toFixed(2)}:1` : '—'}
            </div>
          </div>
        </div>

        {/* Token Mix Micro-Bar + Peak Month Footer */}
        <div className="space-y-1.5 pt-1.5 border-t border-[#E2E6EC]">
          <div className="flex items-center gap-2 text-[9.5px] font-mono tabular-nums text-[#667085]">
            <span>In {summary.inputSharePercent}%</span>
            <div className="flex-1 h-1.5 rounded-full bg-[#E2E6EC] overflow-hidden flex">
              {tokenDistribution.map((seg) => (
                <div
                  key={seg.key}
                  style={{
                    width: `${seg.sharePercent}%`,
                    backgroundColor: TOKEN_SEGMENT_COLOR[seg.key] ?? seg.color,
                  }}
                />
              ))}
            </div>
            <span>Out {summary.outputSharePercent}%</span>
          </div>

          <div className="flex items-center justify-between text-[10px] text-[#475467]">
            <span className="flex items-center gap-1 truncate">
              <TrendingUp className="w-3 h-3 text-[#1D4ED8] shrink-0" aria-hidden="true" />
              <span className="truncate font-medium">
                {scope === 'project' ? activeProjectName : 'Todos los proyectos'}
              </span>
            </span>
            <span className="font-mono tabular-nums text-[#111827] shrink-0 ml-2">
              {summary.peakMonthLabel
                ? `Pico ${summary.peakMonthLabel}: ${formatCurrency(summary.peakMonthCost, currency, 3)}`
                : 'Sin actividad'}
            </span>
          </div>
        </div>
      </div>

      {/* Right Recharts Monthly Audit Workspace */}
      <div className="flex-1 min-w-0 flex flex-col px-3.5 py-2 overflow-hidden bg-white">
        {/* Toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-2 pb-1.5">
          <div className="flex items-center gap-3">
            {/* Cost vs Input/Output Tokens Toggle */}
            <div
              role="group"
              aria-label="Métrica del gráfico"
              className="flex items-center bg-[#F1F3F6] border border-[#E2E6EC] rounded-md p-0.5 text-[10px]"
            >
              <button
                type="button"
                data-testid="analytics-view-cost"
                onClick={() => setDockChartMode('cost')}
                className={`px-2 py-0.5 rounded flex items-center gap-1 cursor-pointer transition-colors ${
                  dockChartMode === 'cost'
                    ? 'bg-white text-[#1D4ED8] font-semibold shadow-[0_1px_2px_rgba(15,23,42,0.06)]'
                    : 'text-[#667085] hover:text-[#111827]'
                }`}
              >
                <DollarSign className="w-3 h-3" aria-hidden="true" />
                <span>Gasto ({currency})</span>
              </button>
              <button
                type="button"
                data-testid="analytics-view-tokens"
                onClick={() => setDockChartMode('tokens')}
                className={`px-2 py-0.5 rounded flex items-center gap-1 cursor-pointer transition-colors ${
                  dockChartMode === 'tokens'
                    ? 'bg-white text-[#0284C7] font-semibold shadow-[0_1px_2px_rgba(15,23,42,0.06)]'
                    : 'text-[#667085] hover:text-[#111827]'
                }`}
              >
                <ArrowRightLeft className="w-3 h-3" aria-hidden="true" />
                <span>Tokens In/Out</span>
              </button>
            </div>

            {/* Dynamic Legend */}
            {dockChartMode === 'cost' ? (
              <div className="hidden xl:flex items-center gap-3 text-[10px] font-mono text-[#475467]">
                <span className="flex items-center gap-1">
                  <span className="w-2 h-2 rounded-xs bg-[#0284C7] inline-block" />
                  1K Draft
                </span>
                <span className="flex items-center gap-1">
                  <span className="w-2 h-2 rounded-xs bg-[#2563EB] inline-block" />
                  2K Prod
                </span>
                <span className="flex items-center gap-1">
                  <span className="w-2 h-2 rounded-xs bg-[#D97706] inline-block" />
                  4K Master
                </span>
                <span className="flex items-center gap-1">
                  <span className="w-2 h-2 rounded-xs bg-[#DC2626] inline-block" />
                  8K Ultra
                </span>
                <span className="flex items-center gap-1">
                  <span className="w-2 h-2 rounded-xs bg-[#059669] inline-block" />
                  Vídeo/IA
                </span>
              </div>
            ) : (
              <div className="hidden xl:flex items-center gap-3 text-[10px] font-mono text-[#475467]">
                <span className="flex items-center gap-1">
                  <span className="w-2 h-2 rounded-xs bg-[#0284C7] inline-block" />
                  Entrada ({formatCompactTokens(summary.totalInputTokens)})
                </span>
                <span className="flex items-center gap-1">
                  <span className="w-2 h-2 rounded-xs bg-[#D97706] inline-block" />
                  Salida ({formatCompactTokens(summary.totalOutputTokens)})
                </span>
                <span className="flex items-center gap-1">
                  <span className="w-2 h-2 rounded-xs bg-[#7C3AED] inline-block" />
                  Thinking ({formatCompactTokens(summary.totalThinkingTokens)})
                </span>
              </div>
            )}
          </div>

          <div className="flex items-center gap-1.5">
            {renderFilterControls()}
          </div>
        </div>

        {/* Recharts Chart Container */}
        <div
          data-testid="monthly-cost-barchart"
          className="flex-1 min-h-[145px] w-full"
        >
          {summary.totalRenders === 0 && summary.totalServiceCalls === 0 ? (
            <div className="w-full h-full flex flex-col items-center justify-center text-center gap-1 border border-dashed border-[#D0D5DD] rounded-lg bg-[#F8F9FB] px-4">
              <p className="text-xs text-[#344054] font-semibold">
                Sin consumo registrado en {scope === 'project' ? 'este proyecto' : 'el estudio'}
              </p>
              <p className="text-[11px] text-[#667085]">
                {scope === 'project' && allIterations.length > 0
                  ? 'Cambia el alcance a "Estudio" para auditar el gasto histórico y los tokens de todos los proyectos.'
                  : 'Genera tu primer render o vídeo para auditar el gasto mensual y la relación de tokens.'}
              </p>
            </div>
          ) : dockChartMode === 'cost' ? (
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={series}
                margin={{ top: 8, right: 12, left: 0, bottom: 0 }}
                barCategoryGap="24%"
              >
                <CartesianGrid stroke="#E2E6EC" strokeDasharray="3 3" vertical={false} />
                <XAxis
                  dataKey="shortLabel"
                  tick={{ fill: '#667085', fontSize: 10, fontFamily: 'JetBrains Mono, monospace' }}
                  axisLine={{ stroke: '#E2E6EC' }}
                  tickLine={false}
                />
                <YAxis
                  width={54}
                  tick={{ fill: '#667085', fontSize: 10, fontFamily: 'JetBrains Mono, monospace' }}
                  axisLine={false}
                  tickLine={false}
                  tickFormatter={(v: number) =>
                    v === 0 ? `${symbol}0` : `${symbol}${v < 1 ? v.toFixed(3) : v.toFixed(2)}`
                  }
                />
                <Tooltip
                  cursor={{ fill: 'rgba(17, 24, 39, 0.04)' }}
                  content={<CostAuditTooltip currency={currency} />}
                />
                <Bar
                  dataKey="cost1K"
                  name="Draft 1K"
                  stackId="monthlyCost"
                  fill={CHART_COLORS.res1K}
                  maxBarSize={40}
                />
                <Bar
                  dataKey="cost2K"
                  name="Prod 2K"
                  stackId="monthlyCost"
                  fill={CHART_COLORS.res2K}
                  maxBarSize={40}
                />
                <Bar
                  dataKey="cost4K"
                  name="Master 4K"
                  stackId="monthlyCost"
                  fill={CHART_COLORS.res4K}
                  maxBarSize={40}
                />
                <Bar
                  dataKey="cost8K"
                  name="Ultra 8K"
                  stackId="monthlyCost"
                  fill={CHART_COLORS.res8K}
                  maxBarSize={40}
                />
                <Bar
                  dataKey="costServices"
                  name="Vídeo / IA Aux"
                  stackId="monthlyCost"
                  fill={CHART_COLORS.services}
                  radius={[3, 3, 0, 0]}
                  maxBarSize={40}
                />
              </BarChart>
            </ResponsiveContainer>
          ) : (
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={series}
                margin={{ top: 8, right: 12, left: 0, bottom: 0 }}
                barGap={3}
                barCategoryGap="22%"
              >
                <CartesianGrid stroke="#E2E6EC" strokeDasharray="3 3" vertical={false} />
                <XAxis
                  dataKey="shortLabel"
                  tick={{ fill: '#667085', fontSize: 10, fontFamily: 'JetBrains Mono, monospace' }}
                  axisLine={{ stroke: '#E2E6EC' }}
                  tickLine={false}
                />
                <YAxis
                  width={48}
                  tick={{ fill: '#667085', fontSize: 10, fontFamily: 'JetBrains Mono, monospace' }}
                  axisLine={false}
                  tickLine={false}
                  tickFormatter={(v: number) => formatCompactTokens(v)}
                />
                <Tooltip
                  cursor={{ fill: 'rgba(17, 24, 39, 0.04)' }}
                  content={<TokenRatioTooltip />}
                />
                <Bar
                  dataKey="inputTokens"
                  name="Entrada"
                  fill={CHART_COLORS.input}
                  radius={[2, 2, 0, 0]}
                  maxBarSize={22}
                />
                <Bar
                  dataKey="outputTokens"
                  name="Salida"
                  fill={CHART_COLORS.output}
                  radius={[2, 2, 0, 0]}
                  maxBarSize={22}
                />
                <Bar
                  dataKey="thinkingTokens"
                  name="Razonamiento"
                  fill={CHART_COLORS.thinking}
                  radius={[2, 2, 0, 0]}
                  maxBarSize={22}
                />
              </BarChart>
            </ResponsiveContainer>
          )}
        </div>
      </div>
    </div>
  );
};

interface ConsumptionAnalyticsModalProps {
  open: boolean;
  onClose: () => void;
  projectIterations: RenderIteration[];
  allIterations: RenderIteration[];
  projectCostEvents?: ServiceCostEvent[];
  allCostEvents?: ServiceCostEvent[];
  activeProjectName: string;
  tariffs: TariffConfig;
}

export const ConsumptionAnalyticsModal: React.FC<ConsumptionAnalyticsModalProps> = ({
  open,
  onClose,
  projectIterations,
  allIterations,
  projectCostEvents = [],
  allCostEvents = [],
  activeProjectName,
  tariffs,
}) => {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Auditoría de Consumo y Tokens"
      data-testid="consumption-analytics-modal"
      className="fixed inset-0 z-50 bg-[#0F172A]/30 backdrop-blur-[2px] flex items-center justify-center p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-6xl max-h-[90vh] bg-white border border-[#E2E6EC] rounded-2xl shadow-[0_20px_50px_rgba(15,23,42,0.14)] flex flex-col overflow-hidden">
        <div className="h-12 px-5 border-b border-[#E2E6EC] flex items-center justify-between shrink-0 bg-white">
          <div className="flex items-center gap-2">
            <BarChart3 className="w-4 h-4 text-[#1D4ED8]" aria-hidden="true" />
            <h2 className="text-sm font-semibold text-[#111827]">
              Auditoría Financiera y Relación de Tokens
            </h2>
            <span className="hidden sm:inline text-[11px] font-mono text-[#667085]">
              · Gasto histórico mensual (Renders + Vídeo + IA) + Entrada/Salida
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar auditoría de consumo"
            className="p-1.5 rounded-lg text-[#667085] hover:text-[#111827] hover:bg-[#F1F3F6] cursor-pointer transition-colors"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5">
          <ConsumptionAnalytics
            variant="modal"
            projectIterations={projectIterations}
            allIterations={allIterations}
            projectCostEvents={projectCostEvents}
            allCostEvents={allCostEvents}
            activeProjectName={activeProjectName}
            tariffs={tariffs}
          />
        </div>
      </div>
    </div>
  );
};
