import JSZip from 'jszip';
import type {
  ReferenceRole,
  RenderIteration,
  ResolutionMode,
  ServiceCostEvent,
  StudioProject,
  TariffConfig,
} from '../types/studio';
import { formatCurrency } from './costCalculator';
import {
  escapeHtml,
  formatEurCurrency,
  sanitizeHexColor,
  sanitizeMediaUrl,
} from './showcaseBuilder';

export interface ArchiveAssetEntry {
  id: string;
  name: string;
  mimeType: string;
  width: number;
  height: number;
  originalSizeBytes: number;
  blob: Blob;
  /** Optional browser-ready data URL (used when embedding thumbnails inside PDF/HTML summary) */
  dataUrl?: string;
}

export interface ArchiveVideoEntry {
  id: string;
  title: string;
  caption: string;
  mimeType: string;
  durationLabel?: string;
  createdAt: number;
  blob?: Blob;
}

export interface CompleteProjectArchiveInput {
  project: StudioProject;
  activeIteration: RenderIteration | null;
  iterations: RenderIteration[];
  costEvents: ServiceCostEvent[];
  compiledPrompt: string;
  tariffs: TariffConfig;
  assetsById: Record<string, ArchiveAssetEntry>;
  videos: ArchiveVideoEntry[];
  /** Optional standalone client showcase HTML to include in 04_planos_y_web_cliente/ */
  standaloneShowcaseHtml?: string | null;
  /** Optional binary A4 PDF summary Blob to include at ZIP root */
  summaryPdfBlob?: Blob | null;
  exportedAtIso?: string;
}

export interface CompleteProjectZipResult {
  blob: Blob;
  filename: string;
  fileCount: number;
  paths: string[];
}

export function sanitizeArchiveSlug(input: string, fallback = 'proyecto'): string {
  const cleaned = input
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_|_$/g, '')
    .slice(0, 64);
  return cleaned || fallback;
}

function extensionFromMime(mime: string | undefined, fallback = 'png'): string {
  const m = (mime || '').toLowerCase();
  if (m.includes('png')) return 'png';
  if (m.includes('webp')) return 'webp';
  if (m.includes('jpeg') || m.includes('jpg')) return 'jpg';
  if (m.includes('mp4')) return 'mp4';
  if (m.includes('webm')) return 'webm';
  if (m.includes('svg')) return 'svg';
  return fallback;
}

function decodeDataUrlToBytes(
  dataUrl: string
): { bytes: Uint8Array; mimeType: string; ext: string } | null {
  const match = dataUrl.match(/^data:([^;,]+);base64,(.+)$/i);
  if (!match) return null;
  const mimeType = match[1].toLowerCase();
  const b64 = match[2];
  try {
    let bytes: Uint8Array;
    if (typeof Buffer !== 'undefined') {
      bytes = new Uint8Array(Buffer.from(b64, 'base64'));
    } else {
      const bin = atob(b64);
      bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    }
    return { bytes, mimeType, ext: extensionFromMime(mimeType, 'png') };
  } catch {
    return null;
  }
}

const ROLE_LABELS_ES: Record<ReferenceRole, string> = {
  material_pbr: 'Material / Textura PBR',
  lighting_atmosphere: 'Iluminación / Atmósfera',
  photo_quality: 'Acabado Fotográfico',
};

const SERVICE_CATEGORY_LABELS: Record<ServiceCostEvent['category'], string> = {
  video: 'Generación de Vídeo',
  video_extension: 'Extensión de Vídeo',
  maps_grounding: 'Contexto Google Maps',
  animation_idea: 'Idea de Animación IA',
  pdf_dossier: 'Análisis Dossier PDF',
};

export interface ProjectArchiveAuditTotals {
  rendersCount: number;
  rendersCostUsd: number;
  rendersCostEur: number;
  rendersSavingsUsd: number;
  servicesCount: number;
  servicesCostUsd: number;
  servicesCostEur: number;
  totalCostUsd: number;
  totalCostEur: number;
  totalInputTokens: number;
  totalOutputTokens: number;
  totalThinkingTokens: number;
  rendersByRes: Record<ResolutionMode, { count: number; costUsd: number }>;
  servicesByCategory: Record<string, { label: string; count: number; costUsd: number }>;
}

export function computeProjectArchiveAudit(
  iterations: RenderIteration[],
  costEvents: ServiceCostEvent[],
  eurPerUsd: number
): ProjectArchiveAuditTotals {
  const rendersByRes: Record<ResolutionMode, { count: number; costUsd: number }> = {
    '1K': { count: 0, costUsd: 0 },
    '2K': { count: 0, costUsd: 0 },
    '4K': { count: 0, costUsd: 0 },
    '8K': { count: 0, costUsd: 0 },
  };
  let rendersCostUsd = 0;
  let rendersSavingsUsd = 0;
  let totalInputTokens = 0;
  let totalOutputTokens = 0;
  let totalThinkingTokens = 0;

  for (const it of iterations) {
    rendersCostUsd += it.realCostUsd || 0;
    rendersSavingsUsd += it.estimatedSavingsUsd || 0;
    totalInputTokens += it.usageMetadata?.promptTokenCount || 0;
    totalOutputTokens += it.usageMetadata?.candidatesTokenCount || 0;
    totalThinkingTokens += it.usageMetadata?.thoughtsTokenCount || 0;
    const bucket = rendersByRes[it.resolution];
    if (bucket) {
      bucket.count += 1;
      bucket.costUsd += it.realCostUsd || 0;
    }
  }

  const servicesByCategory: Record<string, { label: string; count: number; costUsd: number }> = {};
  let servicesCostUsd = 0;
  for (const ev of costEvents) {
    servicesCostUsd += ev.realCostUsd || 0;
    totalInputTokens += ev.inputTokens || 0;
    totalOutputTokens += ev.outputTokens || 0;
    totalThinkingTokens += ev.thinkingTokens || 0;
    if (!servicesByCategory[ev.category]) {
      servicesByCategory[ev.category] = {
        label: SERVICE_CATEGORY_LABELS[ev.category] || ev.category,
        count: 0,
        costUsd: 0,
      };
    }
    servicesByCategory[ev.category].count += 1;
    servicesByCategory[ev.category].costUsd += ev.realCostUsd || 0;
  }

  const totalCostUsd = rendersCostUsd + servicesCostUsd;
  return {
    rendersCount: iterations.length,
    rendersCostUsd,
    rendersCostEur: rendersCostUsd * eurPerUsd,
    rendersSavingsUsd,
    servicesCount: costEvents.length,
    servicesCostUsd,
    servicesCostEur: servicesCostUsd * eurPerUsd,
    totalCostUsd,
    totalCostEur: totalCostUsd * eurPerUsd,
    totalInputTokens,
    totalOutputTokens,
    totalThinkingTokens,
    rendersByRes,
    servicesByCategory,
  };
}

