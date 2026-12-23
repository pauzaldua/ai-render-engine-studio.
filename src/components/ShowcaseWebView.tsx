import React, { useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Maximize2,
  Play,
  X,
} from 'lucide-react';
import type { ProjectShowcaseConfig, PropertyUnitStatus } from '../types/studio';
import {
  computeMortgageBreakdown,
  formatEurCurrency,
  sanitizeHexColor,
  sanitizeMediaUrl,
  SHOWCASE_THEME_PRESETS,
  type ShowcaseMediaBundle,
} from '../utils/showcaseBuilder';

interface ShowcaseWebViewProps {
  config: ProjectShowcaseConfig;
  media: ShowcaseMediaBundle;
  presentationMode?: boolean;
  onExitPresentation?: () => void;
  onExportHtml?: () => void;
  onSubmitLead?: (lead: {
    clientName: string;
    clientEmail: string;
    clientPhone: string;
    propertyInterest: string;
    message: string;
  }) => Promise<void>;
  viewportClassName?: string;
}

export const ShowcaseWebView: React.FC<ShowcaseWebViewProps> = ({
  config,
  media,
  presentationMode = false,
  onExitPresentation,
  onExportHtml,
  onSubmitLead,
  viewportClassName = '',
}) => {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const theme = SHOWCASE_THEME_PRESETS[config.theme] ?? SHOWCASE_THEME_PRESETS.obsidian;
  const accent = sanitizeHexColor(config.accentColor, theme.defaultAccent);

  const displayFontFamily =
    config.typography === 'editorial'
      ? "'Playfair Display', Georgia, serif"
      : "'Plus Jakarta Sans', system-ui, sans-serif";

  // Interactive states inside the live client web presentation
  const [beforeAfterPos, setBeforeAfterPos] = useState<number>(52);
  const [variantPos, setVariantPos] = useState<number>(50);
  const [statusFilter, setStatusFilter] = useState<'Todas' | PropertyUnitStatus>('Todas');
  const [selectedUnitId, setSelectedUnitId] = useState<string>(config.properties[0]?.id ?? '');
  const [activeFloorPlanIdx, setActiveFloorPlanIdx] = useState<number>(0);
  const [activeHotspotId, setActiveHotspotId] = useState<string | null>(null);
  const [lightboxIdx, setLightboxIdx] = useState<number | null>(null);

  // Financing simulator state
  const [downPaymentPct, setDownPaymentPct] = useState<number>(30);
  const [years, setYears] = useState<number>(25);
  const [annualRate, setAnnualRate] = useState<number>(3.2);
  const [taxesPct, setTaxesPct] = useState<number>(10);

  // Client viewing request form state
  const [leadName, setLeadName] = useState('');
  const [leadEmail, setLeadEmail] = useState('');
  const [leadPhone, setLeadPhone] = useState('');
  const [leadNotes, setLeadNotes] = useState('');
  const [leadSubmitting, setLeadSubmitting] = useState(false);
  const [leadError, setLeadError] = useState<string | null>(null);
  const [leadSubmitted, setLeadSubmitted] = useState(false);

  const filteredProperties = useMemo(() => {
    if (statusFilter === 'Todas') return config.properties;
    return config.properties.filter((p) => p.status === statusFilter);
  }, [config.properties, statusFilter]);

  const activeUnit = useMemo(() => {
    return (
      filteredProperties.find((p) => p.id === selectedUnitId) ??
      filteredProperties[0] ??
      config.properties[0] ??
      null
    );
  }, [filteredProperties, config.properties, selectedUnitId]);

  const visibleFloorPlans = useMemo(() => {
    if (!activeUnit) return config.floorPlans;
    const matched = config.floorPlans.filter(
      (fp) => !fp.propertyUnitId || fp.propertyUnitId === 'all' || fp.propertyUnitId === activeUnit.id
    );
    return matched.length > 0 ? matched : config.floorPlans;
  }, [config.floorPlans, activeUnit]);

  const activeFloorPlan = visibleFloorPlans[activeFloorPlanIdx] ?? visibleFloorPlans[0] ?? null;
  const activeHotspot = useMemo(() => {
    if (!activeFloorPlan) return null;
    return (
      activeFloorPlan.hotspots.find((h) => h.id === activeHotspotId) ??
      activeFloorPlan.hotspots[0] ??
      null
    );
  }, [activeFloorPlan, activeHotspotId]);

  const mortgage = useMemo(() => {
    return computeMortgageBreakdown({
      priceEur: activeUnit?.priceEur ?? 1500000,
      builtAreaM2: activeUnit?.builtAreaM2 ?? 300,
      downPaymentPct,
      annualInterestPct: annualRate,
      years,
      taxesPct,
    });
  }, [activeUnit, downPaymentPct, annualRate, years, taxesPct]);

  const minPrice = useMemo(() => {
    const prices = config.properties.map((p) => p.priceEur).filter((v) => v > 0);
    return prices.length > 0 ? Math.min(...prices) : 0;
  }, [config.properties]);

  const maxArea = useMemo(() => {
    const areas = config.properties.map((p) => p.builtAreaM2).filter((v) => v > 0);
    return areas.length > 0 ? Math.max(...areas) : 0;
  }, [config.properties]);

  const heroImageUrl = sanitizeMediaUrl(
    media.heroImageUrl || media.afterRenderImageUrl || media.before3dImageUrl
  );
  const beforeImgUrl = sanitizeMediaUrl(media.before3dImageUrl);
  const afterImgUrl = sanitizeMediaUrl(media.afterRenderImageUrl || media.heroImageUrl);
  const variantLeftUrl = sanitizeMediaUrl(media.variantCompareLeftUrl);
  const variantRightUrl = sanitizeMediaUrl(media.variantCompareRightUrl);
  const siteMapUrl = sanitizeMediaUrl(media.siteMapImageUrl);

  const navChapters = useMemo(() => {
    const list: Array<{ id: string; label: string }> = [{ id: 'sh-concepto', label: 'Concepto' }];
    if (config.sections.properties && config.properties.length > 0) {
      list.push({ id: 'sh-propiedades', label: 'Propiedades' });
    }
    if (config.sections.floorPlans && visibleFloorPlans.length > 0) {
      list.push({ id: 'sh-planos', label: 'Planos' });
    }
    if (config.sections.gallery && media.galleryItems.length > 0) {
      list.push({ id: 'sh-galeria', label: 'Galería' });
    }
    if (config.sections.financing) {
      list.push({ id: 'sh-inversion', label: 'Inversión' });
    }
    return list.slice(0, 5);
  }, [config.sections, config.properties.length, visibleFloorPlans.length, media.galleryItems.length]);

  const [activeChapterIdx, setActiveChapterIdx] = useState(0);

  const scrollToSection = (sectionId: string, idx?: number) => {
    const el =
      rootRef.current?.querySelector<HTMLElement>(`[id="${sectionId}"]`) ??
      document.getElementById(sectionId);
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    if (typeof idx === 'number') setActiveChapterIdx(idx);
  };

  const handleSubmitLead = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!leadName.trim() || !leadEmail.trim() || leadSubmitting) return;
    setLeadError(null);
    if (onSubmitLead) {
      setLeadSubmitting(true);
      try {
        await onSubmitLead({
          clientName: leadName.trim(),
          clientEmail: leadEmail.trim(),
          clientPhone: leadPhone.trim(),
          propertyInterest: activeUnit
            ? `${activeUnit.name} (${formatEurCurrency(activeUnit.priceEur)})`
            : config.brandName,
          message: leadNotes.trim(),
        });
        setLeadSubmitted(true);
      } catch (err) {
        setLeadError(
          err instanceof Error
            ? err.message
            : 'No se pudo enviar la solicitud en este momento. Inténtalo de nuevo.'
        );
      } finally {
        setLeadSubmitting(false);
      }
      return;
    }
    setLeadSubmitted(true);
  };

  return (
    <div
      ref={rootRef}
      data-testid="showcase-web-root"
      style={{
        backgroundColor: theme.bg,
        color: theme.text,
      }}
      className={`w-full min-h-full font-sans antialiased selection:opacity-90 ${viewportClassName}`}
    >
      {/* 3-Zone Editorial Top Bar Contract */}
      <header
        style={{
          backgroundColor: theme.isDark ? 'rgba(11, 13, 17, 0.92)' : 'rgba(255, 255, 255, 0.94)',
          borderColor: theme.border,
        }}
        className="sticky top-0 z-30 border-b backdrop-blur-md"
      >
        <div className="max-w-[1200px] mx-auto px-6 h-16 flex items-center justify-between gap-8">
          {/* Zone 1: Single clean wordmark */}
          <button
            type="button"
            onClick={() => scrollToSection('sh-hero', 0)}
            style={{ fontFamily: displayFontFamily, color: theme.text }}
            className="text-[17px] font-semibold tracking-wider whitespace-nowrap shrink-0 cursor-pointer"
          >
            {config.brandName}
          </button>

          {/* Zone 2: 4–5 single-line editorial nav links */}
          <nav className="hidden md:flex items-center gap-6">
            {navChapters.map((item, idx) => (
              <button
                key={item.id}
                type="button"
                onClick={() => scrollToSection(item.id, idx)}
                style={{ color: theme.muted }}
                className="text-[13px] font-medium hover:opacity-100 opacity-85 transition-opacity whitespace-nowrap shrink-0 cursor-pointer"
              >
                {item.label}
              </button>
            ))}
          </nav>

          {/* Zone 3: Single Primary Action */}
          <div className="shrink-0">
            <button
              type="button"
              onClick={() => scrollToSection('sh-contacto')}
              style={{ backgroundColor: accent, color: theme.buttonText }}
              className="px-4 py-2 rounded-md text-[12px] font-semibold whitespace-nowrap shrink-0 transition-opacity hover:opacity-90 cursor-pointer"
            >
              {config.ctaLabel}
            </button>
          </div>
        </div>
      </header>

      {/* HERO SECTION */}
      <section
        id="sh-hero"
        style={{ borderColor: theme.border }}
        className={`relative ${
          presentationMode ? 'min-h-[520px] lg:min-h-[580px]' : 'min-h-[440px] lg:min-h-[500px]'
        } flex items-end overflow-hidden border-b`}
      >
        {heroImageUrl ? (
          <img
            src={heroImageUrl}
            alt={config.headline}
            referrerPolicy="no-referrer"
            className="absolute inset-0 w-full h-full object-cover"
          />
        ) : (
          <div
            style={{
              background: `linear-gradient(135deg, ${theme.surface} 0%, ${theme.bg} 100%)`,
            }}
            className="absolute inset-0"
          />
        )}
        <div className="absolute inset-0 bg-gradient-to-t from-black/88 via-black/45 to-black/20" />

        <div className="relative z-10 max-w-[1200px] w-full mx-auto px-6 py-10 lg:py-12 text-[#F5F3EE]">
          <div
            style={{ color: '#F3D8A6' }}
            className="text-[12px] font-mono tracking-[0.14em] uppercase mb-2.5 drop-shadow-sm"
          >
            {config.locationDisplay}
          </div>
          <h1
            style={{ fontFamily: displayFontFamily, textWrap: 'balance' }}
            className="text-3xl sm:text-4xl lg:text-[48px] font-semibold leading-[1.08] max-w-3xl mb-3.5"
          >
            {config.headline}
          </h1>
          <p className="text-[15px] sm:text-[16px] text-white/85 max-w-2xl leading-relaxed mb-7">
            {config.subheadline}
          </p>
          <div className="flex items-center gap-4 flex-wrap">
            <button
              type="button"
              onClick={() => scrollToSection('sh-propiedades', 1)}
              style={{ backgroundColor: accent, color: theme.buttonText }}
              className="px-5 py-2.5 rounded-md text-[13px] font-semibold inline-flex items-center gap-2 hover:opacity-90 transition-opacity cursor-pointer"
            >
              <span>Explorar Dossier de Venta</span>
              <ArrowRight className="w-4 h-4" />
            </button>
            {config.sections.videos && media.videos.length > 0 && (
              <button
                type="button"
                onClick={() => scrollToSection('sh-videos')}
                className="px-4 py-2.5 rounded-md text-[13px] font-medium text-white border border-white/30 bg-black/35 hover:bg-black/55 inline-flex items-center gap-2 transition-colors cursor-pointer"
              >
                <Play className="w-3.5 h-3.5" />
                <span>Ver Recorrido Cinematográfico</span>
              </button>
            )}
          </div>
        </div>
      </section>

      {/* FULL-WIDTH 4-COLUMN ARCHITECTURAL KPI STRIP */}
      <div
        style={{ backgroundColor: theme.surface, borderColor: theme.border }}
        className="border-b"
      >
        <div className="max-w-[1200px] mx-auto grid grid-cols-2 lg:grid-cols-4">
          {[
            {
              label: 'Precio desde',
              value: minPrice > 0 ? formatEurCurrency(minPrice) : 'Bajo consulta',
            },
            {
              label: 'Superficie hasta',
              value: maxArea > 0 ? `${maxArea} m²` : 'A medida',
            },
            {
              label: 'Cartera Activa',
              value: `${config.properties.length} ${
                config.properties.length === 1 ? 'Propiedad' : 'Propiedades'
              }`,
            },
            {
              label: 'Entrega y Calificación',
              value: config.deliveryEstimate,
              sub: config.energyRating,
            },
          ].map((kpi, idx) => (
            <div
              key={kpi.label}
              style={{ borderColor: theme.border }}
              className={`px-6 py-5 ${idx < 3 ? 'lg:border-r' : ''} ${
                idx < 2 ? 'border-b lg:border-b-0' : ''
              }`}
            >
              <div
                style={{ color: theme.muted }}
                className="text-[11px] font-mono uppercase tracking-wider mb-1"
              >
                {kpi.label}
              </div>
              <div
                className={`${
                  kpi.value.length > 18 ? 'text-[16px]' : 'text-[19px]'
                } font-semibold tabular-nums leading-snug`}
              >
                {kpi.value}
              </div>
              {kpi.sub && (
                <div style={{ color: theme.muted }} className="text-[11px] mt-0.5 truncate">
                  {kpi.sub}
                </div>
              )}
            </div>
          ))}
        </div>
      </div>

      {/* CHAPTER 01: CONCEPT & INTERACTIVE BEFORE/AFTER REVEAL */}
      <section
        id="sh-concepto"
        style={{ borderColor: theme.border }}
        className="py-16 lg:py-20 border-b"
      >
        <div className="max-w-[1200px] mx-auto px-6 grid grid-cols-1 lg:grid-cols-12 gap-10 items-stretch">
          <div className="lg:col-span-5 flex flex-col justify-between">
            <div>
              <div
                style={{ color: accent }}
                className="text-[12px] font-mono tracking-wider uppercase mb-2"
              >
                01. Visión Arquitectónica
              </div>
              <h2
                style={{ fontFamily: displayFontFamily, textWrap: 'balance' }}
                className="text-2xl sm:text-3xl font-semibold leading-tight mb-4"
              >
                Del volumen proyectado al resultado construido
              </h2>
              <p style={{ color: theme.muted }} className="text-[15px] leading-relaxed mb-6">
                {config.architecturalNarrative}
              </p>
            </div>

            <ul className="space-y-2.5">
              {config.qualitiesList.slice(0, 6).map((q, idx) => (
                <li
                  key={`${q}-${idx}`}
                  style={{ borderColor: theme.border, color: theme.muted }}
                  className="flex items-start gap-3 pb-2.5 border-b text-[13px]"
                >
                  <span style={{ color: accent }} className="font-mono text-[11px] pt-0.5 shrink-0">
                    0{idx + 1}.
                  </span>
                  <span>{q}</span>
                </li>
              ))}
            </ul>
          </div>

          <div className="lg:col-span-7 flex flex-col">
            {config.sections.beforeAfter && beforeImgUrl && afterImgUrl ? (
              <div
                style={{ borderColor: theme.border, backgroundColor: theme.surface }}
                className="relative flex-1 min-h-[340px] rounded-xl overflow-hidden border select-none"
              >
                <img
                  src={afterImgUrl}
                  alt="Render arquitectónico final"
                  referrerPolicy="no-referrer"
                  className="absolute inset-0 w-full h-full object-cover"
                />
                <img
                  src={beforeImgUrl}
                  alt="Modelo 3D base de proyecto"
                  referrerPolicy="no-referrer"
                  style={{ clipPath: `inset(0 ${100 - beforeAfterPos}% 0 0)` }}
                  className="absolute inset-0 w-full h-full object-cover"
                />
                <div
                  style={{ left: `${beforeAfterPos}%`, backgroundColor: accent }}
                  className="absolute inset-y-0 w-0.5 pointer-events-none"
                >
                  <div
                    style={{ backgroundColor: accent, color: theme.buttonText }}
                    className="absolute top-1/2 -translate-x-1/2 -translate-y-1/2 w-8 h-8 rounded-full flex items-center justify-center shadow-lg text-[10px] font-mono font-bold"
                  >
                    ↔
                  </div>
                </div>
                <span className="absolute top-3.5 left-3.5 px-2.5 py-1 rounded bg-black/70 text-white text-[11px] font-mono pointer-events-none">
                  Proyecto 3D Base
                </span>
                <span className="absolute top-3.5 right-3.5 px-2.5 py-1 rounded bg-black/70 text-white text-[11px] font-mono pointer-events-none">
                  Visualización Final
                </span>
                <input
                  type="range"
                  min={5}
                  max={95}
                  value={beforeAfterPos}
                  onChange={(e) => setBeforeAfterPos(Number(e.target.value))}
                  aria-label="Deslizador interactivo Antes y Después"
                  className="absolute inset-0 w-full h-full opacity-0 cursor-ew-resize z-10"
                />
              </div>
            ) : (
              <div
                style={{ borderColor: theme.border, backgroundColor: theme.surface }}
                className="relative flex-1 min-h-[340px] rounded-xl overflow-hidden border"
              >
                {heroImageUrl && (
                  <img
                    src={heroImageUrl}
                    alt={config.brandName}
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover"
                  />
                )}
              </div>
            )}
            <div
              style={{ color: theme.muted }}
              className="mt-2.5 text-[11px] font-mono flex items-center justify-between"
            >
              <span>Desliza horizontalmente para comparar volumen 3D y acabado final</span>
              <span>{config.energyRating}</span>
            </div>
          </div>
        </div>
      </section>

      {/* CHAPTER 02: MULTI-PROPERTY BUY/SELL PORTFOLIO & SPEC SHEET */}
      {config.sections.properties && config.properties.length > 0 && (
        <section
          id="sh-propiedades"
          style={{ borderColor: theme.border }}
          className="py-16 lg:py-20 border-b"
        >
          <div className="max-w-[1200px] mx-auto px-6">
            <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 mb-8">
              <div>
                <div
                  style={{ color: accent }}
                  className="text-[12px] font-mono tracking-wider uppercase mb-2"
                >
                  02. Dossier Comercial de Compraventa
                </div>
                <h2
                  style={{ fontFamily: displayFontFamily, textWrap: 'balance' }}
                  className="text-2xl sm:text-3xl font-semibold"
                >
                  Propiedades disponibles y especificaciones
                </h2>
              </div>

              {/* Functional Status Filter Segmented Control */}
              <div
                style={{ backgroundColor: theme.surface, borderColor: theme.border }}
                className="inline-flex items-center p-1 rounded-lg border self-start"
              >
                {(['Todas', 'Disponible', 'Reservada'] as const).map((st) => {
                  const isAct = statusFilter === st;
                  return (
                    <button
                      key={st}
                      type="button"
                      onClick={() => setStatusFilter(st)}
                      style={
                        isAct
                          ? { backgroundColor: accent, color: theme.buttonText }
                          : { color: theme.muted }
                      }
                      className="px-3 py-1 rounded text-[12px] font-medium transition-colors cursor-pointer whitespace-nowrap"
                    >
                      {st === 'Todas' ? 'Todas' : `${st}s`}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
              {/* Selectable Property List */}
              <div className="lg:col-span-5 space-y-3">
                {filteredProperties.map((unit) => {
                  const selected = activeUnit?.id === unit.id;
                  return (
                    <button
                      key={unit.id}
                      type="button"
                      data-testid={`showcase-unit-card-${unit.id}`}
                      onClick={() => setSelectedUnitId(unit.id)}
                      style={{
                        backgroundColor: selected ? theme.surfaceAlt : theme.surface,
                        borderColor: selected ? accent : theme.border,
                      }}
                      className="w-full text-left p-5 rounded-xl border transition-colors cursor-pointer"
                    >
                      <div
                        style={{ color: theme.muted }}
                        className="flex items-center justify-between text-[11px] font-mono mb-1.5"
                      >
                        <span>{unit.typology}</span>
                        <span
                          style={{
                            color:
                              unit.status === 'Disponible'
                                ? '#10B981'
                                : unit.status === 'Reservada'
                                  ? accent
                                  : theme.muted,
                          }}
                        >
                          {unit.status}
                        </span>
                      </div>
                      <div className="text-[17px] font-semibold mb-1">{unit.name}</div>
                      <div
                        style={{ color: accent }}
                        className="text-[20px] font-bold tabular-nums mb-2"
                      >
                        {formatEurCurrency(unit.priceEur)}
                      </div>
                      <div
                        style={{ color: theme.muted }}
                        className="flex items-center flex-wrap gap-x-2 gap-y-1 text-[12px] tabular-nums"
                      >
                        <span>{unit.builtAreaM2} m² const.</span>
                        <span>·</span>
                        <span>{unit.plotOrTerraceM2} m² parcela/ext.</span>
                        <span>·</span>
                        <span>{unit.bedrooms} dorm.</span>
                        <span>·</span>
                        <span>{unit.bathrooms} baños</span>
                      </div>
                    </button>
                  );
                })}
              </div>

              {/* Active Property Deep Spec Card */}
              {activeUnit && (
                <div
                  style={{ backgroundColor: theme.surface, borderColor: theme.border }}
                  className="lg:col-span-7 p-6 sm:p-8 rounded-xl border"
                >
                  <div
                    style={{ color: theme.muted }}
                    className="flex items-center justify-between text-[12px] font-mono mb-2"
                  >
                    <span>
                      {activeUnit.typology} · {activeUnit.floorLevel}
                    </span>
                    <span>Orientación {activeUnit.orientation}</span>
                  </div>
                  <div className="flex flex-col sm:flex-row sm:items-baseline justify-between gap-2 mb-4">
                    <h3
                      style={{ fontFamily: displayFontFamily }}
                      className="text-2xl font-semibold"
                    >
                      {activeUnit.name}
                    </h3>
                    <div
                      style={{ color: accent }}
                      className="text-2xl font-bold tabular-nums shrink-0"
                    >
                      {formatEurCurrency(activeUnit.priceEur)}
                    </div>
                  </div>
                  <p style={{ color: theme.muted }} className="text-[14px] leading-relaxed mb-6">
                    {activeUnit.summary}
                  </p>

                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 mb-6">
                    {[
                      { label: 'Superficie construida', val: `${activeUnit.builtAreaM2} m²` },
                      { label: 'Parcela / Terraza', val: `${activeUnit.plotOrTerraceM2} m²` },
                      {
                        label: 'Precio por m²',
                        val: `${formatEurCurrency(
                          Math.round(activeUnit.priceEur / Math.max(1, activeUnit.builtAreaM2))
                        )}/m²`,
                      },
                      { label: 'Dormitorios', val: String(activeUnit.bedrooms) },
                      { label: 'Baños completos', val: String(activeUnit.bathrooms) },
                      { label: 'Estado comercial', val: activeUnit.status },
                    ].map((cell) => (
                      <div
                        key={cell.label}
                        style={{ backgroundColor: theme.surfaceAlt, borderColor: theme.border }}
                        className="p-3.5 rounded-lg border"
                      >
                        <div style={{ color: theme.muted }} className="text-[11px] mb-1">
                          {cell.label}
                        </div>
                        <div className="text-[15px] font-semibold tabular-nums">{cell.val}</div>
                      </div>
                    ))}
                  </div>

                  {activeUnit.highlights.length > 0 && (
                    <div className="mb-6">
                      <div
                        style={{ color: theme.muted }}
                        className="text-[11px] font-mono uppercase tracking-wider mb-3"
                      >
                        Atributos diferenciales de esta unidad
                      </div>
                      <ul className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        {activeUnit.highlights.map((hl, idx) => (
                          <li key={`${hl}-${idx}`} className="flex items-start gap-2 text-[13px]">
                            <Check
                              style={{ color: accent }}
                              className="w-4 h-4 shrink-0 mt-0.5"
                            />
                            <span style={{ color: theme.text }}>{hl}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  <div className="flex items-center gap-3 flex-wrap pt-2">
                    <button
                      type="button"
                      onClick={() => scrollToSection('sh-inversion')}
                      style={{ backgroundColor: accent, color: theme.buttonText }}
                      className="px-4 py-2 rounded-md text-[12px] font-semibold cursor-pointer hover:opacity-90"
                    >
                      Simular Financiación de esta Unidad
                    </button>
                    <button
                      type="button"
                      onClick={() => scrollToSection('sh-contacto')}
                      style={{ borderColor: theme.border, color: theme.text }}
                      className="px-4 py-2 rounded-md text-[12px] font-medium border cursor-pointer hover:opacity-80"
                    >
                      Solicitar Reserva / Dossier Legal
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </section>
      )}

      {/* CHAPTER 04B: CLIENT FINISH / LIGHTING VARIANT COMPARATOR */}
      {config.sections.variantCompare !== false && variantLeftUrl && variantRightUrl && (
        <section
          id="sh-variantes"
          data-testid="showcase-variant-comparator"
          style={{ borderColor: theme.border }}
          className="py-16 lg:py-20 border-b"
        >
          <div className="max-w-[1200px] mx-auto px-6">
            <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 mb-6">
              <div>
                <div
                  style={{ color: accent }}
                  className="text-[12px] font-mono tracking-wider uppercase mb-2"
                >
                  Comparador de Acabados & Atmósfera
                </div>
                <h2
                  style={{ fontFamily: displayFontFamily, textWrap: 'balance' }}
                  className="text-2xl sm:text-3xl font-semibold"
                >
                  Evalúa dos propuestas en tiempo real
                </h2>
              </div>
              <div
                style={{ backgroundColor: theme.surface, borderColor: theme.border }}
                className="inline-flex items-center p-1 rounded-lg border self-start"
              >
                {[
                  { label: config.variantCompareLeftLabel || 'Propuesta A', pos: 92 },
                  { label: '50 / 50', pos: 50 },
                  { label: config.variantCompareRightLabel || 'Propuesta B', pos: 8 },
                ].map((opt) => (
                  <button
                    key={opt.label}
                    type="button"
                    onClick={() => setVariantPos(opt.pos)}
                    style={
                      Math.abs(variantPos - opt.pos) <= 6
                        ? { backgroundColor: accent, color: theme.buttonText }
                        : { color: theme.muted }
                    }
                    className="px-3 py-1 rounded text-[11px] font-medium cursor-pointer whitespace-nowrap"
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <div
              style={{ borderColor: theme.border, backgroundColor: theme.surface }}
              className="relative aspect-[16/9] max-h-[560px] w-full rounded-xl overflow-hidden border select-none"
            >
              <img
                src={variantRightUrl}
                alt={config.variantCompareRightLabel || 'Propuesta B'}
                referrerPolicy="no-referrer"
                className="absolute inset-0 w-full h-full object-cover"
              />
              <img
                src={variantLeftUrl}
                alt={config.variantCompareLeftLabel || 'Propuesta A'}
                referrerPolicy="no-referrer"
                style={{ clipPath: `inset(0 ${100 - variantPos}% 0 0)` }}
                className="absolute inset-0 w-full h-full object-cover"
              />
              <div
                style={{ left: `${variantPos}%`, backgroundColor: accent }}
                className="absolute inset-y-0 w-0.5 pointer-events-none"
              >
                <div
                  style={{ backgroundColor: accent, color: theme.buttonText }}
                  className="absolute top-1/2 -translate-x-1/2 -translate-y-1/2 w-9 h-9 rounded-full flex items-center justify-center shadow-lg text-[11px] font-mono font-bold"
                >
                  ↔
                </div>
              </div>
              <span className="absolute top-3.5 left-3.5 px-2.5 py-1 rounded bg-black/75 text-white text-[11px] font-mono pointer-events-none">
                {config.variantCompareLeftLabel || 'Propuesta A'}
              </span>
              <span className="absolute top-3.5 right-3.5 px-2.5 py-1 rounded bg-black/75 text-white text-[11px] font-mono pointer-events-none">
                {config.variantCompareRightLabel || 'Propuesta B'}
              </span>
              <input
                type="range"
                min={4}
                max={96}
                value={variantPos}
                onChange={(e) => setVariantPos(Number(e.target.value))}
                aria-label="Deslizador comparador de acabados e iluminación"
                className="absolute inset-0 w-full h-full opacity-0 cursor-ew-resize z-10"
              />
            </div>
          </div>
        </section>
      )}

      {/* CHAPTER 03: INTERACTIVE FLOOR PLAN HOTSPOT EXPLORER */}
      {config.sections.floorPlans && activeFloorPlan && (
        <section
          id="sh-planos"
          style={{ borderColor: theme.border }}
          className="py-16 lg:py-20 border-b"
        >
          <div className="max-w-[1200px] mx-auto px-6">
            <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 mb-8">
              <div>
                <div
                  style={{ color: accent }}
                  className="text-[12px] font-mono tracking-wider uppercase mb-2"
                >
                  03. Planimetría Interactiva
                </div>
                <h2
                  style={{ fontFamily: displayFontFamily, textWrap: 'balance' }}
                  className="text-2xl sm:text-3xl font-semibold"
                >
                  Recorre cada espacio sobre el plano
                </h2>
              </div>

              {visibleFloorPlans.length > 1 && (
                <div
                  style={{ backgroundColor: theme.surface, borderColor: theme.border }}
                  className="inline-flex items-center p-1 rounded-lg border flex-wrap gap-0.5"
                >
                  {visibleFloorPlans.map((fp, idx) => (
                    <button
                      key={fp.id}
                      type="button"
                      onClick={() => {
                        setActiveFloorPlanIdx(idx);
                        setActiveHotspotId(fp.hotspots[0]?.id ?? null);
                      }}
                      style={
                        activeFloorPlan?.id === fp.id
                          ? { backgroundColor: accent, color: theme.buttonText }
                          : { color: theme.muted }
                      }
                      className="px-3 py-1 rounded text-[12px] font-medium cursor-pointer"
                    >
                      {fp.title}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
              <div
                style={{ borderColor: theme.border }}
                className="lg:col-span-8 relative rounded-xl overflow-hidden border bg-[#F7F5F0]"
              >
                <img
                  src={sanitizeMediaUrl(activeFloorPlan.imageUrl)}
                  alt={activeFloorPlan.title}
                  referrerPolicy="no-referrer"
                  className="w-full max-h-[480px] object-contain block"
                />
                {activeFloorPlan.hotspots.map((hs, idx) => {
                  const isActive = activeHotspot?.id === hs.id;
                  return (
                    <button
                      key={hs.id}
                      type="button"
                      data-testid={`showcase-hotspot-${idx}`}
                      onClick={() => setActiveHotspotId(hs.id)}
                      style={{
                        left: `${hs.xPercent}%`,
                        top: `${hs.yPercent}%`,
                        backgroundColor: isActive ? accent : '#14171D',
                        color: isActive ? theme.buttonText : '#FFFFFF',
                      }}
                      className="absolute -translate-x-1/2 -translate-y-1/2 w-8 h-8 rounded-full border-2 border-white text-[11px] font-mono font-bold shadow-lg transition-transform hover:scale-110 cursor-pointer"
                      title={`${hs.label} (${hs.areaM2})`}
                    >
                      0{idx + 1}
                    </button>
                  );
                })}
              </div>

              <div
                style={{ backgroundColor: theme.surface, borderColor: theme.border }}
                className="lg:col-span-4 p-6 rounded-xl border space-y-5"
              >
                <div>
                  <div
                    style={{ color: theme.muted }}
                    className="text-[11px] font-mono uppercase tracking-wider"
                  >
                    {activeFloorPlan.title}
                  </div>
                  <p style={{ color: theme.muted }} className="text-[12px] mt-1">
                    {activeFloorPlan.subtitle}
                  </p>
                </div>

                {activeHotspot && (
                  <div
                    style={{ backgroundColor: theme.surfaceAlt, borderColor: accent }}
                    className="p-4 rounded-lg border"
                  >
                    <div
                      style={{ color: accent }}
                      className="text-[11px] font-mono uppercase mb-1"
                    >
                      Estancia seleccionada · {activeHotspot.areaM2}
                    </div>
                    <div className="text-[18px] font-semibold mb-1.5">{activeHotspot.label}</div>
                    <p style={{ color: theme.muted }} className="text-[13px] leading-relaxed">
                      {activeHotspot.description}
                    </p>
                  </div>
                )}

                <div className="space-y-1.5">
                  {activeFloorPlan.hotspots.map((hs, idx) => {
                    const isAct = activeHotspot?.id === hs.id;
                    return (
                      <button
                        key={hs.id}
                        type="button"
                        onClick={() => setActiveHotspotId(hs.id)}
                        style={{
                          borderColor: isAct ? accent : theme.border,
                          backgroundColor: isAct ? theme.surfaceAlt : 'transparent',
                        }}
                        className="w-full px-3 py-2 rounded-md border flex items-center justify-between text-[12px] cursor-pointer transition-colors"
                      >
                        <span className="font-medium">
                          <span style={{ color: accent }} className="font-mono mr-2">
                            0{idx + 1}.
                          </span>
                          {hs.label}
                        </span>
                        <span style={{ color: theme.muted }} className="font-mono tabular-nums">
                          {hs.areaM2}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>
        </section>
      )}

      {/* CHAPTER 04: ASYMMETRIC BENTO GALLERY + LIGHTBOX */}
      {config.sections.gallery && media.galleryItems.length > 0 && (
        <section
          id="sh-galeria"
          style={{ borderColor: theme.border }}
          className="py-16 lg:py-20 border-b"
        >
          <div className="max-w-[1200px] mx-auto px-6">
            <div className="mb-8">
              <div
                style={{ color: accent }}
                className="text-[12px] font-mono tracking-wider uppercase mb-2"
              >
                04. Visualización Arquitectónica
              </div>
              <h2
                style={{ fontFamily: displayFontFamily, textWrap: 'balance' }}
                className="text-2xl sm:text-3xl font-semibold"
              >
                Galería editorial en alta definición
              </h2>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {media.galleryItems.map((item, idx) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setLightboxIdx(idx)}
                  style={{ borderColor: theme.border, backgroundColor: theme.surface }}
                  className={`group relative rounded-xl overflow-hidden border text-left cursor-pointer ${
                    idx === 0 ? 'md:col-span-2 md:row-span-2 min-h-[340px]' : 'aspect-[16/10]'
                  }`}
                >
                  <img
                    src={sanitizeMediaUrl(item.imageUrl)}
                    alt={item.title}
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
                  />
                  <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/15 to-transparent flex flex-col justify-end p-4 text-white">
                    <div className="flex items-end justify-between gap-2">
                      <div>
                        <div className="text-[13px] font-semibold">{item.title}</div>
                        <div className="text-[11px] font-mono text-white/75">
                          {item.subtitle} · {item.resolution}
                        </div>
                      </div>
                      <Maximize2 className="w-4 h-4 opacity-75 group-hover:opacity-100 shrink-0" />
                    </div>
                  </div>
                </button>
              ))}
            </div>
          </div>
        </section>
      )}

      {/* CHAPTER 05: CINEMA VIDEO WALKTHROUGHS */}
      {config.sections.videos && media.videos.length > 0 && (
        <section
          id="sh-videos"
          style={{ borderColor: theme.border }}
          className="py-16 lg:py-20 border-b"
        >
          <div className="max-w-[1200px] mx-auto px-6">
            <div className="mb-8">
              <div
                style={{ color: accent }}
                className="text-[12px] font-mono tracking-wider uppercase mb-2"
              >
                05. Cine & Animación
              </div>
              <h2
                style={{ fontFamily: displayFontFamily, textWrap: 'balance' }}
                className="text-2xl sm:text-3xl font-semibold"
              >
                Recorridos cinematográficos
              </h2>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              {media.videos.map((vid) => (
                <div
                  key={vid.id}
                  style={{ backgroundColor: theme.surface, borderColor: theme.border }}
                  className="rounded-xl overflow-hidden border"
                >
                  <video
                    src={sanitizeMediaUrl(vid.videoUrl)}
                    controls
                    playsInline
                    preload="metadata"
                    className="w-full max-h-[380px] bg-black block"
                  />
                  <div className="p-4">
                    <div className="text-[14px] font-semibold">{vid.title}</div>
                    <div style={{ color: theme.muted }} className="text-[12px] mt-0.5">
                      {vid.caption}
                      {vid.durationLabel ? ` · ${vid.durationLabel}` : ''}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>
      )}

      {/* CHAPTER 06: MATERIALITY PALETTE & LOCATION GROUNDING */}
      {config.sections.materialsAndLocation &&
        (media.materialItems.length > 0 || siteMapUrl || media.siteGeoSummary) && (
          <section
            id="sh-entorno"
            style={{ borderColor: theme.border }}
            className="py-16 lg:py-20 border-b"
          >
            <div className="max-w-[1200px] mx-auto px-6 space-y-8">
              <div>
                <div
                  style={{ color: accent }}
                  className="text-[12px] font-mono tracking-wider uppercase mb-2"
                >
                  Materialidad & Emplazamiento Real
                </div>
                <h2
                  style={{ fontFamily: displayFontFamily, textWrap: 'balance' }}
                  className="text-2xl sm:text-3xl font-semibold"
                >
                  Paleta constructiva y entorno verificado
                </h2>
              </div>

              {media.materialItems.length > 0 && (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                  {media.materialItems.slice(0, 8).map((mat) => (
                    <div
                      key={mat.id}
                      style={{ backgroundColor: theme.surface, borderColor: theme.border }}
                      className="rounded-xl overflow-hidden border"
                    >
                      {mat.imageUrl && (
                        <img
                          src={sanitizeMediaUrl(mat.imageUrl)}
                          alt={mat.title}
                          referrerPolicy="no-referrer"
                          className="w-full h-32 object-cover block"
                        />
                      )}
                      <div className="p-3.5">
                        <div
                          style={{ color: accent }}
                          className="text-[10px] font-mono uppercase tracking-wider"
                        >
                          {mat.roleLabel}
                        </div>
                        <div className="text-[13px] font-semibold mt-0.5 mb-2.5 line-clamp-2">
                          {mat.title}
                        </div>
                        {mat.paletteHexes.length > 0 && (
                          <div className="flex items-center gap-1.5">
                            {mat.paletteHexes.slice(0, 5).map((hex) => (
                              <span
                                key={hex}
                                title={hex}
                                style={{ backgroundColor: sanitizeHexColor(hex, '#888888') }}
                                className="w-5 h-5 rounded border border-black/20"
                              />
                            ))}
                          </div>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {(siteMapUrl || media.siteGeoSummary) && (
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
                  {siteMapUrl && (
                    <div
                      style={{ borderColor: theme.border, backgroundColor: theme.surface }}
                      className="lg:col-span-6 rounded-xl overflow-hidden border min-h-[280px]"
                    >
                      <img
                        src={siteMapUrl}
                        alt="Emplazamiento de parcela"
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover"
                      />
                    </div>
                  )}
                  <div
                    style={{ backgroundColor: theme.surface, borderColor: theme.border }}
                    className={`${
                      siteMapUrl ? 'lg:col-span-6' : 'lg:col-span-12'
                    } p-6 rounded-xl border flex flex-col justify-between`}
                  >
                    <div>
                      <div
                        style={{ color: accent }}
                        className="text-[11px] font-mono uppercase tracking-wider mb-2"
                      >
                        {media.siteCoordinates || config.locationDisplay}
                      </div>
                      <h3 className="text-[19px] font-semibold mb-3">
                        Contexto geográfico y paisajístico
                      </h3>
                      <p
                        style={{ color: theme.muted }}
                        className="text-[13px] leading-relaxed whitespace-pre-line"
                      >
                        {media.siteGeoSummary ||
                          'Emplazamiento seleccionado por su privacidad, orientación solar limpia y conexión inmediata con servicios, costa y paisaje natural.'}
                      </p>
                    </div>
                    {media.siteSources.length > 0 && (
                      <div className="mt-4 pt-3 border-t" style={{ borderColor: theme.border }}>
                        <div
                          style={{ color: theme.muted }}
                          className="text-[11px] font-mono mb-2"
                        >
                          Referencias verificadas en Google Maps
                        </div>
                        <div className="flex flex-wrap gap-3">
                          {media.siteSources.slice(0, 4).map((s, i) => (
                            <a
                              key={`${s.uri}-${i}`}
                              href={sanitizeMediaUrl(s.uri)}
                              target="_blank"
                              rel="noopener noreferrer"
                              style={{ color: accent }}
                              className="text-[12px] inline-flex items-center gap-1 hover:underline"
                            >
                              <span>{s.title}</span>
                              <ExternalLink className="w-3 h-3" />
                            </a>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          </section>
        )}

      {/* CHAPTER 07: INTERACTIVE FINANCING & PAYMENT SCHEDULE */}
      {config.sections.financing && (
        <section
          id="sh-inversion"
          style={{ borderColor: theme.border }}
          className="py-16 lg:py-20 border-b"
        >
          <div className="max-w-[1200px] mx-auto px-6">
            <div className="mb-8">
              <div
                style={{ color: accent }}
                className="text-[12px] font-mono tracking-wider uppercase mb-2"
              >
                Simulador Financiero & Plan de Pagos
              </div>
              <h2
                style={{ fontFamily: displayFontFamily, textWrap: 'balance' }}
                className="text-2xl sm:text-3xl font-semibold"
              >
                Estructura de inversión {activeUnit ? `— ${activeUnit.name}` : ''}
              </h2>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              <div
                style={{ backgroundColor: theme.surface, borderColor: theme.border }}
                className="lg:col-span-7 p-6 rounded-xl border space-y-5"
              >
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <label className="space-y-1.5">
                    <div className="flex justify-between text-[12px]">
                      <span style={{ color: theme.muted }}>Entrada inicial</span>
                      <span className="font-mono font-semibold tabular-nums">
                        {downPaymentPct}% ({formatEurCurrency(mortgage.downPaymentEur)})
                      </span>
                    </div>
                    <input
                      type="range"
                      min={10}
                      max={80}
                      step={5}
                      value={downPaymentPct}
                      onChange={(e) => setDownPaymentPct(Number(e.target.value))}
                      style={{ accentColor: accent }}
                      className="w-full"
                    />
                  </label>

                  <label className="space-y-1.5">
                    <div className="flex justify-between text-[12px]">
                      <span style={{ color: theme.muted }}>Plazo hipotecario</span>
                      <span className="font-mono font-semibold tabular-nums">{years} años</span>
                    </div>
                    <input
                      type="range"
                      min={5}
                      max={35}
                      step={1}
                      value={years}
                      onChange={(e) => setYears(Number(e.target.value))}
                      style={{ accentColor: accent }}
                      className="w-full"
                    />
                  </label>

                  <label className="space-y-1.5">
                    <div className="flex justify-between text-[12px]">
                      <span style={{ color: theme.muted }}>Tipo de interés (TIN)</span>
                      <span className="font-mono font-semibold tabular-nums">
                        {annualRate.toFixed(1)}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={1.5}
                      max={7.5}
                      step={0.1}
                      value={annualRate}
                      onChange={(e) => setAnnualRate(Number(e.target.value))}
                      style={{ accentColor: accent }}
                      className="w-full"
                    />
                  </label>

                  <label className="space-y-1.5">
                    <div className="flex justify-between text-[12px]">
                      <span style={{ color: theme.muted }}>Impuestos y gastos est.</span>
                      <span className="font-mono font-semibold tabular-nums">{taxesPct}%</span>
                    </div>
                    <input
                      type="range"
                      min={6}
                      max={15}
                      step={0.5}
                      value={taxesPct}
                      onChange={(e) => setTaxesPct(Number(e.target.value))}
                      style={{ accentColor: accent }}
                      className="w-full"
                    />
                  </label>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2">
                  {[
                    {
                      label: 'Cuota mensual est.',
                      val: `${formatEurCurrency(mortgage.monthlyPaymentEur)}/mes`,
                      highlight: true,
                    },
                    {
                      label: 'Capital financiado',
                      val: formatEurCurrency(mortgage.financedPrincipalEur),
                    },
                    {
                      label: 'Impuestos/Notaría',
                      val: formatEurCurrency(mortgage.estimatedTaxesAndFeesEur),
                    },
                    {
                      label: 'Fondos propios tot.',
                      val: formatEurCurrency(mortgage.initialCashRequiredEur),
                    },
                  ].map((item) => (
                    <div
                      key={item.label}
                      style={{
                        backgroundColor: theme.surfaceAlt,
                        borderColor: item.highlight ? accent : theme.border,
                      }}
                      className="p-3.5 rounded-lg border"
                    >
                      <div style={{ color: theme.muted }} className="text-[11px] mb-1">
                        {item.label}
                      </div>
                      <div
                        style={{ color: item.highlight ? accent : theme.text }}
                        className="text-[15px] font-bold tabular-nums"
                      >
                        {item.val}
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Payment Milestones */}
              <div
                style={{ backgroundColor: theme.surface, borderColor: theme.border }}
                className="lg:col-span-5 p-6 rounded-xl border"
              >
                <div
                  style={{ color: accent }}
                  className="text-[11px] font-mono uppercase tracking-wider mb-4"
                >
                  Calendario de Pagos · {activeUnit ? activeUnit.name : 'Unidad'}
                </div>
                <div className="space-y-3">
                  {config.paymentMilestones.map((m) => (
                    <div
                      key={m.id}
                      style={{ borderColor: theme.border }}
                      className="pb-3 border-b flex items-center justify-between gap-3"
                    >
                      <div>
                        <div className="text-[13px] font-semibold">
                          {m.stage}{' '}
                          <span style={{ color: theme.muted }} className="font-mono text-[11px]">
                            ({m.percentage}%)
                          </span>
                        </div>
                        <div style={{ color: theme.muted }} className="text-[11px]">
                          {m.timing}
                        </div>
                      </div>
                      <div
                        style={{ color: accent }}
                        className="text-[14px] font-bold font-mono tabular-nums shrink-0"
                      >
                        {formatEurCurrency(mortgage.priceEur * (m.percentage / 100))}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </section>
      )}

      {/* CHAPTER 08: PRIVATE VIEWING & RESERVATION CONTACT */}
      {config.sections.contactForm && (
        <section id="sh-contacto" style={{ borderColor: theme.border }} className="py-16 lg:py-20">
          <div className="max-w-[1200px] mx-auto px-6 grid grid-cols-1 lg:grid-cols-12 gap-10">
            <div className="lg:col-span-5">
              <div
                style={{ color: accent }}
                className="text-[12px] font-mono tracking-wider uppercase mb-2"
              >
                Atención Privada · {config.agencyName}
              </div>
              <h2
                style={{ fontFamily: displayFontFamily, textWrap: 'balance' }}
                className="text-2xl sm:text-3xl font-semibold mb-3"
              >
                {config.ctaLabel}
              </h2>
              <p style={{ color: theme.muted }} className="text-[14px] leading-relaxed mb-6">
                Concertamos visitas privadas en obra o estudio, entrega de memoria de calidades
                completa y estudio personalizado de compraventa.
              </p>
              <div className="space-y-2 text-[13px] font-mono">
                <div>{config.contactEmail}</div>
                <div style={{ color: theme.muted }}>{config.contactPhone}</div>
              </div>
            </div>

            <div className="lg:col-span-7">
              {leadSubmitted ? (
                <div
                  style={{ backgroundColor: theme.surface, borderColor: accent }}
                  className="p-6 rounded-xl border space-y-2"
                >
                  <div style={{ color: accent }} className="text-[14px] font-semibold">
                    Solicitud recibida correctamente
                  </div>
                  <p style={{ color: theme.muted }} className="text-[13px]">
                    Gracias, {leadName}. Nuestro asesor asignado a {config.brandName} contactará
                    contigo en {leadEmail} para confirmar la cita privada.
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      setLeadSubmitted(false);
                      setLeadName('');
                      setLeadEmail('');
                      setLeadPhone('');
                      setLeadNotes('');
                    }}
                    style={{ color: accent }}
                    className="text-[12px] underline cursor-pointer pt-1"
                  >
                    Registrar otra consulta
                  </button>
                </div>
              ) : (
                <form onSubmit={handleSubmitLead} className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  <input
                    type="text"
                    required
                    value={leadName}
                    onChange={(e) => setLeadName(e.target.value)}
                    placeholder="Nombre y apellidos"
                    style={{
                      backgroundColor: theme.surface,
                      borderColor: theme.border,
                      color: theme.text,
                    }}
                    className="px-3.5 py-2.5 rounded-md border text-[13px] outline-none"
                  />
                  <input
                    type="email"
                    required
                    value={leadEmail}
                    onChange={(e) => setLeadEmail(e.target.value)}
                    placeholder="Correo electrónico"
                    style={{
                      backgroundColor: theme.surface,
                      borderColor: theme.border,
                      color: theme.text,
                    }}
                    className="px-3.5 py-2.5 rounded-md border text-[13px] outline-none"
                  />
                  <input
                    type="tel"
                    value={leadPhone}
                    onChange={(e) => setLeadPhone(e.target.value)}
                    placeholder="Teléfono / WhatsApp"
                    style={{
                      backgroundColor: theme.surface,
                      borderColor: theme.border,
                      color: theme.text,
                    }}
                    className="px-3.5 py-2.5 rounded-md border text-[13px] outline-none"
                  />
                  <select
                    value={activeUnit?.id ?? ''}
                    onChange={(e) => setSelectedUnitId(e.target.value)}
                    style={{
                      backgroundColor: theme.surface,
                      borderColor: theme.border,
                      color: theme.text,
                    }}
                    className="px-3.5 py-2.5 rounded-md border text-[13px] outline-none"
                  >
                    {config.properties.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} ({formatEurCurrency(p.priceEur)})
                      </option>
                    ))}
                  </select>
                  <textarea
                    rows={3}
                    value={leadNotes}
                    onChange={(e) => setLeadNotes(e.target.value)}
                    placeholder="Indica preferencia de fecha, interés en dossier legal o financiación..."
                    style={{
                      backgroundColor: theme.surface,
                      borderColor: theme.border,
                      color: theme.text,
                    }}
                    className="sm:col-span-2 px-3.5 py-2.5 rounded-md border text-[13px] outline-none"
                  />
                  {leadError && (
                    <div className="sm:col-span-2 px-3 py-2 rounded-md border border-rose-500/40 bg-rose-950/30 text-rose-300 text-[12px]">
                      {leadError}
                    </div>
                  )}
                  <div className="sm:col-span-2">
                    <button
                      type="submit"
                      disabled={leadSubmitting}
                      style={{ backgroundColor: accent, color: theme.buttonText }}
                      className="px-6 py-2.5 rounded-md text-[13px] font-semibold cursor-pointer hover:opacity-90 disabled:opacity-50"
                    >
                      {leadSubmitting ? 'Enviando solicitud...' : 'Enviar Solicitud Privada'}
                    </button>
                  </div>
                </form>
              )}
            </div>
          </div>
        </section>
      )}

      {/* QUIET EDITORIAL FOOTER */}
      <footer style={{ borderColor: theme.border, color: theme.muted }} className="border-t py-8">
        <div className="max-w-[1200px] mx-auto px-6 flex flex-col sm:flex-row items-center justify-between gap-3 text-[12px]">
          <span>
            © {new Date().getFullYear()} {config.agencyName} · {config.brandName}
          </span>
          <span>Imágenes e infografías orientativas · {config.energyRating}</span>
        </div>
      </footer>

      {/* FULLSCREEN GALLERY LIGHTBOX */}
      {lightboxIdx !== null && media.galleryItems[lightboxIdx] && (
        <div
          className="fixed inset-0 z-[70] bg-black/95 flex items-center justify-center p-6"
          onClick={() => setLightboxIdx(null)}
        >
          <button
            type="button"
            onClick={() => setLightboxIdx(null)}
            className="absolute top-5 right-5 px-3 py-1.5 rounded bg-white/10 hover:bg-white/20 text-white text-[12px] flex items-center gap-1.5 cursor-pointer"
          >
            <X className="w-4 h-4" />
            <span>Cerrar</span>
          </button>

          {media.galleryItems.length > 1 && (
            <>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setLightboxIdx(
                    (lightboxIdx - 1 + media.galleryItems.length) % media.galleryItems.length
                  );
                }}
                className="absolute left-5 p-2.5 rounded-full bg-white/10 hover:bg-white/20 text-white cursor-pointer"
              >
                <ChevronLeft className="w-5 h-5" />
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setLightboxIdx((lightboxIdx + 1) % media.galleryItems.length);
                }}
                className="absolute right-5 p-2.5 rounded-full bg-white/10 hover:bg-white/20 text-white cursor-pointer"
              >
                <ChevronRight className="w-5 h-5" />
              </button>
            </>
          )}

          <div className="max-w-5xl text-center" onClick={(e) => e.stopPropagation()}>
            <img
              src={sanitizeMediaUrl(media.galleryItems[lightboxIdx].imageUrl)}
              alt={media.galleryItems[lightboxIdx].title}
              referrerPolicy="no-referrer"
              className="max-h-[78vh] max-w-full object-contain rounded-lg mx-auto"
            />
            <div className="mt-3 text-white text-[13px] font-medium">
              {media.galleryItems[lightboxIdx].title}
              <span className="text-white/60 font-mono text-[11px] ml-2">
                {media.galleryItems[lightboxIdx].subtitle} ·{' '}
                {media.galleryItems[lightboxIdx].resolution}
              </span>
            </div>
          </div>
        </div>
      )}

      {/* DISCREET FLOATING PRESENTATION DECK CONTROLLER (Only in Fullscreen Presentation Mode) */}
      {presentationMode && (
        <div
          data-testid="presentation-deck-bar"
          className="fixed bottom-5 right-5 z-[60] flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#101318]/95 border border-[#2D3442] text-[#E6E9EF] shadow-2xl"
        >
          <button
            type="button"
            onClick={() => {
              const prev = Math.max(0, activeChapterIdx - 1);
              scrollToSection(navChapters[prev]?.id ?? 'sh-hero', prev);
            }}
            className="p-1.5 rounded hover:bg-white/10 cursor-pointer"
            title="Capítulo anterior"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
          </button>
          <span className="text-[11px] font-mono tabular-nums px-1.5 text-[#9BA3B0]">
            {activeChapterIdx + 1} / {navChapters.length}
          </span>
          <button
            type="button"
            onClick={() => {
              const next = Math.min(navChapters.length - 1, activeChapterIdx + 1);
              scrollToSection(navChapters[next]?.id ?? 'sh-contacto', next);
            }}
            className="p-1.5 rounded hover:bg-white/10 cursor-pointer"
            title="Siguiente capítulo"
          >
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
          {onExportHtml && (
            <button
              type="button"
              onClick={onExportHtml}
              className="ml-1 px-2.5 py-1 rounded bg-white/10 hover:bg-white/15 text-[11px] font-medium cursor-pointer"
            >
              Descargar HTML
            </button>
          )}
          {onExitPresentation && (
            <button
              type="button"
              data-testid="exit-presentation-btn"
              onClick={onExitPresentation}
              className="px-2.5 py-1 rounded bg-amber-500 hover:bg-amber-400 text-[#0D0F12] text-[11px] font-semibold cursor-pointer"
            >
              Salir (Esc)
            </button>
          )}
        </div>
      )}
    </div>
  );
};
