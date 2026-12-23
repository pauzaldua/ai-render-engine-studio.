import React, { useState } from 'react';
import {
  Camera,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Cpu,
  Layers,
  Lock,
  Plus,
  ShieldCheck,
  Sliders,
  Sparkles,
  Sun,
  Terminal,
  Unlock,
  Zap,
} from 'lucide-react';
import type {
  AtmosphereOption,
  DenseMapType,
  DynamicRangeOption,
  FocalLengthOption,
  LightingScenario,
  PreFlightCostEstimate,
  RegionalVegetation,
  RenderBackgroundMode,
  RenderIteration,
  RenderParams,
  RenderPreset,
  RenderTaskMode,
  ResolutionMode,
  ShadowDirection,
  TariffConfig,
  ThinkingLevelKey,
} from '../types/studio';
import type { IndexedImageManifestEntry, PromptTokenMetrics } from '../utils/promptCompiler';
import { estimatePromptTextTokens, formatCurrency } from '../utils/costCalculator';
import { getModelProfile } from '../utils/modelCatalog';
import {
  StudioAccordion,
  StudioSegmentedControl,
  StudioSlider,
  StudioSwitch,
} from './ui/StudioPrimitives';

interface ControlsPanelProps {
  params: RenderParams;
  onUpdateParams: (patch: Partial<RenderParams>) => void;
  presets: RenderPreset[];
  activePresetId: string | null;
  onApplyPreset: (preset: RenderPreset) => void;
  onSaveNewPreset: (name: string, description: string) => void;
  compiledPrompt: string;
  promptTokenMetrics: PromptTokenMetrics;
  preFlight: PreFlightCostEstimate;
  manualPromptLocked: boolean;
  manualPromptText: string;
  onTogglePromptLock: () => void;
  onChangeManualPrompt: (text: string) => void;
  manifest: IndexedImageManifestEntry[];
  tariffs: TariffConfig;
  resolution: ResolutionMode;
  thinkingLevel: ThinkingLevelKey;
  lastIteration: RenderIteration | null;
  singleRenderEstimatedUsd?: number;
  isRendering?: boolean;
  canRender?: boolean;
  batchProgressLabel?: string | null;
  onTriggerBatchLighting?: (scenarios: LightingScenario[]) => void;
}

const FOCAL_OPTIONS: FocalLengthOption[] = [
  '16mm',
  '24mm Tilt-Shift',
  '35mm',
  '50mm',
  '85mm',
];

const LIGHTING_OPTIONS: LightingScenario[] = [
  'Mediodía Mediterráneo',
  'Golden Hour',
  'Blue Hour interior encendido',
  'Overcast suave',
];

const SHADOW_OPTIONS: ShadowDirection[] = [
  'Izquierda 45°',
  'Derecha 45°',
  'Cenital limpia',
  'Rasante lateral',
];

const ATMOSPHERE_OPTIONS: AtmosphereOption[] = [
  'Aire Cristalino',
  'Bruma Costera Suave',
  'Atmósfera Cálida Seca',
  'Frescor Post-Lluvia',
];

const DYNAMIC_RANGE_OPTIONS: DynamicRangeOption[] = [
  'Highlight Rolloff Natural',
  'Alto Contraste Editorial',
  'Rango Amplio Fílmico',
];

const VEGETATION_OPTIONS: RegionalVegetation[] = [
  'Mediterránea',
  'Atlántica',
  'Tropical',
  'Urbana',
];

const selectClass =
  'studio-select w-full h-8 rounded-md bg-white hover:bg-[#F8F9FB] border border-[#D0D5DD] focus:border-[#1D4ED8] px-2.5 text-[12px] text-[#111827] transition-colors cursor-pointer focus:outline-none';

