import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Calculator,
  ChevronDown,
  Columns2,
  Cpu,
  Download,
  FolderKanban,
  Globe,
  Image as ImageIcon,
  Loader2,
  Maximize2,
  Minimize2,
  PanelLeft,
  PanelRight,
  Play,
  SlidersHorizontal,
} from 'lucide-react';
import type {
  GlobalTelemetry,
  PreFlightCostEstimate,
  ResolutionMode,
  StudioProject,
  StudioStageMode,
  StudioSubMode,
  TariffConfig,
  ThinkingLevelKey,
} from '../types/studio';
import { formatCurrency } from '../utils/costCalculator';
import {
  getModelProfile,
  MODEL_CATALOG,
  normalizeModelId,
} from '../utils/modelCatalog';

interface TopBarProps {
  stageMode: StudioStageMode;
  studioSubMode: StudioSubMode;
  onChangeStageMode: (mode: StudioStageMode) => void;
  leftPanelOpen: boolean;
  rightPanelOpen: boolean;
  onToggleLeftPanel: () => void;
  onToggleRightPanel: () => void;
  projects: StudioProject[];
  activeProject: StudioProject;
  onSelectProject: (id: string) => void;
  onOpenProjectManager: () => void;
  onChangeResolution: (res: ResolutionMode) => void;
  onChangeThinkingLevel: (level: ThinkingLevelKey) => void;
  onChangeModelId: (modelId: string) => void;
  preFlight: PreFlightCostEstimate;
  promptSavedPercent: number;
  sessionCostUsd: number;
  telemetry: GlobalTelemetry;
  tariffs: TariffConfig;
  isRendering: boolean;
  canRender: boolean;
  onTriggerRender: () => void;
  onOpenSimulator: () => void;
  onOpenExport: () => void;
  cleanViewport: boolean;
  onToggleCleanViewport: () => void;
}

const THINKING_LABEL: Record<ThinkingLevelKey, string> = {
  minimal: 'Mín',
  low: 'Bajo',
  medium: 'Medio',
  high: 'Alto',
};

const STAGE_STEPS: Array<{
  id: StudioStageMode;
  stepNum: string;
  label: string;
  shortLabel: string;
  icon: React.ElementType;
  title: string;
}> = [
  {
    id: 'scene',
    stepNum: '1',
    label: 'Escena',
    shortLabel: 'Escena',
    icon: ImageIcon,
    title: 'Paso 1: Base 3D, referencias y contexto Google Maps',
  },
  {
    id: 'studio',
    stepNum: '2',
    label: 'Estudio',
    shortLabel: 'Estudio',
    icon: Columns2,
    title: 'Paso 2: Render fotorrealista A/B y animación de vídeo',
  },
  {
    id: 'showcase',
    stepNum: '3',
    label: 'Web Cliente',
    shortLabel: 'Web',
    icon: Globe,
    title: 'Paso 3: Presentación comercial, Dossier PDF A4 y HTML offline',
  },
];

