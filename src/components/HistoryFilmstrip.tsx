import React, { useState } from 'react';
import {
  ArrowUpRight,
  BarChart3,
  ChevronDown,
  ChevronUp,
  Film,
  GitBranch,
  History,
  Maximize2,
  RotateCcw,
  Star,
  Trash2,
} from 'lucide-react';
import type {
  RenderIteration,
  ResolutionMode,
  ServiceCostEvent,
  TariffConfig,
} from '../types/studio';
import { formatCurrency } from '../utils/costCalculator';
import { getModelProfile } from '../utils/modelCatalog';
import {
  ConsumptionAnalytics,
  ConsumptionAnalyticsModal,
} from './ConsumptionAnalytics';

interface HistoryFilmstripProps {
  iterations: RenderIteration[];
  allIterations: RenderIteration[];
  projectCostEvents?: ServiceCostEvent[];
  allCostEvents?: ServiceCostEvent[];
  activeProjectName: string;
  tariffs: TariffConfig;
  activeIterationId: string | null;
  chainedFromIterationId: string | null;
  urlsMap: Record<string, string>;
  isRendering: boolean;
  onSelectIteration: (iterationId: string) => void;
  onToggleFavorite: (iterationId: string) => void;
  onRestoreParams: (iteration: RenderIteration) => void;
  onPromoteIteration: (iteration: RenderIteration, targetRes: ResolutionMode) => void;
  onChainAsBase: (iteration: RenderIteration) => void;
  onAnimateIteration: (iteration: RenderIteration) => void;
  onDeleteIteration: (iterationId: string) => void;
}