export const ControlsPanel: React.FC<ControlsPanelProps> = ({
  params,
  onUpdateParams,
  presets,
  activePresetId,
  onApplyPreset,
  onSaveNewPreset,
  compiledPrompt,
  promptTokenMetrics,
  preFlight,
  manualPromptLocked,
  manualPromptText,
  onTogglePromptLock,
  onChangeManualPrompt,
  manifest,
  tariffs,
  resolution,
  thinkingLevel,
  lastIteration,
  singleRenderEstimatedUsd = 0,
  isRendering = false,
  canRender = false,
  batchProgressLabel = null,
  onTriggerBatchLighting,
}) => {
  const [batchScenarios, setBatchScenarios] = useState<LightingScenario[]>([
    'Mediodía Mediterráneo',
    'Golden Hour',
    'Blue Hour interior encendido',
  ]);
  const [creatingPreset, setCreatingPreset] = useState(false);
  const [newPresetName, setNewPresetName] = useState('');
  const [newPresetDesc, setNewPresetDesc] = useState('');
  const [copied, setCopied] = useState(false);
  const [diagOpen, setDiagOpen] = useState(false);

  const toggleBatchScenario = (sc: LightingScenario) => {
    setBatchScenarios((prev) =>
      prev.includes(sc) ? prev.filter((item) => item !== sc) : [...prev, sc]
    );
  };

  const displayedPrompt = manualPromptLocked ? manualPromptText : compiledPrompt;
  const promptTokens = estimatePromptTextTokens(displayedPrompt);

  const handleCopyPrompt = () => {
    navigator.clipboard?.writeText(displayedPrompt);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  const handleCreatePresetSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newPresetName.trim();
    if (!trimmed) return;
    onSaveNewPreset(trimmed, newPresetDesc.trim() || 'Preset personalizado de estudio');
    setNewPresetName('');
    setNewPresetDesc('');
    setCreatingPreset(false);
  };

  const shortLighting =
    params.lightingScenario === 'Mediodía Mediterráneo'
      ? 'Mediodía'
      : params.lightingScenario === 'Blue Hour interior encendido'
        ? 'Blue Hour'
        : params.lightingScenario === 'Overcast suave'
          ? 'Overcast'
          : 'Golden Hour';

  const activeModel = getModelProfile(tariffs.modelId);
  const caps = activeModel.capabilities;
  const activeTaskMode: RenderTaskMode = params.taskMode ?? 'render';
  const activeBackgroundMode: RenderBackgroundMode = params.backgroundMode ?? 'auto';
  const activeDenseMapType: DenseMapType = params.denseMapType ?? 'depth';
  const activeWebGrounding = Boolean(params.useWebGrounding);

  const taskSummaryLabel: Record<RenderTaskMode, string> = {
    render: 'Render',
    upscale: 'Upscale',
    layer_decompose: 'Capas',
    dense_maps:
      activeDenseMapType === 'normals'
        ? 'Normales'
        : activeDenseMapType === 'segmentation'
          ? 'Segm.'
          : 'Depth',
    svg_layering: 'SVG',
  };

  const nb3Summary = !caps.supports8K
    ? 'NB2.1'
    : [
        taskSummaryLabel[activeTaskMode],
        activeBackgroundMode === 'transparent' ? 'Alpha' : null,
        activeWebGrounding ? 'Search' : null,
      ]
        .filter(Boolean)
        .join(' · ');

  const backgroundDisabled =
    !caps.supportsAlpha ||
    activeTaskMode === 'upscale' ||
    activeTaskMode === 'layer_decompose';
  const groundingDisabled =
    !caps.supportsWebGrounding ||
    activeTaskMode === 'upscale' ||
    activeTaskMode === 'svg_layering';

  return (
    <aside
      aria-label="Modo Estudio automático y ajustes avanzados"
      className="w-[296px] xl:w-[340px] shrink-0 bg-white border-l border-[#E2E6EC] flex flex-col overflow-hidden"
    >
      {/* Header */}
      <div className="h-11 px-4 border-b border-[#E2E6EC] flex items-center justify-between shrink-0">
        <h2 className="text-[12.5px] font-semibold text-[#111827]">Ajustes de Render</h2>
        <span className="text-[11px] font-mono tabular-nums text-[#047857] font-medium">
          -{promptTokenMetrics.savedPercent}% prompt
        </span>
      </div>

      {/* Slim Single-Line Optimization Summary (Replaces Heavy Nested Box) */}
      <div
        data-testid="studio-token-savings-card"
        className="px-4 py-2 bg-[#F8F9FB] border-b border-[#EEF0F4] flex items-center justify-between gap-2 text-[11px] font-mono tabular-nums shrink-0"
      >
        <span className="text-[#047857] font-sans font-medium flex items-center gap-1.5 truncate">
          <Zap className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          <span className="truncate">
            {promptTokenMetrics.compressedEstimatedTokens}t ·{' '}
            {thinkingLevel === 'minimal' ? '0 think' : `${preFlight.thinkingTokens}t think`}
          </span>
        </span>
        <span className="text-[#047857] font-semibold shrink-0">
          Ahorro {formatCurrency(preFlight.savedUsd, 'USD', 3)}
        </span>
      </div>

      <div className="flex-1 overflow-y-auto px-4 py-1.5">
        {/* 1. PRESETS DE ESTUDIO (Default Open) */}
        <StudioAccordion
          title="Presets de Estudio"
          icon={<Sparkles className="w-3.5 h-3.5" aria-hidden="true" />}
          defaultOpen={true}
          rightSlot={
            <button
              type="button"
              onClick={() => setCreatingPreset((v) => !v)}
              className="h-6 px-2 rounded-md text-[11px] font-medium text-[#475467] hover:text-[#1D4ED8] hover:bg-[#EFF6FF] flex items-center gap-1 transition-colors cursor-pointer"
            >
              <Plus className="w-3 h-3" aria-hidden="true" />
              <span>Guardar</span>
            </button>
          }
        >
          {creatingPreset && (
            <form
              onSubmit={handleCreatePresetSubmit}
              className="p-3 rounded-lg bg-[#F8F9FB] border border-[#BFDBFE] space-y-2"
            >
              <input
                type="text"
                required
                value={newPresetName}
                onChange={(e) => setNewPresetName(e.target.value)}
                placeholder="Nombre del preset..."
                aria-label="Nombre del nuevo preset"
                className="w-full h-8 bg-white border border-[#D0D5DD] focus:border-[#1D4ED8] rounded-md px-2.5 text-[12px] text-[#111827] placeholder:text-[#98A2B3] focus:outline-none"
              />
              <input
                type="text"
                value={newPresetDesc}
                onChange={(e) => setNewPresetDesc(e.target.value)}
                placeholder="Descripción breve (óptica, luz...)"
                aria-label="Descripción del preset"
                className="w-full h-7 bg-white border border-[#D0D5DD] focus:border-[#1D4ED8] rounded-md px-2.5 text-[11px] text-[#111827] placeholder:text-[#98A2B3] focus:outline-none"
              />
              <div className="flex justify-end gap-1.5 pt-1">
                <button
                  type="button"
                  onClick={() => setCreatingPreset(false)}
                  className="h-7 px-2.5 rounded-md text-[11px] text-[#475467] hover:text-[#111827] hover:bg-[#EEF0F4] cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="h-7 px-3 rounded-md bg-[#111827] hover:bg-[#1F2937] text-white font-medium text-[11px] cursor-pointer"
                >
                  Guardar
                </button>
              </div>
            </form>
          )}

          <div className="grid grid-cols-2 gap-2">
            {presets.map((preset) => {
              const isActive = activePresetId === preset.id;
              return (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => onApplyPreset(preset)}
                  title={preset.description}
                  className={`text-left px-2.5 py-2 rounded-lg border transition-all cursor-pointer ${
                    isActive
                      ? 'bg-[#EFF6FF] border-[#1D4ED8] text-[#111827]'
                      : 'bg-[#F8F9FB] hover:bg-white border-[#E2E6EC] hover:border-[#CBD2DC] text-[#111827]'
                  }`}
                >
                  <div className="text-[11.5px] font-medium truncate leading-snug">
                    {preset.name}
                  </div>
                  <div className="text-[10px] font-mono tabular-nums text-[#667085] truncate mt-0.5">
                    {preset.params.focalLength} · f/{preset.params.aperture}
                  </div>
                </button>
              );
            })}
          </div>
        </StudioAccordion>

        {/* 2. ILUMINACIÓN Y ATMÓSFERA (Default Open) */}
        <StudioAccordion
          title="Iluminación y Atmósfera"
          icon={<Sun className="w-3.5 h-3.5" aria-hidden="true" />}
          summary={shortLighting}
          defaultOpen={true}
        >
          <div>
            <label
              htmlFor="lighting-select"
              className="block text-[11px] font-medium text-[#475467] mb-1"
            >
              Escenario lumínico
            </label>
            <select
              id="lighting-select"
              value={params.lightingScenario}
              onChange={(e) =>
                onUpdateParams({ lightingScenario: e.target.value as LightingScenario })
              }
              className={selectClass}
            >
              {LIGHTING_OPTIONS.map((opt) => (
                <option key={opt} value={opt}>
                  {opt}
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label
                htmlFor="shadow-select"
                className="block text-[11px] font-medium text-[#475467] mb-1"
              >
                Sombras
              </label>
              <select
                id="shadow-select"
                value={params.shadowDirection}
                onChange={(e) =>
                  onUpdateParams({ shadowDirection: e.target.value as ShadowDirection })
                }
                className={selectClass}
              >
                {SHADOW_OPTIONS.map((opt) => (
                  <option key={opt} value={opt}>
                    {opt}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor="atmosphere-select"
                className="block text-[11px] font-medium text-[#475467] mb-1"
              >
                Atmósfera
              </label>
              <select
                id="atmosphere-select"
                value={params.atmosphere}
                onChange={(e) =>
                  onUpdateParams({ atmosphere: e.target.value as AtmosphereOption })
                }
                className={selectClass}
              >
                {ATMOSPHERE_OPTIONS.map((opt) => (
                  <option key={opt} value={opt}>
                    {opt}
                  </option>
                ))}
              </select>
            </div>
          </div>
        </StudioAccordion>

        {/* 3. AJUSTES NANO BANANA 3 (Progressive Disclosure — Capability Gated) */}
        <StudioAccordion
          title="Ajustes Nano Banana 3"
          icon={<Cpu className="w-3.5 h-3.5" aria-hidden="true" />}
          summary={nb3Summary}
          defaultOpen={false}
          testId="nb3-settings-accordion"
        >
          <div className="space-y-3" data-testid="nb3-settings-body">
            {!caps.supports8K && (
              <div
                data-testid="nb3-legacy-notice"
                className="px-2.5 py-2 rounded-md bg-[#FFFBEB] border border-[#FDE68A] text-[11px] text-[#92400E] leading-snug"
              >
                Modelo activo <span className="font-mono font-semibold">{activeModel.shortLabel}</span>.
                Cambia a <strong className="font-semibold">Nano Banana 3</strong> en el menú del
                motor para activar 8K, Upscale, Capas, Depth/Normales, SVG y fondo Alpha.
              </div>
            )}

            {/* Task Mode Selector */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[11px] text-[#475467]">
                <span className="font-medium">Modo de generación</span>
                <span className="font-mono text-[#111827] font-medium">
                  {taskSummaryLabel[activeTaskMode]}
                </span>
              </div>
              <StudioSegmentedControl<RenderTaskMode>
                ariaLabel="Modo de generación Nano Banana 3"
                fullWidth
                size="xs"
                accentActive
                value={activeTaskMode}
                onChange={(nextTask) => {
                  const patch: Partial<RenderParams> = { taskMode: nextTask };
                  if (nextTask === 'layer_decompose' || nextTask === 'upscale') {
                    patch.backgroundMode = 'auto';
                  }
                  if (nextTask === 'upscale' || nextTask === 'svg_layering') {
                    patch.useWebGrounding = false;
                  }
                  onUpdateParams(patch);
                }}
                options={[
                  {
                    value: 'render',
                    label: 'Render',
                    testId: 'nb3-task-render',
                    title: 'Renderizado arquitectónico fotorrealista estándar',
                  },
                  {
                    value: 'upscale',
                    label: 'Upscale',
                    testId: 'nb3-task-upscale',
                    disabled: !caps.supportsUpscale,
                    title: 'Super-resolución fiel sin reinterpretar geometría (NB3)',
                  },
                  {
                    value: 'layer_decompose',
                    label: 'Capas',
                    testId: 'nb3-task-layers',
                    disabled: !caps.supportsLayers,
                    title: 'Descompone la escena en capas PNG RGBA separadas (NB3)',
                  },
                  {
                    value: 'dense_maps',
                    label: 'Mapas',
                    testId: 'nb3-task-dense',
                    disabled: !caps.supportsDenseMaps,
                    title: 'Genera mapas técnicos de profundidad, normales o segmentación (NB3)',
                  },
                  {
                    value: 'svg_layering',
                    label: 'SVG',
                    testId: 'nb3-task-svg',
                    disabled: !caps.supportsSvg,
                    title: 'Vectorización por capas SVG + vista previa PNG (NB3)',
                  },
                ]}
              />
            </div>

            {/* Contextual Dense Map Type Selector */}
            {activeTaskMode === 'dense_maps' && caps.supportsDenseMaps && (
              <div className="space-y-1.5" data-testid="nb3-dense-map-group">
                <span className="block text-[11px] font-medium text-[#475467]">
                  Tipo de mapa técnico
                </span>
                <StudioSegmentedControl<DenseMapType>
                  ariaLabel="Tipo de mapa técnico denso"
                  fullWidth
                  size="xs"
                  accentActive
                  value={activeDenseMapType}
                  onChange={(next) => onUpdateParams({ denseMapType: next })}
                  options={[
                    { value: 'depth', label: 'Depth', testId: 'nb3-dense-depth' },
                    { value: 'normals', label: 'Normales', testId: 'nb3-dense-normals' },
                    { value: 'segmentation', label: 'Segmentación', testId: 'nb3-dense-segmentation' },
                  ]}
                />
              </div>
            )}

            {/* Background Alpha Selector */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[11px] text-[#475467]">
                <span className="font-medium">Fondo / Canal Alpha</span>
                {activeBackgroundMode === 'transparent' && !backgroundDisabled && (
                  <span className="font-mono text-[10px] text-[#1D4ED8] font-medium">PNG RGBA</span>
                )}
              </div>
              <StudioSegmentedControl<RenderBackgroundMode>
                ariaLabel="Modo de fondo"
                fullWidth
                size="xs"
                disabled={backgroundDisabled}
                value={backgroundDisabled ? 'auto' : activeBackgroundMode}
                onChange={(next) => onUpdateParams({ backgroundMode: next })}
                options={[
                  { value: 'auto', label: 'Auto', testId: 'nb3-bg-auto' },
                  { value: 'opaque', label: 'Opaco', testId: 'nb3-bg-opaque' },
                  { value: 'transparent', label: 'Transparente', testId: 'nb3-bg-transparent' },
                ]}
              />
            </div>

            {/* Google Search Web Grounding Switch */}
            <div className="pt-2 border-t border-[#EEF0F4]">
              <StudioSwitch
                size="sm"
                testId="nb3-web-grounding-switch"
                disabled={groundingDisabled}
                checked={!groundingDisabled && activeWebGrounding}
                onChange={(next) => onUpdateParams({ useWebGrounding: next })}
                label="Grounding Google Search"
                description="Consulta referencias arquitectónicas y materiales reales en la web"
              />
            </div>
          </div>
        </StudioAccordion>

        {/* 4. AJUSTES AVANZADOS (Collapsed by Default — Progressive Disclosure) */}
        <StudioAccordion
          title="Ajustes Avanzados"
          icon={<Sliders className="w-3.5 h-3.5" aria-hidden="true" />}
          summary={`${params.focalLength.split(' ')[0]} · ${params.strictGeometryLock ? 'Lock' : 'Libre'}`}
          defaultOpen={false}
        >
          <div className="space-y-4" data-testid="advanced-controls-body">
            {/* A. Cámara y Óptica */}
            <div className="space-y-2.5">
              <div className="flex items-center gap-1.5 text-[11.5px] font-semibold text-[#111827]">
                <Camera className="w-3.5 h-3.5 text-[#1D4ED8]" aria-hidden="true" />
                <span>Cámara y Óptica</span>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label
                    htmlFor="focal-select"
                    className="block text-[10.5px] font-medium text-[#475467] mb-1"
                  >
                    Focal
                  </label>
                  <select
                    id="focal-select"
                    value={params.focalLength}
                    onChange={(e) =>
                      onUpdateParams({ focalLength: e.target.value as FocalLengthOption })
                    }
                    className={selectClass}
                  >
                    {FOCAL_OPTIONS.map((f) => (
                      <option key={f} value={f}>
                        {f}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="dr-select"
                    className="block text-[10.5px] font-medium text-[#475467] mb-1"
                  >
                    Rango dinámico
                  </label>
                  <select
                    id="dr-select"
                    value={params.dynamicRange}
                    onChange={(e) =>
                      onUpdateParams({ dynamicRange: e.target.value as DynamicRangeOption })
                    }
                    className={selectClass}
                  >
                    {DYNAMIC_RANGE_OPTIONS.map((dr) => (
                      <option key={dr} value={dr}>
                        {dr}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="space-y-2.5 pt-0.5">
                <StudioSlider
                  id="aperture-slider"
                  label="Apertura"
                  value={params.aperture}
                  min={2.8}
                  max={11}
                  step={0.1}
                  prefix="f/"
                  decimals={1}
                  onChange={(val) => onUpdateParams({ aperture: val })}
                />
                <StudioSlider
                  id="wb-slider"
                  label="Balance de blancos"
                  value={params.whiteBalanceK}
                  min={3200}
                  max={7500}
                  step={100}
                  suffix="K"
                  onChange={(val) => onUpdateParams({ whiteBalanceK: val })}
                />
                <StudioSlider
                  id="grain-slider"
                  label="Grano fotográfico"
                  value={params.filmGrain}
                  min={0}
                  max={25}
                  step={1}
                  suffix="%"
                  onChange={(val) => onUpdateParams({ filmGrain: val })}
                />
              </div>
            </div>

            {/* B. Fidelidad y Materialidad PBR */}
            <div className="pt-3 border-t border-[#EEF0F4] space-y-2.5">
              <div className="flex items-center gap-1.5 text-[11.5px] font-semibold text-[#111827]">
                <ShieldCheck className="w-3.5 h-3.5 text-[#1D4ED8]" aria-hidden="true" />
                <span>Fidelidad y Materialidad PBR</span>
              </div>

              <StudioSwitch
                checked={params.strictGeometryLock}
                onChange={(next) => onUpdateParams({ strictGeometryLock: next })}
                label="Strict Geometry Lock"
                description="Conserva perspectiva y volúmenes exactos sin invenciones"
              />

              <StudioSlider
                id="intervention-slider"
                label="Intensidad de intervención"
                value={params.interventionStrength}
                min={10}
                max={100}
                step={1}
                suffix="%"
                onChange={(val) => onUpdateParams({ interventionStrength: val })}
              />

              <div className="space-y-1">
                <span className="block text-[10.5px] font-medium text-[#475467]">
                  Estado constructivo
                </span>
                <StudioSegmentedControl
                  ariaLabel="Estado constructivo"
                  fullWidth
                  size="xs"
                  value={params.materialCondition}
                  onChange={(next) => onUpdateParams({ materialCondition: next })}
                  options={[
                    { value: 'obra_nueva', label: 'Obra Nueva' },
                    { value: 'realismo_sutil', label: 'Realismo Sutil' },
                  ]}
                />
              </div>

              <div className="space-y-2">
                <StudioSwitch
                  size="sm"
                  checked={params.fresnelGlass}
                  onChange={(next) => onUpdateParams({ fresnelGlass: next })}
                  label="Acristalamientos Fresnel físicos"
                />
                <StudioSwitch
                  size="sm"
                  checked={params.cleanUrbanization}
                  onChange={(next) => onUpdateParams({ cleanUrbanization: next })}
                  label="Urbanización y asfalto limpio"
                />
              </div>

              <div>
                <label
                  htmlFor="veg-select"
                  className="block text-[10.5px] font-medium text-[#475467] mb-1"
                >
                  Vegetación regional
                </label>
                <select
                  id="veg-select"
                  value={params.regionalVegetation}
                  onChange={(e) =>
                    onUpdateParams({
                      regionalVegetation: e.target.value as RegionalVegetation,
                    })
                  }
                  className={selectClass}
                >
                  {VEGETATION_OPTIONS.map((v) => (
                    <option key={v} value={v}>
                      {v}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* C. Lote de Iluminación (Batch) */}
            {onTriggerBatchLighting && (
              <div
                data-testid="batch-lighting-card"
                className="pt-3 border-t border-[#EEF0F4] space-y-2"
              >
                <div className="flex items-center justify-between text-[11.5px]">
                  <span className="font-semibold text-[#111827] flex items-center gap-1.5">
                    <Layers className="w-3.5 h-3.5 text-[#1D4ED8]" aria-hidden="true" />
                    <span>Lote de Iluminación</span>
                  </span>
                  <span className="font-mono text-[10.5px] text-[#475467]">
                    {formatCurrency(singleRenderEstimatedUsd * batchScenarios.length, 'USD', 3)}
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-1.5">
                  {LIGHTING_OPTIONS.map((sc) => {
                    const active = batchScenarios.includes(sc);
                    const shortLabel =
                      sc === 'Mediodía Mediterráneo'
                        ? 'Mediodía'
                        : sc === 'Blue Hour interior encendido'
                          ? 'Blue Hour'
                          : sc === 'Overcast suave'
                            ? 'Overcast'
                            : 'Golden Hour';
                    return (
                      <button
                        key={sc}
                        type="button"
                        onClick={() => toggleBatchScenario(sc)}
                        className={`h-7.5 px-2.5 rounded-md text-[11px] text-left font-medium border transition-colors cursor-pointer ${
                          active
                            ? 'bg-[#EFF6FF] border-[#1D4ED8] text-[#1D4ED8]'
                            : 'bg-[#F8F9FB] border-[#E2E6EC] text-[#475467] hover:text-[#111827] hover:bg-white'
                        }`}
                      >
                        {shortLabel}
                      </button>
                    );
                  })}
                </div>
                <button
                  type="button"
                  data-testid="run-batch-lighting-btn"
                  disabled={!canRender || isRendering || batchScenarios.length === 0}
                  onClick={() => onTriggerBatchLighting(batchScenarios)}
                  className="w-full h-8 px-3 rounded-md bg-[#111827] hover:bg-[#1F2937] disabled:bg-[#E2E6EC] disabled:text-[#98A2B3] text-white text-[11.5px] font-medium transition-colors cursor-pointer disabled:cursor-not-allowed"
                >
                  {batchProgressLabel
                    ? batchProgressLabel
                    : `Lanzar lote (${batchScenarios.length} luces · ${resolution})`}
                </button>
              </div>
            )}

            {/* D. Live Prompt Compiler & Diagnóstico API */}
            <div className="pt-3 border-t border-[#EEF0F4] space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11.5px] font-semibold text-[#111827] flex items-center gap-1.5">
                  <Terminal className="w-3.5 h-3.5 text-[#1D4ED8]" aria-hidden="true" />
                  Prompt Compilado
                </span>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={handleCopyPrompt}
                    aria-label="Copiar prompt compilado"
                    title="Copiar prompt"
                    className="w-7 h-7 rounded-md bg-[#F8F9FB] hover:bg-[#EEF0F4] border border-[#E2E6EC] text-[#475467] hover:text-[#111827] flex items-center justify-center transition-colors cursor-pointer"
                  >
                    {copied ? (
                      <Check className="w-3.5 h-3.5 text-[#047857]" aria-hidden="true" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={onTogglePromptLock}
                    aria-pressed={manualPromptLocked}
                    className={`h-7 px-2 rounded-md text-[10.5px] font-mono flex items-center gap-1 border transition-colors cursor-pointer ${
                      manualPromptLocked
                        ? 'bg-[#EFF6FF] border-[#1D4ED8] text-[#1D4ED8] font-medium'
                        : 'bg-[#F8F9FB] hover:bg-[#EEF0F4] border-[#E2E6EC] text-[#475467] hover:text-[#111827]'
                    }`}
                  >
                    {manualPromptLocked ? (
                      <>
                        <Lock className="w-3 h-3" aria-hidden="true" />
                        Manual
                      </>
                    ) : (
                      <>
                        <Unlock className="w-3 h-3" aria-hidden="true" />
                        Auto
                      </>
                    )}
                  </button>
                </div>
              </div>

              <div className="flex items-center justify-between text-[10.5px] font-mono tabular-nums text-[#667085]">
                <span>
                  {promptTokenMetrics.rawEstimatedTokens}t →{' '}
                  <strong className="text-[#047857] font-semibold">{promptTokens}t</strong>
                </span>
                <span className="text-[#047857]">
                  -{promptTokenMetrics.savedPercent}% ({promptTokenMetrics.savedTokens} ahorrados)
                </span>
              </div>

              <textarea
                aria-label="Editor Live Prompt Compiler"
                value={displayedPrompt}
                readOnly={!manualPromptLocked}
                onChange={(e) => onChangeManualPrompt(e.target.value)}
                rows={6}
                className={`w-full rounded-md bg-[#F8F9FB] p-2.5 font-mono text-[10.5px] leading-relaxed resize-y focus:outline-none border ${
                  manualPromptLocked
                    ? 'border-[#1D4ED8] bg-white text-[#111827]'
                    : 'border-[#E2E6EC] text-[#475467]'
                }`}
              />

              {/* Collapsible API Diagnostics */}
              <div className="rounded-md bg-[#F8F9FB] border border-[#E2E6EC] overflow-hidden">
                <button
                  type="button"
                  onClick={() => setDiagOpen((v) => !v)}
                  aria-expanded={diagOpen}
                  className="w-full px-3 py-2 flex items-center justify-between text-[10.5px] font-mono text-[#475467] hover:text-[#111827] transition-colors cursor-pointer"
                >
                  <span>Diagnóstico API ({manifest.length} img)</span>
                  {diagOpen ? (
                    <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
                  ) : (
                    <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
                  )}
                </button>

                {diagOpen && (
                  <div className="px-3 pb-3 pt-2 border-t border-[#E2E6EC] space-y-2 font-mono text-[10px] text-[#667085]">
                    <div className="space-y-0.5">
                      <div>
                        model: <span className="text-[#1D4ED8] font-medium">{tariffs.modelId}</span>
                      </div>
                      <div>
                        imageSize: <span className="text-[#111827]">{resolution}</span> · thinking:{' '}
                        <span className="text-[#111827]">{thinkingLevel}</span>
                      </div>
                    </div>

                    {manifest.length > 0 && (
                      <ul className="space-y-0.5 pt-1.5 border-t border-[#E2E6EC]">
                        {manifest.map((item) => (
                          <li key={item.index} className="truncate">
                            <span className="text-[#1D4ED8]">{item.tag}</span> — {item.summary}
                          </li>
                        ))}
                      </ul>
                    )}

                    {lastIteration && (
                      <div className="pt-1.5 border-t border-[#E2E6EC] space-y-0.5 tabular-nums">
                        <div className="text-[#111827] font-medium">
                          v{lastIteration.versionNumber} · {lastIteration.latencyMs}ms
                          {lastIteration.taskMode && lastIteration.taskMode !== 'render'
                            ? ` · ${lastIteration.taskMode}`
                            : ''}
                        </div>
                        <div>
                          in: {lastIteration.usageMetadata.promptTokenCount} · think:{' '}
                          {lastIteration.usageMetadata.thoughtsTokenCount} · out:{' '}
                          {lastIteration.usageMetadata.candidatesTokenCount}
                        </div>
                        {lastIteration.diagnostics?.webGroundingUsed && (
                          <div className="text-[#047857]">grounding: google_search activo</div>
                        )}
                        {lastIteration.diagnostics?.degradedParams &&
                          lastIteration.diagnostics.degradedParams.length > 0 && (
                            <div className="text-[#B45309]">
                              degraded: {lastIteration.diagnostics.degradedParams.join(', ')}
                            </div>
                          )}
                        {lastIteration.diagnostics?.fallbackNote && (
                          <div className="text-[#B45309] break-words">
                            {lastIteration.diagnostics.fallbackNote}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          </div>
        </StudioAccordion>
      </div>
    </aside>
  );
};