export const TopBar: React.FC<TopBarProps> = ({
  stageMode,
  studioSubMode,
  onChangeStageMode,
  leftPanelOpen,
  rightPanelOpen,
  onToggleLeftPanel,
  onToggleRightPanel,
  projects,
  activeProject,
  onSelectProject,
  onOpenProjectManager,
  onChangeResolution,
  onChangeThinkingLevel,
  onChangeModelId,
  preFlight,
  promptSavedPercent,
  sessionCostUsd,
  telemetry,
  tariffs,
  isRendering,
  canRender,
  onTriggerRender,
  onOpenSimulator,
  onOpenExport,
  cleanViewport,
  onToggleCleanViewport,
}) => {
  const [menuOpen, setMenuOpen] = useState(false);
  const [costPopoverOpen, setCostPopoverOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const costRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (menuOpen && menuRef.current && !menuRef.current.contains(target)) {
        setMenuOpen(false);
      }
      if (costPopoverOpen && costRef.current && !costRef.current.contains(target)) {
        setCostPopoverOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setMenuOpen(false);
        setCostPopoverOpen(false);
      }
    };
    window.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [menuOpen, costPopoverOpen]);

  const activeModel = getModelProfile(tariffs.modelId);
  const normalizedModelId = normalizeModelId(tariffs.modelId);

  const isBudgetAlert =
    activeProject.totalCostUsd >= tariffs.budgetAlertUsd ||
    preFlight.totalCostUsd >= tariffs.budgetAlertUsd;

  const showRenderAction = stageMode === 'studio' && studioSubMode === 'render';

  return (
    <header className="h-[52px] shrink-0 bg-white border-b border-[#E2E6EC] px-4 flex items-center justify-between gap-3 select-none z-30">
      {/* LEFT ZONE: Geometric Architectural Mark + Project Selector + Studio Panel Toggles */}
      <div className="flex items-center gap-2.5 min-w-0">
        <div
          className="w-7 h-7 rounded-md bg-[#111827] flex items-center justify-center shrink-0"
          aria-hidden="true"
        >
          <span className="font-mono text-[10.5px] font-semibold tracking-tight text-white">
            AR
          </span>
        </div>

        <div className="hidden xl:flex flex-col leading-none pr-1 shrink-0">
          <span className="text-[12px] font-semibold text-[#111827] tracking-[-0.01em]">
            Render Studio
          </span>
          <span className="text-[10px] font-mono text-[#667085] mt-0.5">
            {activeModel.shortLabel}
          </span>
        </div>

        <span className="h-5 w-px bg-[#E2E6EC] hidden xl:block shrink-0" aria-hidden="true" />

        {/* Project Switcher */}
        <div className="flex items-center gap-1 min-w-0">
          <label htmlFor="project-switcher" className="sr-only">
            Proyecto activo
          </label>
          <select
            id="project-switcher"
            value={activeProject.id}
            onChange={(e) => onSelectProject(e.target.value)}
            className="studio-select h-8 w-[142px] 2xl:w-[178px] shrink-0 rounded-md bg-[#F8F9FB] hover:bg-[#F1F3F6] border border-[#E2E6EC] hover:border-[#CBD2DC] px-2.5 text-[12px] font-medium text-[#111827] truncate transition-colors cursor-pointer focus:outline-none focus:border-[#1D4ED8]"
          >
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={onOpenProjectManager}
            title="Gestionar proyectos y cámaras"
            aria-label="Gestionar proyectos y cámaras"
            className="w-8 h-8 rounded-md text-[#475467] hover:text-[#111827] hover:bg-[#F1F3F6] border border-transparent hover:border-[#E2E6EC] flex items-center justify-center transition-colors shrink-0 cursor-pointer"
          >
            <FolderKanban className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
        </div>

        {/* Studio Drawer Toggles */}
        {stageMode === 'studio' && !cleanViewport && (
          <div className="hidden md:flex items-center gap-0.5 pl-1 border-l border-[#E2E6EC]">
            <button
              type="button"
              onClick={onToggleLeftPanel}
              aria-pressed={leftPanelOpen}
              title={leftPanelOpen ? 'Ocultar panel de Escena' : 'Mostrar panel de Escena'}
              aria-label="Alternar panel de Escena"
              className={`w-7 h-7 rounded-md flex items-center justify-center transition-colors cursor-pointer ${
                leftPanelOpen
                  ? 'bg-[#EFF6FF] text-[#1D4ED8]'
                  : 'text-[#667085] hover:text-[#111827] hover:bg-[#F1F3F6]'
              }`}
            >
              <PanelLeft className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
            {studioSubMode === 'render' && (
              <button
                type="button"
                onClick={onToggleRightPanel}
                aria-pressed={rightPanelOpen}
                title={rightPanelOpen ? 'Ocultar controles de Estudio' : 'Mostrar controles de Estudio'}
                aria-label="Alternar controles de Estudio"
                className={`w-7 h-7 rounded-md flex items-center justify-center transition-colors cursor-pointer ${
                  rightPanelOpen
                    ? 'bg-[#EFF6FF] text-[#1D4ED8]'
                    : 'text-[#667085] hover:text-[#111827] hover:bg-[#F1F3F6]'
                }`}
              >
                <PanelRight className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            )}
          </div>
        )}
      </div>

      {/* CENTER ZONE: Clean 3-Step Pipeline Navigation */}
      <nav
        aria-label="Flujo principal en 3 pasos"
        className="flex items-stretch h-full shrink-0"
      >
        {STAGE_STEPS.map((step) => {
          const Icon = step.icon;
          const active = stageMode === step.id;
          return (
            <button
              key={step.id}
              type="button"
              title={step.title}
              aria-current={active ? 'step' : undefined}
              data-testid={`stage-mode-${step.id}`}
              onClick={() => onChangeStageMode(step.id)}
              className={`relative px-2.5 sm:px-3 h-full text-[12.5px] font-medium flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                active
                  ? 'text-[#111827] font-semibold'
                  : 'text-[#667085] hover:text-[#111827]'
              }`}
            >
              <span
                className={`font-mono text-[10.5px] tabular-nums ${
                  active ? 'text-[#1D4ED8] font-semibold' : 'text-[#98A2B3]'
                }`}
              >
                0{step.stepNum}
              </span>
              <Icon
                className={`w-3.5 h-3.5 hidden sm:block ${
                  active ? 'text-[#1D4ED8]' : 'text-[#98A2B3]'
                }`}
                aria-hidden="true"
              />
              <span className="hidden sm:inline">{step.label}</span>
              <span className="sm:hidden">{step.shortLabel}</span>
              {active && (
                <span
                  aria-hidden="true"
                  className="absolute bottom-0 left-3 right-3 h-[2px] bg-[#1D4ED8] rounded-t-full"
                />
              )}
            </button>
          );
        })}
      </nav>

      {/* RIGHT ZONE: Resolution + Pre-Flight Cost + Primary CTA + Tools Popover */}
      <div className="flex items-center gap-2 shrink-0">
        {/* Resolution Selector (Model-Aware: 1K / 2K / 4K / 8K) */}
        {showRenderAction && (
          <div
            role="group"
            aria-label="Resolución de salida"
            className="hidden sm:flex items-center bg-[#F1F3F6] border border-[#E2E6EC] rounded-md p-0.5 shrink-0"
          >
            {activeModel.supportedResolutions.map((res) => {
              const active = activeProject.resolution === res;
              const is8K = res === '8K';
              return (
                <button
                  key={res}
                  type="button"
                  data-testid={`resolution-btn-${res}`}
                  onClick={() => onChangeResolution(res)}
                  title={
                    res === '1K'
                      ? 'Draft rápido 1K (mínimo coste)'
                      : res === '2K'
                        ? 'Producción 2K'
                        : res === '4K'
                          ? 'Entrega Master 4K'
                          : 'Ultra Master 8K (Nano Banana 3)'
                  }
                  className={`h-6 px-2 text-[11px] font-mono tabular-nums font-medium rounded-[4px] transition-all cursor-pointer whitespace-nowrap ${
                    active
                      ? is8K
                        ? 'bg-white text-[#B91C1C] shadow-[0_1px_2px_rgba(17,24,39,0.08)] ring-1 ring-[#FECACA] font-semibold'
                        : 'bg-white text-[#111827] shadow-[0_1px_2px_rgba(17,24,39,0.08)] ring-1 ring-[#D0D5DD] font-semibold'
                      : 'text-[#667085] hover:text-[#111827]'
                  }`}
                >
                  {res}
                </button>
              );
            })}
          </div>
        )}

        {/* Compact Unboxed Pre-Flight Cost Trigger */}
        <div className="relative hidden lg:block" ref={costRef}>
          <button
            type="button"
            onClick={() => {
              setCostPopoverOpen((v) => !v);
              setMenuOpen(false);
            }}
            aria-expanded={costPopoverOpen}
            title="Coste estimado Pre-Flight y presupuesto"
            className={`h-8 px-2.5 rounded-md flex items-center gap-1.5 font-mono tabular-nums text-[11.5px] transition-colors cursor-pointer whitespace-nowrap border ${
              isBudgetAlert
                ? 'bg-[#FFFBEB] border-[#FDE68A] text-[#B45309]'
                : 'bg-[#F8F9FB] hover:bg-[#F1F3F6] border-[#E2E6EC] text-[#111827]'
            }`}
          >
            {isBudgetAlert && (
              <AlertTriangle className="w-3.5 h-3.5 text-[#B45309] shrink-0" aria-hidden="true" />
            )}
            <span className="font-medium">{formatCurrency(preFlight.totalCostUsd, 'USD', 3)}</span>
            {preFlight.savedPercent > 0 && (
              <span className="text-[10.5px] text-[#047857] font-medium">
                -{preFlight.savedPercent}%
              </span>
            )}
          </button>

          {costPopoverOpen && (
            <div className="absolute right-0 mt-2 w-72 rounded-lg bg-white border border-[#E2E6EC] shadow-[0_12px_32px_rgba(17,24,39,0.12)] p-4 z-50 space-y-3">
              <div className="flex items-center justify-between pb-2 border-b border-[#EEF0F4]">
                <span className="text-[12px] font-semibold text-[#111827]">
                  Estimación Pre-Flight
                </span>
                <span className="text-[11px] font-mono tabular-nums text-[#047857] font-medium">
                  -{promptSavedPercent}% prompt
                </span>
              </div>

              <div className="space-y-1.5 text-[11.5px] font-mono tabular-nums">
                <div className="flex justify-between text-[#475467]">
                  <span>Modelo</span>
                  <span className="text-[#111827] font-medium">{activeModel.shortLabel}</span>
                </div>
                <div className="flex justify-between text-[#475467]">
                  <span>Siguiente ({activeProject.resolution})</span>
                  <span className="text-[#111827] font-semibold">
                    {formatCurrency(preFlight.totalCostUsd, 'USD', 4)}
                  </span>
                </div>
                <div className="flex justify-between text-[#667085]">
                  <span>Equivalente EUR</span>
                  <span>{formatCurrency(preFlight.totalCostEur, 'EUR', 4)}</span>
                </div>
                <div className="flex justify-between text-[#667085]">
                  <span>Tokens estimados</span>
                  <span>
                    {preFlight.inputTokens} in · {preFlight.outputTokens} out
                  </span>
                </div>
              </div>

              <div className="pt-2.5 border-t border-[#EEF0F4] space-y-1.5 text-[11px] font-mono tabular-nums text-[#667085]">
                <div className="flex justify-between">
                  <span>Proyecto actual</span>
                  <span className="text-[#111827] font-medium">
                    {formatCurrency(activeProject.totalCostUsd, 'USD', 4)}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span>Sesión</span>
                  <span className="text-[#111827]">
                    {formatCurrency(sessionCostUsd, 'USD', 4)}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span>Histórico ({telemetry.totalRenders})</span>
                  <span className="text-[#111827]">
                    {formatCurrency(telemetry.historicalCostUsd, 'USD', 3)}
                  </span>
                </div>
              </div>

              <button
                type="button"
                onClick={() => {
                  setCostPopoverOpen(false);
                  onOpenSimulator();
                }}
                className="w-full h-8 rounded-md bg-[#F8F9FB] hover:bg-[#EEF0F4] border border-[#E2E6EC] text-[12px] font-medium text-[#111827] flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
              >
                <Calculator className="w-3.5 h-3.5 text-[#1D4ED8]" aria-hidden="true" />
                <span>Simulador y Tarifas</span>
              </button>
            </div>
          )}
        </div>

        {/* Engine / Thinking / Tools Menu Popover */}
        <div className="relative" ref={menuRef}>
          <button
            type="button"
            data-testid="topbar-tools-menu"
            onClick={() => {
              setMenuOpen((v) => !v);
              setCostPopoverOpen(false);
            }}
            aria-expanded={menuOpen}
            aria-label="Motor, pensamiento y herramientas"
            title="Motor de render, nivel de pensamiento, exportación y foco"
            className={`h-8 px-2.5 rounded-md flex items-center gap-1.5 text-[12px] font-medium border transition-colors cursor-pointer whitespace-nowrap ${
              menuOpen
                ? 'bg-[#EFF6FF] border-[#BFDBFE] text-[#1D4ED8]'
                : 'bg-white hover:bg-[#F8F9FB] border-[#E2E6EC] text-[#475467] hover:text-[#111827]'
            }`}
          >
            <SlidersHorizontal className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span className="hidden md:inline font-mono text-[11px]">
              {activeModel.shortLabel} · {THINKING_LABEL[activeProject.thinkingLevel]}
            </span>
            <ChevronDown className="w-3 h-3 opacity-60 shrink-0" aria-hidden="true" />
          </button>

          {menuOpen && (
            <div className="absolute right-0 mt-2 w-72 rounded-lg bg-white border border-[#E2E6EC] shadow-[0_12px_32px_rgba(17,24,39,0.12)] p-3.5 z-50 space-y-3">
              {/* Model Selector */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="font-semibold text-[#111827] flex items-center gap-1.5">
                    <Cpu className="w-3.5 h-3.5 text-[#1D4ED8]" aria-hidden="true" />
                    Motor de Renderizado
                  </span>
                  <span className="font-mono text-[10px] text-[#667085]">
                    {activeModel.supportedResolutions.join('/')}
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-1 p-0.5 rounded-md bg-[#F1F3F6] border border-[#E2E6EC]">
                  {MODEL_CATALOG.map((model) => {
                    const active = normalizedModelId === model.id;
                    return (
                      <button
                        key={model.id}
                        type="button"
                        data-testid={`topbar-model-${model.id}`}
                        onClick={() => onChangeModelId(model.id)}
                        title={model.description}
                        className={`h-7 px-2 rounded-[5px] text-[11px] font-medium transition-all cursor-pointer truncate ${
                          active
                            ? 'bg-white text-[#1D4ED8] shadow-[0_1px_2px_rgba(17,24,39,0.08)] ring-1 ring-[#1D4ED8]/25 font-semibold'
                            : 'text-[#475467] hover:text-[#111827]'
                        }`}
                      >
                        {model.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Thinking Level */}
              <div className="space-y-1.5 pt-2.5 border-t border-[#EEF0F4]">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="font-medium text-[#475467]">Nivel de pensamiento</span>
                  <span className="font-mono text-[10.5px] text-[#111827] font-medium">
                    {activeProject.thinkingLevel}
                  </span>
                </div>
                <div className="flex items-center gap-0.5 p-0.5 rounded-md bg-[#F1F3F6] border border-[#E2E6EC]">
                  {activeModel.thinkingLevels.map((lvl) => (
                    <button
                      key={lvl}
                      type="button"
                      data-testid={`topbar-thinking-${lvl}`}
                      onClick={() => onChangeThinkingLevel(lvl)}
                      className={`flex-1 h-6.5 rounded-[5px] text-[10.5px] font-mono transition-all cursor-pointer ${
                        activeProject.thinkingLevel === lvl
                          ? 'bg-white text-[#111827] shadow-[0_1px_2px_rgba(17,24,39,0.08)] ring-1 ring-[#D0D5DD] font-semibold'
                          : 'text-[#667085] hover:text-[#111827]'
                      }`}
                    >
                      {THINKING_LABEL[lvl]}
                    </button>
                  ))}
                </div>
              </div>

              {/* Quick Actions */}
              <div className="pt-2.5 border-t border-[#EEF0F4] space-y-1">
                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    onOpenSimulator();
                  }}
                  className="w-full h-8 px-2.5 rounded-md hover:bg-[#F8F9FB] text-[12px] text-[#111827] flex items-center justify-between transition-colors cursor-pointer"
                >
                  <span className="flex items-center gap-2">
                    <Calculator className="w-3.5 h-3.5 text-[#1D4ED8]" aria-hidden="true" />
                    Presupuesto y Tarifas
                  </span>
                  <span className="font-mono text-[10.5px] text-[#667085]">
                    {formatCurrency(activeProject.totalCostUsd, 'USD', 2)}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    onOpenExport();
                  }}
                  className="w-full h-8 px-2.5 rounded-md hover:bg-[#F8F9FB] text-[12px] text-[#111827] flex items-center gap-2 transition-colors cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5 text-[#475467]" aria-hidden="true" />
                  <span>Descargar Proyecto (.ZIP / .PDF)</span>
                </button>

                {stageMode === 'studio' && (
                  <button
                    type="button"
                    onClick={() => {
                      setMenuOpen(false);
                      onToggleCleanViewport();
                    }}
                    className="w-full h-8 px-2.5 rounded-md hover:bg-[#F8F9FB] text-[12px] text-[#111827] flex items-center justify-between transition-colors cursor-pointer"
                  >
                    <span className="flex items-center gap-2">
                      {cleanViewport ? (
                        <Minimize2 className="w-3.5 h-3.5 text-[#1D4ED8]" aria-hidden="true" />
                      ) : (
                        <Maximize2 className="w-3.5 h-3.5 text-[#475467]" aria-hidden="true" />
                      )}
                      <span>{cleanViewport ? 'Salir de Modo Foco' : 'Modo Foco'}</span>
                    </span>
                    <span className="font-mono text-[10px] text-[#667085]">Tab</span>
                  </button>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Direct Export Button */}
        <button
          type="button"
          data-testid="topbar-export-btn"
          onClick={onOpenExport}
          title="Descargar proyecto completo (.ZIP), PDF resumen o backup JSON"
          aria-label="Descargar proyecto completo"
          className="h-8 px-2.5 rounded-md bg-white hover:bg-[#F8F9FB] border border-[#E2E6EC] hover:border-[#CBD2DC] text-[12px] font-medium text-[#111827] flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0"
        >
          <Download className="w-3.5 h-3.5 text-[#475467]" aria-hidden="true" />
          <span className="hidden xl:inline">Exportar</span>
        </button>

        {/* Primary Contextual CTA (Crisp Architectural Carbon Ink) */}
        {showRenderAction ? (
          <button
            type="button"
            disabled={!canRender || isRendering}
            onClick={onTriggerRender}
            data-testid="render-primary-cta"
            className="h-8 px-3.5 rounded-md bg-[#111827] hover:bg-[#1F2937] disabled:bg-[#E2E6EC] disabled:text-[#98A2B3] text-white font-medium text-[12px] flex items-center gap-1.5 whitespace-nowrap transition-colors cursor-pointer disabled:cursor-not-allowed shrink-0"
          >
            {isRendering ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                <span>Generando...</span>
              </>
            ) : (
              <>
                <Play className="w-3 h-3 fill-current" aria-hidden="true" />
                <span>Renderizar</span>
                <span className="hidden 2xl:inline font-mono text-[10px] text-white/60 ml-0.5">
                  ⌘↵
                </span>
              </>
            )}
          </button>
        ) : stageMode === 'scene' ? (
          <button
            type="button"
            data-testid="goto-studio-cta"
            onClick={() => onChangeStageMode('studio')}
            className="h-8 px-3.5 rounded-md bg-[#111827] hover:bg-[#1F2937] text-white font-medium text-[12px] flex items-center gap-1.5 whitespace-nowrap transition-colors cursor-pointer shrink-0"
          >
            <span>Ir a Estudio</span>
            <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
        ) : null}
      </div>
    </header>
  );
};
