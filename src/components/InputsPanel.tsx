import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Compass,
  Image as ImageIcon,
  Layers,
  MapPin,
  Palette,
  RotateCcw,
  SlidersHorizontal,
  Sun,
  Trash2,
  Upload,
} from 'lucide-react';
import type {
  AspectRatioOption,
  OptimizedImageResult,
  ReferenceItem,
  ReferenceRole,
  ReferenceZoneGroup,
  ResolutionMode,
  SiteGeoContext,
  SiteMapItem,
  StoredAsset,
} from '../types/studio';
import { formatBytes } from '../utils/costCalculator';
import { StudioAccordion, StudioSwitch } from './ui/StudioPrimitives';

interface InputsPanelProps {
  wideLayout?: boolean;
  baseAsset: StoredAsset | null;
  activeBaseAsset: StoredAsset | null;
  baseUrl: string | null;
  activeBaseUrl: string | null;
  isChainedBase: boolean;
  detectedAspectRatio: AspectRatioOption;
  baseSendOriginal: boolean;
  baseOptInfo: OptimizedImageResult | null;
  resolution: ResolutionMode;
  onUploadBase: (file: File) => void;
  onToggleBaseSendOriginal: (val: boolean) => void;
  onClearChainedBase: () => void;
  references: ReferenceItem[];
  assetsMap: Record<string, StoredAsset>;
  urlsMap: Record<string, string>;
  refOptInfos: Record<string, OptimizedImageResult>;
  onUploadReference: (files: FileList, defaultZone?: ReferenceZoneGroup) => void;
  onUpdateReference: (refId: string, patch: Partial<ReferenceItem>) => void;
  onRemoveReference: (refId: string) => void;
  selectedPaletteHexes: string[];
  injectPaletteColors: boolean;
  onTogglePaletteHex: (hex: string) => void;
  onToggleInjectPalette: (val: boolean) => void;
  siteMap: SiteMapItem | null;
  siteMapAsset: StoredAsset | null;
  siteMapUrl: string | null;
  siteMapOptInfo: OptimizedImageResult | null;
  siteGeoContext?: SiteGeoContext | null;
  onUploadSiteMap: (file: File) => void;
  onUpdateSiteMap: (patch: Partial<SiteMapItem>) => void;
  onRemoveSiteMap: () => void;
  onClearSiteGeoContext: () => void;
  onOpenMapsStage?: () => void;
}

const ROLE_OPTIONS: Array<{ value: ReferenceRole; label: string; short: string }> = [
  { value: 'material_pbr', label: 'Materialidad / Textura PBR', short: 'PBR' },
  { value: 'lighting_atmosphere', label: 'Iluminación / Atmósfera', short: 'Luz' },
  { value: 'photo_quality', label: 'Calidad / Estética', short: 'Foto' },
];

const ZONE_GROUP_OPTIONS: ReferenceZoneGroup[] = [
  'General',
  'Fachada',
  'Puertas',
  'Interiores',
  'Jardín',
];

