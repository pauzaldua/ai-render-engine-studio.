import React, { useEffect, useState } from 'react';
import { AlertTriangle, Calculator, RotateCcw, Settings2, X } from 'lucide-react';
import type {
  GlobalTelemetry,
  StudioProject,
  TariffConfig,
  ThinkingLevelKey,
} from '../types/studio';
import {
  createTariffConfigForModel,
  DEFAULT_TARIFF_CONFIG,
  formatCurrency,
  simulateProjectBudget,
} from '../utils/costCalculator';
import {
  getModelProfile,
  MODEL_CATALOG,
  normalizeModelId,
  resolveThinkingLevelForModel,
} from '../utils/modelCatalog';

interface BudgetSimulatorModalProps {
  open: boolean;
  onClose: () => void;
  tariffs: TariffConfig;
  onSaveTariffs: (next: TariffConfig) => void;
  sessionCostUsd: number;
  activeProject: StudioProject;
  telemetry: GlobalTelemetry;
  avgInputTokens: number;
}

const THINKING_OPTION_LABELS: Record<ThinkingLevelKey, string> = {
  minimal: 'minimal (0 tok pensamiento)',
  low: 'low (~512 tok)',
  medium: 'medium (~1,536 tok)',
  high: 'high (~3,584 tok)',
};

