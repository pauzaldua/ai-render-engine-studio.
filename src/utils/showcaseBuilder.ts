import type {
  ProjectShowcaseConfig,
  RenderIteration,
  RenderParams,
  ResolutionMode,
  ShowcaseFloorPlanHotspot,
  ShowcaseFloorPlanItem,
  ShowcasePaymentMilestone,
  ShowcasePropertyUnit,
  ShowcaseSectionVisibility,
  ShowcaseThemeId,
  ShowcaseVideoItem,
  StoredAsset,
  StudioProject,
  ThinkingLevelKey,
} from '../types/studio';

export interface MortgageBreakdown {
  priceEur: number;
  downPaymentEur: number;
  financedPrincipalEur: number;
  estimatedTaxesAndFeesEur: number;
  initialCashRequiredEur: number;
  monthlyPaymentEur: number;
  pricePerM2Eur: number;
}

export interface ShowcaseMediaBundle {
  heroImageUrl: string | null;
  before3dImageUrl: string | null;
  afterRenderImageUrl: string | null;
  variantCompareLeftUrl?: string | null;
  variantCompareRightUrl?: string | null;
  galleryItems: Array<{
    id: string;
    title: string;
    subtitle: string;
    imageUrl: string;
    resolution: string;
  }>;
  materialItems: Array<{
    id: string;
    title: string;
    roleLabel: string;
    imageUrl: string;
    paletteHexes: string[];
  }>;
  siteMapImageUrl: string | null;
  siteGeoSummary: string | null;
  siteCoordinates: string | null;
  siteSources: Array<{ title: string; uri: string }>;
  videos: ShowcaseVideoItem[];
}

export const SHOWCASE_THEME_PRESETS: Record<
  ShowcaseThemeId,
  {
    name: string;
    description: string;
    defaultAccent: string;
    bg: string;
    surface: string;
    surfaceAlt: string;
    border: string;
    text: string;
    muted: string;
    buttonText: string;
    isDark: boolean;
  }
> = {
  obsidian: {
    name: 'Obsidian Gallery',
    description: 'Galería oscura arquitectónica con acento latón cepillado',
    defaultAccent: '#C89B54',
    bg: '#0B0D11',
    surface: '#12151C',
    surfaceAlt: '#171B24',
    border: '#252B36',
    text: '#F2EFEA',
    muted: '#9CA4B2',
    buttonText: '#0B0D11',
    isDark: true,
  },
  travertino: {
    name: 'Travertino Editorial',
    description: 'Monografía cálida en papel piedra y grafito arquitectónico',
    defaultAccent: '#8F6230',
    bg: '#F6F4EF',
    surface: '#FFFFFF',
    surfaceAlt: '#EFECE5',
    border: '#DDD7CC',
    text: '#16181D',
    muted: '#5D636F',
    buttonText: '#FFFFFF',
    isDark: false,
  },
  costa: {
    name: 'Costa Minimal',
    description: 'Retícula suiza limpia en blanco puro y azul marino mediterráneo',
    defaultAccent: '#1D4E89',
    bg: '#FFFFFF',
    surface: '#F7F9FB',
    surfaceAlt: '#EEF2F6',
    border: '#DCE3EC',
    text: '#0F172A',
    muted: '#475569',
    buttonText: '#FFFFFF',
    isDark: false,
  },
};