export const InputsPanel: React.FC<InputsPanelProps> = ({
  wideLayout = false,
  activeBaseAsset,
  activeBaseUrl,
  isChainedBase,
  detectedAspectRatio,
  baseSendOriginal,
  baseOptInfo,
  resolution,
  onUploadBase,
  onToggleBaseSendOriginal,
  onClearChainedBase,
  references,
  assetsMap,
  urlsMap,
  refOptInfos,
  onUploadReference,
  onUpdateReference,
  onRemoveReference,
  selectedPaletteHexes,
  injectPaletteColors,
  onTogglePaletteHex,
  onToggleInjectPalette,
  siteMap,
  siteMapAsset,
  siteMapUrl,
  siteMapOptInfo,
  siteGeoContext,
  onUploadSiteMap,
  onUpdateSiteMap,
  onRemoveSiteMap,
  onClearSiteGeoContext,
  onOpenMapsStage,
}) => {
  const baseInputRef = useRef<HTMLInputElement>(null);
  const refInputRef = useRef<HTMLInputElement>(null);
  const mapInputRef = useRef<HTMLInputElement>(null);

  const [selectedRefId, setSelectedRefId] = useState<string | null>(null);
  const [activeZoneTab, setActiveZoneTab] = useState<'ALL' | ReferenceZoneGroup>('ALL');
  const [baseAdvancedOpen, setBaseAdvancedOpen] = useState(false);

  const existingZones = useMemo(() => {
    const set = new Set<ReferenceZoneGroup>();
    references.forEach((r) => {
      if (r.zoneGroup) set.add(r.zoneGroup);
    });
    return ZONE_GROUP_OPTIONS.filter((z) => set.has(z));
  }, [references]);

  const filteredReferences = useMemo(() => {
    if (activeZoneTab === 'ALL') return references;
    return references.filter((r) => (r.zoneGroup ?? 'General') === activeZoneTab);
  }, [references, activeZoneTab]);

  useEffect(() => {
    if (selectedRefId && !references.some((r) => r.id === selectedRefId)) {
      setSelectedRefId(null);
    }
  }, [references, selectedRefId]);

  const selectedRef = useMemo(
    () => references.find((r) => r.id === selectedRefId) ?? null,
    [references, selectedRefId]
  );

  const handleDropSingle = (e: React.DragEvent, cb: (file: File) => void) => {
    e.preventDefault();
    const file = e.dataTransfer.files?.[0];
    if (file && file.type.startsWith('image/')) cb(file);
  };

  const handleDropMulti = (e: React.DragEvent) => {
    e.preventDefault();
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      const defaultZone = activeZoneTab !== 'ALL' ? activeZoneTab : undefined;
      onUploadReference(e.dataTransfer.files, defaultZone);
    }
  };

  const allExtractedColors = Array.from(
    new Set(references.flatMap((r) => r.paletteHexes))
  ).slice(0, 12);

  const siteMapIndex = 1 + references.length + 1;

  return (
    <aside
      aria-label="Entradas y contexto de escena"
      className={`${
        wideLayout ? 'w-full lg:w-[390px] xl:w-[420px]' : 'w-[272px] xl:w-[304px]'
      } shrink-0 bg-white border-r border-[#E2E6EC] flex flex-col overflow-hidden`}
    >
      {/* Panel Header */}
      <div className="h-11 px-4 border-b border-[#E2E6EC] flex items-center justify-between shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <h2 className="text-[12.5px] font-semibold text-[#111827] truncate">
            Escena y Entradas
          </h2>
          {wideLayout && (
            <span className="text-[11px] font-mono text-[#667085] hidden sm:inline">
              · Paso 1
            </span>
          )}
        </div>
        <span className="text-[11px] font-mono tabular-nums text-[#667085] shrink-0">
          {references.length} refs · {detectedAspectRatio}
        </span>
      </div>

      {/* Scrollable Sections */}
      <div className="flex-1 overflow-y-auto px-4 py-1.5">
        {/* 1. RENDER BASE 3D */}
        <StudioAccordion
          title="Render Base 3D"
          icon={<ImageIcon className="w-3.5 h-3.5" aria-hidden="true" />}
          summary={activeBaseAsset ? `${detectedAspectRatio}` : 'Sin base'}
          defaultOpen={true}
          rightSlot={
            <button
              type="button"
              onClick={() => baseInputRef.current?.click()}
              className="h-6.5 px-2 rounded-md text-[11px] font-medium text-[#475467] hover:text-[#111827] hover:bg-[#F1F3F6] flex items-center gap-1 transition-colors cursor-pointer"
            >
              <Upload className="w-3 h-3" aria-hidden="true" />
              <span>{activeBaseAsset ? 'Cambiar' : 'Subir'}</span>
            </button>
          }
        >
          <input
            ref={baseInputRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) onUploadBase(file);
              e.target.value = '';
            }}
          />

          <div
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => handleDropSingle(e, onUploadBase)}
          >
            {activeBaseUrl && activeBaseAsset ? (
              <div className="space-y-2.5">
                <div className="relative aspect-[16/10] w-full rounded-lg overflow-hidden bg-[#ECEEF2] border border-[#E2E6EC]">
                  <img
                    src={activeBaseUrl}
                    alt="Render Base 3D"
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover"
                  />
                  <div className="absolute top-2 left-2 px-1.5 py-0.5 rounded bg-[#111827]/80 font-mono text-[9.5px] font-medium text-white">
                    [Image 1]
                  </div>
                  {isChainedBase && (
                    <button
                      type="button"
                      onClick={onClearChainedBase}
                      title="Volver a la base 3D original"
                      className="absolute top-2 right-2 h-6 px-2 rounded bg-[#111827]/85 hover:bg-[#111827] text-white text-[10px] font-medium flex items-center gap-1 cursor-pointer"
                    >
                      <RotateCcw className="w-3 h-3" aria-hidden="true" />
                      <span>Original</span>
                    </button>
                  )}
                </div>

                {/* Clean Single-Line Unboxed Metadata */}
                <div className="flex items-center justify-between gap-2 text-[11px]">
                  <span className="font-mono tabular-nums text-[#475467] truncate">
                    {activeBaseAsset.width}×{activeBaseAsset.height} · {detectedAspectRatio}
                    {baseOptInfo && !baseSendOriginal && baseOptInfo.savingsPercent > 0 ? (
                      <span className="text-[#047857] font-medium">
                        {' '}
                        · -{baseOptInfo.savingsPercent}%
                      </span>
                    ) : null}
                  </span>
                  <button
                    type="button"
                    onClick={() => setBaseAdvancedOpen((v) => !v)}
                    aria-expanded={baseAdvancedOpen}
                    title="Opciones de envío y compresión de la base"
                    className={`h-6 px-1.5 rounded text-[10.5px] font-medium flex items-center gap-1 transition-colors cursor-pointer shrink-0 ${
                      baseAdvancedOpen
                        ? 'bg-[#EFF6FF] text-[#1D4ED8]'
                        : 'text-[#667085] hover:text-[#111827] hover:bg-[#F1F3F6]'
                    }`}
                  >
                    <SlidersHorizontal className="w-3 h-3" aria-hidden="true" />
                    <span>Envío</span>
                  </button>
                </div>

                {baseAdvancedOpen && (
                  <div className="p-2.5 rounded-md bg-[#F8F9FB] border border-[#E2E6EC] space-y-2">
                    {baseOptInfo && (
                      <div className="font-mono tabular-nums text-[10.5px] text-[#475467] flex items-center justify-between">
                        <span>
                          {formatBytes(baseOptInfo.originalBytes)} →{' '}
                          <strong className="text-[#111827] font-medium">
                            {formatBytes(baseOptInfo.optimizedBytes)}
                          </strong>
                        </span>
                        <span className="text-[#667085]">~{baseOptInfo.estimatedInputTokens} tok</span>
                      </div>
                    )}
                    <StudioSwitch
                      size="sm"
                      checked={baseSendOriginal}
                      onChange={onToggleBaseSendOriginal}
                      label="Enviar original sin comprimir"
                    />
                  </div>
                )}
              </div>
            ) : (
              <button
                type="button"
                onClick={() => baseInputRef.current?.click()}
                className="w-full py-7 px-4 rounded-lg border border-dashed border-[#CBD2DC] hover:border-[#1D4ED8] bg-[#F8F9FB] hover:bg-[#EFF6FF]/40 text-center transition-colors cursor-pointer group"
              >
                <Upload
                  className="w-5 h-5 text-[#667085] group-hover:text-[#1D4ED8] mx-auto mb-2 transition-colors"
                  aria-hidden="true"
                />
                <span className="block text-[12px] font-medium text-[#111827]">
                  Arrastra o selecciona tu Render Base 3D
                </span>
                <span className="block text-[11px] font-mono text-[#667085] mt-1">
                  Archicad · Blender · Twinmotion · PNG/JPG
                </span>
              </button>
            )}
          </div>
        </StudioAccordion>

        {/* 2. REFERENCIAS MULTIMODALES */}
        <StudioAccordion
          title="Referencias"
          icon={<Layers className="w-3.5 h-3.5" aria-hidden="true" />}
          summary={`${references.length}/14`}
          defaultOpen={true}
          rightSlot={
            <button
              type="button"
              onClick={() => refInputRef.current?.click()}
              className="h-6.5 px-2 rounded-md text-[11px] font-medium text-[#1D4ED8] hover:bg-[#EFF6FF] flex items-center gap-1 transition-colors cursor-pointer"
            >
              <Upload className="w-3 h-3" aria-hidden="true" />
              <span>Añadir</span>
            </button>
          }
        >
          <input
            ref={refInputRef}
            type="file"
            accept="image/*"
            multiple
            className="hidden"
            onChange={(e) => {
              if (e.target.files && e.target.files.length > 0) {
                const defaultZone = activeZoneTab !== 'ALL' ? activeZoneTab : undefined;
                onUploadReference(e.target.files, defaultZone);
              }
              e.target.value = '';
            }}
          />

          {/* Zone Filter Tabs */}
          {existingZones.length > 0 && (
            <div className="flex items-center gap-1 overflow-x-auto no-scrollbar pb-0.5">
              <button
                type="button"
                onClick={() => setActiveZoneTab('ALL')}
                className={`h-6 px-2 rounded-md text-[11px] font-medium whitespace-nowrap transition-colors cursor-pointer ${
                  activeZoneTab === 'ALL'
                    ? 'bg-[#111827] text-white'
                    : 'text-[#475467] hover:bg-[#F1F3F6]'
                }`}
              >
                Todas ({references.length})
              </button>
              {existingZones.map((zone) => {
                const count = references.filter((r) => r.zoneGroup?.trim() === zone).length;
                return (
                  <button
                    key={zone}
                    type="button"
                    onClick={() => setActiveZoneTab(zone)}
                    className={`h-6 px-2 rounded-md text-[11px] font-medium whitespace-nowrap transition-colors cursor-pointer ${
                      activeZoneTab === zone
                        ? 'bg-[#EFF6FF] text-[#1D4ED8] border border-[#BFDBFE]'
                        : 'text-[#475467] hover:bg-[#F1F3F6]'
                    }`}
                  >
                    {zone} ({count})
                  </button>
                );
              })}
            </div>
          )}

          {/* Reference Grid */}
          <div onDragOver={(e) => e.preventDefault()} onDrop={handleDropMulti}>
            {filteredReferences.length === 0 ? (
              <button
                type="button"
                onClick={() => refInputRef.current?.click()}
                className="w-full py-5 px-3 rounded-lg border border-dashed border-[#CBD2DC] hover:border-[#1D4ED8] bg-[#F8F9FB] hover:bg-[#EFF6FF]/40 text-center transition-colors cursor-pointer"
              >
                <span className="block text-[12px] font-medium text-[#111827]">
                  Arrastra muestras de materiales, luz o vegetación
                </span>
                <span className="block text-[10.5px] font-mono text-[#667085] mt-0.5">
                  Auto-optimizado 768px WebP · Hasta 14 imágenes
                </span>
              </button>
            ) : (
              <div className={`grid ${wideLayout ? 'grid-cols-3' : 'grid-cols-2'} gap-2`}>
                {filteredReferences.map((ref) => {
                  const globalIdx = references.findIndex((r) => r.id === ref.id);
                  const imageNum = globalIdx + 2;
                  const url = urlsMap[ref.assetId];
                  const isSelected = selectedRefId === ref.id;
                  const roleShort =
                    ROLE_OPTIONS.find((o) => o.value === ref.role)?.short ?? 'Ref';

                  return (
                    <div
                      key={ref.id}
                      onClick={() => setSelectedRefId(isSelected ? null : ref.id)}
                      role="button"
                      tabIndex={0}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          setSelectedRefId(isSelected ? null : ref.id);
                        }
                      }}
                      className={`group relative rounded-lg overflow-hidden cursor-pointer transition-all border ${
                        isSelected
                          ? 'border-[#1D4ED8] ring-2 ring-[#1D4ED8]/20'
                          : 'border-[#E2E6EC] hover:border-[#CBD2DC]'
                      }`}
                    >
                      <div className="aspect-[4/3] bg-[#ECEEF2] relative">
                        {url && (
                          <img
                            src={url}
                            alt={ref.assignmentNote || `Referencia ${imageNum}`}
                            referrerPolicy="no-referrer"
                            className="w-full h-full object-cover"
                          />
                        )}
                        <div className="absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded bg-[#111827]/78 font-mono text-[9px] text-white">
                          Img {imageNum}
                        </div>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onRemoveReference(ref.id);
                          }}
                          aria-label={`Eliminar referencia Image ${imageNum}`}
                          className="absolute top-1.5 right-1.5 w-5 h-5 rounded bg-[#111827]/75 text-white hover:bg-[#B91C1C] flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity cursor-pointer"
                        >
                          <Trash2 className="w-3 h-3" aria-hidden="true" />
                        </button>
                      </div>
                      <div className="px-2 py-1.5 bg-white border-t border-[#EEF0F4] flex items-center justify-between gap-1 text-[10.5px]">
                        <span className="font-medium text-[#111827] truncate">
                          {ref.assignmentNote.trim() || ref.zoneGroup || roleShort}
                        </span>
                        <span
                          className={`font-mono text-[9.5px] shrink-0 ${
                            ref.enabled === false ? 'text-[#98A2B3] line-through' : 'text-[#667085]'
                          }`}
                        >
                          {roleShort}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Inline Inspector for Selected Reference */}
          {selectedRef && (
            <div className="p-3 rounded-lg bg-[#F8F9FB] border border-[#BFDBFE] space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold text-[#1D4ED8] truncate">
                  [Image {references.findIndex((r) => r.id === selectedRef.id) + 2}] ·{' '}
                  {assetsMap[selectedRef.assetId]?.name ?? 'Referencia'}
                </span>
                <button
                  type="button"
                  onClick={() => setSelectedRefId(null)}
                  className="text-[11px] text-[#667085] hover:text-[#111827] cursor-pointer"
                >
                  Cerrar
                </button>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[10.5px] font-medium text-[#475467] mb-1">
                    Rol
                  </label>
                  <select
                    aria-label="Rol de la referencia seleccionada"
                    value={selectedRef.role}
                    onChange={(e) =>
                      onUpdateReference(selectedRef.id, {
                        role: e.target.value as ReferenceRole,
                      })
                    }
                    className="studio-select w-full h-7.5 rounded-md bg-white border border-[#D0D5DD] focus:border-[#1D4ED8] px-2 text-[11px] text-[#111827] cursor-pointer focus:outline-none"
                  >
                    {ROLE_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[10.5px] font-medium text-[#475467] mb-1">
                    Zona
                  </label>
                  <select
                    value={selectedRef.zoneGroup ?? 'General'}
                    onChange={(e) =>
                      onUpdateReference(selectedRef.id, {
                        zoneGroup: e.target.value as ReferenceZoneGroup,
                      })
                    }
                    aria-label="Zona arquitectónica de la referencia"
                    className="studio-select w-full h-7.5 rounded-md bg-white border border-[#D0D5DD] focus:border-[#1D4ED8] px-2 text-[11px] text-[#111827] cursor-pointer focus:outline-none"
                  >
                    {ZONE_GROUP_OPTIONS.map((z) => (
                      <option key={z} value={z}>
                        {z}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-[10.5px] font-medium text-[#475467] mb-1">
                  Asignación en el render
                </label>
                <input
                  type="text"
                  value={selectedRef.assignmentNote}
                  onChange={(e) =>
                    onUpdateReference(selectedRef.id, { assignmentNote: e.target.value })
                  }
                  placeholder="Ej: piedra caliza en muro principal..."
                  className="w-full h-7.5 rounded-md bg-white border border-[#D0D5DD] focus:border-[#1D4ED8] px-2.5 text-[11.5px] text-[#111827] placeholder:text-[#98A2B3] focus:outline-none"
                />
              </div>

              <StudioSwitch
                size="sm"
                checked={selectedRef.enabled !== false}
                onChange={(val) => onUpdateReference(selectedRef.id, { enabled: val })}
                label="Incluir referencia en el render"
              />

              {refOptInfos[selectedRef.id] && (
                <div className="font-mono tabular-nums text-[10px] text-[#667085] flex items-center justify-between pt-1.5 border-t border-[#E2E6EC]">
                  <span>
                    {formatBytes(refOptInfos[selectedRef.id].originalBytes)} →{' '}
                    {formatBytes(refOptInfos[selectedRef.id].optimizedBytes)}
                  </span>
                  <span className="text-[#047857]">
                    ~{refOptInfos[selectedRef.id].estimatedInputTokens} tok
                  </span>
                </div>
              )}

              <StudioSwitch
                size="sm"
                checked={selectedRef.sendOriginalUncompressed}
                onChange={(val) =>
                  onUpdateReference(selectedRef.id, { sendOriginalUncompressed: val })
                }
                label="Enviar sin comprimir"
              />
            </div>
          )}
        </StudioAccordion>

        {/* 3. PALETA CROMÁTICA HEX (Collapsed by default when empty) */}
        {allExtractedColors.length > 0 && (
          <StudioAccordion
            title="Paleta Cromática HEX"
            icon={<Palette className="w-3.5 h-3.5" aria-hidden="true" />}
            summary={
              selectedPaletteHexes.length > 0
                ? `${selectedPaletteHexes.length} activos`
                : `${allExtractedColors.length} colores`
            }
            defaultOpen={false}
          >
            <StudioSwitch
              size="sm"
              checked={injectPaletteColors}
              onChange={onToggleInjectPalette}
              label="Inyectar paleta HEX en el prompt"
            />
            <div className="flex flex-wrap gap-1.5">
              {allExtractedColors.map((hex) => {
                const active = selectedPaletteHexes.includes(hex);
                return (
                  <button
                    key={hex}
                    type="button"
                    onClick={() => onTogglePaletteHex(hex)}
                    title={`${hex} · clic para ${active ? 'quitar' : 'inyectar'}`}
                    className={`h-7 px-2 rounded-md border flex items-center gap-1.5 font-mono text-[10.5px] transition-all cursor-pointer ${
                      active
                        ? 'bg-[#EFF6FF] border-[#1D4ED8] text-[#111827] font-medium'
                        : 'bg-white border-[#E2E6EC] hover:border-[#CBD2DC] text-[#475467]'
                    }`}
                  >
                    <span
                      className="w-3 h-3 rounded-[3px] border border-black/15 shrink-0"
                      style={{ backgroundColor: hex }}
                    />
                    <span>{hex}</span>
                    {active && <Check className="w-3 h-3 text-[#1D4ED8]" aria-hidden="true" />}
                  </button>
                );
              })}
            </div>
          </StudioAccordion>
        )}

        {/* 4. EMPLAZAMIENTO Y CONTEXTO MAPS */}
        <StudioAccordion
          title="Emplazamiento y Entorno"
          icon={<MapPin className="w-3.5 h-3.5" aria-hidden="true" />}
          summary={
            siteGeoContext ? siteGeoContext.label.split(',')[0] : siteMap ? 'Captura' : 'Opcional'
          }
          defaultOpen={wideLayout || Boolean(siteGeoContext || siteMap)}
          rightSlot={
            onOpenMapsStage ? (
              <button
                type="button"
                onClick={onOpenMapsStage}
                className="h-6 px-2 rounded-md text-[11px] font-medium text-[#1D4ED8] hover:bg-[#EFF6FF] transition-colors cursor-pointer"
              >
                Abrir Mapa
              </button>
            ) : undefined
          }
        >
          {/* Active Geo Context Summary */}
          {siteGeoContext && (
            <div
              data-testid="geo-enrichment-badge"
              className="p-2.5 rounded-lg bg-[#ECFDF5] border border-[#A7F3D0] space-y-1.5"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-[11.5px] font-semibold text-[#065F46] truncate">
                    {siteGeoContext.label}
                  </div>
                  <div className="text-[10.5px] font-mono tabular-nums text-[#047857] mt-0.5">
                    {siteGeoContext.lat.toFixed(4)}, {siteGeoContext.lng.toFixed(4)}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={onClearSiteGeoContext}
                  aria-label="Quitar contexto geográfico"
                  className="p-1 rounded text-[#047857] hover:text-[#B91C1C] hover:bg-white/60 transition-colors cursor-pointer shrink-0"
                >
                  <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              </div>
              {siteGeoContext.structured && (
                <div className="flex flex-wrap gap-x-2.5 gap-y-1 text-[10.5px] text-[#065F46] pt-1 border-t border-[#A7F3D0]/70">
                  <span className="inline-flex items-center gap-1">
                    <Compass className="w-3 h-3 shrink-0" aria-hidden="true" />
                    {siteGeoContext.structured.environmentType}
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <Sun className="w-3 h-3 shrink-0" aria-hidden="true" />
                    {siteGeoContext.structured.solarOrientation}
                  </span>
                </div>
              )}
            </div>
          )}

          {/* Site Map Capture Upload */}
          <input
            ref={mapInputRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) onUploadSiteMap(file);
              e.target.value = '';
            }}
          />

          <div
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => handleDropSingle(e, onUploadSiteMap)}
          >
            {siteMap && siteMapAsset && siteMapUrl ? (
              <div className="space-y-2">
                <div className="relative aspect-[4/3] rounded-lg overflow-hidden bg-[#ECEEF2] border border-[#E2E6EC]">
                  <img
                    src={siteMapUrl}
                    alt="Captura de emplazamiento geográfico"
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover"
                  />
                  <div className="absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded bg-[#111827]/78 font-mono text-[9.5px] text-white">
                    [Image {siteMapIndex}]
                  </div>
                  <button
                    type="button"
                    onClick={onRemoveSiteMap}
                    aria-label="Eliminar captura de emplazamiento"
                    className="absolute top-1.5 right-1.5 p-1 rounded bg-[#111827]/75 text-white hover:bg-[#B91C1C] transition-colors cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                </div>

                <input
                  type="text"
                  value={siteMap.notes}
                  onChange={(e) => onUpdateSiteMap({ notes: e.target.value })}
                  aria-label="Notas de entorno geográfico"
                  placeholder="Vegetación, medianeras, suelo local..."
                  className="w-full h-7.5 bg-white border border-[#D0D5DD] focus:border-[#1D4ED8] rounded-md px-2.5 text-[11.5px] text-[#111827] placeholder:text-[#98A2B3] focus:outline-none"
                />

                {siteMapOptInfo && (
                  <div className="font-mono tabular-nums text-[10px] text-[#667085] flex items-center justify-between">
                    <span>
                      {formatBytes(siteMapOptInfo.originalBytes)} →{' '}
                      <strong className="text-[#111827] font-medium">
                        {formatBytes(siteMapOptInfo.optimizedBytes)}
                      </strong>
                    </span>
                    {!siteMap.sendOriginalUncompressed && siteMapOptInfo.savingsPercent > 0 && (
                      <span className="text-[#047857]">-{siteMapOptInfo.savingsPercent}%</span>
                    )}
                  </div>
                )}

                <StudioSwitch
                  size="sm"
                  checked={siteMap.sendOriginalUncompressed}
                  onChange={(val) => onUpdateSiteMap({ sendOriginalUncompressed: val })}
                  label="Enviar original sin comprimir"
                />
              </div>
            ) : (
              <button
                type="button"
                onClick={() => mapInputRef.current?.click()}
                className="w-full py-4 px-3 rounded-lg border border-dashed border-[#CBD2DC] hover:border-[#1D4ED8] bg-[#F8F9FB] hover:bg-[#EFF6FF]/40 text-center transition-colors cursor-pointer"
              >
                <span className="block text-[12px] font-medium text-[#111827]">
                  Cargar captura Google Maps / Parcela
                </span>
                <span className="block text-[10.5px] font-mono text-[#667085] mt-0.5">
                  Auto-optimizado · {resolution === '1K' ? '768px WebP (1 tile)' : '1024px WebP'}
                </span>
              </button>
            )}
          </div>
        </StudioAccordion>
      </div>
    </aside>
  );
};