export const HistoryFilmstrip: React.FC<HistoryFilmstripProps> = ({
  iterations,
  allIterations,
  projectCostEvents = [],
  allCostEvents = [],
  activeProjectName,
  tariffs,
  activeIterationId,
  chainedFromIterationId,
  urlsMap,
  isRendering,
  onSelectIteration,
  onToggleFavorite,
  onRestoreParams,
  onPromoteIteration,
  onChainAsBase,
  onAnimateIteration,
  onDeleteIteration,
}) => {
  const [activeTab, setActiveTab] = useState<'iterations' | 'analytics'>('iterations');
  const [collapsed, setCollapsed] = useState(false);
  const [auditModalOpen, setAuditModalOpen] = useState(false);

  const dockHeightClass = collapsed
    ? 'h-9'
    : activeTab === 'analytics'
      ? 'h-[286px]'
      : 'h-[124px]';

  return (
    <section
      aria-label="Historial versionado y analítica de consumo"
      className={`${dockHeightClass} shrink-0 bg-white border-t border-[#E2E6EC] flex flex-col overflow-hidden transition-[height] duration-150`}
    >
      {/* Dock Tab Bar */}
      <div className="h-9 px-4 border-b border-[#EEF0F4] flex items-center justify-between gap-2 shrink-0 bg-[#F8F9FB]">
        <div
          role="tablist"
          aria-label="Vistas del historial"
          className="flex items-center gap-1"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'iterations'}
            data-testid="history-tab-iterations"
            onClick={() => {
              setActiveTab('iterations');
              setCollapsed(false);
            }}
            className={`h-6.5 px-2.5 rounded-md text-[11.5px] font-medium flex items-center gap-1.5 transition-colors cursor-pointer ${
              activeTab === 'iterations' && !collapsed
                ? 'bg-white text-[#111827] shadow-[0_1px_2px_rgba(17,24,39,0.06)] ring-1 ring-[#D0D5DD] font-semibold'
                : 'text-[#667085] hover:text-[#111827] hover:bg-[#EEF0F4]'
            }`}
          >
            <History
              className={`w-3.5 h-3.5 ${
                activeTab === 'iterations' && !collapsed ? 'text-[#1D4ED8]' : 'text-[#667085]'
              }`}
              aria-hidden="true"
            />
            <span>Iteraciones</span>
            <span className="font-mono tabular-nums text-[10.5px] text-[#667085]">
              {iterations.length}
            </span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'analytics'}
            data-testid="history-tab-analytics"
            onClick={() => {
              setActiveTab('analytics');
              setCollapsed(false);
            }}
            className={`h-6.5 px-2.5 rounded-md text-[11.5px] font-medium flex items-center gap-1.5 transition-colors cursor-pointer ${
              activeTab === 'analytics' && !collapsed
                ? 'bg-white text-[#1D4ED8] shadow-[0_1px_2px_rgba(17,24,39,0.06)] ring-1 ring-[#BFDBFE] font-semibold'
                : 'text-[#667085] hover:text-[#111827] hover:bg-[#EEF0F4]'
            }`}
          >
            <BarChart3 className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Analítica de Consumo</span>
          </button>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            data-testid="history-open-audit-modal"
            onClick={() => setAuditModalOpen(true)}
            title="Abrir auditoría completa de costes y tokens"
            className="h-6.5 px-2.5 rounded-md bg-white hover:bg-[#F1F3F6] border border-[#E2E6EC] text-[11px] font-medium text-[#475467] hover:text-[#111827] flex items-center gap-1.5 shrink-0 cursor-pointer transition-colors"
          >
            <Maximize2 className="w-3 h-3 text-[#1D4ED8]" aria-hidden="true" />
            <span>Auditoría</span>
          </button>

          <button
            type="button"
            onClick={() => setCollapsed((v) => !v)}
            aria-label={collapsed ? 'Expandir panel de historial' : 'Contraer panel de historial'}
            title={collapsed ? 'Expandir historial' : 'Contraer historial'}
            className="w-6.5 h-6.5 rounded-md hover:bg-[#EEF0F4] text-[#667085] hover:text-[#111827] flex items-center justify-center transition-colors cursor-pointer"
          >
            {collapsed ? (
              <ChevronUp className="w-3.5 h-3.5" aria-hidden="true" />
            ) : (
              <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
            )}
          </button>
        </div>
      </div>

      {!collapsed &&
        (activeTab === 'analytics' ? (
          <ConsumptionAnalytics
            variant="dock"
            projectIterations={iterations}
            allIterations={allIterations}
            projectCostEvents={projectCostEvents}
            allCostEvents={allCostEvents}
            activeProjectName={activeProjectName}
            tariffs={tariffs}
          />
        ) : (
          <div className="flex-1 overflow-x-auto overflow-y-hidden px-4 py-2 flex items-center gap-3 bg-white">
            {iterations.length === 0 ? (
              <div className="w-full text-center text-[12px] text-[#667085]">
                Sin iteraciones aún. Pulsa{' '}
                <strong className="text-[#111827] font-semibold">Renderizar</strong> o{' '}
                <span className="font-mono text-[#111827]">⌘↵</span> para generar la v1.
              </div>
            ) : (
              iterations.map((iter) => {
                const isSelected = iter.id === activeIterationId;
                const isChained = iter.id === chainedFromIterationId;
                const thumb =
                  urlsMap[iter.thumbnailAssetId || iter.outputAssetId] ??
                  urlsMap[iter.outputAssetId];
                const supports8K = getModelProfile(tariffs.modelId).capabilities.supports8K;
                const promoteTarget: ResolutionMode | null =
                  iter.resolution === '1K'
                    ? '2K'
                    : iter.resolution === '2K'
                      ? '4K'
                      : iter.resolution === '4K' && supports8K
                        ? '8K'
                        : null;

                const nb3Tag = iter.svgContent
                  ? 'SVG'
                  : iter.layerAssetIds && iter.layerAssetIds.length > 0
                    ? `${iter.layerAssetIds.length} Capas`
                    : iter.taskMode === 'dense_maps'
                      ? iter.paramsSnapshot.denseMapType === 'normals'
                        ? 'Normales'
                        : iter.paramsSnapshot.denseMapType === 'segmentation'
                          ? 'Segm.'
                          : 'Depth'
                      : iter.taskMode === 'upscale'
                        ? 'Upscale'
                        : iter.backgroundMode === 'transparent'
                          ? 'Alpha'
                          : null;

                return (
                  <div
                    key={iter.id}
                    className={`h-full w-[264px] shrink-0 rounded-lg flex overflow-hidden transition-all border ${
                      isSelected
                        ? 'bg-[#EFF6FF]/60 border-[#1D4ED8] ring-1 ring-[#1D4ED8]/20'
                        : 'bg-[#F8F9FB] border-[#E2E6EC] hover:border-[#CBD2DC]'
                    }`}
                  >
                    {/* Thumbnail Click Area */}
                    <button
                      type="button"
                      onClick={() => onSelectIteration(iter.id)}
                      aria-label={`Ver versión v${iter.versionNumber} en ${iter.resolution}`}
                      className="w-[100px] h-full shrink-0 relative bg-[#ECEEF2] overflow-hidden cursor-pointer border-r border-[#E2E6EC]"
                    >
                      {thumb ? (
                        <img
                          src={thumb}
                          alt={`Render v${iter.versionNumber}`}
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <div className="w-full h-full flex items-center justify-center text-[10px] font-mono text-[#667085]">
                          v{iter.versionNumber}
                        </div>
                      )}
                      <div className="absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded bg-[#111827]/80 font-mono text-[9.5px] font-medium text-white">
                        v{iter.versionNumber} · {iter.resolution}
                      </div>
                      {nb3Tag && (
                        <div className="absolute bottom-1.5 right-1.5 px-1.5 py-0.5 rounded bg-white/92 font-mono text-[8.5px] font-semibold text-[#111827]">
                          {nb3Tag}
                        </div>
                      )}
                      {isChained && (
                        <div className="absolute bottom-1.5 left-1.5 px-1.5 py-0.5 rounded bg-[#1D4ED8] font-mono text-[8.5px] font-semibold text-white">
                          BASE
                        </div>
                      )}
                    </button>

                    {/* Metadata & 1-Click Actions */}
                    <div className="flex-1 min-w-0 px-2.5 py-1.5 flex flex-col justify-between">
                      <div className="flex items-start justify-between gap-1">
                        <div className="font-mono tabular-nums leading-tight min-w-0">
                          <div className="text-[11px] text-[#111827] whitespace-nowrap">
                            {iter.estimatedCostUsd !== undefined ? (
                              <span title="Coste estimado → Coste real consumido">
                                <span className="text-[#667085]">
                                  {formatCurrency(iter.estimatedCostUsd, 'USD', 3)}→
                                </span>
                                <strong className="text-[#047857] font-semibold">
                                  {formatCurrency(iter.realCostUsd, 'USD', 4)}
                                </strong>
                              </span>
                            ) : (
                              formatCurrency(iter.realCostUsd, 'USD', 4)
                            )}
                          </div>
                          <div className="text-[10px] text-[#667085] whitespace-nowrap mt-0.5">
                            {formatCurrency(iter.realCostEur, 'EUR', 3)} · {iter.thinkingLevel}
                          </div>
                        </div>

                        <div className="flex items-center gap-0.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => onToggleFavorite(iter.id)}
                            aria-label={
                              iter.isFavorite
                                ? `Quitar favorito v${iter.versionNumber}`
                                : `Marcar favorita v${iter.versionNumber}`
                            }
                            className={`p-1 rounded hover:bg-[#EEF0F4] transition-colors cursor-pointer ${
                              iter.isFavorite
                                ? 'text-[#B45309]'
                                : 'text-[#98A2B3] hover:text-[#111827]'
                            }`}
                          >
                            <Star
                              className={`w-3 h-3 ${iter.isFavorite ? 'fill-current' : ''}`}
                              aria-hidden="true"
                            />
                          </button>
                          <button
                            type="button"
                            onClick={() => onDeleteIteration(iter.id)}
                            aria-label={`Eliminar versión v${iter.versionNumber}`}
                            className="p-1 rounded text-[#98A2B3] hover:text-[#B91C1C] hover:bg-[#FEF2F2] transition-colors cursor-pointer"
                          >
                            <Trash2 className="w-3 h-3" aria-hidden="true" />
                          </button>
                        </div>
                      </div>

                      {/* Quick Studio Actions */}
                      <div className="flex items-center gap-1 pt-1 border-t border-[#E2E6EC]">
                        <button
                          type="button"
                          onClick={() => onRestoreParams(iter)}
                          title="Restaurar parámetros de esta versión"
                          aria-label={`Restaurar parámetros de v${iter.versionNumber}`}
                          className="w-6.5 h-6 rounded bg-white hover:bg-[#EEF0F4] border border-[#E2E6EC] text-[#475467] hover:text-[#111827] flex items-center justify-center transition-colors cursor-pointer"
                        >
                          <RotateCcw className="w-3 h-3" aria-hidden="true" />
                        </button>

                        <button
                          type="button"
                          onClick={() => onChainAsBase(iter)}
                          title="Usar esta iteración como nueva base"
                          aria-label={`Encadenar v${iter.versionNumber} como nueva base`}
                          className={`w-6.5 h-6 rounded border flex items-center justify-center transition-colors cursor-pointer ${
                            isChained
                              ? 'bg-[#EFF6FF] border-[#BFDBFE] text-[#1D4ED8]'
                              : 'bg-white hover:bg-[#EEF0F4] border-[#E2E6EC] text-[#475467] hover:text-[#111827]'
                          }`}
                        >
                          <GitBranch className="w-3 h-3" aria-hidden="true" />
                        </button>

                        <button
                          type="button"
                          onClick={() => onAnimateIteration(iter)}
                          title="Animar esta versión a vídeo"
                          aria-label={`Animar v${iter.versionNumber} a vídeo`}
                          className="w-6.5 h-6 rounded bg-white hover:bg-[#EEF0F4] border border-[#E2E6EC] text-[#475467] hover:text-[#1D4ED8] flex items-center justify-center transition-colors cursor-pointer"
                        >
                          <Film className="w-3 h-3" aria-hidden="true" />
                        </button>

                        {promoteTarget && (
                          <button
                            type="button"
                            disabled={isRendering}
                            onClick={() => onPromoteIteration(iter, promoteTarget)}
                            title={`Promover parámetros de v${iter.versionNumber} a ${promoteTarget}`}
                            className="flex-1 h-6 px-2 rounded bg-white hover:bg-[#EFF6FF] border border-[#E2E6EC] hover:border-[#BFDBFE] disabled:opacity-40 text-[10px] font-mono font-medium text-[#1D4ED8] flex items-center justify-center gap-0.5 whitespace-nowrap transition-colors cursor-pointer"
                          >
                            <span>{promoteTarget}</span>
                            <ArrowUpRight className="w-3 h-3" aria-hidden="true" />
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        ))}

      <ConsumptionAnalyticsModal
        open={auditModalOpen}
        onClose={() => setAuditModalOpen(false)}
        projectIterations={iterations}
        allIterations={allIterations}
        projectCostEvents={projectCostEvents}
        allCostEvents={allCostEvents}
        activeProjectName={activeProjectName}
        tariffs={tariffs}
      />
    </section>
  );
};