export function escapeHtml(input: string): string {
  return String(input ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function sanitizeHexColor(hex: string, fallback = '#C89B54'): string {
  const cleaned = (hex || '').trim();
  if (/^#[0-9a-fA-F]{6}$/.test(cleaned) || /^#[0-9a-fA-F]{3}$/.test(cleaned)) {
    return cleaned;
  }
  return fallback;
}

export function sanitizeMediaUrl(url: string | null | undefined): string {
  if (!url) return '';
  const trimmed = url.trim();
  if (
    trimmed.startsWith('data:image/') ||
    trimmed.startsWith('data:video/') ||
    trimmed.startsWith('https://') ||
    trimmed.startsWith('http://') ||
    trimmed.startsWith('blob:') ||
    trimmed.startsWith('/') ||
    /^\.\/assets\/[a-zA-Z0-9._-]+$/.test(trimmed)
  ) {
    return trimmed;
  }
  return '';
}

export function safeJsonForScriptTag(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

export function formatEurCurrency(amount: number): string {
  if (!Number.isFinite(amount)) return '0 €';
  return new Intl.NumberFormat('es-ES', {
    style: 'currency',
    currency: 'EUR',
    maximumFractionDigits: 0,
  }).format(Math.round(amount));
}

export function computeMortgageBreakdown(input: {
  priceEur: number;
  builtAreaM2?: number;
  downPaymentPct: number;
  annualInterestPct: number;
  years: number;
  taxesPct?: number;
}): MortgageBreakdown {
  const priceEur = Math.max(0, Number.isFinite(input.priceEur) ? input.priceEur : 0);
  const downPct = Math.max(0, Math.min(95, input.downPaymentPct)) / 100;
  const taxesPct = Math.max(0, Math.min(25, input.taxesPct ?? 10)) / 100;
  const years = Math.max(1, Math.min(40, Math.round(input.years)));
  const annualRate = Math.max(0, Math.min(20, input.annualInterestPct)) / 100;

  const downPaymentEur = priceEur * downPct;
  const financedPrincipalEur = Math.max(0, priceEur - downPaymentEur);
  const estimatedTaxesAndFeesEur = priceEur * taxesPct;
  const initialCashRequiredEur = downPaymentEur + estimatedTaxesAndFeesEur;

  const months = years * 12;
  const monthlyRate = annualRate / 12;
  let monthlyPaymentEur = 0;
  if (financedPrincipalEur > 0) {
    if (monthlyRate === 0) {
      monthlyPaymentEur = financedPrincipalEur / months;
    } else {
      const factor = Math.pow(1 + monthlyRate, months);
      monthlyPaymentEur = (financedPrincipalEur * monthlyRate * factor) / (factor - 1);
    }
  }

  const area = input.builtAreaM2 && input.builtAreaM2 > 0 ? input.builtAreaM2 : 1;
  return {
    priceEur,
    downPaymentEur: Math.round(downPaymentEur),
    financedPrincipalEur: Math.round(financedPrincipalEur),
    estimatedTaxesAndFeesEur: Math.round(estimatedTaxesAndFeesEur),
    initialCashRequiredEur: Math.round(initialCashRequiredEur),
    monthlyPaymentEur: Math.round(monthlyPaymentEur),
    pricePerM2Eur: Math.round(priceEur / area),
  };
}

/**
 * Generates a realistic, ready-to-present interactive showcase config hydrated directly
 * from the active StudioProject (0 tokens).
 */
export function createDefaultShowcaseConfig(
  project: StudioProject,
  iterations: RenderIteration[],
  defaultFloorPlanImageUrl = ''
): ProjectShowcaseConfig {
  const sortedIters = [...iterations].sort((a, b) => b.versionNumber - a.versionNumber);
  const favoriteIter = sortedIters.find((it) => it.isFavorite) ?? sortedIters[0] ?? null;

  const locationDisplay =
    project.siteGeoContext?.label || 'Costa Mediterránea · Ubicación Privada';

  const materialHints = project.references
    .map((r) => r.assignmentNote.trim())
    .filter(Boolean)
    .slice(0, 3);

  const defaultProperties: ShowcasePropertyUnit[] = [
    {
      id: 'unit-1',
      name: `${project.name} · Residencia Principal`,
      typology: 'Villa Unifamiliar Contemporánea',
      priceEur: 1850000,
      builtAreaM2: 345,
      plotOrTerraceM2: 860,
      bedrooms: 4,
      bathrooms: 4,
      orientation: 'Sur — Suroeste',
      floorLevel: '2 Plantas + Sótano',
      status: 'Disponible',
      summary:
        'Volumetría limpia en voladizo orientada a la luz natural, conexión total salón-porche con carpintería minimalista y piscina desbordante integrada en el paisaje.',
      highlights: [
        'Piscina infinity con solárium en travertino',
        'Carpintería minimalista de rotura de puente térmico',
        'Aerotermia con suelo radiante y domótica KNX',
        'Cocina de autor con isla monolítica integrada',
      ],
    },
    {
      id: 'unit-2',
      name: `${project.name} · Pabellón Jardín`,
      typology: 'Residencia en Una Planta',
      priceEur: 1420000,
      builtAreaM2: 265,
      plotOrTerraceM2: 680,
      bedrooms: 3,
      bathrooms: 3,
      orientation: 'Sur',
      floorLevel: 'Planta Baja',
      status: 'Disponible',
      summary:
        'Distribución horizontal sin barreras con patio interior ajardinado, suite principal independiente y gran pérgola bioclimática orientada al jardín autóctono.',
      highlights: [
        'Distribución en una sola planta sin desniveles',
        'Suite principal con vestidor y patio privado',
        'Pérgola arquitectónica con lamas de roble natural',
        'Garaje doble con preinstalación de carga rápida',
      ],
    },
  ];

  const defaultFloorPlans: ShowcaseFloorPlanItem[] = defaultFloorPlanImageUrl
    ? [
        {
          id: 'fp-main',
          title: 'Planta Baja · Distribución Principal',
          subtitle: 'Escala 1:100 · Relación interior-porche y orientación solar',
          imageUrl: defaultFloorPlanImageUrl,
          hotspots: [
            {
              id: 'hs-1',
              label: 'Salón · Comedor',
              areaM2: '42 m²',
              xPercent: 44,
              yPercent: 60,
              description: 'Espacio diáfano con ventanal corredero de suelo a techo hacia el porche sur.',
            },
            {
              id: 'hs-2',
              label: 'Cocina con Isla',
              areaM2: '18 m²',
              xPercent: 48,
              yPercent: 28,
              description: 'Isla monolítica en piedra natural, electrodomésticos integrados y despensa oculta.',
            },
            {
              id: 'hs-3',
              label: 'Suite Principal',
              areaM2: '22 m²',
              xPercent: 77,
              yPercent: 60,
              description: 'Dormitorio principal orientado al jardín con baño en suite y vestidor independiente.',
            },
            {
              id: 'hs-4',
              label: 'Porche y Terraza Sur',
              areaM2: '34 m²',
              xPercent: 45,
              yPercent: 86,
              description: 'Zona exterior cubierta con pavimento continuo antideslizante y acceso a piscina.',
            },
          ],
        },
      ]
    : [];

  return {
    theme: 'obsidian',
    typography: 'editorial',
    accentColor: SHOWCASE_THEME_PRESETS.obsidian.defaultAccent,
    brandName: project.name.toUpperCase(),
    headline: `${project.name}: Arquitectura serena pensada para la luz.`,
    subheadline:
      project.siteGeoContext?.groundingSummary?.split('\n')[0]?.replace(/\*\*/g, '').slice(0, 180) ||
      'Obra nueva residencial donde la precisión geométrica, los materiales naturales y la integración paisajística crean un refugio contemporáneo atemporal.',
    locationDisplay,
    architecturalNarrative: [
      `Diseñada bajo criterios de arquitectura pasiva y máximo confort visual, ${project.name} articula sus volúmenes para captar la radiación solar óptima en cada estación.`,
      materialHints.length > 0
        ? `La paleta constructiva combina ${materialHints.join(', ')}, garantizando envejecimiento noble y mínimo mantenimiento.`
        : 'La paleta constructiva combina piedra natural apomazada, revocos minerales a la cal, carpinterías oscuras de perfil mínimo y madera de roble natural.',
    ].join(' '),
    deliveryEstimate: 'Q4 2027 · Licencia en curso',
    energyRating: 'Certificación A · Consumo Casi Nulo',
    heroIterationId: favoriteIter?.id ?? null,
    selectedIterationIds: sortedIters.slice(0, 8).map((it) => it.id),
    variantCompareLeftId: sortedIters[1]?.id ?? sortedIters[0]?.id ?? null,
    variantCompareRightId: sortedIters[0]?.id ?? null,
    variantCompareLeftLabel: sortedIters[1]
      ? `Variante v${sortedIters[1].versionNumber} · ${sortedIters[1].paramsSnapshot.lightingScenario}`
      : 'Opción A · Base',
    variantCompareRightLabel: sortedIters[0]
      ? `Variante v${sortedIters[0].versionNumber} · ${sortedIters[0].paramsSnapshot.lightingScenario}`
      : 'Opción B · Render',
    properties: defaultProperties,
    floorPlans: defaultFloorPlans,
    paymentMilestones: [
      { id: 'pm-1', stage: 'Reserva de unidad', percentage: 5, timing: 'Firma de reserva' },
      { id: 'pm-2', stage: 'Contrato de compraventa', percentage: 25, timing: '30 días tras reserva' },
      { id: 'pm-3', stage: 'Certificaciones de obra', percentage: 20, timing: 'Durante ejecución' },
      { id: 'pm-4', stage: 'Escritura pública y entrega', percentage: 50, timing: 'Entrega de llaves' },
    ],
    qualitiesList: [
      'Fachada ventilada en piedra natural y mortero mineral hidrofugado',
      'Carpintería exterior minimalista con doble acristalamiento bajo emisivo y control solar',
      'Climatización invisible por aerotermia con suelo radiante refrescante por zonas',
      'Iluminación arquitectónica lineal integrada en foseados y paisajismo exterior',
      'Sistema de domótica integral para control de clima, persianas y escenas lumínicas',
      'Piscina de cloración salina con revestimiento porcelánico natural',
    ],
    agencyName: 'Estudio de Arquitectura & Private Sales',
    contactEmail: 'ventas@estudio-archviz.com',
    contactPhone: '+34 900 123 456',
    ctaLabel: 'Concertar Visita Privada',
    sections: {
      beforeAfter: true,
      variantCompare: true,
      properties: true,
      floorPlans: true,
      gallery: true,
      videos: true,
      materialsAndLocation: true,
      financing: true,
      contactForm: true,
    },
    sourcePdfName: null,
    lastPdfRealCostUsd: null,
    publishedShowcaseId: null,
    publishedOwnerId: null,
    publishedAt: null,
    updatedAt: Date.now(),
  };
}

/**
 * Clean-slate showcase configuration with zero demo properties or demo blueprints,
 * ideal right before importing a real client buy/sell PDF dossier.
 */
export function createBlankShowcaseConfig(
  project: StudioProject,
  iterations: RenderIteration[]
): ProjectShowcaseConfig {
  const sortedIters = [...iterations].sort((a, b) => b.versionNumber - a.versionNumber);
  const favoriteIter = sortedIters.find((it) => it.isFavorite) ?? sortedIters[0] ?? null;

  return {
    theme: 'obsidian',
    typography: 'editorial',
    accentColor: SHOWCASE_THEME_PRESETS.obsidian.defaultAccent,
    brandName: project.name.toUpperCase(),
    headline: project.name,
    subheadline: '',
    locationDisplay: project.siteGeoContext?.label || '',
    architecturalNarrative: '',
    deliveryEstimate: '',
    energyRating: '',
    heroIterationId: favoriteIter?.id ?? null,
    selectedIterationIds: sortedIters.slice(0, 8).map((it) => it.id),
    variantCompareLeftId: sortedIters[1]?.id ?? null,
    variantCompareRightId: sortedIters[0]?.id ?? null,
    variantCompareLeftLabel: 'Opción A',
    variantCompareRightLabel: 'Opción B',
    properties: [],
    floorPlans: [],
    paymentMilestones: [
      { id: 'pm-1', stage: 'Reserva', percentage: 10, timing: 'Firma de reserva' },
      { id: 'pm-2', stage: 'Contrato privado', percentage: 20, timing: 'Firma de contrato' },
      { id: 'pm-3', stage: 'Escritura pública', percentage: 70, timing: 'Entrega de llaves' },
    ],
    qualitiesList: [],
    agencyName: '',
    contactEmail: '',
    contactPhone: '',
    ctaLabel: 'Concertar Visita Privada',
    sections: {
      beforeAfter: true,
      variantCompare: sortedIters.length >= 2,
      properties: true,
      floorPlans: true,
      gallery: true,
      videos: true,
      materialsAndLocation: true,
      financing: true,
      contactForm: true,
    },
    sourcePdfName: null,
    lastPdfRealCostUsd: null,
    publishedShowcaseId: null,
    publishedOwnerId: null,
    publishedAt: null,
    updatedAt: Date.now(),
  };
}

/**
 * Generates a complete, self-contained, zero-dependency interactive HTML presentation website
 * ready to open offline on any browser/tablet or publish directly for client sales pitches.
 * Every user/AI text field is strictly HTML-escaped and URLs are sanitized to prevent XSS.
 */
export function buildStandaloneShowcaseHtml(
  config: ProjectShowcaseConfig,
  media: ShowcaseMediaBundle
): string {
  const theme = SHOWCASE_THEME_PRESETS[config.theme] ?? SHOWCASE_THEME_PRESETS.obsidian;
  const accent = sanitizeHexColor(config.accentColor, theme.defaultAccent);
  const displayFont =
    config.typography === 'editorial'
      ? "'Playfair Display', Georgia, serif"
      : "'Plus Jakarta Sans', system-ui, sans-serif";

  const minPrice =
    config.properties.length > 0
      ? Math.min(...config.properties.map((p) => p.priceEur).filter((v) => v > 0))
      : 0;
  const maxArea =
    config.properties.length > 0
      ? Math.max(...config.properties.map((p) => p.builtAreaM2).filter((v) => v > 0))
      : 0;

  const safeData = {
    properties: config.properties.map((u) => ({
      ...u,
      name: u.name,
      typology: u.typology,
      orientation: u.orientation,
      floorLevel: u.floorLevel,
      summary: u.summary,
      highlights: u.highlights,
    })),
    paymentMilestones: config.paymentMilestones,
    floorPlans: config.floorPlans.map((fp) => ({
      ...fp,
      imageUrl: sanitizeMediaUrl(fp.imageUrl),
    })),
    gallery: media.galleryItems.map((g) => ({
      ...g,
      imageUrl: sanitizeMediaUrl(g.imageUrl),
    })),
  };

  const heroImg = sanitizeMediaUrl(media.heroImageUrl || media.afterRenderImageUrl || media.before3dImageUrl);
  const beforeImg = sanitizeMediaUrl(media.before3dImageUrl);
  const afterImg = sanitizeMediaUrl(media.afterRenderImageUrl || media.heroImageUrl);
  const siteMapImg = sanitizeMediaUrl(media.siteMapImageUrl);

  const navLinks: Array<{ href: string; label: string }> = [
    { href: '#concepto', label: 'Concepto' },
    ...(config.sections.properties && config.properties.length > 0
      ? [{ href: '#propiedades', label: 'Propiedades' }]
      : []),
    ...(config.sections.floorPlans && config.floorPlans.length > 0
      ? [{ href: '#planos', label: 'Planos' }]
      : []),
    ...(config.sections.gallery && media.galleryItems.length > 0
      ? [{ href: '#galeria', label: 'Galería' }]
      : []),
    ...(config.sections.financing ? [{ href: '#inversion', label: 'Inversión' }] : []),
  ].slice(0, 5);

  const propertiesHtml = config.properties
    .map(
      (u, idx) => `
      <button type="button" class="unit-card${idx === 0 ? ' active' : ''}" data-unit-idx="${idx}">
        <div class="unit-top">
          <span class="unit-type">${escapeHtml(u.typology)}</span>
          <span class="unit-status status-${u.status.toLowerCase()}">${escapeHtml(u.status)}</span>
        </div>
        <h3>${escapeHtml(u.name)}</h3>
        <div class="unit-price">${escapeHtml(formatEurCurrency(u.priceEur))}</div>
        <div class="unit-metrics">
          <span>${u.builtAreaM2} m² const.</span>
          <span>·</span>
          <span>${u.plotOrTerraceM2} m² ext.</span>
          <span>·</span>
          <span>${u.bedrooms} dorm.</span>
          <span>·</span>
          <span>${u.bathrooms} baños</span>
        </div>
      </button>`
    )
    .join('');

  const galleryHtml = media.galleryItems
    .map(
      (item, idx) => `
      <button type="button" class="gallery-tile${idx === 0 ? ' tile-hero' : ''}" data-gallery-idx="${idx}">
        <img src="${escapeHtml(sanitizeMediaUrl(item.imageUrl))}" alt="${escapeHtml(item.title)}" loading="lazy" />
        <div class="tile-caption">
          <strong>${escapeHtml(item.title)}</strong>
          <span>${escapeHtml(item.subtitle)} · ${escapeHtml(item.resolution)}</span>
        </div>
      </button>`
    )
    .join('');

  const videosHtml = media.videos
    .map(
      (v) => `
      <div class="video-card">
        <video src="${escapeHtml(sanitizeMediaUrl(v.videoUrl))}" controls playsinline preload="metadata"></video>
        <div class="video-meta">
          <strong>${escapeHtml(v.title)}</strong>
          <span>${escapeHtml(v.caption)}${v.durationLabel ? ' · ' + escapeHtml(v.durationLabel) : ''}</span>
        </div>
      </div>`
    )
    .join('');

  const materialsHtml = media.materialItems
    .map(
      (m) => `
      <div class="mat-card">
        ${m.imageUrl ? `<img src="${escapeHtml(sanitizeMediaUrl(m.imageUrl))}" alt="${escapeHtml(m.title)}" />` : ''}
        <div class="mat-body">
          <div class="mat-role">${escapeHtml(m.roleLabel)}</div>
          <div class="mat-title">${escapeHtml(m.title)}</div>
          <div class="swatches">
            ${m.paletteHexes
              .slice(0, 5)
              .map(
                (hex) =>
                  `<span class="swatch" style="background:${sanitizeHexColor(hex, '#888888')}" title="${escapeHtml(hex)}"></span>`
              )
              .join('')}
          </div>
        </div>
      </div>`
    )
    .join('');

  const qualitiesHtml = config.qualitiesList
    .map((q, idx) => `<li><span class="q-num">0${idx + 1}.</span><span>${escapeHtml(q)}</span></li>`)
    .join('');

  return `<!doctype html>
<html lang="es">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(config.brandName)} — Presentación Comercial Interactiva</title>
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
  <link href="https://fonts.googleapis.com/css2?family=DM+Sans:wght@400;500;600;700&family=JetBrains+Mono:wght@400;500&family=Playfair+Display:wght@500;600;700&family=Plus+Jakarta+Sans:wght@500;600;700&display=swap" rel="stylesheet" />
  <style>
    :root {
      --bg: ${theme.bg};
      --surface: ${theme.surface};
      --surface-alt: ${theme.surfaceAlt};
      --border: ${theme.border};
      --text: ${theme.text};
      --muted: ${theme.muted};
      --accent: ${accent};
      --btn-text: ${theme.buttonText};
      --font-display: ${displayFont};
      --font-sans: 'DM Sans', 'Plus Jakarta Sans', system-ui, sans-serif;
      --font-mono: 'JetBrains Mono', monospace;
    }
    * { box-sizing: border-box; margin: 0; padding: 0; }
    html { scroll-behavior: smooth; }
    body {
      background: var(--bg);
      color: var(--text);
      font-family: var(--font-sans);
      line-height: 1.6;
      -webkit-font-smoothing: antialiased;
    }
    .container { max-width: 1200px; margin: 0 auto; padding: 0 24px; }
    header.topbar {
      position: sticky; top: 0; z-index: 40;
      background: color-mix(in srgb, var(--bg) 92%, transparent);
      backdrop-filter: blur(10px);
      border-bottom: 1px solid var(--border);
    }
    .topbar-inner {
      display: flex; align-items: center; justify-content: space-between;
      gap: 32px; height: 68px;
    }
    .brand {
      font-family: var(--font-display); font-size: 18px; font-weight: 600;
      letter-spacing: 0.04em; color: var(--text); text-decoration: none;
      white-space: nowrap; flex-shrink: 0;
    }
    nav.navlinks { display: flex; gap: 24px; }
    nav.navlinks a {
      color: var(--muted); text-decoration: none; font-size: 13px; font-weight: 500;
      white-space: nowrap; transition: color 0.18s ease;
    }
    nav.navlinks a:hover { color: var(--text); }
    .btn-primary {
      background: var(--accent); color: var(--btn-text); border: none;
      padding: 10px 20px; border-radius: 6px; font-size: 13px; font-weight: 600;
      cursor: pointer; text-decoration: none; white-space: nowrap; display: inline-flex; align-items: center; gap: 8px;
    }
    .btn-primary:hover { opacity: 0.92; }
    .hero {
      position: relative; min-height: 76vh; display: flex; align-items: flex-end;
      overflow: hidden; border-bottom: 1px solid var(--border);
    }
    .hero-media {
      position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover;
    }
    .hero-scrim {
      position: absolute; inset: 0;
      background: linear-gradient(180deg, rgba(8,10,14,0.22) 0%, rgba(8,10,14,0.48) 55%, rgba(8,10,14,0.88) 100%);
    }
    .hero-content {
      position: relative; z-index: 2; padding: 72px 24px 56px; width: 100%; max-width: 1200px; margin: 0 auto; color: #F5F3EE;
    }
    .kicker { font-size: 12px; letter-spacing: 0.14em; text-transform: uppercase; color: var(--accent); margin-bottom: 14px; font-family: var(--font-mono); }
    .hero .kicker { color: #F3D8A6; }
    .hero h1 {
      font-family: var(--font-display); font-size: clamp(2.25rem, 4.4vw, 3.85rem);
      line-height: 1.08; max-width: 820px; text-wrap: balance; margin-bottom: 18px; font-weight: 600;
    }
    .hero p { max-width: 640px; font-size: 16px; color: rgba(245,243,238,0.86); margin-bottom: 28px; }
    .kpi-strip {
      display: grid; grid-template-columns: repeat(4, 1fr);
      border-bottom: 1px solid var(--border); background: var(--surface);
    }
    .kpi-cell { padding: 24px; border-right: 1px solid var(--border); }
    .kpi-cell:last-child { border-right: none; }
    .kpi-label { font-size: 11px; color: var(--muted); text-transform: uppercase; letter-spacing: 0.08em; margin-bottom: 6px; font-family: var(--font-mono); }
    .kpi-value { font-size: 22px; font-weight: 600; font-variant-numeric: tabular-nums; }
    section.chapter { padding: 84px 0; border-bottom: 1px solid var(--border); }
    .chapter-head { max-width: 680px; margin-bottom: 40px; }
    .chapter-head h2 { font-family: var(--font-display); font-size: clamp(1.75rem, 2.8vw, 2.5rem); line-height: 1.15; margin-bottom: 12px; text-wrap: balance; }
    .chapter-head p { color: var(--muted); font-size: 15px; }
    .split-2 { display: grid; grid-template-columns: 1fr 1.15fr; gap: 40px; align-items: stretch; }
    .ba-stage {
      position: relative; aspect-ratio: 16/10; border-radius: 10px; overflow: hidden;
      border: 1px solid var(--border); user-select: none; background: var(--surface);
    }
    .ba-stage img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; }
    .ba-before-wrap { position: absolute; inset: 0; overflow: hidden; width: 50%; }
    .ba-handle { position: absolute; top: 0; bottom: 0; left: 50%; width: 2px; background: var(--accent); pointer-events: none; }
    .ba-range { position: absolute; inset: 0; width: 100%; height: 100%; opacity: 0; cursor: ew-resize; z-index: 5; }
    .ba-label { position: absolute; top: 14px; padding: 4px 10px; border-radius: 4px; background: rgba(10,12,16,0.75); color: #fff; font-size: 11px; font-family: var(--font-mono); z-index: 3; }
    .ba-label.left { left: 14px; }
    .ba-label.right { right: 14px; }
    .qualities { list-style: none; display: grid; gap: 12px; margin-top: 24px; }
    .qualities li { display: flex; gap: 12px; font-size: 14px; color: var(--muted); padding-bottom: 10px; border-bottom: 1px solid var(--border); }
    .q-num { font-family: var(--font-mono); color: var(--accent); font-size: 12px; flex-shrink: 0; padding-top: 2px; }
    .units-layout { display: grid; grid-template-columns: 1fr 1.2fr; gap: 28px; align-items: start; }
    .units-list { display: grid; gap: 12px; }
    .unit-card {
      text-align: left; width: 100%; padding: 20px; border-radius: 10px;
      background: var(--surface); border: 1px solid var(--border); color: var(--text);
      cursor: pointer; transition: border-color 0.18s ease, transform 0.18s ease;
    }
    .unit-card:hover { border-color: var(--accent); }
    .unit-card.active { border-color: var(--accent); background: var(--surface-alt); }
    .unit-top { display: flex; justify-content: space-between; font-size: 11px; color: var(--muted); margin-bottom: 6px; font-family: var(--font-mono); }
    .unit-card h3 { font-size: 17px; font-weight: 600; margin-bottom: 6px; }
    .unit-price { font-size: 20px; font-weight: 700; color: var(--accent); font-variant-numeric: tabular-nums; margin-bottom: 8px; }
    .unit-metrics { display: flex; flex-wrap: wrap; gap: 8px; font-size: 12px; color: var(--muted); font-variant-numeric: tabular-nums; }
    .unit-detail { padding: 28px; border-radius: 10px; background: var(--surface); border: 1px solid var(--border); }
    .spec-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 14px; margin: 20px 0; }
    .spec-box { padding: 14px; border-radius: 8px; background: var(--surface-alt); border: 1px solid var(--border); }
    .spec-box small { display: block; font-size: 11px; color: var(--muted); margin-bottom: 4px; }
    .spec-box strong { font-size: 16px; font-variant-numeric: tabular-nums; }
    .fp-stage { position: relative; border-radius: 10px; overflow: hidden; border: 1px solid var(--border); background: #F7F5F0; }
    .fp-stage img { width: 100%; display: block; max-height: 520px; object-fit: contain; }
    .fp-dot {
      position: absolute; transform: translate(-50%, -50%); width: 32px; height: 32px;
      border-radius: 999px; background: var(--accent); color: var(--btn-text); border: 2px solid #fff;
      font-size: 11px; font-weight: 700; cursor: pointer; box-shadow: 0 4px 12px rgba(0,0,0,0.28);
    }
    .bento { display: grid; grid-template-columns: repeat(3, 1fr); gap: 16px; }
    .gallery-tile {
      position: relative; border-radius: 10px; overflow: hidden; border: 1px solid var(--border);
      aspect-ratio: 16/10; cursor: pointer; background: var(--surface); padding: 0;
    }
    .gallery-tile.tile-hero { grid-column: span 2; grid-row: span 2; aspect-ratio: auto; min-height: 360px; }
    .gallery-tile img { width: 100%; height: 100%; object-fit: cover; display: block; transition: transform 0.35s ease; }
    .gallery-tile:hover img { transform: scale(1.03); }
    .tile-caption {
      position: absolute; left: 0; right: 0; bottom: 0; padding: 16px; text-align: left;
      background: linear-gradient(transparent, rgba(8,10,14,0.85)); color: #fff;
    }
    .tile-caption strong { display: block; font-size: 13px; }
    .tile-caption span { font-size: 11px; opacity: 0.8; font-family: var(--font-mono); }
    .video-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(320px, 1fr)); gap: 20px; }
    .video-card { border-radius: 10px; overflow: hidden; border: 1px solid var(--border); background: var(--surface); }
    .video-card video { width: 100%; display: block; background: #000; max-height: 440px; }
    .video-meta { padding: 14px 16px; }
    .video-meta strong { display: block; font-size: 14px; }
    .video-meta span { font-size: 12px; color: var(--muted); }
    .mat-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); gap: 16px; margin-bottom: 28px; }
    .mat-card { border-radius: 10px; overflow: hidden; border: 1px solid var(--border); background: var(--surface); }
    .mat-card img { width: 100%; height: 130px; object-fit: cover; display: block; }
    .mat-body { padding: 14px; }
    .mat-role { font-size: 10px; font-family: var(--font-mono); color: var(--accent); text-transform: uppercase; }
    .mat-title { font-size: 13px; font-weight: 600; margin: 4px 0 10px; }
    .swatches { display: flex; gap: 6px; }
    .swatch { width: 20px; height: 20px; border-radius: 4px; border: 1px solid rgba(128,128,128,0.3); }
    .calc-grid { display: grid; grid-template-columns: 1.1fr 0.9fr; gap: 28px; }
    .calc-box { padding: 28px; border-radius: 10px; background: var(--surface); border: 1px solid var(--border); }
    .slider-row { margin-bottom: 18px; }
    .slider-row label { display: flex; justify-content: space-between; font-size: 13px; margin-bottom: 6px; }
    .slider-row input[type=range] { width: 100%; accent-color: var(--accent); }
    .milestone-row { display: flex; justify-content: space-between; padding: 12px 0; border-bottom: 1px solid var(--border); font-size: 13px; }
    .form-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 16px; max-width: 720px; }
    .form-grid input, .form-grid select, .form-grid textarea {
      width: 100%; padding: 12px 14px; border-radius: 6px; background: var(--surface);
      border: 1px solid var(--border); color: var(--text); font-family: inherit; font-size: 14px;
    }
    .lightbox {
      position: fixed; inset: 0; z-index: 100; background: rgba(6,8,12,0.94);
      display: none; align-items: center; justify-content: center; padding: 32px;
    }
    .lightbox.open { display: flex; }
    .lightbox img { max-width: 92vw; max-height: 82vh; object-fit: contain; border-radius: 8px; }
    .lightbox-close {
      position: absolute; top: 20px; right: 24px; background: rgba(255,255,255,0.12);
      color: #fff; border: 1px solid rgba(255,255,255,0.2); padding: 8px 14px; border-radius: 6px; cursor: pointer;
    }
    footer { padding: 48px 0; color: var(--muted); font-size: 13px; }
    @media (max-width: 900px) {
      nav.navlinks { display: none; }
      .kpi-strip { grid-template-columns: repeat(2, 1fr); }
      .split-2, .units-layout, .calc-grid, .form-grid { grid-template-columns: 1fr; }
      .bento { grid-template-columns: 1fr; }
      .gallery-tile.tile-hero { grid-column: auto; grid-row: auto; min-height: 240px; }
    }
  </style>
</head>
<body>
  <header class="topbar">
    <div class="container topbar-inner">
      <a class="brand" href="#top">${escapeHtml(config.brandName)}</a>
      <nav class="navlinks">
        ${navLinks.map((l) => `<a href="${l.href}">${escapeHtml(l.label)}</a>`).join('')}
      </nav>
      <a class="btn-primary" href="#contacto">${escapeHtml(config.ctaLabel)}</a>
    </div>
  </header>

  <main id="top">
    <section class="hero">
      ${heroImg ? `<img class="hero-media" src="${escapeHtml(heroImg)}" alt="${escapeHtml(config.headline)}" />` : ''}
      <div class="hero-scrim"></div>
      <div class="hero-content">
        <div class="kicker">${escapeHtml(config.locationDisplay)}</div>
        <h1>${escapeHtml(config.headline)}</h1>
        <p>${escapeHtml(config.subheadline)}</p>
        <a class="btn-primary" href="#propiedades">Explorar Propiedades</a>
      </div>
    </section>

    <div class="kpi-strip">
      <div class="kpi-cell">
        <div class="kpi-label">Precio desde</div>
        <div class="kpi-value">${minPrice > 0 ? escapeHtml(formatEurCurrency(minPrice)) : 'Bajo consulta'}</div>
      </div>
      <div class="kpi-cell">
        <div class="kpi-label">Superficie hasta</div>
        <div class="kpi-value">${maxArea > 0 ? `${maxArea} m²` : 'A medida'}</div>
      </div>
      <div class="kpi-cell">
        <div class="kpi-label">Unidades</div>
        <div class="kpi-value">${config.properties.length} ${config.properties.length === 1 ? 'Propiedad' : 'Propiedades'}</div>
      </div>
      <div class="kpi-cell">
        <div class="kpi-label">Entrega y Eficiencia</div>
        <div class="kpi-value" style="font-size:15px">${escapeHtml(config.deliveryEstimate)}</div>
      </div>
    </div>

    <section id="concepto" class="chapter">
      <div class="container split-2">
        <div>
          <div class="kicker">01. Arquitectura & Concepto</div>
          <h2 style="font-family:var(--font-display);font-size:clamp(1.7rem,2.6vw,2.35rem);line-height:1.15;margin-bottom:16px">Del estudio volumétrico al fotorrealismo constructivo</h2>
          <p style="color:var(--muted);font-size:15px">${escapeHtml(config.architecturalNarrative)}</p>
          <ul class="qualities">${qualitiesHtml}</ul>
        </div>
        ${
          config.sections.beforeAfter && beforeImg && afterImg
            ? `<div class="ba-stage">
                <img src="${escapeHtml(afterImg)}" alt="Render Final" />
                <div class="ba-before-wrap" id="baBeforeWrap"><img src="${escapeHtml(beforeImg)}" alt="Volumetría 3D Base" /></div>
                <div class="ba-handle" id="baHandle"></div>
                <span class="ba-label left">Proyecto 3D</span>
                <span class="ba-label right">Render Final</span>
                <input type="range" min="5" max="95" value="50" class="ba-range" id="baSlider" aria-label="Comparar antes y después" />
              </div>`
            : heroImg
              ? `<div class="ba-stage"><img src="${escapeHtml(heroImg)}" alt="${escapeHtml(config.brandName)}" /></div>`
              : ''
        }
      </div>
    </section>

    ${
      config.sections.properties && config.properties.length > 0
        ? `<section id="propiedades" class="chapter">
            <div class="container">
              <div class="chapter-head">
                <div class="kicker">02. Dossier de Compraventa</div>
                <h2>Tipologías y disponibilidad</h2>
                <p>Selecciona cada propiedad para consultar superficies, calidades específicas y simular el plan de pagos.</p>
              </div>
              <div class="units-layout">
                <div class="units-list" id="unitsList">${propertiesHtml}</div>
                <div class="unit-detail" id="unitDetail"></div>
              </div>
            </div>
          </section>`
        : ''
    }

    ${
      config.sections.floorPlans && config.floorPlans.length > 0
        ? `<section id="planos" class="chapter">
            <div class="container">
              <div class="chapter-head">
                <div class="kicker">03. Planimetría Interactiva</div>
                <h2>Explora cada estancia sobre plano</h2>
                <p>Pulsa en los puntos numerados del plano para conocer la superficie y el diseño interior de cada ambiente.</p>
              </div>
              <div class="split-2">
                <div class="fp-stage" id="fpStage"></div>
                <div class="unit-detail" id="fpDetail"></div>
              </div>
            </div>
          </section>`
        : ''
    }

    ${
      config.sections.gallery && media.galleryItems.length > 0
        ? `<section id="galeria" class="chapter">
            <div class="container">
              <div class="chapter-head">
                <div class="kicker">04. Galería de Visualización</div>
                <h2>Renders arquitectónicos en alta definición</h2>
                <p>Haz clic en cualquier imagen para abrir el visor a pantalla completa.</p>
              </div>
              <div class="bento">${galleryHtml}</div>
            </div>
          </section>`
        : ''
    }

    ${
      config.sections.videos && media.videos.length > 0
        ? `<section id="videos" class="chapter">
            <div class="container">
              <div class="chapter-head">
                <div class="kicker">05. Cine & Recorridos</div>
                <h2>Animaciones cinematográficas del proyecto</h2>
              </div>
              <div class="video-grid">${videosHtml}</div>
            </div>
          </section>`
        : ''
    }

    ${
      config.sections.materialsAndLocation && (media.materialItems.length > 0 || siteMapImg || media.siteGeoSummary)
        ? `<section id="entorno" class="chapter">
            <div class="container">
              <div class="chapter-head">
                <div class="kicker">Materialidad & Emplazamiento</div>
                <h2>Paleta constructiva y contexto real</h2>
              </div>
              ${media.materialItems.length > 0 ? `<div class="mat-grid">${materialsHtml}</div>` : ''}
              ${
                siteMapImg || media.siteGeoSummary
                  ? `<div class="split-2">
                      ${siteMapImg ? `<div class="ba-stage"><img src="${escapeHtml(siteMapImg)}" alt="Plano de emplazamiento" /></div>` : ''}
                      <div class="unit-detail">
                        <div class="kicker">${escapeHtml(media.siteCoordinates || config.locationDisplay)}</div>
                        <h3 style="font-size:20px;margin-bottom:12px">Análisis verificado del entorno</h3>
                        <p style="color:var(--muted);font-size:14px;white-space:pre-line">${escapeHtml(media.siteGeoSummary || 'Ubicación estratégica con acceso directo a servicios, luz mediterránea y privacidad.')}</p>
                      </div>
                    </div>`
                  : ''
              }
            </div>
          </section>`
        : ''
    }

    ${
      config.sections.financing
        ? `<section id="inversion" class="chapter">
            <div class="container">
              <div class="chapter-head">
                <div class="kicker">Simulador de Inversión & Plan de Pagos</div>
                <h2>Calcula tu estructura financiera</h2>
                <p>Ajusta la entrada inicial, el plazo y el tipo de interés para la unidad seleccionada.</p>
              </div>
              <div class="calc-grid">
                <div class="calc-box">
                  <div class="slider-row">
                    <label><span>Entrada inicial</span><strong id="lblDown">30%</strong></label>
                    <input type="range" id="inpDown" min="10" max="80" step="5" value="30" />
                  </div>
                  <div class="slider-row">
                    <label><span>Plazo financiación</span><strong id="lblYears">25 años</strong></label>
                    <input type="range" id="inpYears" min="5" max="35" step="1" value="25" />
                  </div>
                  <div class="slider-row">
                    <label><span>Interés anual (TIN)</span><strong id="lblRate">3.2%</strong></label>
                    <input type="range" id="inpRate" min="1.5" max="7.5" step="0.1" value="3.2" />
                  </div>
                  <div class="spec-grid" id="calcSummary"></div>
                </div>
                <div class="calc-box">
                  <div class="kicker">Calendario de Hitos de Compraventa</div>
                  <div id="milestonesList"></div>
                </div>
              </div>
            </div>
          </section>`
        : ''
    }

    ${
      config.sections.contactForm
        ? `<section id="contacto" class="chapter">
            <div class="container">
              <div class="chapter-head">
                <div class="kicker">Atención Privada · ${escapeHtml(config.agencyName)}</div>
                <h2>${escapeHtml(config.ctaLabel)}</h2>
                <p>${escapeHtml(config.contactEmail)} · ${escapeHtml(config.contactPhone)}</p>
              </div>
              <form id="leadForm" class="form-grid">
                <input type="text" required placeholder="Nombre completo" name="name" />
                <input type="email" required placeholder="Correo electrónico" name="email" />
                <input type="tel" placeholder="Teléfono de contacto" name="phone" />
                <select name="unit" id="leadUnitSelect">
                  ${config.properties.map((p) => `<option value="${escapeHtml(p.name)}">${escapeHtml(p.name)}</option>`).join('')}
                </select>
                <textarea style="grid-column:1/-1" rows="3" placeholder="Comentarios, disponibilidad de horario o solicitud de dossier legal..." name="notes"></textarea>
                <div style="grid-column:1/-1;display:flex;align-items:center;gap:16px">
                  <button type="submit" class="btn-primary">Enviar Solicitud</button>
                  <span id="leadStatus" style="font-size:13px;color:var(--accent)"></span>
                </div>
              </form>
            </div>
          </section>`
        : ''
    }
  </main>

  <footer>
    <div class="container" style="display:flex;justify-content:space-between;flex-wrap:wrap;gap:16px">
      <span>© ${new Date().getFullYear()} ${escapeHtml(config.agencyName)} · ${escapeHtml(config.brandName)}</span>
      <span>${escapeHtml(config.energyRating)} · Imágenes orientativas sujetas a proyecto de ejecución</span>
    </div>
  </footer>

  <div class="lightbox" id="lightbox">
    <button type="button" class="lightbox-close" id="lbClose">Cerrar (Esc)</button>
    <img id="lbImg" src="" alt="Vista ampliada" />
  </div>

  <script type="application/json" id="showcase-data">${safeJsonForScriptTag(safeData)}</script>
  <script>
    (function() {
      const data = JSON.parse(document.getElementById('showcase-data').textContent || '{}');
      const fmtEur = (n) => new Intl.NumberFormat('es-ES', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 }).format(Math.round(n || 0));
      let activeUnitIdx = 0;

      // Before/After Slider
      const baSlider = document.getElementById('baSlider');
      if (baSlider) {
        baSlider.addEventListener('input', () => {
          const v = baSlider.value + '%';
          const wrap = document.getElementById('baBeforeWrap');
          const handle = document.getElementById('baHandle');
          if (wrap) wrap.style.width = v;
          if (handle) handle.style.left = v;
        });
      }

      // Render active property detail & update calculator
      function renderActiveUnit() {
        const unit = (data.properties || [])[activeUnitIdx];
        const detailEl = document.getElementById('unitDetail');
        if (unit && detailEl) {
          detailEl.innerHTML = '';
          const h3 = document.createElement('h3');
          h3.style.fontSize = '24px';
          h3.style.marginBottom = '8px';
          h3.textContent = unit.name;
          const p = document.createElement('p');
          p.style.color = 'var(--muted)';
          p.style.fontSize = '14px';
          p.textContent = unit.summary;

          const grid = document.createElement('div');
          grid.className = 'spec-grid';
          const specs = [
            ['Precio', fmtEur(unit.priceEur)],
            ['Construidos', unit.builtAreaM2 + ' m²'],
            ['Parcela / Ext.', unit.plotOrTerraceM2 + ' m²'],
            ['Dormitorios', String(unit.bedrooms)],
            ['Baños', String(unit.bathrooms)],
            ['Orientación', unit.orientation || 'Sur']
          ];
          specs.forEach(([k, v]) => {
            const b = document.createElement('div');
            b.className = 'spec-box';
            const sm = document.createElement('small');
            sm.textContent = k;
            const st = document.createElement('strong');
            st.textContent = v;
            b.append(sm, st);
            grid.appendChild(b);
          });

          const ul = document.createElement('ul');
          ul.className = 'qualities';
          (unit.highlights || []).forEach((hl, i) => {
            const li = document.createElement('li');
            const num = document.createElement('span');
            num.className = 'q-num';
            num.textContent = '0' + (i + 1) + '.';
            const txt = document.createElement('span');
            txt.textContent = hl;
            li.append(num, txt);
            ul.appendChild(li);
          });

          detailEl.append(h3, p, grid, ul);
        }
        renderCalculator();
      }

      document.querySelectorAll('.unit-card').forEach((btn) => {
        btn.addEventListener('click', () => {
          document.querySelectorAll('.unit-card').forEach((b) => b.classList.remove('active'));
          btn.classList.add('active');
          activeUnitIdx = Number(btn.getAttribute('data-unit-idx') || 0);
          renderActiveUnit();
        });
      });

      // Interactive Floor Plan Hotspots
      const fp = (data.floorPlans || [])[0];
      const fpStage = document.getElementById('fpStage');
      const fpDetail = document.getElementById('fpDetail');
      if (fp && fpStage && fpDetail) {
        const img = document.createElement('img');
        img.src = fp.imageUrl;
        img.alt = fp.title;
        fpStage.appendChild(img);

        const showHotspot = (hs) => {
          fpDetail.innerHTML = '';
          const k = document.createElement('div');
          k.className = 'kicker';
          k.textContent = fp.title + ' · ' + hs.areaM2;
          const h3 = document.createElement('h3');
          h3.style.fontSize = '22px';
          h3.style.marginBottom = '10px';
          h3.textContent = hs.label;
          const desc = document.createElement('p');
          desc.style.color = 'var(--muted)';
          desc.style.fontSize = '14px';
          desc.textContent = hs.description;
          fpDetail.append(k, h3, desc);
        };

        (fp.hotspots || []).forEach((hs, idx) => {
          const dot = document.createElement('button');
          dot.type = 'button';
          dot.className = 'fp-dot';
          dot.style.left = hs.xPercent + '%';
          dot.style.top = hs.yPercent + '%';
          dot.textContent = String(idx + 1);
          dot.addEventListener('click', () => showHotspot(hs));
          fpStage.appendChild(dot);
          if (idx === 0) showHotspot(hs);
        });
      }

      // Live Financing Calculator
      function renderCalculator() {
        const unit = (data.properties || [])[activeUnitIdx];
        const price = unit ? unit.priceEur : 1500000;
        const downPct = Number((document.getElementById('inpDown') || { value: 30 }).value);
        const years = Number((document.getElementById('inpYears') || { value: 25 }).value);
        const rate = Number((document.getElementById('inpRate') || { value: 3.2 }).value);

        const lblDown = document.getElementById('lblDown');
        const lblYears = document.getElementById('lblYears');
        const lblRate = document.getElementById('lblRate');
        if (lblDown) lblDown.textContent = downPct + '%';
        if (lblYears) lblYears.textContent = years + ' años';
        if (lblRate) lblRate.textContent = rate.toFixed(1) + '%';

        const downEur = price * (downPct / 100);
        const principal = Math.max(0, price - downEur);
        const mRate = (rate / 100) / 12;
        const months = years * 12;
        const monthly = mRate > 0 ? (principal * mRate * Math.pow(1 + mRate, months)) / (Math.pow(1 + mRate, months) - 1) : principal / months;

        const sumEl = document.getElementById('calcSummary');
        if (sumEl) {
          sumEl.innerHTML = '';
          [
            ['Cuota mensual est.', fmtEur(monthly) + '/mes'],
            ['Entrada (' + downPct + '%)', fmtEur(downEur)],
            ['Capital financiado', fmtEur(principal)]
          ].forEach(([k, v]) => {
            const b = document.createElement('div');
            b.className = 'spec-box';
            const sm = document.createElement('small'); sm.textContent = k;
            const st = document.createElement('strong'); st.textContent = v;
            b.append(sm, st);
            sumEl.appendChild(b);
          });
        }

        const msEl = document.getElementById('milestonesList');
        if (msEl) {
          msEl.innerHTML = '';
          (data.paymentMilestones || []).forEach((m) => {
            const row = document.createElement('div');
            row.className = 'milestone-row';
            const left = document.createElement('div');
            const strong = document.createElement('strong'); strong.textContent = m.stage + ' (' + m.percentage + '%)';
            const sub = document.createElement('div'); sub.style.fontSize = '11px'; sub.style.color = 'var(--muted)'; sub.textContent = m.timing;
            left.append(strong, sub);
            const right = document.createElement('strong');
            right.style.color = 'var(--accent)';
            right.textContent = fmtEur(price * (m.percentage / 100));
            row.append(left, right);
            msEl.appendChild(row);
          });
        }
      }

      ['inpDown', 'inpYears', 'inpRate'].forEach((id) => {
        const el = document.getElementById(id);
        if (el) el.addEventListener('input', renderCalculator);
      });

      // Lightbox
      const lb = document.getElementById('lightbox');
      const lbImg = document.getElementById('lbImg');
      document.querySelectorAll('.gallery-tile').forEach((tile) => {
        tile.addEventListener('click', () => {
          const idx = Number(tile.getAttribute('data-gallery-idx') || 0);
          const item = (data.gallery || [])[idx];
          if (item && lb && lbImg) {
            lbImg.src = item.imageUrl;
            lb.classList.add('open');
          }
        });
      });
      const closeLb = () => lb && lb.classList.remove('open');
      const lbClose = document.getElementById('lbClose');
      if (lbClose) lbClose.addEventListener('click', closeLb);
      if (lb) lb.addEventListener('click', (e) => { if (e.target === lb) closeLb(); });
      document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeLb(); });

      // Lead Form
      const form = document.getElementById('leadForm');
      if (form) {
        form.addEventListener('submit', (e) => {
          e.preventDefault();
          const st = document.getElementById('leadStatus');
          if (st) st.textContent = 'Solicitud registrada. Nuestro equipo comercial contactará contigo en menos de 24h.';
          form.reset();
        });
      }

      renderActiveUnit();
    })();
  </script>
</body>
</html>`;
}

/**
 * Generates a print-ready A4 Landscape Commercial PDF Dossier HTML (zero external JS, pure CSS @page).
 */
export function buildPrintableDossierHtml(
  config: ProjectShowcaseConfig,
  media: ShowcaseMediaBundle
): string {
  const theme = SHOWCASE_THEME_PRESETS[config.theme] ?? SHOWCASE_THEME_PRESETS.obsidian;
  const accent = sanitizeHexColor(config.accentColor, theme.defaultAccent);
  const heroImg = sanitizeMediaUrl(
    media.heroImageUrl || media.afterRenderImageUrl || media.before3dImageUrl
  );
  const siteImg = sanitizeMediaUrl(media.siteMapImageUrl);
  const minPrice =
    config.properties.length > 0
      ? Math.min(...config.properties.map((p) => p.priceEur).filter((v) => v > 0))
      : 0;
  const maxArea =
    config.properties.length > 0
      ? Math.max(...config.properties.map((p) => p.builtAreaM2).filter((v) => v > 0))
      : 0;

  const propertiesPages = config.properties
    .map((u, idx) => {
      const mort = computeMortgageBreakdown({
        priceEur: u.priceEur,
        builtAreaM2: u.builtAreaM2,
        downPaymentPct: 30,
        annualInterestPct: 3.2,
        years: 25,
      });
      const plan =
        config.floorPlans.find((fp) => fp.propertyUnitId === u.id) ??
        config.floorPlans.find((fp) => !fp.propertyUnitId || fp.propertyUnitId === 'all') ??
        config.floorPlans[0] ??
        null;
      const planImg = plan ? sanitizeMediaUrl(plan.imageUrl) : '';

      return `<section class="page">
        <div class="page-head">
          <div>
            <div class="kicker">UNIDAD 0${idx + 1} · ${escapeHtml(u.typology)}</div>
            <h2>${escapeHtml(u.name)}</h2>
          </div>
          <div class="price-box">
            <div class="price">${escapeHtml(formatEurCurrency(u.priceEur))}</div>
            <div class="sub">${escapeHtml(u.status)} · ${mort.pricePerM2Eur.toLocaleString('es-ES')} €/m²</div>
          </div>
        </div>
        <div class="two-col">
          <div>
            <p class="narrative">${escapeHtml(u.summary)}</p>
            <div class="spec-grid">
              <div class="spec"><small>Sup. Construida</small><strong>${u.builtAreaM2} m²</strong></div>
              <div class="spec"><small>Parcela / Ext.</small><strong>${u.plotOrTerraceM2} m²</strong></div>
              <div class="spec"><small>Distribución</small><strong>${u.bedrooms} dorm · ${u.bathrooms} baños</strong></div>
              <div class="spec"><small>Orientación</small><strong>${escapeHtml(u.orientation || 'Sur')}</strong></div>
              <div class="spec"><small>Planta / Nivel</small><strong>${escapeHtml(u.floorLevel || '—')}</strong></div>
              <div class="spec"><small>Cuota Est. (30% ent.)</small><strong>${escapeHtml(formatEurCurrency(mort.monthlyPaymentEur))}/mes</strong></div>
            </div>
            <h4 class="sub-title">Atributos destacados</h4>
            <ul class="bullet-list">
              ${u.highlights.map((h) => `<li>${escapeHtml(h)}</li>`).join('')}
            </ul>
          </div>
          <div class="visual-col">
            ${
              planImg
                ? `<div class="plan-box"><img src="${escapeHtml(planImg)}" alt="${escapeHtml(plan?.title || 'Plano')}" /><div class="caption">${escapeHtml(plan?.title || 'Planimetría')}</div></div>`
                : heroImg
                  ? `<div class="plan-box"><img src="${escapeHtml(heroImg)}" alt="${escapeHtml(u.name)}" /></div>`
                  : ''
            }
          </div>
        </div>
      </section>`;
    })
    .join('');

  const galleryCells = media.galleryItems
    .slice(0, 4)
    .map((g) => {
      const u = sanitizeMediaUrl(g.imageUrl);
      if (!u) return '';
      return `<div class="gal-item"><img src="${escapeHtml(u)}" alt="${escapeHtml(g.title)}" /><span>${escapeHtml(g.title)} · ${escapeHtml(g.resolution)}</span></div>`;
    })
    .join('');

  const milestonesRows = config.paymentMilestones
    .map(
      (m) =>
        `<tr><td><strong>${escapeHtml(m.stage)}</strong></td><td>${escapeHtml(m.timing)}</td><td class="num">${m.percentage}%</td></tr>`
    )
    .join('');

  return `<!doctype html>
<html lang="es">
<head>
  <meta charset="UTF-8" />
  <title>Dossier Comercial A4 — ${escapeHtml(config.brandName)}</title>
  <link href="https://fonts.googleapis.com/css2?family=DM+Sans:wght@400;500;600;700&family=Playfair+Display:wght@600;700&display=swap" rel="stylesheet" />
  <style>
    @page { size: A4 landscape; margin: 11mm; }
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body { font-family: 'DM Sans', system-ui, sans-serif; color: #16181D; background: #FFFFFF; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    .page { page-break-after: always; min-height: 184mm; display: flex; flex-direction: column; justify-content: space-between; padding: 6mm 4mm; }
    .page:last-child { page-break-after: auto; }
    .cover { position: relative; border-radius: 10px; overflow: hidden; height: 182mm; display: flex; flex-direction: column; justify-content: flex-end; color: #F5F3EE; background: #0E1117; }
    .cover img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; }
    .cover-scrim { position: absolute; inset: 0; background: linear-gradient(180deg, rgba(10,12,16,0.2) 0%, rgba(10,12,16,0.5) 55%, rgba(10,12,16,0.92) 100%); }
    .cover-body { position: relative; z-index: 2; padding: 14mm 14mm 12mm; }
    .kicker { font-size: 9pt; letter-spacing: 0.14em; text-transform: uppercase; color: ${accent}; font-weight: 600; margin-bottom: 6px; }
    .cover .kicker { color: #F3D8A6; }
    h1 { font-family: 'Playfair Display', Georgia, serif; font-size: 30pt; line-height: 1.08; max-width: 78%; margin-bottom: 10px; }
    .cover-sub { font-size: 11pt; color: rgba(255,255,255,0.85); max-width: 68%; margin-bottom: 16px; }
    .cover-kpis { display: grid; grid-template-columns: repeat(4, 1fr); gap: 12px; border-top: 1px solid rgba(255,255,255,0.22); padding-top: 12px; }
    .cover-kpis small { display: block; font-size: 8pt; text-transform: uppercase; letter-spacing: 0.08em; color: rgba(255,255,255,0.7); margin-bottom: 3px; }
    .cover-kpis strong { font-size: 13pt; }
    .page-head { display: flex; justify-content: space-between; align-items: flex-end; border-bottom: 1.5px solid #16181D; padding-bottom: 8px; margin-bottom: 14px; }
    h2 { font-family: 'Playfair Display', Georgia, serif; font-size: 20pt; line-height: 1.15; }
    .price-box { text-align: right; }
    .price { font-size: 18pt; font-weight: 700; color: ${accent}; font-variant-numeric: tabular-nums; }
    .sub { font-size: 9pt; color: #5D636F; }
    .two-col { display: grid; grid-template-columns: 1fr 1.1fr; gap: 18px; flex: 1; align-items: start; }
    .narrative { font-size: 10pt; line-height: 1.55; color: #374151; margin-bottom: 12px; }
    .spec-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; margin-bottom: 12px; }
    .spec { border: 1px solid #E5E7EB; border-radius: 6px; padding: 8px; background: #F9FAFB; }
    .spec small { display: block; font-size: 7.5pt; text-transform: uppercase; color: #6B7280; margin-bottom: 2px; }
    .spec strong { font-size: 10.5pt; }
    .sub-title { font-size: 9.5pt; text-transform: uppercase; letter-spacing: 0.08em; color: #16181D; margin-bottom: 6px; }
    .bullet-list { list-style: none; display: grid; gap: 5px; font-size: 9.5pt; color: #374151; }
    .bullet-list li::before { content: "— "; color: ${accent}; font-weight: 700; }
    .plan-box { border: 1px solid #DDD7CC; border-radius: 8px; overflow: hidden; background: #F7F5F0; }
    .plan-box img { width: 100%; height: 128mm; object-fit: contain; display: block; }
    .caption { padding: 6px 10px; font-size: 8.5pt; color: #5D636F; border-top: 1px solid #E5E7EB; background: #FFFFFF; }
    .gal-grid { display: grid; grid-template-columns: repeat(2, 1fr); gap: 10px; flex: 1; }
    .gal-item { border: 1px solid #E5E7EB; border-radius: 6px; overflow: hidden; display: flex; flex-direction: column; }
    .gal-item img { width: 100%; height: 68mm; object-fit: cover; display: block; }
    .gal-item span { padding: 5px 8px; font-size: 8.5pt; color: #4B5563; }
    table { width: 100%; border-collapse: collapse; font-size: 9.5pt; margin-top: 6px; }
    th, td { border-bottom: 1px solid #E5E7EB; padding: 7px 6px; text-align: left; }
    th { font-size: 8pt; text-transform: uppercase; color: #6B7280; background: #F9FAFB; }
    .num { text-align: right; font-weight: 700; color: ${accent}; }
    .contact-bar { margin-top: 14px; padding: 12px 16px; border-radius: 8px; background: #16181D; color: #F5F3EE; display: flex; justify-content: space-between; align-items: center; font-size: 9.5pt; }
  </style>
</head>
<body>
  <section class="page">
    <div class="cover">
      ${heroImg ? `<img src="${escapeHtml(heroImg)}" alt="${escapeHtml(config.brandName)}" />` : ''}
      <div class="cover-scrim"></div>
      <div class="cover-body">
        <div class="kicker">${escapeHtml(config.brandName)} · ${escapeHtml(config.locationDisplay || 'Dossier Privado')}</div>
        <h1>${escapeHtml(config.headline)}</h1>
        <p class="cover-sub">${escapeHtml(config.subheadline)}</p>
        <div class="cover-kpis">
          <div><small>Precio desde</small><strong>${minPrice > 0 ? escapeHtml(formatEurCurrency(minPrice)) : 'Bajo consulta'}</strong></div>
          <div><small>Superficie hasta</small><strong>${maxArea > 0 ? `${maxArea} m²` : 'A medida'}</strong></div>
          <div><small>Unidades</small><strong>${config.properties.length} ${config.properties.length === 1 ? 'Propiedad' : 'Propiedades'}</strong></div>
          <div><small>Entrega estimada</small><strong>${escapeHtml(config.deliveryEstimate || 'Consultar')}</strong></div>
        </div>
      </div>
    </div>
  </section>

  ${propertiesPages}

  <section class="page">
    <div class="page-head">
      <div>
        <div class="kicker">MEMORIA DE CALIDADES, GALERÍA & CONDICIONES</div>
        <h2>Arquitectura, acabados y plan de pagos</h2>
      </div>
      <div class="sub">${escapeHtml(config.energyRating || '')}</div>
    </div>
    <div class="two-col">
      <div>
        ${config.architecturalNarrative ? `<p class="narrative">${escapeHtml(config.architecturalNarrative)}</p>` : ''}
        <h4 class="sub-title">Memoria de calidades</h4>
        <ul class="bullet-list" style="margin-bottom: 14px;">
          ${config.qualitiesList.slice(0, 8).map((q) => `<li>${escapeHtml(q)}</li>`).join('')}
        </ul>
        <h4 class="sub-title">Calendario de pagos</h4>
        <table>
          <thead><tr><th>Hito</th><th>Momento</th><th class="num">%</th></tr></thead>
          <tbody>${milestonesRows}</tbody>
        </table>
      </div>
      <div>
        ${galleryCells ? `<div class="gal-grid">${galleryCells}</div>` : siteImg ? `<div class="plan-box"><img src="${escapeHtml(siteImg)}" alt="Emplazamiento" /></div>` : ''}
      </div>
    </div>
    <div class="contact-bar">
      <div><strong>${escapeHtml(config.agencyName || config.brandName)}</strong> · Atención comercial privada</div>
      <div>${escapeHtml(config.contactEmail)} ${config.contactPhone ? `· ${escapeHtml(config.contactPhone)}` : ''}</div>
    </div>
  </section>
</body>
</html>`;
}

/**
 * Triggers native browser Print-to-PDF via an invisible sandboxed iframe (never uses window.open).
 */
export function printHtmlViaHiddenIframe(html: string): void {
  const iframe = document.createElement('iframe');
  iframe.style.position = 'fixed';
  iframe.style.right = '0';
  iframe.style.bottom = '0';
  iframe.style.width = '0';
  iframe.style.height = '0';
  iframe.style.border = '0';
  iframe.setAttribute('aria-hidden', 'true');
  document.body.appendChild(iframe);

  const win = iframe.contentWindow;
  if (!win) {
    iframe.remove();
    return;
  }
  win.document.open();
  win.document.write(html);
  win.document.close();

  const cleanup = () => {
    window.setTimeout(() => iframe.remove(), 1200);
  };
  win.addEventListener('afterprint', cleanup, { once: true });
  window.setTimeout(() => {
    try {
      win.focus();
      win.print();
    } finally {
      cleanup();
    }
  }, 450);
}

/**
 * Packages the interactive sales website as a hosting-ready ZIP bundle
 * (`index.html` + `/assets/*` images & videos with relative URLs).
 */
export async function buildShowcaseZipBlob(
  config: ProjectShowcaseConfig,
  media: ShowcaseMediaBundle
): Promise<Blob> {
  const JSZipMod = await import('jszip');
  const JSZip = JSZipMod.default;
  const zip = new JSZip();
  const assetsFolder = zip.folder('assets');

  let assetCounter = 1;
  const urlToRelPath = new Map<string, string>();

  const packAsset = async (
    url: string | null | undefined,
    prefix: string
  ): Promise<string | null> => {
    if (!url) return null;
    const cached = urlToRelPath.get(url);
    if (cached) return cached;
    if (!url.startsWith('blob:') && !url.startsWith('data:')) {
      return sanitizeMediaUrl(url) || null;
    }
    try {
      const resp = await fetch(url);
      const blob = await resp.blob();
      const mime = blob.type || 'image/jpeg';
      const ext = mime.includes('png')
        ? 'png'
        : mime.includes('webp')
          ? 'webp'
          : mime.includes('mp4')
            ? 'mp4'
            : mime.includes('webm')
              ? 'webm'
              : 'jpg';
      const fileName = `${prefix}-${assetCounter++}.${ext}`;
      assetsFolder?.file(fileName, blob);
      const rel = `./assets/${fileName}`;
      urlToRelPath.set(url, rel);
      return rel;
    } catch {
      return null;
    }
  };

  const heroImageUrl = await packAsset(media.heroImageUrl, 'hero');
  const before3dImageUrl = await packAsset(media.before3dImageUrl, 'before3d');
  const afterRenderImageUrl = await packAsset(media.afterRenderImageUrl, 'after');
  const variantCompareLeftUrl = await packAsset(media.variantCompareLeftUrl, 'variant-a');
  const variantCompareRightUrl = await packAsset(media.variantCompareRightUrl, 'variant-b');
  const siteMapImageUrl = await packAsset(media.siteMapImageUrl, 'sitemap');

  const galleryItems = (
    await Promise.all(
      media.galleryItems.map(async (g, i) => {
        const rel = await packAsset(g.imageUrl, `gallery-${i + 1}`);
        return rel ? { ...g, imageUrl: rel } : null;
      })
    )
  ).filter((x): x is NonNullable<typeof x> => Boolean(x));

  const materialItems = (
    await Promise.all(
      media.materialItems.map(async (m, i) => {
        const rel = await packAsset(m.imageUrl, `material-${i + 1}`);
        return rel ? { ...m, imageUrl: rel } : null;
      })
    )
  ).filter((x): x is NonNullable<typeof x> => Boolean(x));

  const videos = (
    await Promise.all(
      media.videos.map(async (v, i) => {
        const rel = await packAsset(v.videoUrl, `video-${i + 1}`);
        return rel ? { ...v, videoUrl: rel } : null;
      })
    )
  ).filter((x): x is NonNullable<typeof x> => Boolean(x));

  const floorPlans = await Promise.all(
    config.floorPlans.map(async (fp, i) => {
      const rel = await packAsset(fp.imageUrl, `plan-${i + 1}`);
      return { ...fp, imageUrl: rel || '' };
    })
  );

  const html = buildStandaloneShowcaseHtml(
    { ...config, floorPlans },
    {
      heroImageUrl,
      before3dImageUrl,
      afterRenderImageUrl,
      variantCompareLeftUrl,
      variantCompareRightUrl,
      galleryItems,
      materialItems,
      siteMapImageUrl,
      siteGeoSummary: media.siteGeoSummary,
      siteCoordinates: media.siteCoordinates,
      siteSources: media.siteSources,
      videos,
    }
  );

  zip.file('index.html', html);
  zip.file(
    'README.txt',
    `Web Comercial Interactiva — ${config.brandName}\nSube el contenido de esta carpeta (index.html + carpeta assets/) a cualquier hosting estático (Netlify, Vercel, Cloud Storage o servidor web).\n`
  );

  return zip.generateAsync({ type: 'blob' });
}

export type ShowcaseSerializedAssetKind =
  | 'hero'
  | 'base_3d'
  | 'render'
  | 'floor_plan'
  | 'material'
  | 'site_map'
  | 'video';

export interface ShowcaseSerializedAsset {
  id: string;
  kind: ShowcaseSerializedAssetKind;
  name: string;
  mimeType: string;
  width: number | null;
  height: number | null;
  originalSizeBytes: number | null;
  uri: string;
  embedded: boolean;
}

export interface ShowcaseReactTemplatePayload {
  schemaVersion: '1.0.0';
  templateTarget: 'react-archviz-showcase';
  exportedAt: string;
  serializationOptions: {
    embedAssetsAsDataUrls: boolean;
    includeVideos: boolean;
    maxImageLongSide: number;
  };
  projectMetadata: {
    projectId: string;
    projectName: string;
    createdAt: string;
    updatedAt: string;
    resolution: ResolutionMode;
    thinkingLevel: ThinkingLevelKey;
    renderParams: RenderParams;
    totalIterations: number;
    publishedShowcaseId: string | null;
    sourcePdfName: string | null;
    geoContext: {
      label: string;
      lat: number;
      lng: number;
      groundingSummary: string;
      suggestedVegetation: string | null;
      sources: Array<{ title: string; uri: string }>;
    } | null;
    iterationsCatalog: Array<{
      id: string;
      versionNumber: number;
      resolution: ResolutionMode;
      aspectRatio: string;
      lightingScenario: string;
      focalLength: string;
      atmosphere: string;
      isFavorite: boolean;
      createdAt: string;
      assetId: string | null;
    }>;
  };
  theme: {
    id: ShowcaseThemeId;
    name: string;
    typography: ProjectShowcaseConfig['typography'];
    accentColor: string;
    tokens: {
      bg: string;
      surface: string;
      surfaceAlt: string;
      border: string;
      text: string;
      muted: string;
      buttonText: string;
      isDark: boolean;
      displayFont: string;
      bodyFont: string;
      monoFont: string;
    };
  };
  content: {
    brandName: string;
    headline: string;
    subheadline: string;
    locationDisplay: string;
    architecturalNarrative: string;
    deliveryEstimate: string;
    energyRating: string;
    qualitiesList: string[];
    contact: {
      agencyName: string;
      email: string;
      phone: string;
      ctaLabel: string;
    };
  };
  sections: Required<ShowcaseSectionVisibility>;
  hero: {
    assetId: string | null;
    imageUrl: string | null;
    iterationId: string | null;
  };
  comparators: {
    beforeAfter: {
      enabled: boolean;
      beforeAssetId: string | null;
      afterAssetId: string | null;
      beforeImageUrl: string | null;
      afterImageUrl: string | null;
      beforeLabel: string;
      afterLabel: string;
    };
    variantCompare: {
      enabled: boolean;
      leftAssetId: string | null;
      rightAssetId: string | null;
      leftImageUrl: string | null;
      rightImageUrl: string | null;
      leftLabel: string;
      rightLabel: string;
      leftIterationId: string | null;
      rightIterationId: string | null;
    };
  };
  properties: ShowcasePropertyUnit[];
  paymentMilestones: ShowcasePaymentMilestone[];
  floorPlans: Array<{
    id: string;
    title: string;
    subtitle: string;
    propertyUnitId: string | null;
    assetId: string | null;
    imageUrl: string;
    hotspots: ShowcaseFloorPlanHotspot[];
  }>;
  gallery: Array<{
    id: string;
    title: string;
    subtitle: string;
    resolution: string;
    assetId: string | null;
    imageUrl: string;
  }>;
  materials: Array<{
    id: string;
    title: string;
    roleLabel: string;
    zoneGroup: string;
    paletteHexes: string[];
    assetId: string | null;
    imageUrl: string;
  }>;
  location: {
    coordinates: string | null;
    geoSummary: string | null;
    siteMapAssetId: string | null;
    siteMapImageUrl: string | null;
    sources: Array<{ title: string; uri: string }>;
  };
  videos: Array<{
    id: string;
    title: string;
    caption: string;
    mimeType: string;
    durationLabel: string | null;
    assetId: string | null;
    videoUrl: string;
  }>;
  assets: Record<string, ShowcaseSerializedAsset>;
}

export interface ShowcaseReactTemplateStats {
  assetCount: number;
  embeddedAssetCount: number;
  floorPlanCount: number;
  hotspotCount: number;
  propertyCount: number;
  galleryCount: number;
  materialCount: number;
  videoCount: number;
  byteSize: number;
}

function inferMimeTypeFromUri(uri: string, fallback: string): string {
  const match = /^data:([^;,]+)/i.exec(uri);
  if (match && match[1]) return match[1];
  if (/\.png(\?|$)/i.test(uri)) return 'image/png';
  if (/\.webp(\?|$)/i.test(uri)) return 'image/webp';
  if (/\.webm(\?|$)/i.test(uri)) return 'video/webm';
  if (/\.mp4(\?|$)/i.test(uri)) return 'video/mp4';
  return fallback;
}

function extensionForMime(mimeType: string): string {
  if (mimeType.includes('png')) return 'png';
  if (mimeType.includes('webp')) return 'webp';
  if (mimeType.includes('webm')) return 'webm';
  if (mimeType.includes('mp4')) return 'mp4';
  return 'jpg';
}

function sanitizeSafeExternalUri(uri: string | null | undefined): string {
  if (!uri) return '';
  const trimmed = uri.trim();
  if (trimmed.startsWith('https://') || trimmed.startsWith('http://')) {
    return trimmed;
  }
  return '';
}

function safeIsoTimestamp(ts: number | null | undefined): string {
  const num = typeof ts === 'number' && Number.isFinite(ts) && ts > 0 ? ts : Date.now();
  return new Date(num).toISOString();
}

/**
 * Converts the active StudioProject, its ShowcaseConfig, iterations, floor plans,
 * and resolved media bundle into a strongly-typed, versioned, XSS-safe JSON structure
 * ready to hydrate an external interactive React website template.
 */
export function buildReactTemplateShowcasePayload(input: {
  project: StudioProject;
  config: ProjectShowcaseConfig;
  media: ShowcaseMediaBundle;
  iterations: RenderIteration[];
  assetsMap?: Record<string, StoredAsset>;
  floorPlanImageUrlsById?: Record<string, string>;
  embedAssetsAsDataUrls?: boolean;
  includeVideos?: boolean;
  maxImageLongSide?: number;
  exportedAtIso?: string;
}): ShowcaseReactTemplatePayload {
  const {
    project,
    config,
    media,
    iterations,
    assetsMap = {},
    floorPlanImageUrlsById = {},
    embedAssetsAsDataUrls = true,
    includeVideos = false,
    maxImageLongSide = 1600,
  } = input;

  const themePreset = SHOWCASE_THEME_PRESETS[config.theme] ?? SHOWCASE_THEME_PRESETS.obsidian;
  const accentColor = sanitizeHexColor(config.accentColor, themePreset.defaultAccent);

  const assetsRegistry: Record<string, ShowcaseSerializedAsset> = {};
  const uriToAssetId = new Map<string, string>();
  let autoAssetCounter = 1;

  const registerAsset = (params: {
    preferredId?: string | null;
    kind: ShowcaseSerializedAssetKind;
    name: string;
    rawUri: string | null | undefined;
    fallbackMime: string;
    storedAsset?: StoredAsset | null;
  }): { assetId: string | null; uri: string | null } => {
    const cleanUri = sanitizeMediaUrl(params.rawUri);
    if (!cleanUri) return { assetId: null, uri: null };

    const existingId = uriToAssetId.get(cleanUri);
    if (existingId && assetsRegistry[existingId]) {
      return { assetId: existingId, uri: assetsRegistry[existingId].uri };
    }

    const mimeType =
      params.storedAsset?.mimeType || inferMimeTypeFromUri(cleanUri, params.fallbackMime);
    const slugId = (params.preferredId || `${params.kind}-${autoAssetCounter++}`)
      .replace(/[^a-zA-Z0-9._-]/g, '-');
    const assetId = assetsRegistry[slugId] ? `${slugId}-${autoAssetCounter++}` : slugId;

    const finalUri =
      !embedAssetsAsDataUrls && (cleanUri.startsWith('data:') || cleanUri.startsWith('blob:'))
        ? `./assets/${assetId}.${extensionForMime(mimeType)}`
        : cleanUri;

    assetsRegistry[assetId] = {
      id: assetId,
      kind: params.kind,
      name: params.name,
      mimeType,
      width: params.storedAsset?.width ?? null,
      height: params.storedAsset?.height ?? null,
      originalSizeBytes: params.storedAsset?.originalSizeBytes ?? null,
      uri: finalUri,
      embedded: finalUri.startsWith('data:'),
    };
    uriToAssetId.set(cleanUri, assetId);
    return { assetId, uri: finalUri };
  };

  const sortedIters = [...iterations].sort((a, b) => b.versionNumber - a.versionNumber);
  const iterById = new Map(sortedIters.map((it) => [it.id, it]));
  const refById = new Map(project.references.map((r) => [r.id, r]));

  const heroIter =
    (config.heroIterationId ? iterById.get(config.heroIterationId) : null) ??
    sortedIters.find((it) => it.isFavorite) ??
    sortedIters[0] ??
    null;

  const heroStored = heroIter
    ? assetsMap[heroIter.outputAssetId] ?? null
    : project.baseAssetId
      ? assetsMap[project.baseAssetId] ?? null
      : null;

  const heroReg = registerAsset({
    preferredId: heroStored?.id || 'hero-image',
    kind: 'hero',
    name: heroStored?.name || `${project.name} Hero`,
    rawUri: media.heroImageUrl || media.afterRenderImageUrl || media.before3dImageUrl,
    fallbackMime: 'image/jpeg',
    storedAsset: heroStored,
  });

  const baseStored = project.baseAssetId ? assetsMap[project.baseAssetId] ?? null : null;
  const beforeReg = registerAsset({
    preferredId: baseStored?.id || 'base-3d',
    kind: 'base_3d',
    name: baseStored?.name || `${project.name} Base 3D`,
    rawUri: media.before3dImageUrl,
    fallbackMime: 'image/jpeg',
    storedAsset: baseStored,
  });

  const afterReg = registerAsset({
    preferredId: heroStored?.id || 'after-render',
    kind: 'render',
    name: heroStored?.name || `${project.name} Render Final`,
    rawUri: media.afterRenderImageUrl || media.heroImageUrl,
    fallbackMime: 'image/jpeg',
    storedAsset: heroStored,
  });

  const leftIter = config.variantCompareLeftId
    ? iterById.get(config.variantCompareLeftId) ?? null
    : null;
  const rightIter = config.variantCompareRightId
    ? iterById.get(config.variantCompareRightId) ?? null
    : null;

  const variantLeftReg = registerAsset({
    preferredId: leftIter?.outputAssetId || 'variant-left',
    kind: 'render',
    name: config.variantCompareLeftLabel || 'Variante A',
    rawUri: media.variantCompareLeftUrl,
    fallbackMime: 'image/jpeg',
    storedAsset: leftIter ? assetsMap[leftIter.outputAssetId] ?? null : null,
  });

  const variantRightReg = registerAsset({
    preferredId: rightIter?.outputAssetId || 'variant-right',
    kind: 'render',
    name: config.variantCompareRightLabel || 'Variante B',
    rawUri: media.variantCompareRightUrl,
    fallbackMime: 'image/jpeg',
    storedAsset: rightIter ? assetsMap[rightIter.outputAssetId] ?? null : null,
  });

  const gallery = media.galleryItems.map((item, idx) => {
    const matchedIter = iterById.get(item.id) ?? null;
    const stored = matchedIter ? assetsMap[matchedIter.outputAssetId] ?? null : null;
    const reg = registerAsset({
      preferredId: stored?.id || `gallery-${item.id || idx + 1}`,
      kind: 'render',
      name: stored?.name || item.title,
      rawUri: item.imageUrl,
      fallbackMime: 'image/jpeg',
      storedAsset: stored,
    });
    return {
      id: item.id,
      title: item.title,
      subtitle: item.subtitle,
      resolution: item.resolution,
      assetId: reg.assetId,
      imageUrl: reg.uri || '',
    };
  });

  const materials = media.materialItems.map((mat, idx) => {
    const matchedRef = refById.get(mat.id) ?? null;
    const stored = matchedRef ? assetsMap[matchedRef.assetId] ?? null : null;
    const reg = registerAsset({
      preferredId: stored?.id || `material-${mat.id || idx + 1}`,
      kind: 'material',
      name: stored?.name || mat.title,
      rawUri: mat.imageUrl,
      fallbackMime: 'image/jpeg',
      storedAsset: stored,
    });
    return {
      id: mat.id,
      title: mat.title,
      roleLabel: mat.roleLabel,
      zoneGroup: matchedRef?.zoneGroup ?? 'General',
      paletteHexes: mat.paletteHexes.map((hex) => sanitizeHexColor(hex, '#888888')),
      assetId: reg.assetId,
      imageUrl: reg.uri || '',
    };
  });

  const floorPlans = config.floorPlans.map((fp, idx) => {
    const resolvedUri = floorPlanImageUrlsById[fp.id] ?? fp.imageUrl;
    const reg = registerAsset({
      preferredId: `floorplan-${fp.id || idx + 1}`,
      kind: 'floor_plan',
      name: fp.title || `Plano ${idx + 1}`,
      rawUri: resolvedUri,
      fallbackMime: 'image/png',
    });
    return {
      id: fp.id,
      title: fp.title,
      subtitle: fp.subtitle,
      propertyUnitId: fp.propertyUnitId ?? null,
      assetId: reg.assetId,
      imageUrl: reg.uri || '',
      hotspots: fp.hotspots.map((hs) => ({
        id: hs.id,
        label: hs.label,
        areaM2: hs.areaM2,
        xPercent: Math.max(0, Math.min(100, Number(hs.xPercent) || 0)),
        yPercent: Math.max(0, Math.min(100, Number(hs.yPercent) || 0)),
        description: hs.description,
      })),
    };
  });

  const siteMapStored = project.siteMap ? assetsMap[project.siteMap.assetId] ?? null : null;
  const siteMapReg = registerAsset({
    preferredId: siteMapStored?.id || 'site-map',
    kind: 'site_map',
    name: siteMapStored?.name || 'Plano de Emplazamiento',
    rawUri: media.siteMapImageUrl,
    fallbackMime: 'image/jpeg',
    storedAsset: siteMapStored,
  });

  const videos = (includeVideos ? media.videos : media.videos.map((v) => ({ ...v }))).map(
    (vid, idx) => {
      const reg = registerAsset({
        preferredId: `video-${vid.id || idx + 1}`,
        kind: 'video',
        name: vid.title || `Vídeo ${idx + 1}`,
        rawUri: includeVideos ? vid.videoUrl : `./assets/video-${idx + 1}.${extensionForMime(vid.mimeType || 'video/mp4')}`,
        fallbackMime: vid.mimeType || 'video/mp4',
      });
      return {
        id: vid.id,
        title: vid.title,
        caption: vid.caption,
        mimeType: vid.mimeType || 'video/mp4',
        durationLabel: vid.durationLabel ?? null,
        assetId: reg.assetId,
        videoUrl: reg.uri || '',
      };
    }
  );

  const sanitizedSiteSources = (media.siteSources || [])
    .map((s) => ({ title: s.title, uri: sanitizeSafeExternalUri(s.uri) }))
    .filter((s) => Boolean(s.title));

  const iterationsCatalog = sortedIters.map((it) => {
    const galleryMatch = gallery.find((g) => g.id === it.id);
    return {
      id: it.id,
      versionNumber: it.versionNumber,
      resolution: it.resolution,
      aspectRatio: it.aspectRatio,
      lightingScenario: it.paramsSnapshot.lightingScenario,
      focalLength: it.paramsSnapshot.focalLength,
      atmosphere: it.paramsSnapshot.atmosphere,
      isFavorite: it.isFavorite,
      createdAt: safeIsoTimestamp(it.createdAt),
      assetId: galleryMatch?.assetId ?? (heroIter?.id === it.id ? heroReg.assetId : null),
    };
  });

  return {
    schemaVersion: '1.0.0',
    templateTarget: 'react-archviz-showcase',
    exportedAt: input.exportedAtIso || new Date().toISOString(),
    serializationOptions: {
      embedAssetsAsDataUrls,
      includeVideos,
      maxImageLongSide,
    },
    projectMetadata: {
      projectId: project.id,
      projectName: project.name,
      createdAt: safeIsoTimestamp(project.createdAt),
      updatedAt: safeIsoTimestamp(project.updatedAt),
      resolution: project.resolution,
      thinkingLevel: project.thinkingLevel,
      renderParams: {
        ...project.params,
        selectedPaletteHexes: project.params.selectedPaletteHexes.map((hex) =>
          sanitizeHexColor(hex, '#888888')
        ),
      },
      totalIterations: iterations.length,
      publishedShowcaseId: config.publishedShowcaseId ?? null,
      sourcePdfName: config.sourcePdfName ?? null,
      geoContext: project.siteGeoContext
        ? {
            label: project.siteGeoContext.label,
            lat: project.siteGeoContext.lat,
            lng: project.siteGeoContext.lng,
            groundingSummary: project.siteGeoContext.groundingSummary,
            suggestedVegetation: project.siteGeoContext.suggestedVegetation ?? null,
            sources: (project.siteGeoContext.sources || []).map((s) => ({
              title: s.title,
              uri: sanitizeSafeExternalUri(s.uri),
            })),
          }
        : null,
      iterationsCatalog,
    },
    theme: {
      id: config.theme,
      name: themePreset.name,
      typography: config.typography,
      accentColor,
      tokens: {
        bg: themePreset.bg,
        surface: themePreset.surface,
        surfaceAlt: themePreset.surfaceAlt,
        border: themePreset.border,
        text: themePreset.text,
        muted: themePreset.muted,
        buttonText: themePreset.buttonText,
        isDark: themePreset.isDark,
        displayFont:
          config.typography === 'editorial'
            ? "'Playfair Display', Georgia, serif"
            : "'Plus Jakarta Sans', system-ui, sans-serif",
        bodyFont: "'DM Sans', 'Plus Jakarta Sans', system-ui, sans-serif",
        monoFont: "'JetBrains Mono', monospace",
      },
    },
    content: {
      brandName: config.brandName,
      headline: config.headline,
      subheadline: config.subheadline,
      locationDisplay: config.locationDisplay,
      architecturalNarrative: config.architecturalNarrative,
      deliveryEstimate: config.deliveryEstimate,
      energyRating: config.energyRating,
      qualitiesList: [...config.qualitiesList],
      contact: {
        agencyName: config.agencyName,
        email: config.contactEmail,
        phone: config.contactPhone,
        ctaLabel: config.ctaLabel,
      },
    },
    sections: {
      beforeAfter: config.sections.beforeAfter,
      variantCompare: config.sections.variantCompare ?? Boolean(variantLeftReg.uri && variantRightReg.uri),
      properties: config.sections.properties,
      floorPlans: config.sections.floorPlans,
      gallery: config.sections.gallery,
      videos: config.sections.videos,
      materialsAndLocation: config.sections.materialsAndLocation,
      financing: config.sections.financing,
      contactForm: config.sections.contactForm,
    },
    hero: {
      assetId: heroReg.assetId,
      imageUrl: heroReg.uri,
      iterationId: heroIter?.id ?? null,
    },
    comparators: {
      beforeAfter: {
        enabled: config.sections.beforeAfter && Boolean(beforeReg.uri && afterReg.uri),
        beforeAssetId: beforeReg.assetId,
        afterAssetId: afterReg.assetId,
        beforeImageUrl: beforeReg.uri,
        afterImageUrl: afterReg.uri,
        beforeLabel: 'Proyecto 3D',
        afterLabel: 'Render Final',
      },
      variantCompare: {
        enabled:
          (config.sections.variantCompare ?? true) &&
          Boolean(variantLeftReg.uri && variantRightReg.uri),
        leftAssetId: variantLeftReg.assetId,
        rightAssetId: variantRightReg.assetId,
        leftImageUrl: variantLeftReg.uri,
        rightImageUrl: variantRightReg.uri,
        leftLabel: config.variantCompareLeftLabel || 'Opción A',
        rightLabel: config.variantCompareRightLabel || 'Opción B',
        leftIterationId: config.variantCompareLeftId ?? null,
        rightIterationId: config.variantCompareRightId ?? null,
      },
    },
    properties: config.properties.map((u) => ({
      ...u,
      highlights: [...u.highlights],
    })),
    paymentMilestones: config.paymentMilestones.map((m) => ({ ...m })),
    floorPlans,
    gallery,
    materials,
    location: {
      coordinates: media.siteCoordinates,
      geoSummary: media.siteGeoSummary,
      siteMapAssetId: siteMapReg.assetId,
      siteMapImageUrl: siteMapReg.uri,
      sources: sanitizedSiteSources,
    },
    videos,
    assets: assetsRegistry,
  };
}

/**
 * Serializes a ShowcaseReactTemplatePayload to UTF-8 JSON string.
 */
export function serializeReactTemplateShowcaseJson(
  payload: ShowcaseReactTemplatePayload,
  pretty = true
): string {
  return JSON.stringify(payload, null, pretty ? 2 : 0);
}

/**
 * Computes summary counters and exact UTF-8 byte size for UI inspection before download.
 */
export function computeReactTemplatePayloadStats(
  payload: ShowcaseReactTemplatePayload,
  serializedJson: string
): ShowcaseReactTemplateStats {
  const assetList = Object.values(payload.assets);
  const hotspotCount = payload.floorPlans.reduce((sum, fp) => sum + fp.hotspots.length, 0);
  const byteSize =
    typeof TextEncoder !== 'undefined'
      ? new TextEncoder().encode(serializedJson).length
      : serializedJson.length;
  return {
    assetCount: assetList.length,
    embeddedAssetCount: assetList.filter((a) => a.embedded).length,
    floorPlanCount: payload.floorPlans.length,
    hotspotCount,
    propertyCount: payload.properties.length,
    galleryCount: payload.gallery.length,
    materialCount: payload.materials.length,
    videoCount: payload.videos.length,
    byteSize,
  };
}

/**
 * Produces a lightweight, browser-safe JSON preview string that compacts large inline
 * base64 Data URLs into readable size badges while preserving 100% of structural keys.
 */
export function buildReactTemplatePreviewJson(
  payload: ShowcaseReactTemplatePayload,
  pretty = true
): string {
  return JSON.stringify(
    payload,
    (_key, value) => {
      if (typeof value === 'string' && value.startsWith('data:') && value.length > 140) {
        const commaIdx = value.indexOf(',');
        const header = commaIdx > 0 ? value.slice(0, commaIdx + 1) : 'data:';
        const approxKb = Math.max(1, Math.round(((value.length - header.length) * 0.75) / 1024));
        return `${header}<base64 ~${approxKb} KB>`;
      }
      return value;
    },
    pretty ? 2 : 0
  );
}

/**
 * Generates a crisp architectural 2D floor-plan blueprint PNG dataURL locally (0 tokens)
 * with scale bar, room labels, and 1m metric grid for immediate interactive showcase demos.
 */
export function createBuiltInDemoFloorPlanDataUrl(): {
  dataUrl: string;
  aspectRatio: number;
  worldWidthMeters: number;
} {
  const worldW = 16;
  const worldH = 12.8;
  const aspectRatio = worldW / worldH;
  const w = 1280;
  const h = Math.round(w / aspectRatio);

  if (typeof document === 'undefined') {
    return { dataUrl: '', aspectRatio, worldWidthMeters: worldW };
  }

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    return { dataUrl: '', aspectRatio, worldWidthMeters: worldW };
  }

  const pxPerM = w / worldW;
  const toPxX = (mx: number) => (mx + worldW * 0.5) * pxPerM;
  const toPxY = (mz: number) => (mz + worldH * 0.5) * pxPerM;

  ctx.fillStyle = '#F7F5F0';
  ctx.fillRect(0, 0, w, h);

  ctx.strokeStyle = 'rgba(100, 116, 139, 0.14)';
  ctx.lineWidth = 1;
  for (let gx = -Math.floor(worldW / 2); gx <= Math.floor(worldW / 2); gx++) {
    const px = toPxX(gx);
    ctx.beginPath();
    ctx.moveTo(px, 0);
    ctx.lineTo(px, h);
    ctx.stroke();
  }
  for (let gz = -Math.floor(worldH / 2); gz <= Math.floor(worldH / 2); gz++) {
    const py = toPxY(gz);
    ctx.beginPath();
    ctx.moveTo(0, py);
    ctx.lineTo(w, py);
    ctx.stroke();
  }

  ctx.fillStyle = 'rgba(226, 220, 210, 0.35)';
  ctx.fillRect(toPxX(-6.5), toPxY(-4.2), 13 * pxPerM, 8.4 * pxPerM);
  ctx.fillStyle = 'rgba(205, 189, 168, 0.32)';
  ctx.fillRect(toPxX(-6.5), toPxY(4.2), 13 * pxPerM, 2.2 * pxPerM);

  const t = 0.28;
  const innerT = 0.18;
  const segments: Array<{
    x1: number;
    z1: number;
    x2: number;
    z2: number;
    thickness: number;
    kind: 'wall' | 'window' | 'door' | 'box';
  }> = [
    { x1: -6.5, z1: -4.2, x2: 6.5, z2: -4.2, thickness: t, kind: 'wall' },
    { x1: -6.5, z1: -4.2, x2: -6.5, z2: -0.6, thickness: t, kind: 'wall' },
    { x1: -6.5, z1: -0.6, x2: -6.5, z2: 1.0, thickness: t, kind: 'door' },
    { x1: -6.5, z1: 1.0, x2: -6.5, z2: 4.2, thickness: t, kind: 'wall' },
    { x1: 6.5, z1: -4.2, x2: 6.5, z2: 0.4, thickness: t, kind: 'wall' },
    { x1: 6.5, z1: 0.4, x2: 6.5, z2: 2.8, thickness: t, kind: 'window' },
    { x1: 6.5, z1: 2.8, x2: 6.5, z2: 4.2, thickness: t, kind: 'wall' },
    { x1: -6.5, z1: 4.2, x2: -4.2, z2: 4.2, thickness: t, kind: 'wall' },
    { x1: -4.2, z1: 4.2, x2: 2.4, z2: 4.2, thickness: t, kind: 'window' },
    { x1: 2.4, z1: 4.2, x2: 6.5, z2: 4.2, thickness: t, kind: 'wall' },
    { x1: 2.2, z1: -4.2, x2: 2.2, z2: -0.8, thickness: innerT, kind: 'wall' },
    { x1: 2.2, z1: 0.4, x2: 2.2, z2: 4.2, thickness: innerT, kind: 'wall' },
    { x1: 2.2, z1: -0.8, x2: 6.5, z2: -0.8, thickness: innerT, kind: 'wall' },
    { x1: -2.4, z1: -4.2, x2: -2.4, z2: -0.8, thickness: innerT, kind: 'wall' },
    { x1: -6.5, z1: -1.4, x2: -3.6, z2: -1.4, thickness: innerT, kind: 'wall' },
    { x1: -6.5, z1: 4.2, x2: -6.5, z2: 6.4, thickness: t, kind: 'wall' },
    { x1: -1.3, z1: -2.2, x2: 0.9, z2: -2.2, thickness: 0.95, kind: 'box' },
  ];

  for (const seg of segments) {
    const x1 = toPxX(seg.x1);
    const y1 = toPxY(seg.z1);
    const x2 = toPxX(seg.x2);
    const y2 = toPxY(seg.z2);
    const lw = Math.max(4, seg.thickness * pxPerM);

    if (seg.kind === 'wall') {
      ctx.strokeStyle = '#181B22';
      ctx.lineWidth = lw;
      ctx.lineCap = 'square';
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
    } else if (seg.kind === 'window') {
      ctx.strokeStyle = '#0284C7';
      ctx.lineWidth = Math.max(3, lw * 0.45);
      ctx.lineCap = 'butt';
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
    } else if (seg.kind === 'door') {
      ctx.strokeStyle = '#D97706';
      ctx.lineWidth = 3;
      ctx.setLineDash([6, 5]);
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
      ctx.setLineDash([]);
    } else {
      ctx.strokeStyle = '#475569';
      ctx.lineWidth = lw;
      ctx.lineCap = 'butt';
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
    }
  }

  ctx.fillStyle = '#64748B';
  ctx.font = '600 18px ui-monospace, SFMono-Regular, monospace';
  ctx.textAlign = 'center';
  ctx.fillText('SALÓN · COMEDOR (42 m²)', toPxX(-0.9), toPxY(1.6));
  ctx.fillText('COCINA (18 m²)', toPxX(-0.2), toPxY(-3.0));
  ctx.fillText('SUITE PPAL (22 m²)', toPxX(4.35), toPxY(1.7));
  ctx.fillText('BAÑO · VESTIDOR', toPxX(4.35), toPxY(-2.4));
  ctx.fillText('HALL', toPxX(-4.5), toPxY(-2.7));
  ctx.fillText('PORCHE · TERRAZA SUR', toPxX(-0.5), toPxY(5.4));

  ctx.fillStyle = '#475569';
  ctx.font = '600 14px ui-monospace, SFMono-Regular, monospace';
  ctx.textAlign = 'left';
  ctx.fillText('PLANTA BAJA · ESCALA 1:100 · COTAS EN METROS', 32, h - 28);

  return {
    dataUrl: canvas.toDataURL('image/png'),
    aspectRatio,
    worldWidthMeters: worldW,
  };
}