/**
 * Generates an XSS-safe, print-ready A4 Portrait structured PDF summary HTML document
 * covering 100% of what has been generated in the project:
 * - Executive Cover + KPI Strip + Base 3D vs Hero Render comparison
 * - Section 1: Scene, Structured Google Maps Context, Site Capture & Visual References (with HEX palette)
 * - Section 2: Full Chronological Catalog of Generated Renders (v1 -> vN) with parameters, tokens & costs
 * - Section 3: Generated Videos, Interactive Floor Plans & Commercial Units (if configured)
 * - Section 4: Cost & Token Optimization Audit + Active Technical Configuration & Prompt
 */
export function buildProjectSummaryPdfHtml(input: CompleteProjectArchiveInput): string {
  const {
    project,
    activeIteration,
    iterations,
    costEvents,
    compiledPrompt,
    tariffs,
    assetsById,
    videos,
    exportedAtIso = new Date().toISOString(),
  } = input;

  const sortedIters = [...iterations].sort((a, b) => a.versionNumber - b.versionNumber);
  const heroIter = activeIteration ?? sortedIters[sortedIters.length - 1] ?? null;
  const audit = computeProjectArchiveAudit(sortedIters, costEvents, tariffs.eurPerUsd);

  const exportDateStr = new Date(exportedAtIso).toLocaleDateString('es-ES', {
    day: '2-digit',
    month: 'long',
    year: 'numeric',
  });

  const baseImg = project.baseAssetId
    ? sanitizeMediaUrl(assetsById[project.baseAssetId]?.dataUrl)
    : '';
  const heroImg = heroIter
    ? sanitizeMediaUrl(assetsById[heroIter.outputAssetId]?.dataUrl)
    : '';
  const siteMapImg = project.siteMap
    ? sanitizeMediaUrl(assetsById[project.siteMap.assetId]?.dataUrl)
    : '';

  const showcase = project.showcaseConfig ?? null;
  const floorPlans = showcase?.floorPlans ?? [];
  const properties = showcase?.properties ?? [];

  const locationText = project.siteGeoContext
    ? `${project.siteGeoContext.label} (${project.siteGeoContext.lat.toFixed(4)}, ${project.siteGeoContext.lng.toFixed(4)})`
    : showcase?.locationDisplay || 'Sin emplazamiento fijado';

  const geoStructured = project.siteGeoContext?.structured;

  const refCardsHtml = project.references
    .map((ref, idx) => {
      const asset = assetsById[ref.assetId];
      const thumb = sanitizeMediaUrl(asset?.dataUrl);
      const swatches = (ref.paletteHexes || [])
        .slice(0, 5)
        .map((hex) => {
          const safeHex = sanitizeHexColor(hex, '#888888');
          return `<span class="swatch"><i style="background:${safeHex}"></i>${escapeHtml(safeHex)}</span>`;
        })
        .join('');

      return `
        <div class="ref-card ${ref.enabled === false ? 'ref-muted' : ''}">
          ${
            thumb
              ? `<img src="${thumb}" alt="${escapeHtml(asset?.name || `Referencia ${idx + 1}`)}" class="ref-thumb" />`
              : `<div class="ref-thumb ref-empty">Sin vista previa</div>`
          }
          <div class="ref-body">
            <div class="ref-top">
              <span class="tag">${escapeHtml(ROLE_LABELS_ES[ref.role] || ref.role)}</span>
              ${ref.zoneGroup ? `<span class="tag tag-soft">${escapeHtml(ref.zoneGroup)}</span>` : ''}
              ${ref.enabled === false ? `<span class="tag tag-off">Inactiva</span>` : ''}
            </div>
            <div class="ref-name">${escapeHtml(asset?.name || `Referencia #${idx + 1}`)}</div>
            ${
              ref.assignmentNote?.trim()
                ? `<p class="ref-note">${escapeHtml(ref.assignmentNote.trim())}</p>`
                : ''
            }
            ${swatches ? `<div class="swatch-row">${swatches}</div>` : ''}
          </div>
        </div>
      `;
    })
    .join('');

  const iterCardsHtml = sortedIters
    .map((it) => {
      const thumb = sanitizeMediaUrl(assetsById[it.outputAssetId]?.dataUrl);
      const isHero = heroIter?.id === it.id;
      const createdDate = new Date(it.createdAt).toLocaleString('es-ES', {
        day: '2-digit',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit',
      });
      const promptSnippet = (it.promptUsed || '').replace(/\s+/g, ' ').trim().slice(0, 220);

      return `
        <article class="iter-card ${isHero ? 'iter-hero' : ''}">
          <div class="iter-media">
            ${
              thumb
                ? `<img src="${thumb}" alt="Render v${it.versionNumber}" />`
                : `<div class="iter-placeholder">Sin imagen</div>`
            }
            <div class="iter-badges">
              <span class="badge-dark">v${it.versionNumber} · ${escapeHtml(it.resolution)}</span>
              ${it.svgContent ? '<span class="badge-dark">SVG</span>' : ''}
              ${it.layerAssetIds && it.layerAssetIds.length > 0 ? `<span class="badge-dark">${it.layerAssetIds.length} Capas</span>` : ''}
              ${it.taskMode && it.taskMode !== 'render' && !it.svgContent && !(it.layerAssetIds && it.layerAssetIds.length > 0) ? `<span class="badge-dark">${escapeHtml(it.taskMode)}</span>` : ''}
              ${it.backgroundMode === 'transparent' ? '<span class="badge-dark">Alpha</span>' : ''}
              ${it.isFavorite ? '<span class="badge-gold">★ Favorito</span>' : ''}
              ${isHero ? '<span class="badge-gold">Principal</span>' : ''}
            </div>
          </div>
          <div class="iter-info">
            <div class="iter-head">
              <strong>${escapeHtml(it.paramsSnapshot.lightingScenario)}</strong>
              <span class="mono muted">${escapeHtml(createdDate)}</span>
            </div>
            <div class="iter-meta mono">
              <span>${escapeHtml(it.paramsSnapshot.focalLength)} · f/${escapeHtml(String(it.paramsSnapshot.aperture))}</span>
              <span>${escapeHtml(it.paramsSnapshot.atmosphere)}</span>
              <span>Think: ${escapeHtml(it.thinkingLevel)}</span>
              <span>${(it.latencyMs / 1000).toFixed(1)}s</span>
            </div>
            <div class="iter-cost mono">
              <span>Coste real: <strong>${escapeHtml(formatCurrency(it.realCostUsd, 'USD', 4))}</strong> (${escapeHtml(formatCurrency(it.realCostEur, 'EUR', 4))})</span>
              <span>Tokens: ${(it.usageMetadata?.promptTokenCount || 0).toLocaleString('es-ES')} in / ${(it.usageMetadata?.candidatesTokenCount || 0).toLocaleString('es-ES')} out</span>
            </div>
            ${
              promptSnippet
                ? `<p class="iter-prompt mono">${escapeHtml(promptSnippet)}${it.promptUsed.length > 220 ? '…' : ''}</p>`
                : ''
            }
          </div>
        </article>
      `;
    })
    .join('');

  const videosRowsHtml = videos
    .map(
      (v, i) => `
      <tr>
        <td class="mono">#${i + 1}</td>
        <td><strong>${escapeHtml(v.title)}</strong><div class="small muted">${escapeHtml(v.caption || '')}</div></td>
        <td class="mono">${escapeHtml(v.durationLabel || '—')}</td>
        <td class="mono">${escapeHtml(v.mimeType || 'video/mp4')}</td>
        <td class="mono">${escapeHtml(new Date(v.createdAt).toLocaleDateString('es-ES'))}</td>
      </tr>
    `
    )
    .join('');

  const floorPlansHtml = floorPlans
    .map((fp, idx) => {
      const safeImg = sanitizeMediaUrl(fp.imageUrl);
      const hsList = (fp.hotspots || [])
        .map(
          (h, hIdx) =>
            `<li><span class="mono"><strong>${hIdx + 1}.</strong></span> ${escapeHtml(h.label)}${h.areaM2 ? ` <span class="mono muted">(${escapeHtml(h.areaM2)})</span>` : ''}${h.description ? ` — ${escapeHtml(h.description)}` : ''}</li>`
        )
        .join('');
      return `
        <div class="plan-card">
          <div class="plan-head">
            <strong>${idx + 1}. ${escapeHtml(fp.title)}</strong>
            ${fp.subtitle ? `<span class="tag tag-soft">${escapeHtml(fp.subtitle)}</span>` : ''}
          </div>
          <div class="plan-grid">
            ${
              safeImg
                ? `<img src="${safeImg}" alt="${escapeHtml(fp.title)}" class="plan-img" />`
                : `<div class="plan-img ref-empty">Sin plano cargado</div>`
            }
            <div>
              <div class="label-sm">Estancias y puntos clave (${fp.hotspots?.length || 0})</div>
              ${hsList ? `<ul class="plan-list">${hsList}</ul>` : '<p class="small muted">Sin puntos marcados.</p>'}
            </div>
          </div>
        </div>
      `;
    })
    .join('');

  const propertiesRowsHtml = properties
    .map(
      (u) => `
      <tr>
        <td><strong>${escapeHtml(u.name)}</strong><div class="small muted">${escapeHtml(u.typology)}</div></td>
        <td class="mono">${u.builtAreaM2} m²</td>
        <td class="mono">${u.bedrooms} dorm. · ${u.bathrooms} baños</td>
        <td>${escapeHtml(u.orientation || '—')}</td>
        <td><span class="tag tag-soft">${escapeHtml(u.status)}</span></td>
        <td class="mono right"><strong>${escapeHtml(formatEurCurrency(u.priceEur))}</strong></td>
      </tr>
    `
    )
    .join('');

  const serviceBreakdownRows = Object.values(audit.servicesByCategory)
    .map(
      (cat) => `
      <tr>
        <td>${escapeHtml(cat.label)}</td>
        <td class="mono right">${cat.count}</td>
        <td class="mono right">${escapeHtml(formatCurrency(cat.costUsd, 'USD', 4))}</td>
        <td class="mono right">${escapeHtml(formatCurrency(cat.costUsd * tariffs.eurPerUsd, 'EUR', 4))}</td>
      </tr>
    `
    )
    .join('');

  const activeParams = heroIter?.paramsSnapshot ?? project.params;

  return `<!doctype html>
<html lang="es">
<head>
  <meta charset="utf-8" />
  <title>Informe Resumen del Proyecto — ${escapeHtml(project.name)}</title>
  <style>
    @page {
      size: A4 portrait;
      margin: 12mm 13mm 14mm 13mm;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      font-family: -apple-system, BlinkMacSystemFont, "Inter", "Segoe UI", Roboto, sans-serif;
      color: #141820;
      background: #FFFFFF;
      font-size: 10pt;
      line-height: 1.45;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    @media screen {
      body {
        max-width: 960px;
        margin: 0 auto;
        padding: 28px 36px 40px;
      }
    }
    .mono { font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; }
    .muted { color: #5E6778; }
    .small { font-size: 8.5pt; }
    .right { text-align: right; }

    /* Header / Cover */
    .doc-header {
      border-bottom: 2px solid #141820;
      padding-bottom: 12px;
      margin-bottom: 16px;
      display: flex;
      justify-content: space-between;
      align-items: flex-end;
      gap: 16px;
    }
    .eyebrow {
      font-size: 7.5pt;
      letter-spacing: 0.14em;
      text-transform: uppercase;
      color: #B47412;
      font-weight: 700;
      margin-bottom: 4px;
    }
    h1 {
      margin: 0;
      font-size: 20pt;
      line-height: 1.15;
      letter-spacing: -0.02em;
      color: #0F131A;
    }
    .header-meta {
      text-align: right;
      font-size: 8.5pt;
      color: #4D5666;
      line-height: 1.5;
    }

    /* KPI Strip */
    .kpi-grid {
      display: grid;
      grid-template-columns: repeat(6, 1fr);
      gap: 8px;
      margin-bottom: 16px;
    }
    .kpi {
      border: 1px solid #E2E6EE;
      background: #F8F9FB;
      border-radius: 8px;
      padding: 8px 9px;
      break-inside: avoid;
    }
    .kpi-label {
      font-size: 7pt;
      text-transform: uppercase;
      letter-spacing: 0.08em;
      color: #626C7D;
      margin-bottom: 3px;
    }
    .kpi-val {
      font-size: 12pt;
      font-weight: 700;
      color: #11151C;
    }
    .kpi-sub {
      font-size: 7.5pt;
      color: #5E6778;
      margin-top: 2px;
    }
    .kpi-accent {
      border-color: #E7C78C;
      background: #FFF9EE;
    }
    .kpi-accent .kpi-val { color: #9A5E08; }

    /* Hero Comparison */
    .compare-grid {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 12px;
      margin-bottom: 18px;
      break-inside: avoid;
    }
    .compare-box {
      border: 1px solid #DDE2EC;
      border-radius: 10px;
      overflow: hidden;
      background: #F9FAFC;
    }
    .compare-box img {
      width: 100%;
      height: 185px;
      object-fit: cover;
      display: block;
      background: #101318;
    }
    .compare-cap {
      padding: 7px 10px;
      font-size: 8.5pt;
      display: flex;
      justify-content: space-between;
      align-items: center;
      border-top: 1px solid #E5E9F0;
    }

    /* Sections */
    .section {
      margin-top: 18px;
    }
    .page-break {
      page-break-before: always;
      break-before: page;
    }
    .section-title {
      font-size: 11.5pt;
      font-weight: 700;
      color: #0F131A;
      border-bottom: 1px solid #D9DFEA;
      padding-bottom: 5px;
      margin: 0 0 10px 0;
      display: flex;
      justify-content: space-between;
      align-items: baseline;
    }
    .section-title span {
      font-size: 8pt;
      font-weight: 500;
      color: #626C7D;
    }
    .label-sm {
      font-size: 7.5pt;
      text-transform: uppercase;
      letter-spacing: 0.08em;
      color: #626C7D;
      font-weight: 700;
      margin-bottom: 5px;
    }

    /* Geo + Site block */
    .geo-layout {
      display: grid;
      grid-template-columns: 1.55fr 1fr;
      gap: 12px;
      margin-bottom: 12px;
      break-inside: avoid;
    }
    .card {
      border: 1px solid #E2E6EE;
      border-radius: 8px;
      padding: 10px 12px;
      background: #FAFBFD;
      break-inside: avoid;
    }
    .geo-grid {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 8px;
    }
    .geo-item strong {
      display: block;
      font-size: 7.5pt;
      text-transform: uppercase;
      color: #626C7D;
      letter-spacing: 0.06em;
    }
    .geo-item p {
      margin: 2px 0 0 0;
      font-size: 8.8pt;
      color: #181D26;
    }
    .site-img {
      width: 100%;
      height: 150px;
      object-fit: cover;
      border-radius: 6px;
      border: 1px solid #DDE2EC;
      display: block;
    }
    .directive-box {
      margin-top: 8px;
      padding: 6px 8px;
      border-radius: 6px;
      background: #F0F3F8;
      font-size: 8pt;
      color: #364050;
    }

    /* References */
    .ref-grid {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 10px;
    }
    .ref-card {
      border: 1px solid #E2E6EE;
      border-radius: 8px;
      padding: 8px;
      display: grid;
      grid-template-columns: 74px 1fr;
      gap: 9px;
      background: #FFFFFF;
      break-inside: avoid;
    }
    .ref-muted { opacity: 0.65; }
    .ref-thumb {
      width: 74px;
      height: 74px;
      object-fit: cover;
      border-radius: 6px;
      border: 1px solid #E2E6EE;
    }
    .ref-empty {
      display: flex;
      align-items: center;
      justify-content: center;
      background: #F1F3F7;
      color: #7A8394;
      font-size: 7.5pt;
      text-align: center;
    }
    .ref-top { display: flex; flex-wrap: wrap; gap: 4px; margin-bottom: 4px; }
    .ref-name { font-size: 8.8pt; font-weight: 600; color: #141820; }
    .ref-note { margin: 3px 0 0 0; font-size: 8pt; color: #4C5566; }
    .swatch-row { display: flex; flex-wrap: wrap; gap: 5px; margin-top: 5px; }
    .swatch {
      display: inline-flex;
      align-items: center;
      gap: 3px;
      font-size: 7pt;
      font-family: ui-monospace, monospace;
      color: #495262;
      background: #F4F6FA;
      padding: 1px 5px;
      border-radius: 4px;
      border: 1px solid #E2E6EE;
    }
    .swatch i {
      width: 8px;
      height: 8px;
      border-radius: 2px;
      display: inline-block;
      border: 1px solid rgba(0,0,0,0.15);
    }

    /* Tags & Badges */
    .tag {
      display: inline-block;
      font-size: 7pt;
      font-weight: 600;
      padding: 1.5px 6px;
      border-radius: 4px;
      background: #FFF3DC;
      color: #9A5E08;
      border: 1px solid #F0D29C;
    }
    .tag-soft {
      background: #EEF2F8;
      color: #3C4659;
      border-color: #D8E0EC;
    }
    .tag-off {
      background: #F3F4F6;
      color: #6B7280;
      border-color: #D1D5DB;
    }

    /* Iterations Catalog */
    .iter-grid {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 11px;
    }
    .iter-card {
      border: 1px solid #DFE4EE;
      border-radius: 9px;
      overflow: hidden;
      background: #FFFFFF;
      break-inside: avoid;
    }
    .iter-hero {
      border-color: #D99B2B;
      box-shadow: 0 0 0 1px #D99B2B inset;
    }
    .iter-media {
      position: relative;
      height: 145px;
      background: #0F1217;
    }
    .iter-media img {
      width: 100%;
      height: 100%;
      object-fit: cover;
      display: block;
    }
    .iter-placeholder {
      height: 100%;
      display: flex;
      align-items: center;
      justify-content: center;
      color: #8C95A6;
      font-size: 8.5pt;
    }
    .iter-badges {
      position: absolute;
      top: 7px;
      left: 7px;
      display: flex;
      gap: 5px;
    }
    .badge-dark {
      background: rgba(15, 19, 26, 0.86);
      color: #F5F7FA;
      padding: 2px 6px;
      border-radius: 4px;
      font-size: 7.5pt;
      font-family: ui-monospace, monospace;
      font-weight: 600;
    }
    .badge-gold {
      background: #F59E0B;
      color: #0D0F12;
      padding: 2px 6px;
      border-radius: 4px;
      font-size: 7.5pt;
      font-weight: 700;
    }
    .iter-info {
      padding: 8px 10px;
    }
    .iter-head {
      display: flex;
      justify-content: space-between;
      align-items: baseline;
      gap: 6px;
      font-size: 9pt;
    }
    .iter-meta {
      margin-top: 4px;
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
      font-size: 7.5pt;
      color: #4E586B;
    }
    .iter-cost {
      margin-top: 5px;
      padding-top: 5px;
      border-top: 1px solid #ECEFF5;
      display: flex;
      justify-content: space-between;
      gap: 6px;
      font-size: 7.5pt;
      color: #364050;
    }
    .iter-prompt {
      margin: 5px 0 0 0;
      font-size: 7pt;
      color: #5E6778;
      background: #F6F8FB;
      padding: 4px 6px;
      border-radius: 4px;
      line-height: 1.35;
    }

    /* Tables */
    table {
      width: 100%;
      border-collapse: collapse;
      font-size: 8.5pt;
      margin-bottom: 12px;
      break-inside: avoid;
    }
    th {
      text-align: left;
      font-size: 7.2pt;
      text-transform: uppercase;
      letter-spacing: 0.06em;
      color: #5E6778;
      background: #F4F6FA;
      border-bottom: 1px solid #D9DFEA;
      padding: 6px 8px;
    }
    td {
      padding: 6px 8px;
      border-bottom: 1px solid #ECEFF5;
      vertical-align: top;
    }
    tr.total-row td {
      font-weight: 700;
      background: #FAFBFD;
      border-top: 1.5px solid #C6CFDF;
      border-bottom: none;
    }

    /* Floor plans */
    .plan-card {
      border: 1px solid #E2E6EE;
      border-radius: 8px;
      padding: 10px;
      margin-bottom: 10px;
      break-inside: avoid;
    }
    .plan-head {
      display: flex;
      justify-content: space-between;
      align-items: center;
      margin-bottom: 8px;
      font-size: 9.5pt;
    }
    .plan-grid {
      display: grid;
      grid-template-columns: 1.2fr 1fr;
      gap: 12px;
      align-items: start;
    }
    .plan-img {
      width: 100%;
      max-height: 175px;
      object-fit: contain;
      border-radius: 6px;
      border: 1px solid #E2E6EE;
      background: #F8F7F4;
    }
    .plan-list {
      margin: 0;
      padding-left: 14px;
      font-size: 8.2pt;
      color: #2A313D;
    }
    .plan-list li { margin-bottom: 3px; }

    /* Technical specs & prompt */
    .spec-grid {
      display: grid;
      grid-template-columns: repeat(4, 1fr);
      gap: 8px;
      margin-bottom: 12px;
      break-inside: avoid;
    }
    .spec-cell {
      border: 1px solid #E4E8F0;
      border-radius: 6px;
      padding: 6px 8px;
      background: #FAFBFD;
    }
    .spec-cell span {
      display: block;
      font-size: 7pt;
      text-transform: uppercase;
      color: #646E80;
    }
    .spec-cell strong {
      font-size: 8.5pt;
      color: #141820;
    }
    .prompt-pre {
      white-space: pre-wrap;
      word-break: break-word;
      font-size: 7.5pt;
      line-height: 1.45;
      background: #F6F8FB;
      border: 1px solid #E1E6F0;
      border-radius: 8px;
      padding: 10px 12px;
      color: #263040;
      margin: 0;
    }
    .doc-footer {
      margin-top: 20px;
      padding-top: 8px;
      border-top: 1px solid #DDE2EC;
      display: flex;
      justify-content: space-between;
      font-size: 7.5pt;
      color: #6B7485;
    }
  </style>
</head>
<body>
  <header class="doc-header">
    <div>
      <div class="eyebrow">AI Render Engine Studio · Informe Resumen del Proyecto</div>
      <h1>${escapeHtml(project.name)}</h1>
      <div class="small muted" style="margin-top:4px;">${escapeHtml(locationText)}</div>
    </div>
    <div class="header-meta mono">
      <div>Fecha: ${escapeHtml(exportDateStr)}</div>
      <div>Modelo: ${escapeHtml(heroIter?.model || tariffs.modelId)}</div>
      <div>Resolución activa: ${escapeHtml(heroIter?.resolution || project.resolution)}</div>
    </div>
  </header>

  <section class="kpi-grid">
    <div class="kpi">
      <div class="kpi-label">Renders</div>
      <div class="kpi-val mono">${audit.rendersCount}</div>
      <div class="kpi-sub">${audit.rendersByRes['1K'].count}·1K / ${audit.rendersByRes['2K'].count}·2K / ${audit.rendersByRes['4K'].count}·4K${audit.rendersByRes['8K'].count > 0 ? ` / ${audit.rendersByRes['8K'].count}·8K` : ''}</div>
    </div>
    <div class="kpi">
      <div class="kpi-label">Referencias</div>
      <div class="kpi-val mono">${project.references.length}</div>
      <div class="kpi-sub">${project.siteMap ? '+ Emplazamiento' : 'Solo materiales'}</div>
    </div>
    <div class="kpi">
      <div class="kpi-label">Vídeos</div>
      <div class="kpi-val mono">${videos.length}</div>
      <div class="kpi-sub">${videos.length > 0 ? 'Clips guardados' : 'Sin clips'}</div>
    </div>
    <div class="kpi">
      <div class="kpi-label">Planos / Uds</div>
      <div class="kpi-val mono">${floorPlans.length} / ${properties.length}</div>
      <div class="kpi-sub">Web Cliente</div>
    </div>
    <div class="kpi kpi-accent">
      <div class="kpi-label">Coste Total</div>
      <div class="kpi-val mono">${escapeHtml(formatCurrency(audit.totalCostUsd, 'USD', 4))}</div>
      <div class="kpi-sub mono">${escapeHtml(formatCurrency(audit.totalCostEur, 'EUR', 4))}</div>
    </div>
    <div class="kpi">
      <div class="kpi-label">Ahorro Est.</div>
      <div class="kpi-val mono" style="color:#0F766E;">${escapeHtml(formatCurrency(audit.rendersSavingsUsd, 'USD', 3))}</div>
      <div class="kpi-sub">Optimización auto</div>
    </div>
  </section>

  ${
    baseImg || heroImg
      ? `<section class="compare-grid">
          <div class="compare-box">
            ${baseImg ? `<img src="${baseImg}" alt="Render Base 3D Original" />` : `<div style="height:185px;" class="ref-empty">Sin imagen base</div>`}
            <div class="compare-cap">
              <strong>Antes · Render Base 3D</strong>
              <span class="mono muted">${project.baseAssetId && assetsById[project.baseAssetId] ? `${assetsById[project.baseAssetId].width}×${assetsById[project.baseAssetId].height}px` : ''}</span>
            </div>
          </div>
          <div class="compare-box">
            ${heroImg ? `<img src="${heroImg}" alt="Render Final Principal" />` : `<div style="height:185px;" class="ref-empty">Sin render generado</div>`}
            <div class="compare-cap">
              <strong>Después · ${heroIter ? `Render v${heroIter.versionNumber} (${escapeHtml(heroIter.resolution)})` : 'Sin render'}</strong>
              <span class="mono muted">${heroIter ? escapeHtml(heroIter.paramsSnapshot.lightingScenario) : ''}</span>
            </div>
          </div>
        </section>`
      : ''
  }

  <!-- SECTION 1: SCENE, SITE CONTEXT & REFERENCES -->
  <section class="section">
    <h2 class="section-title">
      1. Escena, Emplazamiento y Referencias Visuales
      <span>${project.references.length} referencias · ${project.siteGeoContext ? 'Contexto Maps activo' : 'Sin contexto Maps'}</span>
    </h2>

    ${
      project.siteGeoContext || siteMapImg
        ? `<div class="geo-layout">
            <div class="card">
              <div class="label-sm">Contexto Geográfico y Solar (Google Maps)</div>
              ${
                geoStructured
                  ? `<div class="geo-grid">
                      <div class="geo-item"><strong>Orientación Solar</strong><p>${escapeHtml(geoStructured.solarOrientation)}</p></div>
                      <div class="geo-item"><strong>Entorno</strong><p>${escapeHtml(geoStructured.environmentType)}</p></div>
                      <div class="geo-item"><strong>Clima y Flora</strong><p>${escapeHtml(geoStructured.climateVegetation)}</p></div>
                      <div class="geo-item"><strong>Arquitectura Local</strong><p>${escapeHtml(geoStructured.localArchStyle)}</p></div>
                      <div class="geo-item"><strong>Luz Natural</strong><p>${escapeHtml(geoStructured.naturalLight)}</p></div>
                      <div class="geo-item"><strong>Coordenadas</strong><p class="mono">${project.siteGeoContext!.lat.toFixed(5)}, ${project.siteGeoContext!.lng.toFixed(5)}</p></div>
                    </div>
                    <div class="directive-box mono"><strong>Directriz en prompt:</strong> ${escapeHtml(geoStructured.renderDirectiveEn)}</div>`
                  : `<p class="small" style="margin:0;">${escapeHtml(project.siteGeoContext?.groundingSummary || 'Captura de emplazamiento adjuntada al proyecto.')}</p>`
              }
            </div>
            <div class="card">
              <div class="label-sm">Captura de Emplazamiento</div>
              ${
                siteMapImg
                  ? `<img src="${siteMapImg}" alt="Captura de emplazamiento" class="site-img" />`
                  : `<div class="site-img ref-empty">Sin captura visual adjunta</div>`
              }
              ${
                project.siteMap?.notes
                  ? `<p class="small muted" style="margin:6px 0 0 0;">${escapeHtml(project.siteMap.notes)}</p>`
                  : ''
              }
            </div>
          </div>`
        : ''
    }

    ${
      project.references.length > 0
        ? `<div class="ref-grid">${refCardsHtml}</div>`
        : `<p class="small muted">No se adjuntaron imágenes de referencia de materiales o iluminación.</p>`
    }
  </section>

  <!-- SECTION 2: COMPLETE CATALOG OF GENERATED RENDERS -->
  <section class="section ${sortedIters.length > 0 ? 'page-break' : ''}">
    <h2 class="section-title">
      2. Catálogo Completo de Renders Generados
      <span>${sortedIters.length} ${sortedIters.length === 1 ? 'versión' : 'versiones'}</span>
    </h2>
    ${
      sortedIters.length > 0
        ? `<div class="iter-grid">${iterCardsHtml}</div>`
        : `<p class="small muted">Todavía no se ha generado ningún render en este proyecto.</p>`
    }
  </section>

  <!-- SECTION 3: VIDEOS, FLOOR PLANS & COMMERCIAL UNITS -->
  ${
    videos.length > 0 || floorPlans.length > 0 || properties.length > 0
      ? `<section class="section page-break">
          <h2 class="section-title">
            3. Vídeos, Planimetría y Dossier Comercial
            <span>${videos.length} vídeos · ${floorPlans.length} planos · ${properties.length} unidades</span>
          </h2>

          ${
            videos.length > 0
              ? `<div class="label-sm">Vídeos y Animaciones Generadas</div>
                 <table>
                   <thead>
                     <tr>
                       <th style="width:40px;">#</th>
                       <th>Título y descripción</th>
                       <th>Duración</th>
                       <th>Formato</th>
                       <th>Fecha</th>
                     </tr>
                   </thead>
                   <tbody>${videosRowsHtml}</tbody>
                 </table>`
              : ''
          }

          ${
            floorPlans.length > 0
              ? `<div class="label-sm" style="margin-top:10px;">Planos Interactivos y Distribución</div>
                 ${floorPlansHtml}`
              : ''
          }

          ${
            properties.length > 0
              ? `<div class="label-sm" style="margin-top:10px;">Unidades y Precios Comerciales</div>
                 <table>
                   <thead>
                     <tr>
                       <th>Unidad / Tipología</th>
                       <th>Sup. Constr.</th>
                       <th>Programa</th>
                       <th>Orientación</th>
                       <th>Estado</th>
                       <th class="right">Precio</th>
                     </tr>
                   </thead>
                   <tbody>${propertiesRowsHtml}</tbody>
                 </table>`
              : ''
          }
        </section>`
      : ''
  }

  <!-- SECTION 4: COST AUDIT & TECHNICAL CONFIGURATION -->
  <section class="section page-break">
    <h2 class="section-title">
      ${videos.length > 0 || floorPlans.length > 0 || properties.length > 0 ? '4' : '3'}. Auditoría de Costes, Tokens y Configuración Técnica
      <span>Consumo total: ${(audit.totalInputTokens + audit.totalOutputTokens + audit.totalThinkingTokens).toLocaleString('es-ES')} tokens</span>
    </h2>

    <table>
      <thead>
        <tr>
          <th>Concepto</th>
          <th class="right">Operaciones</th>
          <th class="right">Coste USD</th>
          <th class="right">Coste EUR</th>
        </tr>
      </thead>
      <tbody>
        <tr>
          <td>Renders 1K (Borrador Rápido)</td>
          <td class="mono right">${audit.rendersByRes['1K'].count}</td>
          <td class="mono right">${escapeHtml(formatCurrency(audit.rendersByRes['1K'].costUsd, 'USD', 4))}</td>
          <td class="mono right">${escapeHtml(formatCurrency(audit.rendersByRes['1K'].costUsd * tariffs.eurPerUsd, 'EUR', 4))}</td>
        </tr>
        <tr>
          <td>Renders 2K (Producción Estudio)</td>
          <td class="mono right">${audit.rendersByRes['2K'].count}</td>
          <td class="mono right">${escapeHtml(formatCurrency(audit.rendersByRes['2K'].costUsd, 'USD', 4))}</td>
          <td class="mono right">${escapeHtml(formatCurrency(audit.rendersByRes['2K'].costUsd * tariffs.eurPerUsd, 'EUR', 4))}</td>
        </tr>
        <tr>
          <td>Renders 4K (Master Final)</td>
          <td class="mono right">${audit.rendersByRes['4K'].count}</td>
          <td class="mono right">${escapeHtml(formatCurrency(audit.rendersByRes['4K'].costUsd, 'USD', 4))}</td>
          <td class="mono right">${escapeHtml(formatCurrency(audit.rendersByRes['4K'].costUsd * tariffs.eurPerUsd, 'EUR', 4))}</td>
        </tr>
        ${
          audit.rendersByRes['8K'].count > 0
            ? `<tr>
          <td>Renders 8K (Ultra Master)</td>
          <td class="mono right">${audit.rendersByRes['8K'].count}</td>
          <td class="mono right">${escapeHtml(formatCurrency(audit.rendersByRes['8K'].costUsd, 'USD', 4))}</td>
          <td class="mono right">${escapeHtml(formatCurrency(audit.rendersByRes['8K'].costUsd * tariffs.eurPerUsd, 'EUR', 4))}</td>
        </tr>`
            : ''
        }
        ${serviceBreakdownRows}
        <tr class="total-row">
          <td>TOTAL DEL PROYECTO</td>
          <td class="mono right">${audit.rendersCount + audit.servicesCount}</td>
          <td class="mono right">${escapeHtml(formatCurrency(audit.totalCostUsd, 'USD', 4))}</td>
          <td class="mono right">${escapeHtml(formatCurrency(audit.totalCostEur, 'EUR', 4))}</td>
        </tr>
      </tbody>
    </table>

    <div class="label-sm">Configuración Fotográfica y Óptica Activa</div>
    <div class="spec-grid">
      <div class="spec-cell"><span>Escenario Lumínico</span><strong>${escapeHtml(activeParams.lightingScenario)}</strong></div>
      <div class="spec-cell"><span>Sombras / Atmósfera</span><strong>${escapeHtml(activeParams.shadowDirection)} · ${escapeHtml(activeParams.atmosphere)}</strong></div>
      <div class="spec-cell"><span>Óptica y Apertura</span><strong>${escapeHtml(activeParams.focalLength)} · f/${escapeHtml(String(activeParams.aperture))}</strong></div>
      <div class="spec-cell"><span>Vegetación Regional</span><strong>${escapeHtml(activeParams.regionalVegetation)}</strong></div>
      <div class="spec-cell"><span>Bloqueo Geométrico</span><strong>${activeParams.strictGeometryLock ? 'Estricto (Activo)' : 'Flexible'}</strong></div>
      <div class="spec-cell"><span>Intensidad de Intervención</span><strong>${activeParams.interventionStrength}%</strong></div>
      <div class="spec-cell"><span>Nivel de Pensamiento</span><strong>${escapeHtml(heroIter?.thinkingLevel || project.thinkingLevel)}</strong></div>
      <div class="spec-cell"><span>Formato / Relación</span><strong>${escapeHtml(heroIter?.aspectRatio || 'Auto')}</strong></div>
    </div>

    <div class="label-sm">Prompt Compilado de Referencia</div>
    <pre class="prompt-pre mono">${escapeHtml((heroIter?.promptUsed || compiledPrompt || '').trim() || 'Sin prompt compilado.')}</pre>
  </section>

  <footer class="doc-footer mono">
    <span>AI Render Engine Studio · Archivo Local IndexedDB</span>
    <span>Proyecto: ${escapeHtml(project.name)} · ${escapeHtml(exportDateStr)}</span>
  </footer>
</body>
</html>`;
}

/**
 * Packages EVERYTHING generated in the project into a cleanly structured ZIP archive:
 * - LEEME_INDICE.txt
 * - informe_resumen_proyecto.html (structured printable PDF report)
 * - 01_escena_y_referencias/ (base 3D, all references, site map capture, Maps JSON context)
 * - 02_renders_generados/ (ALL render iterations v1..vN, active hero copy, surgical masks, catalog JSON)
 * - 03_videos_animaciones/ (all generated/uploaded video files + catalog JSON)
 * - 04_planos_y_web_cliente/ (all floor plan images, standalone offline HTML website, commercial data JSON)
 * - 05_datos_tecnicos_y_costes/ (project config, compiled prompt, full prompt history, cost & token audit JSON)
 */
export async function buildCompleteProjectZipBlob(
  input: CompleteProjectArchiveInput
): Promise<CompleteProjectZipResult> {
  const {
    project,
    activeIteration,
    iterations,
    costEvents,
    compiledPrompt,
    tariffs,
    assetsById,
    videos,
    standaloneShowcaseHtml,
    exportedAtIso = new Date().toISOString(),
  } = input;

  const zip = new JSZip();
  const sortedIters = [...iterations].sort((a, b) => a.versionNumber - b.versionNumber);
  const heroIter = activeIteration ?? sortedIters[sortedIters.length - 1] ?? null;
  const audit = computeProjectArchiveAudit(sortedIters, costEvents, tariffs.eurPerUsd);

  const trackedPaths: string[] = [];
  const addFile = (path: string, data: string | Blob | Uint8Array) => {
    zip.file(path, data);
    trackedPaths.push(path);
  };

  // 1. Structured Summary Report (PDF + HTML)
  if (input.summaryPdfBlob) {
    addFile('informe_resumen_proyecto.pdf', input.summaryPdfBlob);
  }
  const summaryHtml = buildProjectSummaryPdfHtml(input);
  addFile('informe_resumen_proyecto.html', summaryHtml);

  // 2. Folder 01: Escena, Base 3D, Referencias & Emplazamiento
  if (project.baseAssetId && assetsById[project.baseAssetId]) {
    const base = assetsById[project.baseAssetId];
    addFile(`01_escena_y_referencias/base_3d_original.${extensionFromMime(base.mimeType, 'png')}`, base.blob);
  }
  if (
    project.chainedBaseAssetId &&
    project.chainedBaseAssetId !== project.baseAssetId &&
    assetsById[project.chainedBaseAssetId]
  ) {
    const chained = assetsById[project.chainedBaseAssetId];
    addFile(
      `01_escena_y_referencias/base_encadenada.${extensionFromMime(chained.mimeType, 'png')}`,
      chained.blob
    );
  }
  for (let i = 0; i < project.references.length; i++) {
    const ref = project.references[i];
    const asset = assetsById[ref.assetId];
    if (!asset) continue;
    const num = String(i + 1).padStart(2, '0');
    const ext = extensionFromMime(asset.mimeType, 'jpg');
    const baseName = asset.name.replace(/\.[^./]+$/, '');
    addFile(
      `01_escena_y_referencias/ref_${num}_${ref.role}_${sanitizeArchiveSlug(baseName, 'ref')}.${ext}`,
      asset.blob
    );
  }
  if (project.siteMap && assetsById[project.siteMap.assetId]) {
    const siteAsset = assetsById[project.siteMap.assetId];
    addFile(
      `01_escena_y_referencias/emplazamiento_mapa.${extensionFromMime(siteAsset.mimeType, 'jpg')}`,
      siteAsset.blob
    );
  }
  if (project.siteGeoContext) {
    addFile(
      '01_escena_y_referencias/contexto_geografico_maps.json',
      JSON.stringify(project.siteGeoContext, null, 2)
    );
  }

  // 3. Folder 02: ALL Generated Renders (v1..vN + active hero + surgical masks)
  if (heroIter && assetsById[heroIter.outputAssetId]) {
    const heroAsset = assetsById[heroIter.outputAssetId];
    addFile(
      `02_renders_generados/render_principal_v${String(heroIter.versionNumber).padStart(2, '0')}_${heroIter.resolution}.${extensionFromMime(heroAsset.mimeType, 'png')}`,
      heroAsset.blob
    );
  }
  for (const it of sortedIters) {
    const ver = String(it.versionNumber).padStart(2, '0');
    const scenarioSlug = sanitizeArchiveSlug(it.paramsSnapshot.lightingScenario, 'render');
    const outAsset = assetsById[it.outputAssetId];
    if (outAsset) {
      const ext = extensionFromMime(outAsset.mimeType, 'png');
      addFile(`02_renders_generados/v${ver}_${it.resolution}_${scenarioSlug}.${ext}`, outAsset.blob);
    }
    if (it.maskAssetId && assetsById[it.maskAssetId]) {
      const maskAsset = assetsById[it.maskAssetId];
      addFile(
        `02_renders_generados/v${ver}_mascara_edicion.${extensionFromMime(maskAsset.mimeType, 'png')}`,
        maskAsset.blob
      );
    }
    if (it.layerAssetIds && it.layerAssetIds.length > 0) {
      for (const layer of it.layerAssetIds) {
        const layerAsset = assetsById[layer.assetId];
        if (!layerAsset) continue;
        const layerIdx = String(layer.layerIndex).padStart(2, '0');
        const layerSlug = sanitizeArchiveSlug(layer.label, 'capa');
        const ext = extensionFromMime(layerAsset.mimeType || layer.mimeType, 'png');
        addFile(
          `02_renders_generados/layers/v${ver}_layer_${layerIdx}_${layerSlug}.${ext}`,
          layerAsset.blob
        );
      }
    }
    if (it.svgContent && it.svgContent.trim()) {
      addFile(`02_renders_generados/svg/v${ver}_${scenarioSlug}.svg`, it.svgContent);
    }
  }
  addFile(
    '02_renders_generados/catalogo_renders.json',
    JSON.stringify(
      sortedIters.map((it) => ({
        version: it.versionNumber,
        id: it.id,
        createdAt: new Date(it.createdAt).toISOString(),
        resolution: it.resolution,
        aspectRatio: it.aspectRatio,
        thinkingLevel: it.thinkingLevel,
        model: it.model,
        taskMode: it.taskMode ?? it.paramsSnapshot.taskMode ?? 'render',
        backgroundMode: it.backgroundMode ?? it.paramsSnapshot.backgroundMode ?? 'auto',
        layersCount: it.layerAssetIds?.length ?? 0,
        hasSvg: Boolean(it.svgContent),
        isFavorite: it.isFavorite,
        hasMask: it.hasMask,
        latencyMs: it.latencyMs,
        realCostUsd: Number(it.realCostUsd.toFixed(6)),
        realCostEur: Number(it.realCostEur.toFixed(6)),
        estimatedSavingsUsd: Number((it.estimatedSavingsUsd || 0).toFixed(6)),
        usageMetadata: it.usageMetadata,
        params: it.paramsSnapshot,
      })),
      null,
      2
    )
  );

  // 4. Folder 03: Videos & Animations
  if (videos.length > 0) {
    for (let i = 0; i < videos.length; i++) {
      const vid = videos[i];
      if (!vid.blob) continue;
      const num = String(i + 1).padStart(2, '0');
      const ext = extensionFromMime(vid.mimeType, 'mp4');
      addFile(
        `03_videos_animaciones/video_${num}_${sanitizeArchiveSlug(vid.title, 'clip')}.${ext}`,
        vid.blob
      );
    }
    addFile(
      '03_videos_animaciones/catalogo_videos.json',
      JSON.stringify(
        videos.map((v) => ({
          id: v.id,
          title: v.title,
          caption: v.caption,
          mimeType: v.mimeType,
          durationLabel: v.durationLabel ?? null,
          createdAt: new Date(v.createdAt).toISOString(),
        })),
        null,
        2
      )
    );
  }

  // 5. Folder 04: Floor Plans & Client Interactive Website
  const showcase = project.showcaseConfig ?? null;
  if (showcase) {
    for (let i = 0; i < showcase.floorPlans.length; i++) {
      const fp = showcase.floorPlans[i];
      const decoded = fp.imageUrl ? decodeDataUrlToBytes(fp.imageUrl) : null;
      if (decoded) {
        const num = String(i + 1).padStart(2, '0');
        addFile(
          `04_planos_y_web_cliente/plano_${num}_${sanitizeArchiveSlug(fp.title, 'planta')}.${decoded.ext}`,
          decoded.bytes
        );
      }
    }
    addFile(
      '04_planos_y_web_cliente/datos_web_cliente.json',
      JSON.stringify(
        {
          ...showcase,
          floorPlans: showcase.floorPlans.map((fp) => ({
            ...fp,
            imageUrl: fp.imageUrl?.startsWith('data:') ? '[archivo en carpeta 04_planos_y_web_cliente/]' : fp.imageUrl,
          })),
        },
        null,
        2
      )
    );
  }
  if (standaloneShowcaseHtml) {
    addFile('04_planos_y_web_cliente/web_cliente_offline.html', standaloneShowcaseHtml);
  }

  // 6. Folder 05: Technical Config, Prompts & Full Cost Audit
  addFile(
    '05_datos_tecnicos_y_costes/configuracion_proyecto.json',
    JSON.stringify(
      {
        projectId: project.id,
        projectName: project.name,
        exportedAt: exportedAtIso,
        model: heroIter?.model ?? tariffs.modelId,
        resolution: project.resolution,
        thinkingLevel: project.thinkingLevel,
        params: project.params,
        references: project.references,
        siteMap: project.siteMap,
        siteGeoContext: project.siteGeoContext ?? null,
      },
      null,
      2
    )
  );
  addFile(
    '05_datos_tecnicos_y_costes/prompt_compilado_actual.txt',
    heroIter?.promptUsed ?? compiledPrompt
  );
  if (sortedIters.length > 0) {
    const historyText = sortedIters
      .map(
        (it) =>
          `========================================\nVERSION v${it.versionNumber} (${it.resolution} · ${it.paramsSnapshot.lightingScenario} · ${new Date(it.createdAt).toISOString()})\n========================================\n${it.promptUsed}\n`
      )
      .join('\n');
    addFile('05_datos_tecnicos_y_costes/historial_prompts.txt', historyText);
  }
  addFile(
    '05_datos_tecnicos_y_costes/auditoria_costes_y_tokens.json',
    JSON.stringify(
      {
        projectName: project.name,
        exportedAt: exportedAtIso,
        currencyRateEurPerUsd: tariffs.eurPerUsd,
        summary: audit,
        costEvents: costEvents.map((ev) => ({
          id: ev.id,
          category: ev.category,
          label: ev.label,
          createdAt: new Date(ev.createdAt).toISOString(),
          realCostUsd: Number(ev.realCostUsd.toFixed(6)),
          realCostEur: Number(ev.realCostEur.toFixed(6)),
          inputTokens: ev.inputTokens,
          outputTokens: ev.outputTokens,
          thinkingTokens: ev.thinkingTokens,
        })),
      },
      null,
      2
    )
  );

  // 7. Root README Index
  const readmeLines = [
    `PAQUETE COMPLETO DEL PROYECTO — ${project.name.toUpperCase()}`,
    `Exportado: ${new Date(exportedAtIso).toLocaleString('es-ES')}`,
    `====================================================================`,
    ``,
    `RESUMEN DEL CONTENIDO:`,
    `- Renders generados: ${sortedIters.length} versiones`,
    `- Referencias visuales: ${project.references.length}${project.siteMap ? ' + captura emplazamiento' : ''}`,
    `- Vídeos / animaciones: ${videos.length}`,
    `- Planos interactivos: ${showcase?.floorPlans.length ?? 0}`,
    `- Coste total registrado: ${formatCurrency(audit.totalCostUsd, 'USD', 4)} (${formatCurrency(audit.totalCostEur, 'EUR', 4)})`,
    ``,
    `ESTRUCTURA DE CARPETAS:`,
    ...(input.summaryPdfBlob
      ? [`- informe_resumen_proyecto.pdf  -> Informe resumen estructurado A4 en PDF listo para compartir`]
      : []),
    `- informe_resumen_proyecto.html -> Informe resumen en HTML interactivo`,
    `- 01_escena_y_referencias/      -> Render base 3D, referencias de materiales/luz y contexto Google Maps`,
    `- 02_renders_generados/         -> Todas las versiones v1..vN, render principal, capas PNG, SVG, máscaras y catálogo JSON`,
    `- 03_videos_animaciones/        -> Clips MP4/WebM generados o subidos al proyecto`,
    `- 04_planos_y_web_cliente/      -> Planos de planta, web interactiva offline (.html) y datos comerciales`,
    `- 05_datos_tecnicos_y_costes/   -> Configuración, historial completo de prompts y auditoría de costes/tokens`,
    ``,
    `ARCHIVOS INCLUIDOS (${trackedPaths.length + 1}):`,
    ...trackedPaths.map((p) => `  · ${p}`),
    `  · LEEME_INDICE.txt`,
  ];
  addFile('LEEME_INDICE.txt', readmeLines.join('\n'));

  const blob = await zip.generateAsync({ type: 'blob' });
  const filename = `proyecto_completo_${sanitizeArchiveSlug(project.name)}.zip`;
  return {
    blob,
    filename,
    fileCount: trackedPaths.length,
    paths: trackedPaths,
  };
}
