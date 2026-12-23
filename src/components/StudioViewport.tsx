import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowUpRight,
  Brush,
  Columns2,
  Diff,
  Download,
  Eraser,
  Eye,
  FileCode2,
  Film,
  Layers,
  Loader2,
  RotateCcw,
  Rows2,
  Trash2,
  Upload,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type {
  RenderIteration,
  ResolutionMode,
  StoredAsset,
  ViewportMode,
} from '../types/studio';
import { buildBaselineAnimationIdea } from '../utils/archIntegrations';
import { formatCurrency } from '../utils/costCalculator';

interface StudioViewportProps {
  baseAsset: StoredAsset | null;
  baseUrl: string | null;
  renderUrl: string | null;
  urlsMap?: Record<string, string>;
  supports8K?: boolean;
  renderResolutionLabel: string | null;
  activeIteration: RenderIteration | null;
  siteLabel?: string | null;
  onAnimateWithIdea: (iteration: RenderIteration, ideaText: string, presetId?: string) => void;
  onPromoteIteration?: (iteration: RenderIteration, targetRes: ResolutionMode) => void;
  viewportMode: ViewportMode;
  onChangeViewportMode: (mode: ViewportMode) => void;
  showOriginalToggle: boolean;
  onSetShowOriginalToggle: (showOriginal: boolean) => void;
  isRendering: boolean;
  renderError: { message: string; hint?: string } | null;
  onDismissError: () => void;
  maskActive: boolean;
  onMaskPresenceChange: (hasMask: boolean) => void;
  maskInstruction: string;
  onChangeMaskInstruction: (val: string) => void;
  registerMaskExporter: (fn: () => Promise<Blob | null>) => void;
  onUploadBaseClick: () => void;
}