export const BudgetSimulatorModal: React.FC<BudgetSimulatorModalProps> = ({
  open,
  onClose,
  tariffs,
  onSaveTariffs,
  sessionCostUsd,
  activeProject,
  telemetry,
  avgInputTokens,
}) => {
  const [drafts1K, setDrafts1K] = useState(12);
  const [finals2K, setFinals2K] = useState(3);
  const [finals4K, setFinals4K] = useState(1);
  const [finals8K, setFinals8K] = useState(0);
  const [simThinking, setSimThinking] = useState<ThinkingLevelKey>('medium');
  const [draftTariffs, setDraftTariffs] = useState<TariffConfig>(tariffs);

  useEffect(() => {
    if (!open) return;
    setDraftTariffs(tariffs);
    setSimThinking((prev) => resolveThinkingLevelForModel(prev, tariffs.modelId));
  }, [open, tariffs]);

  if (!open) return null;

  const activeProfile = getModelProfile(draftTariffs.modelId);
  const normalizedDraftModelId = normalizeModelId(draftTariffs.modelId);
  const effectiveFinals8K = activeProfile.capabilities.supports8K ? finals8K : 0;
  const effectiveSimThinking = resolveThinkingLevelForModel(simThinking, draftTariffs.modelId);

  const sim = simulateProjectBudget({
    drafts1K,
    finals2K,
    finals4K,
    finals8K: effectiveFinals8K,
    thinkingLevel: effectiveSimThinking,
    avgInputTokensPerCall: Math.max(800, avgInputTokens),
    tariffs: draftTariffs,
  });

  const handleApply = (e: React.FormEvent) => {
    e.preventDefault();
    onSaveTariffs({
      ...draftTariffs,
      modelId: draftTariffs.modelId.trim() || DEFAULT_TARIFF_CONFIG.modelId,
    });
    onClose();
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="sim-modal-title"
      className="fixed inset-0 z-50 bg-[#0F172A]/30 backdrop-blur-[2px] flex items-center justify-center p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-3xl max-h-[90vh] bg-white border border-[#E2E6EC] rounded-2xl shadow-[0_20px_50px_rgba(15,23,42,0.14)] flex flex-col overflow-hidden">
        <div className="px-5 py-4 border-b border-[#E2E6EC] flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <Calculator className="w-4 h-4 text-[#1D4ED8]" aria-hidden="true" />
            <h2 id="sim-modal-title" className="text-[14px] font-semibold text-[#111827]">
              Simulador de Presupuesto, Tarifas y Modelo Gemini
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar simulador de presupuesto"
            className="text-[#667085] hover:text-[#111827] p-1.5 rounded-lg hover:bg-[#F1F3F6] transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        <form onSubmit={handleApply} className="flex-1 overflow-y-auto p-5 space-y-6">
          {/* Real Telemetry Counters */}
          <section aria-label="Contadores de gasto real">
            <h3 className="text-[11px] font-mono uppercase tracking-wider text-[#667085] mb-2.5">
              Telemetría Financiera Registrada (usageMetadata)
            </h3>
            <div className="grid grid-cols-3 gap-3">
              <div className="bg-[#F8F9FB] border border-[#E2E6EC] rounded-xl p-3.5">
                <div className="text-[11px] text-[#667085]">Sesión actual</div>
                <div className="mt-1 font-mono tabular-nums text-base font-semibold text-[#111827]">
                  {formatCurrency(sessionCostUsd, 'USD', 4)}
                </div>
                <div className="font-mono tabular-nums text-[11px] text-[#667085]">
                  {formatCurrency(sessionCostUsd * draftTariffs.eurPerUsd, 'EUR', 4)}
                </div>
              </div>
              <div className="bg-[#F8F9FB] border border-[#E2E6EC] rounded-xl p-3.5">
                <div className="text-[11px] text-[#667085] truncate">
                  Proyecto: {activeProject.name}
                </div>
                <div className="mt-1 font-mono tabular-nums text-base font-semibold text-[#1D4ED8]">
                  {formatCurrency(activeProject.totalCostUsd, 'USD', 4)}
                </div>
                <div className="font-mono tabular-nums text-[11px] text-[#667085]">
                  {formatCurrency(activeProject.totalCostUsd * draftTariffs.eurPerUsd, 'EUR', 4)}
                </div>
              </div>
              <div className="bg-[#F8F9FB] border border-[#E2E6EC] rounded-xl p-3.5">
                <div className="text-[11px] text-[#667085]">
                  Histórico total ({telemetry.totalRenders} renders)
                </div>
                <div className="mt-1 font-mono tabular-nums text-base font-semibold text-[#111827]">
                  {formatCurrency(telemetry.historicalCostUsd, 'USD', 4)}
                </div>
                <div className="font-mono tabular-nums text-[11px] text-[#047857] font-medium">
                  Ahorro acum. {formatCurrency(telemetry.totalSavedUsd, 'USD', 3)}
                </div>
              </div>
            </div>
          </section>

          {/* Interactive Budget Simulator */}
          <section
            aria-label="Simulador interactivo por volumen de proyecto"
            className="pt-5 border-t border-[#EEF0F4] grid grid-cols-1 md:grid-cols-2 gap-5"
          >
            <div className="space-y-3.5">
              <h3 className="text-xs font-semibold text-[#111827]">
                Simulador de Coste por Proyecto
              </h3>

              <div className="space-y-1.5">
                <div className="flex justify-between text-xs">
                  <label htmlFor="sim-1k" className="text-[#344054]">Pruebas Draft 1K</label>
                  <span className="font-mono tabular-nums font-medium text-[#0284C7]">
                    {drafts1K} renders
                  </span>
                </div>
                <input
                  id="sim-1k"
                  type="range"
                  min={0}
                  max={60}
                  value={drafts1K}
                  onChange={(e) => setDrafts1K(Number(e.target.value))}
                  style={{ '--slider-pct': `${(drafts1K / 60) * 100}%` } as React.CSSProperties}
                  className="vfb-slider w-full"
                />
              </div>

              <div className="space-y-1.5">
                <div className="flex justify-between text-xs">
                  <label htmlFor="sim-2k" className="text-[#344054]">Finales Producción 2K</label>
                  <span className="font-mono tabular-nums font-medium text-[#1D4ED8]">
                    {finals2K} renders
                  </span>
                </div>
                <input
                  id="sim-2k"
                  type="range"
                  min={0}
                  max={30}
                  value={finals2K}
                  onChange={(e) => setFinals2K(Number(e.target.value))}
                  style={{ '--slider-pct': `${(finals2K / 30) * 100}%` } as React.CSSProperties}
                  className="vfb-slider w-full"
                />
              </div>

              <div className="space-y-1.5">
                <div className="flex justify-between text-xs">
                  <label htmlFor="sim-4k" className="text-[#344054]">Finales Entrega 4K</label>
                  <span className="font-mono tabular-nums font-medium text-[#B45309]">
                    {finals4K} renders
                  </span>
                </div>
                <input
                  id="sim-4k"
                  type="range"
                  min={0}
                  max={20}
                  value={finals4K}
                  onChange={(e) => setFinals4K(Number(e.target.value))}
                  style={{ '--slider-pct': `${(finals4K / 20) * 100}%` } as React.CSSProperties}
                  className="vfb-slider w-full"
                />
              </div>

              {activeProfile.capabilities.supports8K && (
                <div className="space-y-1.5">
                  <div className="flex justify-between text-xs">
                    <label htmlFor="sim-8k" className="text-[#344054]">Ultra Master 8K (NB3)</label>
                    <span className="font-mono tabular-nums font-medium text-[#B91C1C]">
                      {finals8K} renders
                    </span>
                  </div>
                  <input
                    id="sim-8k"
                    type="range"
                    min={0}
                    max={10}
                    value={finals8K}
                    onChange={(e) => setFinals8K(Number(e.target.value))}
                    style={{ '--slider-pct': `${(finals8K / 10) * 100}%` } as React.CSSProperties}
                    className="vfb-slider w-full"
                  />
                </div>
              )}

              <div>
                <label htmlFor="sim-think" className="block text-xs text-[#475467] mb-1">
                  Nivel de pensamiento simulado
                </label>
                <select
                  id="sim-think"
                  value={effectiveSimThinking}
                  onChange={(e) => setSimThinking(e.target.value as ThinkingLevelKey)}
                  className="studio-select w-full bg-white border border-[#D0D5DD] focus:border-[#1D4ED8] rounded-lg px-2.5 py-1.5 text-xs font-mono text-[#111827] outline-none"
                >
                  {activeProfile.thinkingLevels.map((lvl) => (
                    <option key={lvl} value={lvl}>
                      {THINKING_OPTION_LABELS[lvl]}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="bg-[#F8F9FB] border border-[#E2E6EC] rounded-xl p-4 flex flex-col justify-between space-y-3">
              <div className="space-y-2">
                <div className="text-[11px] text-[#667085]">
                  Presupuesto estimado ({sim.totalCalls} generaciones)
                </div>
                <div className="flex items-baseline gap-3 font-mono tabular-nums">
                  <span className="text-2xl font-semibold text-[#111827]">
                    {formatCurrency(sim.totalUsd, 'USD', 3)}
                  </span>
                  <span className="text-sm text-[#667085]">
                    {formatCurrency(sim.totalEur, 'EUR', 3)}
                  </span>
                </div>
                <div className="text-xs font-mono tabular-nums text-[#047857] font-medium">
                  Ahorro flujo Draft 1K: {formatCurrency(sim.savingsVsAll4KUsd, 'USD', 3)} (-
                  {sim.savingsPercent}% vs todo en 4K)
                </div>
              </div>

              <div className="space-y-1.5 pt-2.5 border-t border-[#E2E6EC] text-[11px] font-mono tabular-nums text-[#475467]">
                <div className="flex justify-between">
                  <span>{drafts1K}× Draft 1K</span>
                  <span className="text-[#111827]">{formatCurrency(sim.draft1KCostUsd, 'USD', 4)}</span>
                </div>
                <div className="flex justify-between">
                  <span>{finals2K}× Final 2K</span>
                  <span className="text-[#111827]">{formatCurrency(sim.final2KCostUsd, 'USD', 4)}</span>
                </div>
                <div className="flex justify-between">
                  <span>{finals4K}× Final 4K</span>
                  <span className="text-[#111827]">{formatCurrency(sim.final4KCostUsd, 'USD', 4)}</span>
                </div>
                {activeProfile.capabilities.supports8K && (
                  <div className="flex justify-between text-[#B91C1C]">
                    <span>{effectiveFinals8K}× Ultra 8K</span>
                    <span>{formatCurrency(sim.final8KCostUsd, 'USD', 4)}</span>
                  </div>
                )}
              </div>

              {sim.exceedsAlert && (
                <div className="flex items-center gap-2 text-xs text-[#B45309] bg-[#FFFBEB] border border-[#FDE68A] rounded-lg px-2.5 py-2">
                  <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>
                    Supera la alerta de límite (${draftTariffs.budgetAlertUsd.toFixed(2)} USD)
                  </span>
                </div>
              )}
            </div>
          </section>

          {/* Editable Model & Tariffs Settings */}
          <section
            aria-label="Ajustes de modelo y tarifas editables"
            className="pt-5 border-t border-[#EEF0F4] space-y-3.5"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-semibold text-[#111827] flex items-center gap-1.5">
                <Settings2 className="w-3.5 h-3.5 text-[#1D4ED8]" aria-hidden="true" />
                Selector de Modelo y Tarifas Editables
              </h3>
              <button
                type="button"
                onClick={() => setDraftTariffs(DEFAULT_TARIFF_CONFIG)}
                className="text-[11px] font-medium text-[#667085] hover:text-[#111827] flex items-center gap-1 cursor-pointer transition-colors"
              >
                <RotateCcw className="w-3 h-3" aria-hidden="true" />
                Restablecer valores
              </button>
            </div>

            <div className="space-y-2">
              <label htmlFor="model-id-input" className="block text-[11px] font-medium text-[#475467]">
                Identificador de Modelo Gemini (editable)
              </label>
              <input
                id="model-id-input"
                type="text"
                value={draftTariffs.modelId}
                onChange={(e) =>
                  setDraftTariffs((prev) => ({ ...prev, modelId: e.target.value }))
                }
                className="w-full bg-white border border-[#D0D5DD] focus:border-[#1D4ED8] focus:ring-2 focus:ring-[#1D4ED8]/15 rounded-lg px-3 py-1.5 font-mono text-xs text-[#111827] focus:outline-none"
              />
              <div className="flex flex-wrap gap-1.5">
                {MODEL_CATALOG.map((m) => {
                  const active = normalizedDraftModelId === m.id;
                  return (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => {
                        setDraftTariffs((prev) => createTariffConfigForModel(m.id, prev));
                        setSimThinking((prev) => resolveThinkingLevelForModel(prev, m.id));
                      }}
                      className={`px-2.5 py-1 rounded-lg border text-[11px] font-mono cursor-pointer transition-colors ${
                        active
                          ? 'bg-[#EFF6FF] border-[#93C5FD] text-[#1D4ED8] font-semibold'
                          : 'bg-[#F8F9FB] border-[#E2E6EC] text-[#475467] hover:bg-white hover:text-[#111827]'
                      }`}
                    >
                      {m.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="grid grid-cols-2 md:grid-cols-5 gap-2.5">
              <div>
                <label htmlFor="rate-input" className="block text-[10.5px] text-[#475467] mb-1">
                  Input ($/1M tok)
                </label>
                <input
                  id="rate-input"
                  type="number"
                  step="0.05"
                  min={0}
                  value={draftTariffs.inputPerMillionUsd}
                  onChange={(e) =>
                    setDraftTariffs((p) => ({
                      ...p,
                      inputPerMillionUsd: Math.max(0, Number(e.target.value)),
                    }))
                  }
                  className="w-full bg-white border border-[#D0D5DD] focus:border-[#1D4ED8] rounded-lg px-2 py-1.5 font-mono tabular-nums text-xs text-[#111827] outline-none"
                />
              </div>

              <div>
                <label htmlFor="rate-think" className="block text-[10.5px] text-[#475467] mb-1">
                  Thinking ($/1M)
                </label>
                <input
                  id="rate-think"
                  type="number"
                  step="0.1"
                  min={0}
                  value={draftTariffs.thinkingPerMillionUsd}
                  onChange={(e) =>
                    setDraftTariffs((p) => ({
                      ...p,
                      thinkingPerMillionUsd: Math.max(0, Number(e.target.value)),
                    }))
                  }
                  className="w-full bg-white border border-[#D0D5DD] focus:border-[#1D4ED8] rounded-lg px-2 py-1.5 font-mono tabular-nums text-xs text-[#111827] outline-none"
                />
              </div>

              <div>
                <label htmlFor="rate-out" className="block text-[10.5px] text-[#475467] mb-1">
                  Output ($/1M)
                </label>
                <input
                  id="rate-out"
                  type="number"
                  step="0.5"
                  min={0}
                  value={draftTariffs.outputPerMillionUsd}
                  onChange={(e) =>
                    setDraftTariffs((p) => ({
                      ...p,
                      outputPerMillionUsd: Math.max(0, Number(e.target.value)),
                    }))
                  }
                  className="w-full bg-white border border-[#D0D5DD] focus:border-[#1D4ED8] rounded-lg px-2 py-1.5 font-mono tabular-nums text-xs text-[#111827] outline-none"
                />
              </div>

              <div>
                <label htmlFor="rate-eur" className="block text-[10.5px] text-[#475467] mb-1">
                  Tasa EUR / USD
                </label>
                <input
                  id="rate-eur"
                  type="number"
                  step="0.01"
                  min={0.1}
                  value={draftTariffs.eurPerUsd}
                  onChange={(e) =>
                    setDraftTariffs((p) => ({
                      ...p,
                      eurPerUsd: Math.max(0.1, Number(e.target.value)),
                    }))
                  }
                  className="w-full bg-white border border-[#D0D5DD] focus:border-[#1D4ED8] rounded-lg px-2 py-1.5 font-mono tabular-nums text-xs text-[#111827] outline-none"
                />
              </div>

              <div>
                <label htmlFor="rate-alert" className="block text-[10.5px] text-[#475467] mb-1">
                  Alerta límite ($)
                </label>
                <input
                  id="rate-alert"
                  type="number"
                  step="0.5"
                  min={0.1}
                  value={draftTariffs.budgetAlertUsd}
                  onChange={(e) =>
                    setDraftTariffs((p) => ({
                      ...p,
                      budgetAlertUsd: Math.max(0.1, Number(e.target.value)),
                    }))
                  }
                  className="w-full bg-white border border-[#D0D5DD] focus:border-[#1D4ED8] rounded-lg px-2 py-1.5 font-mono tabular-nums text-xs text-[#111827] outline-none"
                />
              </div>
            </div>

            <div className="pt-3 border-t border-[#EEF0F4] space-y-2">
              <div className="text-[11px] font-medium text-[#475467]">
                Tarifas Vídeo Omni Flash ($/seg) y Servicios IA
              </div>
              <div className="grid grid-cols-2 md:grid-cols-5 gap-2.5">
                {(['360p', '720p', '1080p', '4k'] as const).map((resKey) => (
                  <div key={resKey}>
                    <label
                      htmlFor={`rate-video-${resKey}`}
                      className="block text-[10.5px] text-[#475467] mb-1"
                    >
                      Vídeo {resKey.toUpperCase()} ($/s)
                    </label>
                    <input
                      id={`rate-video-${resKey}`}
                      type="number"
                      step="0.01"
                      min={0}
                      value={
                        draftTariffs.videoPerSecondUsd?.[resKey] ??
                        DEFAULT_TARIFF_CONFIG.videoPerSecondUsd[resKey]
                      }
                      onChange={(e) =>
                        setDraftTariffs((p) => ({
                          ...p,
                          videoPerSecondUsd: {
                            ...(p.videoPerSecondUsd ?? DEFAULT_TARIFF_CONFIG.videoPerSecondUsd),
                            [resKey]: Math.max(0, Number(e.target.value)),
                          },
                        }))
                      }
                      className="w-full bg-white border border-[#D0D5DD] focus:border-[#1D4ED8] rounded-lg px-2 py-1.5 font-mono tabular-nums text-xs text-[#111827] outline-none"
                    />
                  </div>
                ))}

                <div>
                  <label htmlFor="rate-maps" className="block text-[10.5px] text-[#475467] mb-1">
                    Maps Tool ($/req)
                  </label>
                  <input
                    id="rate-maps"
                    type="number"
                    step="0.005"
                    min={0}
                    value={
                      draftTariffs.mapsGroundingToolUsd ??
                      DEFAULT_TARIFF_CONFIG.mapsGroundingToolUsd
                    }
                    onChange={(e) =>
                      setDraftTariffs((p) => ({
                        ...p,
                        mapsGroundingToolUsd: Math.max(0, Number(e.target.value)),
                      }))
                    }
                    className="w-full bg-white border border-[#D0D5DD] focus:border-[#1D4ED8] rounded-lg px-2 py-1.5 font-mono tabular-nums text-xs text-[#111827] outline-none"
                  />
                </div>
              </div>
            </div>
          </section>

          <div className="pt-4 border-t border-[#E2E6EC] flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-lg border border-[#D0D5DD] bg-white hover:bg-[#F8F9FB] text-xs font-medium text-[#344054] cursor-pointer transition-colors"
            >
              Cancelar
            </button>
            <button
              type="submit"
              className="px-4 py-2 rounded-lg bg-[#111827] hover:bg-[#1F2937] text-white font-semibold text-xs cursor-pointer transition-colors"
            >
              Guardar Tarifas y Modelo
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