export const StudioViewport: React.FC<StudioViewportProps> = ({
  baseAsset,
  baseUrl,
  renderUrl,
  urlsMap = {},
  supports8K = false,
  renderResolutionLabel,
  activeIteration,
  siteLabel,
  onAnimateWithIdea,
  onPromoteIteration,
  viewportMode,
  onChangeViewportMode,
  showOriginalToggle,
  onSetShowOriginalToggle,
  isRendering,
  renderError,
  onDismissError,
  maskActive,
  onMaskPresenceChange,
  maskInstruction,
  onChangeMaskInstruction,
  registerMaskExporter,
  onUploadBaseClick,
}) => {
  const [splitPercent, setSplitPercent] = useState(50);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [isPanning, setIsPanning] = useState(false);
  const panStartRef = useRef<{ x: number; y: number; panX: number; panY: number } | null>(null);
  const [isDraggingSplit, setIsDraggingSplit] = useState(false);
  const [diffGain, setDiffGain] = useState(2.0);

  // Surgical Mask Brush State
  const [brushOpen, setBrushOpen] = useState(false);
  const [brushTool, setBrushTool] = useState<'paint' | 'erase'>('paint');
  const [brushSize, setBrushSize] = useState(42);
  const isPaintingRef = useRef(false);
  const lastPtRef = useRef<{ x: number; y: number } | null>(null);

  const stageRef = useRef<HTMLDivElement>(null);
  const frameRef = useRef<HTMLDivElement>(null);
  const maskCanvasRef = useRef<HTMLCanvasElement>(null);

  // NB3 Layer / SVG Output Inspector State
  const [selectedLayerIndex, setSelectedLayerIndex] = useState<number | null>(null);
  const [viewSvgMode, setViewSvgMode] = useState(false);

  useEffect(() => {
    setSelectedLayerIndex(null);
    setViewSvgMode(false);
  }, [activeIteration?.id]);

  const aspectRatio =
    baseAsset && baseAsset.width > 0 && baseAsset.height > 0
      ? baseAsset.width / baseAsset.height
      : 16 / 9;

  const maskCanvasW = 1024;
  const maskCanvasH = Math.max(256, Math.round(1024 / aspectRatio));

  const resolvedIdea = useMemo(() => {
    if (!activeIteration) return null;
    if (activeIteration.animationSceneSummary && activeIteration.animationIdea) {
      return {
        sceneSummary: activeIteration.animationSceneSummary,
        videoIdeaPrompt: activeIteration.animationIdea,
        recommendedPresetId: activeIteration.animationRecommendedPreset || 'dolly-lateral',
      };
    }
    return buildBaselineAnimationIdea({
      lightingScenario: activeIteration.paramsSnapshot.lightingScenario,
      focalLength: activeIteration.paramsSnapshot.focalLength,
      regionalVegetation: activeIteration.paramsSnapshot.regionalVegetation,
      atmosphere: activeIteration.paramsSnapshot.atmosphere,
      siteLabel,
    });
  }, [activeIteration, siteLabel]);

  // Clear mask when base asset changes
  useEffect(() => {
    const canvas = maskCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
    }
    onMaskPresenceChange(false);
  }, [baseAsset?.id, onMaskPresenceChange]);

  // Register binary white-on-black mask exporter for API inpainting
  useEffect(() => {
    registerMaskExporter(async () => {
      const src = maskCanvasRef.current;
      if (!src || !maskActive) return null;
      const outW = baseAsset?.width ? Math.min(baseAsset.width, 1280) : maskCanvasW;
      const outH = Math.max(1, Math.round(outW / aspectRatio));

      const out = document.createElement('canvas');
      out.width = outW;
      out.height = outH;
      const ctx = out.getContext('2d');
      if (!ctx) return null;

      ctx.fillStyle = '#000000';
      ctx.fillRect(0, 0, outW, outH);

      const temp = document.createElement('canvas');
      temp.width = outW;
      temp.height = outH;
      const tCtx = temp.getContext('2d');
      if (!tCtx) return null;
      tCtx.drawImage(src, 0, 0, outW, outH);
      tCtx.globalCompositeOperation = 'source-in';
      tCtx.fillStyle = '#FFFFFF';
      tCtx.fillRect(0, 0, outW, outH);

      ctx.drawImage(temp, 0, 0);

      return new Promise<Blob | null>((resolve) => {
        out.toBlob((blob) => resolve(blob), 'image/png');
      });
    });
  }, [aspectRatio, baseAsset?.width, maskActive, maskCanvasW, registerMaskExporter]);

  const checkMaskHasPixels = useCallback(() => {
    const canvas = maskCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
    let found = false;
    for (let i = 3; i < data.length; i += 16) {
      if (data[i] > 10) {
        found = true;
        break;
      }
    }
    onMaskPresenceChange(found);
  }, [onMaskPresenceChange]);

  const handleClearMask = useCallback(() => {
    const canvas = maskCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
    }
    onMaskPresenceChange(false);
  }, [onMaskPresenceChange]);

  const getMaskCoords = (clientX: number, clientY: number) => {
    const canvas = maskCanvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return null;
    return {
      x: ((clientX - rect.left) / rect.width) * canvas.width,
      y: ((clientY - rect.top) / rect.height) * canvas.height,
    };
  };

  const paintStroke = (from: { x: number; y: number }, to: { x: number; y: number }) => {
    const canvas = maskCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.lineWidth = brushSize;

    if (brushTool === 'erase') {
      ctx.globalCompositeOperation = 'destination-out';
      ctx.strokeStyle = 'rgba(0,0,0,1)';
    } else {
      ctx.globalCompositeOperation = 'source-over';
      ctx.strokeStyle = 'rgba(29, 78, 216, 0.45)';
    }

    ctx.beginPath();
    ctx.moveTo(from.x, from.y);
    ctx.lineTo(to.x, to.y);
    ctx.stroke();
    ctx.restore();
  };

  const updateSplitFromPointer = useCallback(
    (clientX: number, clientY: number) => {
      const frame = frameRef.current;
      if (!frame) return;
      const rect = frame.getBoundingClientRect();
      if (viewportMode === 'vertical') {
        const pct = ((clientX - rect.left) / rect.width) * 100;
        setSplitPercent(Math.max(2, Math.min(98, pct)));
      } else if (viewportMode === 'horizontal') {
        const pct = ((clientY - rect.top) / rect.height) * 100;
        setSplitPercent(Math.max(2, Math.min(98, pct)));
      }
    },
    [viewportMode]
  );

  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      if (isDraggingSplit) {
        updateSplitFromPointer(e.clientX, e.clientY);
        return;
      }
      if (isPanning && panStartRef.current) {
        const dx = e.clientX - panStartRef.current.x;
        const dy = e.clientY - panStartRef.current.y;
        setPan({
          x: panStartRef.current.panX + dx,
          y: panStartRef.current.panY + dy,
        });
      }
    };
    const onUp = () => {
      setIsDraggingSplit(false);
      setIsPanning(false);
      panStartRef.current = null;
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
  }, [isDraggingSplit, isPanning, updateSplitFromPointer]);

  const handleWheel = (e: React.WheelEvent) => {
    if (!baseUrl) return;
    e.preventDefault();
    const delta = e.deltaY < 0 ? 0.25 : -0.25;
    setZoom((prev) => {
      const next = Math.max(1, Math.min(4, Number((prev + delta).toFixed(2))));
      if (next === 1) setPan({ x: 0, y: 0 });
      return next;
    });
  };

  const resetView = () => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
    setSplitPercent(50);
  };

  const layers = activeIteration?.layerAssetIds ?? [];
  const hasLayers = layers.length > 0;
  const hasSvg = Boolean(activeIteration?.svgContent);
  const svgPreviewUrl = useMemo(() => {
    if (!viewSvgMode || !activeIteration?.svgContent) return null;
    const blob = new Blob([activeIteration.svgContent], { type: 'image/svg+xml;charset=utf-8' });
    return URL.createObjectURL(blob);
  }, [viewSvgMode, activeIteration?.svgContent]);

  useEffect(() => {
    return () => {
      if (svgPreviewUrl) URL.revokeObjectURL(svgPreviewUrl);
    };
  }, [svgPreviewUrl]);

  const activeLayerRef =
    selectedLayerIndex !== null && layers[selectedLayerIndex] ? layers[selectedLayerIndex] : null;
  const effectiveRenderUrl =
    viewSvgMode && svgPreviewUrl
      ? svgPreviewUrl
      : activeLayerRef && urlsMap[activeLayerRef.assetId]
        ? urlsMap[activeLayerRef.assetId]
        : renderUrl;

  const isTransparentOutput =
    activeIteration?.backgroundMode === 'transparent' ||
    Boolean(activeLayerRef && activeLayerRef.layerIndex > 0) ||
    viewSvgMode;

  const hasComparison = Boolean(baseUrl && effectiveRenderUrl);

  const handleDownloadSvg = () => {
    if (!activeIteration?.svgContent) return;
    const blob = new Blob([activeIteration.svgContent], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `render_v${activeIteration.versionNumber}_vector.svg`;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  return (
    <main
      aria-label="Viewport comparador A/B sincronizado"
      className="@container flex-1 min-w-0 bg-[#ECEEF2] flex flex-col relative overflow-hidden"
    >
      {/* Docked Precision Inspection Toolbar (Never Occludes the Render) */}
      <div className="shrink-0 h-10 px-4 bg-[#F8F9FB] border-b border-[#E2E6EC] flex items-center justify-between gap-2 overflow-x-auto no-scrollbar">
        <div className="flex items-center gap-2 shrink-0">
          {/* 4 Inspection Modes */}
          <div
            role="group"
            aria-label="Modos de inspección A/B"
            className="flex items-center bg-[#EEF0F4] border border-[#E2E6EC] rounded-md p-0.5"
          >
            {(
              [
                { id: 'vertical', label: 'Vertical', icon: Columns2 },
                { id: 'horizontal', label: 'Horizontal', icon: Rows2 },
                { id: 'diff', label: 'Diff', icon: Diff },
                { id: 'toggle', label: 'Espacio', icon: Eye },
              ] as Array<{ id: ViewportMode; label: string; icon: React.ElementType }>
            ).map(({ id, label, icon: Icon }) => {
              const active = viewportMode === id;
              return (
                <button
                  key={id}
                  type="button"
                  title={label}
                  onClick={() => onChangeViewportMode(id)}
                  className={`h-6 px-2 @[560px]:px-2.5 text-[11px] font-medium rounded-[4px] flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-all cursor-pointer ${
                    active
                      ? 'bg-white text-[#111827] shadow-[0_1px_2px_rgba(17,24,39,0.08)] ring-1 ring-[#D0D5DD] font-semibold'
                      : 'text-[#667085] hover:text-[#111827]'
                  }`}
                >
                  <Icon
                    className={`w-3.5 h-3.5 ${active ? 'text-[#1D4ED8]' : 'text-[#667085]'}`}
                    aria-hidden="true"
                  />
                  <span className="hidden @[560px]:inline">{label}</span>
                </button>
              );
            })}
          </div>

          {viewportMode === 'diff' && hasComparison && (
            <label className="flex items-center gap-2 pl-2 border-l border-[#E2E6EC] text-[11px] font-mono tabular-nums text-[#1D4ED8] shrink-0">
              <span>×{diffGain.toFixed(1)}</span>
              <input
                type="range"
                min={1}
                max={4}
                step={0.5}
                value={diffGain}
                style={{ '--slider-pct': `${((diffGain - 1) / 3) * 100}%` } as React.CSSProperties}
                onChange={(e) => setDiffGain(Number(e.target.value))}
                className="vfb-slider w-16"
              />
            </label>
          )}

          {viewportMode === 'toggle' && hasComparison && (
            <button
              type="button"
              onClick={() => onSetShowOriginalToggle(!showOriginalToggle)}
              className="h-6.5 px-2.5 rounded-md bg-[#EFF6FF] border border-[#BFDBFE] text-[11px] font-medium text-[#1D4ED8] whitespace-nowrap cursor-pointer transition-colors"
            >
              {showOriginalToggle ? 'Base 3D' : `Render ${renderResolutionLabel ?? ''}`}
            </button>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {/* Surgical Inpainting Mask Trigger */}
          <button
            type="button"
            onClick={() => setBrushOpen((v) => !v)}
            disabled={!baseUrl}
            aria-pressed={brushOpen}
            title="Pintar máscara quirúrgica de inpainting"
            className={`h-7 px-2.5 rounded-md text-[11.5px] font-medium flex items-center gap-1.5 whitespace-nowrap shrink-0 border transition-colors cursor-pointer disabled:opacity-40 ${
              brushOpen || maskActive
                ? 'bg-[#EFF6FF] border-[#BFDBFE] text-[#1D4ED8]'
                : 'bg-white border-[#E2E6EC] text-[#475467] hover:text-[#111827] hover:border-[#CBD2DC]'
            }`}
          >
            <Brush className="w-3.5 h-3.5" aria-hidden="true" />
            <span className="hidden @[440px]:inline">Máscara{maskActive ? ' · Activa' : ''}</span>
          </button>

          {/* Zoom Controls */}
          <div className="flex items-center gap-0.5 font-mono tabular-nums text-[11px] pl-2 border-l border-[#E2E6EC] shrink-0">
            <button
              type="button"
              onClick={() => {
                const next = Math.max(1, Number((zoom - 0.5).toFixed(2)));
                setZoom(next);
                if (next === 1) setPan({ x: 0, y: 0 });
              }}
              aria-label="Alejar zoom"
              title="Alejar zoom"
              className="w-6.5 h-6.5 rounded-md hover:bg-[#E2E6EC]/70 flex items-center justify-center text-[#475467] hover:text-[#111827] transition-colors cursor-pointer"
            >
              <ZoomOut className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={resetView}
              title="Restablecer zoom al 100%"
              className="min-w-[42px] h-6.5 px-1 rounded-md hover:bg-[#E2E6EC]/70 text-center text-[#111827] font-medium transition-colors cursor-pointer"
            >
              {Math.round(zoom * 100)}%
            </button>
            <button
              type="button"
              onClick={() => setZoom((z) => Math.min(4, Number((z + 0.5).toFixed(2))))}
              aria-label="Acercar zoom"
              title="Acercar zoom"
              className="w-6.5 h-6.5 rounded-md hover:bg-[#E2E6EC]/70 flex items-center justify-center text-[#475467] hover:text-[#111827] transition-colors cursor-pointer"
            >
              <ZoomIn className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
            {(zoom > 1 || splitPercent !== 50) && (
              <button
                type="button"
                onClick={resetView}
                aria-label="Restablecer encuadre 100%"
                title="Restablecer vista y cortinilla"
                className="w-6.5 h-6.5 rounded-md hover:bg-[#E2E6EC]/70 flex items-center justify-center text-[#475467] hover:text-[#111827] transition-colors cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Docked Surgical Inpainting Mask Sub-Bar */}
      {brushOpen && baseUrl && (
        <div className="shrink-0 px-4 py-2 bg-[#EFF6FF]/70 border-b border-[#BFDBFE] flex flex-wrap items-center gap-2.5">
          <div className="flex items-center bg-white border border-[#D0D5DD] rounded-md p-0.5">
            <button
              type="button"
              onClick={() => setBrushTool('paint')}
              className={`h-6 px-2.5 text-[11px] font-medium rounded-[4px] flex items-center gap-1 transition-colors cursor-pointer ${
                brushTool === 'paint'
                  ? 'bg-[#1D4ED8] text-white'
                  : 'text-[#475467] hover:text-[#111827]'
              }`}
            >
              <Brush className="w-3 h-3" aria-hidden="true" />
              Pintar
            </button>
            <button
              type="button"
              onClick={() => setBrushTool('erase')}
              className={`h-6 px-2.5 text-[11px] font-medium rounded-[4px] flex items-center gap-1 transition-colors cursor-pointer ${
                brushTool === 'erase'
                  ? 'bg-[#111827] text-white'
                  : 'text-[#475467] hover:text-[#111827]'
              }`}
            >
              <Eraser className="w-3 h-3" aria-hidden="true" />
              Goma
            </button>
          </div>

          <label className="flex items-center gap-2 text-[11px] text-[#111827] font-mono tabular-nums">
            <span>{brushSize}px</span>
            <input
              type="range"
              min={10}
              max={120}
              value={brushSize}
              style={{ '--slider-pct': `${((brushSize - 10) / 110) * 100}%` } as React.CSSProperties}
              onChange={(e) => setBrushSize(Number(e.target.value))}
              className="vfb-slider w-20"
            />
          </label>

          <input
            type="text"
            value={maskInstruction}
            onChange={(e) => onChangeMaskInstruction(e.target.value)}
            aria-label="Instrucción de edición quirúrgica en máscara"
            placeholder="Ej: sustituir pavimento por piedra travertino, corregir árbol o reflejo..."
            className="flex-1 min-w-[200px] h-7 bg-white border border-[#D0D5DD] focus:border-[#1D4ED8] rounded-md px-2.5 text-[12px] text-[#111827] placeholder:text-[#98A2B3] focus:outline-none"
          />

          <button
            type="button"
            onClick={handleClearMask}
            disabled={!maskActive}
            className="h-7 px-2.5 rounded-md bg-white border border-[#D0D5DD] hover:border-[#FECACA] text-[11px] font-medium text-[#475467] hover:text-[#B91C1C] disabled:opacity-40 flex items-center gap-1 transition-colors cursor-pointer"
          >
            <Trash2 className="w-3 h-3" aria-hidden="true" />
            Limpiar
          </button>
        </div>
      )}

      {/* Docked Error Banner */}
      {renderError && (
        <div
          role="alert"
          className="shrink-0 px-4 py-2.5 bg-[#FEF2F2] border-b border-[#FECACA] flex items-start justify-between gap-3"
        >
          <div className="flex items-start gap-2.5 min-w-0">
            <AlertCircle className="w-4 h-4 text-[#B91C1C] shrink-0 mt-0.5" aria-hidden="true" />
            <div className="text-[12px] text-[#991B1B] space-y-0.5 min-w-0">
              <p className="font-medium break-words">{renderError.message}</p>
              {renderError.hint && (
                <p className="text-[11px] text-[#B91C1C]/85">{renderError.hint}</p>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={onDismissError}
            aria-label="Cerrar error de renderizado"
            className="text-[#991B1B] hover:text-[#7F1D1D] p-0.5 rounded hover:bg-[#FEE2E2] cursor-pointer"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>
      )}

      {/* Main Luminous Drafting Interactive Stage */}
      <div
        ref={stageRef}
        data-testid="studio-viewport-stage"
        onWheel={handleWheel}
        onPointerDown={(e) => {
          if (brushOpen || isDraggingSplit) return;
          if (zoom > 1 || e.button === 1) {
            setIsPanning(true);
            panStartRef.current = {
              x: e.clientX,
              y: e.clientY,
              panX: pan.x,
              panY: pan.y,
            };
          }
        }}
        className={`drafting-canvas flex-1 min-h-0 relative flex items-center justify-center overflow-hidden p-5 select-none ${
          brushOpen
            ? 'cursor-crosshair'
            : zoom > 1
              ? isPanning
                ? 'cursor-grabbing'
                : 'cursor-grab'
              : 'cursor-default'
        }`}
      >
        {!baseUrl ? (
          <div className="max-w-md text-center space-y-4 p-8 rounded-xl bg-white border border-[#E2E6EC] shadow-[0_8px_28px_rgba(17,24,39,0.06)]">
            <div className="w-10 h-10 rounded-lg bg-[#EFF6FF] border border-[#BFDBFE] flex items-center justify-center mx-auto">
              <Upload className="w-5 h-5 text-[#1D4ED8]" aria-hidden="true" />
            </div>
            <div className="space-y-1.5">
              <h2 className="text-[16px] font-semibold text-[#111827]">
                Cámara lista para previsualización 3D
              </h2>
              <p className="text-[12.5px] text-[#475467] leading-relaxed">
                Carga tu captura de Archicad, Blender, Twinmotion o Unreal Engine para iniciar la
                detección automática de Aspect Ratio y el comparador A/B sincronizado.
              </p>
            </div>
            <button
              type="button"
              onClick={onUploadBaseClick}
              className="h-9 px-4 rounded-md bg-[#111827] hover:bg-[#1F2937] text-white font-medium text-[12.5px] transition-colors cursor-pointer"
            >
              Cargar Render Base 3D
            </button>
          </div>
        ) : (
          <div
            ref={frameRef}
            className="relative max-w-full max-h-full rounded-lg shadow-[0_14px_40px_rgba(17,24,39,0.14)] ring-1 ring-[#D0D5DD] bg-white overflow-hidden"
            style={{
              aspectRatio: `${aspectRatio}`,
              width: aspectRatio >= 1 ? 'min(100%, 1160px)' : 'auto',
              height: aspectRatio < 1 ? 'min(100%, 760px)' : 'auto',
              transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${zoom})`,
              transformOrigin: 'center center',
              willChange: 'transform',
            }}
          >
            {/* Layer A: Base 3D Render */}
            <img
              src={baseUrl}
              alt="Render Base 3D Original"
              referrerPolicy="no-referrer"
              draggable={false}
              className="absolute inset-0 w-full h-full object-fill pointer-events-none"
            />

            {/* Light Neutral Checkerboard Alpha Backdrop for Transparent / Layer / SVG Outputs */}
            {hasComparison && isTransparentOutput && (
              <div
                data-testid="viewport-alpha-checkerboard"
                className="alpha-checkerboard-light absolute inset-0 pointer-events-none"
                style={{
                  clipPath:
                    viewportMode === 'vertical'
                      ? `inset(0 0 0 ${splitPercent}%)`
                      : viewportMode === 'horizontal'
                        ? `inset(${splitPercent}% 0 0 0)`
                        : viewportMode === 'toggle' && showOriginalToggle
                          ? 'inset(100% 0 0 0)'
                          : undefined,
                }}
              />
            )}

            {/* Layer B: Generated Photorealistic Render / Active Layer / SVG */}
            {hasComparison && effectiveRenderUrl && (
              <>
                {viewportMode === 'vertical' && (
                  <img
                    src={effectiveRenderUrl}
                    alt="Render Fotorrealista Generado"
                    referrerPolicy="no-referrer"
                    draggable={false}
                    className="absolute inset-0 w-full h-full object-fill pointer-events-none"
                    style={{
                      clipPath: `inset(0 0 0 ${splitPercent}%)`,
                    }}
                  />
                )}

                {viewportMode === 'horizontal' && (
                  <img
                    src={effectiveRenderUrl}
                    alt="Render Fotorrealista Generado"
                    referrerPolicy="no-referrer"
                    draggable={false}
                    className="absolute inset-0 w-full h-full object-fill pointer-events-none"
                    style={{
                      clipPath: `inset(${splitPercent}% 0 0 0)`,
                    }}
                  />
                )}

                {viewportMode === 'diff' && (
                  <img
                    src={effectiveRenderUrl}
                    alt="Auditoría de Diferencia Geométrica"
                    referrerPolicy="no-referrer"
                    draggable={false}
                    className="absolute inset-0 w-full h-full object-fill pointer-events-none"
                    style={{
                      mixBlendMode: 'difference',
                      filter: `contrast(${diffGain}) brightness(${diffGain})`,
                    }}
                  />
                )}

                {viewportMode === 'toggle' && !showOriginalToggle && (
                  <img
                    src={effectiveRenderUrl}
                    alt="Render Fotorrealista Generado"
                    referrerPolicy="no-referrer"
                    draggable={false}
                    className="absolute inset-0 w-full h-full object-fill pointer-events-none"
                  />
                )}
              </>
            )}

            {/* Split Curtain Divider & Precision Handle */}
            {hasComparison && !brushOpen && viewportMode === 'vertical' && (
              <div
                role="slider"
                aria-label="Cortinilla vertical de comparación Antes y Después"
                aria-valuemin={2}
                aria-valuemax={98}
                aria-valuenow={Math.round(splitPercent)}
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === 'ArrowLeft') setSplitPercent((p) => Math.max(2, p - 4));
                  if (e.key === 'ArrowRight') setSplitPercent((p) => Math.min(98, p + 4));
                }}
                onPointerDown={(e) => {
                  e.stopPropagation();
                  setIsDraggingSplit(true);
                  updateSplitFromPointer(e.clientX, e.clientY);
                }}
                style={{ left: `${splitPercent}%` }}
                className="absolute top-0 bottom-0 -translate-x-1/2 w-7 cursor-ew-resize flex items-center justify-center z-20 group"
              >
                <div className="w-[1.5px] h-full bg-white shadow-[0_0_6px_rgba(17,24,39,0.45)]" />
                <div className="absolute w-7 h-9 rounded-md bg-white border border-[#D0D5DD] group-hover:border-[#1D4ED8] group-hover:scale-105 flex items-center justify-center shadow-[0_2px_10px_rgba(17,24,39,0.2)] transition-all duration-150">
                  <Columns2 className="w-3.5 h-3.5 text-[#1D4ED8]" aria-hidden="true" />
                </div>
              </div>
            )}

            {hasComparison && !brushOpen && viewportMode === 'horizontal' && (
              <div
                role="slider"
                aria-label="Cortinilla horizontal de comparación Antes y Después"
                aria-valuemin={2}
                aria-valuemax={98}
                aria-valuenow={Math.round(splitPercent)}
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === 'ArrowUp') setSplitPercent((p) => Math.max(2, p - 4));
                  if (e.key === 'ArrowDown') setSplitPercent((p) => Math.min(98, p + 4));
                }}
                onPointerDown={(e) => {
                  e.stopPropagation();
                  setIsDraggingSplit(true);
                  updateSplitFromPointer(e.clientX, e.clientY);
                }}
                style={{ top: `${splitPercent}%` }}
                className="absolute left-0 right-0 -translate-y-1/2 h-7 cursor-ns-resize flex items-center justify-center z-20 group"
              >
                <div className="h-[1.5px] w-full bg-white shadow-[0_0_6px_rgba(17,24,39,0.45)]" />
                <div className="absolute h-7 w-9 rounded-md bg-white border border-[#D0D5DD] group-hover:border-[#1D4ED8] group-hover:scale-105 flex items-center justify-center shadow-[0_2px_10px_rgba(17,24,39,0.2)] transition-all duration-150">
                  <Rows2 className="w-3.5 h-3.5 text-[#1D4ED8]" aria-hidden="true" />
                </div>
              </div>
            )}

            {/* Surgical Inpainting Mask Canvas Overlay */}
            <canvas
              ref={maskCanvasRef}
              width={maskCanvasW}
              height={maskCanvasH}
              data-testid="mask-inpainting-canvas"
              onPointerDown={(e) => {
                if (!brushOpen) return;
                e.stopPropagation();
                e.currentTarget.setPointerCapture(e.pointerId);
                isPaintingRef.current = true;
                const pt = getMaskCoords(e.clientX, e.clientY);
                if (pt) {
                  lastPtRef.current = pt;
                  paintStroke(pt, { x: pt.x + 0.5, y: pt.y + 0.5 });
                }
              }}
              onPointerMove={(e) => {
                if (!brushOpen || !isPaintingRef.current) return;
                e.stopPropagation();
                const pt = getMaskCoords(e.clientX, e.clientY);
                if (pt && lastPtRef.current) {
                  paintStroke(lastPtRef.current, pt);
                  lastPtRef.current = pt;
                }
              }}
              onPointerUp={(e) => {
                if (!brushOpen || !isPaintingRef.current) return;
                e.stopPropagation();
                isPaintingRef.current = false;
                lastPtRef.current = null;
                checkMaskHasPixels();
              }}
              className={`absolute inset-0 w-full h-full z-30 ${
                brushOpen ? 'pointer-events-auto cursor-crosshair' : 'pointer-events-none'
              }`}
            />

            {/* Minimal High-Contrast Corner Labels */}
            <div className="absolute top-3 left-3 px-2 py-0.5 rounded bg-white/90 backdrop-blur-xs border border-black/10 text-[10px] font-mono font-medium tracking-wide text-[#111827] pointer-events-none z-10">
              ANTES · BASE 3D
            </div>
            {hasComparison && (
              <div className="absolute top-3 right-3 px-2 py-0.5 rounded bg-[#111827]/85 backdrop-blur-xs text-[10px] font-mono font-medium tracking-wide text-white pointer-events-none z-10">
                DESPUÉS · {renderResolutionLabel ?? 'RENDER'}
              </div>
            )}

            {baseAsset && (
              <div className="absolute bottom-3 left-3 px-2 py-0.5 rounded bg-white/88 backdrop-blur-xs border border-black/10 text-[10px] font-mono tabular-nums text-[#475467] pointer-events-none z-10">
                {baseAsset.width}×{baseAsset.height}px
              </div>
            )}

            {/* Luminous Rendering Overlay */}
            {isRendering && (
              <div className="absolute inset-0 bg-white/82 backdrop-blur-xs flex flex-col items-center justify-center gap-3 z-40">
                <Loader2 className="w-7 h-7 text-[#1D4ED8] animate-spin" aria-hidden="true" />
                <div className="text-center space-y-1">
                  <p className="text-[13.5px] font-semibold text-[#111827]">
                    Procesando renderizado fotorrealista...
                  </p>
                  <p className="text-[11px] font-mono text-[#667085]">
                    Enviando buffers optimizados y prompt determinista a Gemini API
                  </p>
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Optional NB3 Layer / SVG Output Strip */}
      {activeIteration && (hasLayers || hasSvg) && (
        <div
          data-testid="viewport-nb3-outputs-strip"
          className="shrink-0 bg-[#F8F9FB] border-t border-[#E2E6EC] px-4 py-1.5 flex items-center justify-between gap-2 overflow-x-auto no-scrollbar"
        >
          <div className="flex items-center gap-1.5">
            {hasLayers && (
              <>
                <span className="text-[10.5px] font-mono text-[#475467] flex items-center gap-1 mr-1 shrink-0">
                  <Layers className="w-3 h-3 text-[#1D4ED8]" aria-hidden="true" />
                  Capas ({layers.length}):
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setViewSvgMode(false);
                    setSelectedLayerIndex(null);
                  }}
                  className={`h-6 px-2 rounded-md text-[10.5px] font-mono cursor-pointer transition-colors whitespace-nowrap border ${
                    selectedLayerIndex === null && !viewSvgMode
                      ? 'bg-[#EFF6FF] border-[#BFDBFE] text-[#1D4ED8] font-medium'
                      : 'bg-white border-[#E2E6EC] text-[#475467] hover:text-[#111827]'
                  }`}
                >
                  Principal
                </button>
                {layers.map((layer, idx) => (
                  <button
                    key={layer.assetId}
                    type="button"
                    onClick={() => {
                      setViewSvgMode(false);
                      setSelectedLayerIndex(idx);
                    }}
                    className={`h-6 px-2 rounded-md text-[10.5px] font-mono cursor-pointer transition-colors whitespace-nowrap border ${
                      selectedLayerIndex === idx && !viewSvgMode
                        ? 'bg-[#EFF6FF] border-[#BFDBFE] text-[#1D4ED8] font-medium'
                        : 'bg-white border-[#E2E6EC] text-[#475467] hover:text-[#111827]'
                    }`}
                  >
                    {layer.label || `Capa ${layer.layerIndex}`}
                  </button>
                ))}
              </>
            )}

            {hasSvg && (
              <button
                type="button"
                data-testid="viewport-toggle-svg-btn"
                onClick={() => setViewSvgMode((v) => !v)}
                className={`h-6 px-2.5 rounded-md text-[10.5px] font-mono flex items-center gap-1 cursor-pointer transition-colors whitespace-nowrap border ${
                  viewSvgMode
                    ? 'bg-[#EFF6FF] border-[#BFDBFE] text-[#1D4ED8] font-medium'
                    : 'bg-white border-[#E2E6EC] text-[#475467] hover:text-[#111827]'
                }`}
              >
                <FileCode2 className="w-3 h-3" aria-hidden="true" />
                <span>{viewSvgMode ? 'Viendo SVG' : 'Ver SVG'}</span>
              </button>
            )}
          </div>

          {hasSvg && (
            <button
              type="button"
              onClick={handleDownloadSvg}
              className="h-6 px-2.5 rounded-md bg-white hover:bg-[#F1F3F6] border border-[#E2E6EC] text-[10.5px] font-mono text-[#111827] flex items-center gap-1 shrink-0 cursor-pointer transition-colors"
            >
              <Download className="w-3 h-3 text-[#1D4ED8]" aria-hidden="true" />
              <span>.SVG</span>
            </button>
          )}
        </div>
      )}

      {/* Clean Luminous Bottom Action Bar: Cost Telemetry + Promote + Animate */}
      {activeIteration && resolvedIdea && (
        <section
          aria-label="Acciones rápidas del render activo"
          data-testid="vfb-iteration-action-bar"
          className="shrink-0 bg-white border-t border-[#E2E6EC] px-4 py-2 flex items-center justify-between gap-3"
        >
          <div className="flex items-center gap-2.5 min-w-0 font-mono tabular-nums text-[11px]">
            <span className="font-semibold text-[#111827] shrink-0">
              v{activeIteration.versionNumber} · {activeIteration.resolution}
            </span>
            <span className="text-[#CBD2DC] hidden @[520px]:inline">·</span>
            <span
              data-testid="vfb-render-real-cost"
              className="hidden @[520px]:inline text-[#475467] truncate"
            >
              {activeIteration.estimatedCostUsd !== undefined ? (
                <>
                  Est. {formatCurrency(activeIteration.estimatedCostUsd, 'USD', 4)} →{' '}
                  <strong className="text-[#047857] font-semibold">
                    Real {formatCurrency(activeIteration.realCostUsd, 'USD', 4)}
                  </strong>
                </>
              ) : (
                <>
                  Coste{' '}
                  <strong className="text-[#047857] font-semibold">
                    {formatCurrency(activeIteration.realCostUsd, 'USD', 4)}
                  </strong>
                </>
              )}
              {activeIteration.estimatedSavingsUsd > 0.001 && (
                <span className="text-[#047857] ml-2">
                  (Ahorro {formatCurrency(activeIteration.estimatedSavingsUsd, 'USD', 3)})
                </span>
              )}
            </span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {onPromoteIteration && activeIteration.resolution === '1K' && (
              <>
                <button
                  type="button"
                  disabled={isRendering}
                  onClick={() => onPromoteIteration(activeIteration, '2K')}
                  title="Promover este borrador 1K a producción 2K manteniendo exactamente sus ajustes"
                  className="h-7 px-2.5 rounded-md bg-white hover:bg-[#F8F9FB] border border-[#E2E6EC] hover:border-[#CBD2DC] text-[11px] font-medium text-[#111827] flex items-center gap-1 transition-colors cursor-pointer disabled:opacity-40 whitespace-nowrap"
                >
                  <ArrowUpRight className="w-3 h-3 text-[#1D4ED8]" aria-hidden="true" />
                  <span>Promover 2K</span>
                </button>
                <button
                  type="button"
                  disabled={isRendering}
                  onClick={() => onPromoteIteration(activeIteration, '4K')}
                  title="Generar versión Master 4K con los mismos parámetros"
                  className="hidden @[640px]:flex h-7 px-2.5 rounded-md bg-white hover:bg-[#F8F9FB] border border-[#E2E6EC] hover:border-[#CBD2DC] text-[11px] font-medium text-[#111827] items-center gap-1 transition-colors cursor-pointer disabled:opacity-40 whitespace-nowrap"
                >
                  <ArrowUpRight className="w-3 h-3 text-[#1D4ED8]" aria-hidden="true" />
                  <span>4K Master</span>
                </button>
              </>
            )}

            {onPromoteIteration && activeIteration.resolution === '2K' && (
              <button
                type="button"
                disabled={isRendering}
                onClick={() => onPromoteIteration(activeIteration, '4K')}
                title="Escalar este render 2K a Master 4K manteniendo exactamente sus ajustes"
                className="h-7 px-2.5 rounded-md bg-white hover:bg-[#F8F9FB] border border-[#E2E6EC] hover:border-[#CBD2DC] text-[11px] font-medium text-[#111827] flex items-center gap-1 transition-colors cursor-pointer disabled:opacity-40 whitespace-nowrap"
              >
                <ArrowUpRight className="w-3 h-3 text-[#1D4ED8]" aria-hidden="true" />
                <span>Escalar a 4K</span>
              </button>
            )}

            {onPromoteIteration && activeIteration.resolution === '4K' && supports8K && (
              <button
                type="button"
                disabled={isRendering}
                onClick={() => onPromoteIteration(activeIteration, '8K')}
                title="Escalar este Master 4K a Ultra Master 8K con Nano Banana 3"
                className="h-7 px-2.5 rounded-md bg-[#EFF6FF] hover:bg-[#DBEAFE] border border-[#BFDBFE] text-[11px] font-medium text-[#1D4ED8] flex items-center gap-1 transition-colors cursor-pointer disabled:opacity-40 whitespace-nowrap"
              >
                <ArrowUpRight className="w-3 h-3" aria-hidden="true" />
                <span>Promover 8K</span>
              </button>
            )}

            <button
              type="button"
              data-testid="vfb-animate-with-idea-btn"
              onClick={() =>
                onAnimateWithIdea(
                  activeIteration,
                  resolvedIdea.videoIdeaPrompt,
                  resolvedIdea.recommendedPresetId
                )
              }
              className="h-7 px-3 rounded-md bg-[#111827] hover:bg-[#1F2937] text-white font-medium text-[11.5px] flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
            >
              <Film className="w-3 h-3" aria-hidden="true" />
              <span>Animar en Vídeo</span>
            </button>
          </div>
        </section>
      )}
    </main>
  );
};
