import { jsPDF } from 'jspdf';
import type {
  ProjectShowcaseConfig,
  ReferenceRole,
} from '../types/studio';
import type { MonthlyCostPoint, ConsumptionAuditSummary } from './consumptionAnalytics';
import { formatCurrency } from './costCalculator';
import {
  computeProjectArchiveAudit,
  sanitizeArchiveSlug,
  type CompleteProjectArchiveInput,
} from './projectArchive';
import {
  formatEurCurrency,
  sanitizeHexColor,
  type ShowcaseMediaBundle,
} from './showcaseBuilder';

export interface GeneratedPdfResult {
  blob: Blob;
  filename: string;
  pageCount: number;
}

const ROLE_LABELS_ES: Record<ReferenceRole, string> = {
  material_pbr: 'Material / Textura PBR',
  lighting_atmosphere: 'Iluminacion / Atmosfera',
  photo_quality: 'Acabado Fotografico',
};

/**
 * Normalizes text for jsPDF standard WinAnsi/Latin-1 fonts so Spanish accents
 * render crisply and non-WinAnsi symbols (emojis, stars, arrows) never produce mojibake.
 */
function pdfText(raw: string | number | null | undefined): string {
  if (raw === null || raw === undefined) return '';
  return String(raw)
    .replace(/\u2014/g, ' - ') // em-dash
    .replace(/\u2013/g, '-') // en-dash
    .replace(/\u2026/g, '...') // ellipsis
    .replace(/\u2018|\u2019/g, "'")
    .replace(/\u201C|\u201D/g, '"')
    .replace(/\u2605/g, '*') // star
    .replace(/\u2192/g, '->')
    .replace(/\u00D7/g, 'x') // multiplication sign
    .replace(/\u2022|\u00B7/g, ' · ')
    .replace(/€/g, 'EUR ')
    .replace(/\u00A0/g, ' ')
    .replace(/[^\x09\x0A\x0D\x20-\x7E\xA0-\xFF]/g, '');
}

function hexToRgb(hex: string, fallback: [number, number, number] = [180, 116, 18]): [number, number, number] {
  const safe = sanitizeHexColor(hex, '');
  if (!safe || safe.length !== 7) return fallback;
  const r = parseInt(safe.slice(1, 3), 16);
  const g = parseInt(safe.slice(3, 5), 16);
  const b = parseInt(safe.slice(5, 7), 16);
  if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b)) return fallback;
  return [r, g, b];
}

function decodeBase64Bytes(b64: string): Uint8Array | null {
  try {
    if (typeof Buffer !== 'undefined') {
      return new Uint8Array(Buffer.from(b64, 'base64'));
    }
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}

/**
 * Extracts natural pixel dimensions directly from PNG/JPEG header bytes
 * so image aspect-ratio fitting works identically in browser & Node.js.
 */
function parseImageDimensionsFromDataUrl(
  dataUrl: string
): { format: 'JPEG' | 'PNG'; width: number; height: number } | null {
  const match = dataUrl.match(/^data:image\/(jpeg|jpg|png);base64,(.+)$/i);
  if (!match) return null;
  const format: 'JPEG' | 'PNG' = match[1].toLowerCase() === 'png' ? 'PNG' : 'JPEG';
  const bytes = decodeBase64Bytes(match[2].slice(0, 65536));
  if (!bytes || bytes.length < 24) return { format, width: 16, height: 9 };

  if (format === 'PNG' && bytes[0] === 0x89 && bytes[1] === 0x50) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const width = view.getUint32(16, false);
    const height = view.getUint32(20, false);
    if (width > 0 && height > 0) return { format, width, height };
  }

  if (format === 'JPEG' && bytes[0] === 0xff && bytes[1] === 0xd8) {
    let i = 2;
    while (i + 9 < bytes.length) {
      if (bytes[i] !== 0xff) {
        i += 1;
        continue;
      }
      const marker = bytes[i + 1];
      if (
        marker === 0xc0 ||
        marker === 0xc1 ||
        marker === 0xc2 ||
        marker === 0xc3 ||
        marker === 0xc5 ||
        marker === 0xc6 ||
        marker === 0xc7 ||
        marker === 0xc9 ||
        marker === 0xca ||
        marker === 0xcb
      ) {
        const height = (bytes[i + 5] << 8) | bytes[i + 6];
        const width = (bytes[i + 7] << 8) | bytes[i + 8];
        if (width > 0 && height > 0) return { format, width, height };
      }
      const segLen = (bytes[i + 2] << 8) | bytes[i + 3];
      if (segLen < 2) break;
      i += 2 + segLen;
    }
  }

  return { format, width: 16, height: 9 };
}

/**
 * Draws a JPEG/PNG data URL inside a bounded box while preserving aspect ratio (contain/cover).
 * Gracefully draws a clean placeholder frame if the image is absent or invalid.
 */
function drawImageInBox(
  doc: jsPDF,
  dataUrl: string | null | undefined,
  x: number,
  y: number,
  boxW: number,
  boxH: number,
  options: { fillBg?: [number, number, number]; placeholder?: string } = {}
): void {
  const bg = options.fillBg ?? [243, 245, 249];
  doc.setFillColor(bg[0], bg[1], bg[2]);
  doc.rect(x, y, boxW, boxH, 'F');

  if (dataUrl && dataUrl.startsWith('data:image/')) {
    const info = parseImageDimensionsFromDataUrl(dataUrl);
    if (info) {
      const imgRatio = info.width / Math.max(1, info.height);
      const boxRatio = boxW / Math.max(1, boxH);
      let drawW = boxW;
      let drawH = boxH;
      let drawX = x;
      let drawY = y;
      if (imgRatio > boxRatio) {
        drawH = boxW / imgRatio;
        drawY = y + (boxH - drawH) / 2;
      } else {
        drawW = boxH * imgRatio;
        drawX = x + (boxW - drawW) / 2;
      }
      try {
        doc.addImage(dataUrl, info.format, drawX, drawY, drawW, drawH, undefined, 'MEDIUM');
        return;
      } catch {
        // Fallback to placeholder below
      }
    }
  }

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(138, 148, 166);
  doc.text(pdfText(options.placeholder || 'Sin vista previa'), x + boxW / 2, y + boxH / 2 + 1, {
    align: 'center',
  });
}

function addPageFooters(doc: jsPDF, leftLabel: string, rightLabel: string): void {
  const totalPages = doc.getNumberOfPages();
  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  const marginX = 14;
  const maxSideW = (pageW - marginX * 2) * 0.46;

  for (let p = 1; p <= totalPages; p++) {
    doc.setPage(p);
    doc.setDrawColor(226, 230, 238);
    doc.setLineWidth(0.25);
    doc.line(marginX, pageH - 12, pageW - marginX, pageH - 12);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.2);
    doc.setTextColor(112, 122, 138);
    const leftClip = doc.splitTextToSize(pdfText(leftLabel), maxSideW)[0] || '';
    const rightFull = pdfText(`${rightLabel}  ·  Pag. ${p} / ${totalPages}`);
    const rightClip = doc.splitTextToSize(rightFull, maxSideW + 14)[0] || rightFull;
    doc.text(leftClip, marginX, pageH - 7.5);
    doc.text(rightClip, pageW - marginX, pageH - 7.5, { align: 'right' });
  }
}

/**
 * Generates a real binary A4 Portrait PDF Blob containing the complete structured Project Summary:
 * - Executive KPIs + Before/After Visual Comparison
 * - Scene, Google Maps structured context & Visual References with HEX swatches
 * - Chronological Render Catalog (v1..vN) with thumbnails, optics, tokens & real costs
 * - Videos, Interactive Floor Plans & Commercial Units (when present)
 * - Consolidated Cost & Token Audit + Technical Config + Compiled Reference Prompt
 */
export function buildProjectSummaryPdfBlob(
  input: CompleteProjectArchiveInput
): GeneratedPdfResult {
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

  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4', compress: true });
  const pageW = 210;
  const pageH = 297;
  const marginX = 14;
  const contentW = pageW - marginX * 2; // 182mm
  const bottomLimit = pageH - 17;

  const sortedIters = [...iterations].sort((a, b) => a.versionNumber - b.versionNumber);
  const heroIter = activeIteration ?? sortedIters[sortedIters.length - 1] ?? null;
  const audit = computeProjectArchiveAudit(sortedIters, costEvents, tariffs.eurPerUsd);
  const activeParams = heroIter?.paramsSnapshot ?? project.params;

  const showcase = project.showcaseConfig ?? null;
  const floorPlans = showcase?.floorPlans ?? [];
  const properties = showcase?.properties ?? [];

  const exportDateStr = new Date(exportedAtIso).toLocaleDateString('es-ES', {
    day: '2-digit',
    month: 'long',
    year: 'numeric',
  });

  const locationText = project.siteGeoContext
    ? `${project.siteGeoContext.label} (${project.siteGeoContext.lat.toFixed(4)}, ${project.siteGeoContext.lng.toFixed(4)})`
    : showcase?.locationDisplay || 'Sin emplazamiento fijado';

  let y = 14;

  const ensureSpace = (neededMm: number) => {
    if (y + neededMm > bottomLimit) {
      doc.addPage();
      y = 16;
    }
  };

  const drawSectionHeader = (title: string, rightMeta: string, minFollowingMm = 20) => {
    ensureSpace(12 + minFollowingMm);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11.5);
    doc.setTextColor(15, 19, 26);
    doc.text(pdfText(title), marginX, y);

    if (rightMeta) {
      doc.setFont('courier', 'normal');
      doc.setFontSize(8);
      doc.setTextColor(102, 112, 128);
      doc.text(pdfText(rightMeta), pageW - marginX, y, { align: 'right' });
    }

    y += 2.2;
    doc.setDrawColor(216, 222, 232);
    doc.setLineWidth(0.3);
    doc.line(marginX, y, pageW - marginX, y);
    y += 4.5;
  };

  // ==================== HEADER ====================
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.5);
  doc.setTextColor(180, 116, 18);
  doc.text('AI RENDER ENGINE STUDIO  ·  INFORME RESUMEN DEL PROYECTO', marginX, y);
  y += 6;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(18);
  doc.setTextColor(15, 19, 26);
  const titleLines = doc.splitTextToSize(pdfText(project.name), 118);
  doc.text(titleLines, marginX, y);

  // Right-aligned header metadata
  doc.setFont('courier', 'normal');
  doc.setFontSize(7.8);
  doc.setTextColor(80, 90, 108);
  doc.text(pdfText(`Fecha: ${exportDateStr}`), pageW - marginX, 20, { align: 'right' });
  doc.text(pdfText(`Modelo: ${heroIter?.model ?? tariffs.modelId}`), pageW - marginX, 24, {
    align: 'right',
  });
  doc.text(pdfText(`Resolucion activa: ${heroIter?.resolution ?? project.resolution}`), pageW - marginX, 28, {
    align: 'right',
  });

  y += Math.max(6, titleLines.length * 6.5);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(94, 103, 120);
  doc.text(pdfText(locationText), marginX, y);
  y += 3.5;

  doc.setDrawColor(20, 24, 32);
  doc.setLineWidth(0.65);
  doc.line(marginX, y, pageW - marginX, y);
  y += 5;

  // ==================== KPI EXECUTIVE STRIP ====================
  const kpis = [
    {
      label: 'RENDERS',
      value: String(audit.rendersCount),
      sub: `${audit.rendersByRes['1K'].count}·1K / ${audit.rendersByRes['2K'].count}·2K / ${audit.rendersByRes['4K'].count}·4K${audit.rendersByRes['8K'].count > 0 ? ` / ${audit.rendersByRes['8K'].count}·8K` : ''}`,
      bg: [248, 249, 251] as [number, number, number],
      border: [226, 230, 238] as [number, number, number],
      valColor: [15, 19, 26] as [number, number, number],
    },
    {
      label: 'REFERENCIAS',
      value: String(project.references.length),
      sub: project.siteMap ? '+ Emplazamiento' : 'Solo materiales',
      bg: [248, 249, 251] as [number, number, number],
      border: [226, 230, 238] as [number, number, number],
      valColor: [15, 19, 26] as [number, number, number],
    },
    {
      label: 'VIDEOS',
      value: String(videos.length),
      sub: videos.length > 0 ? 'Clips guardados' : 'Sin clips',
      bg: [248, 249, 251] as [number, number, number],
      border: [226, 230, 238] as [number, number, number],
      valColor: [15, 19, 26] as [number, number, number],
    },
    {
      label: 'PLANOS / UDS',
      value: `${floorPlans.length} / ${properties.length}`,
      sub: 'Web Cliente',
      bg: [248, 249, 251] as [number, number, number],
      border: [226, 230, 238] as [number, number, number],
      valColor: [15, 19, 26] as [number, number, number],
    },
    {
      label: 'COSTE TOTAL',
      value: formatCurrency(audit.totalCostUsd, 'USD', 4),
      sub: formatCurrency(audit.totalCostEur, 'EUR', 4),
      bg: [255, 251, 242] as [number, number, number],
      border: [238, 212, 163] as [number, number, number],
      valColor: [161, 98, 7] as [number, number, number],
    },
    {
      label: 'AHORRO EST.',
      value: formatCurrency(audit.rendersSavingsUsd, 'USD', 3),
      sub: 'Optimizacion auto',
      bg: [244, 251, 247] as [number, number, number],
      border: [187, 231, 206] as [number, number, number],
      valColor: [6, 118, 71] as [number, number, number],
    },
  ];

  const kpiGap = 2.4;
  const kpiW = (contentW - kpiGap * 5) / 6;
  const kpiH = 18;
  kpis.forEach((k, idx) => {
    const kx = marginX + idx * (kpiW + kpiGap);
    doc.setFillColor(k.bg[0], k.bg[1], k.bg[2]);
    doc.setDrawColor(k.border[0], k.border[1], k.border[2]);
    doc.setLineWidth(0.25);
    doc.roundedRect(kx, y, kpiW, kpiH, 2, 2, 'FD');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.2);
    doc.setTextColor(102, 112, 128);
    doc.text(pdfText(k.label), kx + 2.5, y + 4.3);

    doc.setFont('courier', 'bold');
    doc.setFontSize(10.5);
    doc.setTextColor(k.valColor[0], k.valColor[1], k.valColor[2]);
    doc.text(pdfText(k.value), kx + 2.5, y + 10.6);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6.4);
    doc.setTextColor(106, 115, 130);
    doc.text(pdfText(k.sub), kx + 2.5, y + 15.4);
  });
  y += kpiH + 5;

  // ==================== BEFORE / AFTER COMPARISON ====================
  const baseAsset = project.baseAssetId ? assetsById[project.baseAssetId] : undefined;
  const heroAsset = heroIter ? assetsById[heroIter.outputAssetId] : undefined;
  if (baseAsset?.dataUrl || heroAsset?.dataUrl) {
    const cmpGap = 4;
    const cmpW = (contentW - cmpGap) / 2;
    const cmpImgH = 50;
    const cmpTotalH = cmpImgH + 8;
    ensureSpace(cmpTotalH + 3);

    const panels = [
      {
        img: baseAsset?.dataUrl,
        leftCap: 'Antes · Render Base 3D',
        rightCap: baseAsset ? `${baseAsset.width}x${baseAsset.height}px` : '',
        placeholder: 'Sin render base 3D',
      },
      {
        img: heroAsset?.dataUrl,
        leftCap: heroIter ? `Despues · Render v${heroIter.versionNumber} (${heroIter.resolution})` : 'Render Principal',
        rightCap: heroIter ? heroIter.paramsSnapshot.lightingScenario : '',
        placeholder: 'Sin render generado',
      },
    ];

    panels.forEach((p, idx) => {
      const px = marginX + idx * (cmpW + cmpGap);
      doc.setDrawColor(224, 229, 237);
      doc.setLineWidth(0.25);
      doc.setFillColor(248, 249, 251);
      doc.roundedRect(px, y, cmpW, cmpTotalH, 2, 2, 'FD');

      drawImageInBox(doc, p.img, px + 0.4, y + 0.4, cmpW - 0.8, cmpImgH - 0.4, {
        placeholder: p.placeholder,
      });

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7.8);
      doc.setTextColor(25, 31, 42);
      doc.text(pdfText(p.leftCap), px + 3, y + cmpImgH + 5.2);

      if (p.rightCap) {
        doc.setFont('courier', 'normal');
        doc.setFontSize(7);
        doc.setTextColor(102, 112, 128);
        doc.text(pdfText(p.rightCap), px + cmpW - 3, y + cmpImgH + 5.2, { align: 'right' });
      }
    });

    y += cmpTotalH + 7;
  }

  // ==================== SECTION 1: SCENE, MAPS & REFERENCES ====================
  drawSectionHeader(
    '1. Escena, Emplazamiento y Referencias Visuales',
    `${project.references.length} refs · ${project.siteGeoContext ? 'Contexto Maps activo' : 'Sin contexto Maps'}`
  );

  const siteMapAsset = project.siteMap ? assetsById[project.siteMap.assetId] : undefined;
  const geo = project.siteGeoContext;

  if (geo || siteMapAsset) {
    ensureSpace(46);
    const leftW = siteMapAsset ? contentW * 0.57 : contentW;
    const rightW = siteMapAsset ? contentW - leftW - 4 : 0;

    // Geo context text lines
    const geoLines: Array<{ label: string; text: string }> = [];
    if (geo?.structured) {
      geoLines.push({ label: 'Solar:', text: geo.structured.solarOrientation });
      geoLines.push({ label: 'Entorno:', text: geo.structured.environmentType });
      geoLines.push({ label: 'Clima/Flora:', text: geo.structured.climateVegetation });
      geoLines.push({ label: 'Arquitectura:', text: geo.structured.localArchStyle });
      geoLines.push({ label: 'Luz natural:', text: geo.structured.naturalLight });
      if (geo.structured.renderDirectiveEn) {
        geoLines.push({ label: 'Directriz:', text: geo.structured.renderDirectiveEn });
      }
    } else if (geo?.groundingSummary) {
      geoLines.push({ label: 'Contexto:', text: geo.groundingSummary });
    } else {
      geoLines.push({ label: 'Emplazamiento:', text: 'Captura de emplazamiento adjuntada al proyecto.' });
    }

    // Measure height
    doc.setFontSize(8);
    let textBlockH = 9;
    const wrappedRows = geoLines.map((row) => {
      const wrapped = doc.splitTextToSize(pdfText(`${row.label} ${row.text}`), leftW - 6);
      textBlockH += wrapped.length * 3.8 + 1.2;
      return wrapped;
    });
    const boxH = Math.max(40, textBlockH + 3);
    ensureSpace(boxH + 4);

    // Left box: Maps context
    doc.setFillColor(248, 249, 251);
    doc.setDrawColor(226, 230, 238);
    doc.roundedRect(marginX, y, leftW, boxH, 2, 2, 'FD');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.2);
    doc.setTextColor(96, 106, 122);
    doc.text('CONTEXTO GEOGRAFICO Y SOLAR (GOOGLE MAPS)', marginX + 3, y + 5);

    let ty = y + 9.5;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(32, 39, 51);
    for (const lines of wrappedRows) {
      doc.text(lines, marginX + 3, ty);
      ty += lines.length * 3.8 + 1.2;
    }

    // Right box: Site Map capture
    if (siteMapAsset) {
      const rx = marginX + leftW + 4;
      doc.setFillColor(248, 249, 251);
      doc.setDrawColor(226, 230, 238);
      doc.roundedRect(rx, y, rightW, boxH, 2, 2, 'FD');

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7.2);
      doc.setTextColor(96, 106, 122);
      doc.text('CAPTURA DE EMPLAZAMIENTO', rx + 3, y + 5);

      const mapImgH = boxH - 14;
      drawImageInBox(doc, siteMapAsset.dataUrl, rx + 3, y + 7, rightW - 6, mapImgH, {
        placeholder: 'Sin imagen de mapa',
      });

      if (project.siteMap?.notes) {
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(7);
        doc.setTextColor(90, 99, 116);
        const noteLine = doc.splitTextToSize(pdfText(project.siteMap.notes), rightW - 6)[0] || '';
        doc.text(noteLine, rx + 3, y + boxH - 2.5);
      }
    }

    y += boxH + 4;
  }

  // Visual References 2-col grid
  if (project.references.length > 0) {
    const refGap = 3.5;
    const refW = (contentW - refGap) / 2;
    const refH = 26;

    for (let i = 0; i < project.references.length; i += 2) {
      ensureSpace(refH + 3);
      for (let col = 0; col < 2; col++) {
        const ref = project.references[i + col];
        if (!ref) continue;
        const asset = assetsById[ref.assetId];
        const rx = marginX + col * (refW + refGap);

        doc.setFillColor(255, 255, 255);
        doc.setDrawColor(226, 230, 238);
        doc.setLineWidth(0.25);
        doc.roundedRect(rx, y, refW, refH, 2, 2, 'FD');

        drawImageInBox(doc, asset?.dataUrl, rx + 2.2, y + 2.2, 21.6, 21.6, {
          placeholder: 'Ref',
        });

        const tx = rx + 26;
        const tw = refW - 28;
        const roleLabel = ROLE_LABELS_ES[ref.role] || ref.role;
        const zoneSuffix = ref.zoneGroup ? ` · ${ref.zoneGroup}` : '';
        const offSuffix = ref.enabled === false ? ' (Inactiva)' : '';

        doc.setFont('helvetica', 'bold');
        doc.setFontSize(6.6);
        doc.setTextColor(180, 116, 18);
        doc.text(pdfText(`${roleLabel}${zoneSuffix}${offSuffix}`), tx, y + 5.5);

        doc.setFont('helvetica', 'bold');
        doc.setFontSize(8.2);
        doc.setTextColor(18, 22, 30);
        const nameLine = doc.splitTextToSize(pdfText(asset?.name || `Referencia #${i + col + 1}`), tw)[0] || '';
        doc.text(nameLine, tx, y + 10);

        if (ref.assignmentNote?.trim()) {
          doc.setFont('helvetica', 'normal');
          doc.setFontSize(7.2);
          doc.setTextColor(84, 94, 110);
          const noteLines = doc.splitTextToSize(pdfText(ref.assignmentNote.trim()), tw).slice(0, 2);
          doc.text(noteLines, tx, y + 14);
        }

        // Draw real colored HEX swatches
        const swatches = (ref.paletteHexes || []).slice(0, 4);
        let sx = tx;
        swatches.forEach((rawHex) => {
          const safeHex = sanitizeHexColor(rawHex, '#888888');
          const [r, g, b] = hexToRgb(safeHex, [136, 136, 136]);
          if (sx + 14 > rx + refW - 1) return;
          doc.setFillColor(r, g, b);
          doc.setDrawColor(190, 196, 208);
          doc.rect(sx, y + 20.5, 3.2, 3.2, 'FD');
          doc.setFont('courier', 'normal');
          doc.setFontSize(6);
          doc.setTextColor(80, 90, 108);
          doc.text(safeHex, sx + 4, y + 23);
          sx += 15.5;
        });
      }
      y += refH + 3.2;
    }
    y += 2;
  }

  // ==================== SECTION 2: ALL GENERATED RENDERS ====================
  drawSectionHeader(
    '2. Catalogo Completo de Renders Generados',
    `${sortedIters.length} ${sortedIters.length === 1 ? 'version' : 'versiones'}`,
    sortedIters.length > 0 ? 74 : 12
  );

  if (sortedIters.length === 0) {
    ensureSpace(10);
    doc.setFont('helvetica', 'italic');
    doc.setFontSize(8.5);
    doc.setTextColor(102, 112, 128);
    doc.text('Aun no se han generado versiones de render en este proyecto.', marginX, y);
    y += 8;
  } else {
    const cardGap = 4;
    const cardW = (contentW - cardGap) / 2;
    const imgH = 44;
    const cardH = imgH + 26;

    for (let i = 0; i < sortedIters.length; i += 2) {
      ensureSpace(cardH + 4);
      for (let col = 0; col < 2; col++) {
        const it = sortedIters[i + col];
        if (!it) continue;
        const cx = marginX + col * (cardW + cardGap);
        const isHero = heroIter?.id === it.id;
        const asset = assetsById[it.outputAssetId];

        doc.setFillColor(255, 255, 255);
        if (isHero) {
          doc.setDrawColor(217, 155, 38);
          doc.setLineWidth(0.5);
        } else {
          doc.setDrawColor(224, 229, 237);
          doc.setLineWidth(0.25);
        }
        doc.roundedRect(cx, y, cardW, cardH, 2, 2, 'FD');

        drawImageInBox(doc, asset?.dataUrl, cx + 0.5, y + 0.5, cardW - 1, imgH - 0.5, {
          placeholder: `Render v${it.versionNumber}`,
        });

        // Top-left dark badge on image
        const nb3Suffix = it.svgContent
          ? ' · SVG'
          : it.layerAssetIds && it.layerAssetIds.length > 0
            ? ` · ${it.layerAssetIds.length} CAPAS`
            : it.taskMode && it.taskMode !== 'render'
              ? ` · ${it.taskMode.toUpperCase()}`
              : '';
        const badgeText = `v${it.versionNumber} · ${it.resolution}${nb3Suffix}${isHero ? ' · PRINCIPAL' : ''}${it.isFavorite ? ' *' : ''}`;
        const badgeW = Math.min(cardW - 6, badgeText.length * 1.65 + 5);
        doc.setFillColor(18, 22, 30);
        doc.roundedRect(cx + 2.5, y + 2.5, badgeW, 5.2, 1.2, 1.2, 'F');
        doc.setFont('courier', 'bold');
        doc.setFontSize(6.6);
        doc.setTextColor(255, 255, 255);
        doc.text(pdfText(badgeText), cx + 4.3, y + 6);

        // Info section below thumbnail
        const iy = y + imgH + 4.5;
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(8.5);
        doc.setTextColor(15, 19, 26);
        doc.text(pdfText(it.paramsSnapshot.lightingScenario), cx + 3, iy);

        const createdDate = new Date(it.createdAt).toLocaleDateString('es-ES', {
          day: '2-digit',
          month: 'short',
        });
        doc.setFont('courier', 'normal');
        doc.setFontSize(7);
        doc.setTextColor(102, 112, 128);
        doc.text(pdfText(createdDate), cx + cardW - 3, iy, { align: 'right' });

        doc.setFont('courier', 'normal');
        doc.setFontSize(6.8);
        doc.setTextColor(76, 86, 104);
        const specLine = `${it.paramsSnapshot.focalLength} · f/${it.paramsSnapshot.aperture} · ${it.paramsSnapshot.atmosphere} · ${(it.latencyMs / 1000).toFixed(1)}s`;
        doc.text(doc.splitTextToSize(pdfText(specLine), cardW - 6)[0] || '', cx + 3, iy + 4.5);

        doc.setFont('courier', 'bold');
        doc.setFontSize(7);
        doc.setTextColor(25, 31, 42);
        doc.text(
          pdfText(
            `Coste: ${formatCurrency(it.realCostUsd, 'USD', 4)} (${formatCurrency(it.realCostEur, 'EUR', 4)})`
          ),
          cx + 3,
          iy + 9
        );

        doc.setFont('courier', 'normal');
        doc.setFontSize(6.5);
        doc.setTextColor(102, 112, 128);
        const tokText = `${(it.usageMetadata?.promptTokenCount || 0).toLocaleString('es-ES')} in / ${(it.usageMetadata?.candidatesTokenCount || 0).toLocaleString('es-ES')} out`;
        doc.text(pdfText(tokText), cx + cardW - 3, iy + 9, { align: 'right' });

        // Prompt excerpt
        const snippet = (it.promptUsed || '').replace(/\s+/g, ' ').trim().slice(0, 150);
        if (snippet) {
          doc.setFont('courier', 'normal');
          doc.setFontSize(6.3);
          doc.setTextColor(96, 106, 122);
          const pLines = doc.splitTextToSize(pdfText(snippet + (it.promptUsed.length > 150 ? '...' : '')), cardW - 6).slice(0, 3);
          doc.text(pLines, cx + 3, iy + 13.5);
        }
      }
      y += cardH + 4;
    }
  }

  // ==================== SECTION 3 (OPTIONAL): VIDEOS, PLANS & UNITS ====================
  const hasSection3 = videos.length > 0 || floorPlans.length > 0 || properties.length > 0;
  if (hasSection3) {
    drawSectionHeader(
      '3. Videos, Planos Interactivos y Datos Comerciales',
      `${videos.length} videos · ${floorPlans.length} planos · ${properties.length} uds`,
      32
    );

    if (videos.length > 0) {
      ensureSpace(16);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8.5);
      doc.setTextColor(32, 39, 51);
      doc.text('Clips y Animaciones de Video', marginX, y);
      y += 4;

      // Table header
      doc.setFillColor(244, 246, 250);
      doc.rect(marginX, y, contentW, 6, 'F');
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7.2);
      doc.setTextColor(80, 90, 108);
      doc.text('#', marginX + 2, y + 4.2);
      doc.text('TITULO / DESCRIPCION', marginX + 10, y + 4.2);
      doc.text('DURACION', marginX + 115, y + 4.2);
      doc.text('FORMATO', marginX + 142, y + 4.2);
      doc.text('FECHA', pageW - marginX - 2, y + 4.2, { align: 'right' });
      y += 6.5;

      videos.forEach((v, idx) => {
        ensureSpace(7);
        doc.setDrawColor(232, 236, 242);
        doc.setLineWidth(0.2);
        doc.line(marginX, y + 5.5, pageW - marginX, y + 5.5);

        doc.setFont('courier', 'normal');
        doc.setFontSize(7.5);
        doc.setTextColor(32, 39, 51);
        doc.text(`#${idx + 1}`, marginX + 2, y + 3.8);

        doc.setFont('helvetica', 'bold');
        const label = v.caption ? `${v.title} - ${v.caption}` : v.title;
        doc.text(doc.splitTextToSize(pdfText(label), 100)[0] || '', marginX + 10, y + 3.8);

        doc.setFont('courier', 'normal');
        doc.text(pdfText(v.durationLabel || '-'), marginX + 115, y + 3.8);
        doc.text(pdfText(v.mimeType || 'video/mp4'), marginX + 142, y + 3.8);
        doc.text(
          pdfText(new Date(v.createdAt).toLocaleDateString('es-ES')),
          pageW - marginX - 2,
          y + 3.8,
          { align: 'right' }
        );
        y += 6.5;
      });
      y += 4;
    }

    if (floorPlans.length > 0) {
      floorPlans.forEach((fp, idx) => {
        const planH = 48;
        ensureSpace(planH + 4);

        doc.setFillColor(255, 255, 255);
        doc.setDrawColor(224, 229, 237);
        doc.roundedRect(marginX, y, contentW, planH, 2, 2, 'FD');

        doc.setFont('helvetica', 'bold');
        doc.setFontSize(8.8);
        doc.setTextColor(15, 19, 26);
        doc.text(
          pdfText(`${idx + 1}. ${fp.title}${fp.subtitle ? `  (${fp.subtitle})` : ''}`),
          marginX + 3,
          y + 5.5
        );

        drawImageInBox(doc, fp.imageUrl, marginX + 3, y + 8, 66, planH - 11, {
          placeholder: 'Plano sin imagen',
        });

        // Hotspots list
        const hx = marginX + 73;
        const hw = contentW - 76;
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(7.2);
        doc.setTextColor(96, 106, 122);
        doc.text(`ESTANCIAS Y PUNTOS CLAVE (${fp.hotspots?.length || 0})`, hx, y + 11);

        let hy = y + 15.5;
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(7.6);
        doc.setTextColor(32, 39, 51);
        (fp.hotspots || []).slice(0, 7).forEach((h, hIdx) => {
          const line = `${hIdx + 1}. ${h.label}${h.areaM2 ? ` (${h.areaM2})` : ''}${h.description ? ` - ${h.description}` : ''}`;
          const clipped = doc.splitTextToSize(pdfText(line), hw)[0] || '';
          doc.text(clipped, hx, hy);
          hy += 4.3;
        });

        y += planH + 4;
      });
    }

    if (properties.length > 0) {
      ensureSpace(18);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8.5);
      doc.setTextColor(32, 39, 51);
      doc.text('Unidades y Precios Comerciales', marginX, y);
      y += 4;

      doc.setFillColor(244, 246, 250);
      doc.rect(marginX, y, contentW, 6, 'F');
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7.2);
      doc.setTextColor(80, 90, 108);
      doc.text('UNIDAD / TIPOLOGIA', marginX + 2, y + 4.2);
      doc.text('SUP.', marginX + 72, y + 4.2);
      doc.text('PROGRAMA', marginX + 92, y + 4.2);
      doc.text('ORIENT.', marginX + 124, y + 4.2);
      doc.text('ESTADO', marginX + 144, y + 4.2);
      doc.text('PRECIO', pageW - marginX - 2, y + 4.2, { align: 'right' });
      y += 6.5;

      properties.forEach((u) => {
        ensureSpace(7);
        doc.setDrawColor(232, 236, 242);
        doc.setLineWidth(0.2);
        doc.line(marginX, y + 5.5, pageW - marginX, y + 5.5);

        doc.setFont('helvetica', 'bold');
        doc.setFontSize(7.6);
        doc.setTextColor(20, 24, 32);
        doc.text(doc.splitTextToSize(pdfText(`${u.name} (${u.typology})`), 66)[0] || '', marginX + 2, y + 3.8);

        doc.setFont('courier', 'normal');
        doc.setFontSize(7.4);
        doc.text(`${u.builtAreaM2} m2`, marginX + 72, y + 3.8);
        doc.text(`${u.bedrooms}D · ${u.bathrooms}B`, marginX + 92, y + 3.8);
        doc.setFont('helvetica', 'normal');
        doc.text(pdfText(u.orientation || '-'), marginX + 124, y + 3.8);
        doc.text(pdfText(u.status), marginX + 144, y + 3.8);
        doc.setFont('courier', 'bold');
        doc.text(pdfText(formatEurCurrency(u.priceEur)), pageW - marginX - 2, y + 3.8, {
          align: 'right',
        });
        y += 6.5;
      });
      y += 4;
    }
  }

  // ==================== FINAL SECTION: COST AUDIT & TECHNICAL PARAMS ====================
  const auditSectionNum = hasSection3 ? 4 : 3;
  const totalTokensAll =
    audit.totalInputTokens + audit.totalOutputTokens + audit.totalThinkingTokens;

  drawSectionHeader(
    `${auditSectionNum}. Auditoria de Costes, Tokens y Configuracion Tecnica`,
    `Consumo total: ${totalTokensAll.toLocaleString('es-ES')} tokens`,
    44
  );

  // Cost Breakdown Table
  const costRows: Array<{ label: string; count: number; usd: number; eur: number; bold?: boolean }> = [
    {
      label: 'Renders 1K (Borrador Rapido)',
      count: audit.rendersByRes['1K'].count,
      usd: audit.rendersByRes['1K'].costUsd,
      eur: audit.rendersByRes['1K'].costUsd * tariffs.eurPerUsd,
    },
    {
      label: 'Renders 2K (Produccion Estudio)',
      count: audit.rendersByRes['2K'].count,
      usd: audit.rendersByRes['2K'].costUsd,
      eur: audit.rendersByRes['2K'].costUsd * tariffs.eurPerUsd,
    },
    {
      label: 'Renders 4K (Master Final)',
      count: audit.rendersByRes['4K'].count,
      usd: audit.rendersByRes['4K'].costUsd,
      eur: audit.rendersByRes['4K'].costUsd * tariffs.eurPerUsd,
    },
    ...(audit.rendersByRes['8K'].count > 0
      ? [
          {
            label: 'Renders 8K (Ultra Master)',
            count: audit.rendersByRes['8K'].count,
            usd: audit.rendersByRes['8K'].costUsd,
            eur: audit.rendersByRes['8K'].costUsd * tariffs.eurPerUsd,
          },
        ]
      : []),
    ...Object.values(audit.servicesByCategory).map((cat) => ({
      label: cat.label,
      count: cat.count,
      usd: cat.costUsd,
      eur: cat.costUsd * tariffs.eurPerUsd,
    })),
    {
      label: 'TOTAL DEL PROYECTO',
      count: audit.rendersCount + audit.servicesCount,
      usd: audit.totalCostUsd,
      eur: audit.totalCostEur,
      bold: true,
    },
  ];

  ensureSpace(costRows.length * 6.5 + 10);
  doc.setFillColor(244, 246, 250);
  doc.rect(marginX, y, contentW, 6.2, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.2);
  doc.setTextColor(80, 90, 108);
  doc.text('CONCEPTO', marginX + 2.5, y + 4.3);
  doc.text('OPERACIONES', marginX + 114, y + 4.3, { align: 'right' });
  doc.text('COSTE USD', marginX + 148, y + 4.3, { align: 'right' });
  doc.text('COSTE EUR', pageW - marginX - 2.5, y + 4.3, { align: 'right' });
  y += 6.5;

  costRows.forEach((row) => {
    ensureSpace(6.8);
    if (row.bold) {
      doc.setFillColor(248, 249, 252);
      doc.rect(marginX, y, contentW, 6.5, 'F');
      doc.setDrawColor(20, 24, 32);
      doc.setLineWidth(0.35);
      doc.line(marginX, y, pageW - marginX, y);
    } else {
      doc.setDrawColor(232, 236, 242);
      doc.setLineWidth(0.2);
      doc.line(marginX, y + 6, pageW - marginX, y + 6);
    }

    doc.setFont('helvetica', row.bold ? 'bold' : 'normal');
    doc.setFontSize(8);
    doc.setTextColor(18, 22, 30);
    doc.text(pdfText(row.label), marginX + 2.5, y + 4.2);

    doc.setFont('courier', row.bold ? 'bold' : 'normal');
    doc.text(String(row.count), marginX + 114, y + 4.2, { align: 'right' });
    doc.text(pdfText(formatCurrency(row.usd, 'USD', 4)), marginX + 148, y + 4.2, { align: 'right' });
    doc.text(pdfText(formatCurrency(row.eur, 'EUR', 4)), pageW - marginX - 2.5, y + 4.2, {
      align: 'right',
    });
    y += 6.4;
  });

  y += 6;

  // Technical Parameters 4x2 Grid
  ensureSpace(34);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.5);
  doc.setTextColor(96, 106, 122);
  doc.text('CONFIGURACION FOTOGRAFICA Y OPTICA ACTIVA', marginX, y);
  y += 3.5;

  const specs = [
    { k: 'ESCENARIO LUMINICO', v: activeParams.lightingScenario },
    { k: 'SOMBRAS / ATMOSFERA', v: `${activeParams.shadowDirection} · ${activeParams.atmosphere}` },
    { k: 'OPTICA Y APERTURA', v: `${activeParams.focalLength} · f/${activeParams.aperture}` },
    { k: 'VEGETACION REGIONAL', v: activeParams.regionalVegetation },
    { k: 'BLOQUEO GEOMETRICO', v: activeParams.strictGeometryLock ? 'Estricto (Activo)' : 'Flexible' },
    { k: 'INTENSIDAD INTERVENCION', v: `${activeParams.interventionStrength}%` },
    { k: 'NIVEL DE PENSAMIENTO', v: heroIter?.thinkingLevel || project.thinkingLevel },
    { k: 'FORMATO / RELACION', v: heroIter?.aspectRatio || 'Auto' },
  ];

  const specGap = 2.5;
  const specW = (contentW - specGap * 3) / 4;
  const specH = 12;
  specs.forEach((s, idx) => {
    const col = idx % 4;
    const row = Math.floor(idx / 4);
    const sx = marginX + col * (specW + specGap);
    const sy = y + row * (specH + specGap);
    doc.setFillColor(248, 249, 251);
    doc.setDrawColor(226, 230, 238);
    doc.setLineWidth(0.2);
    doc.roundedRect(sx, sy, specW, specH, 1.5, 1.5, 'FD');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6);
    doc.setTextColor(106, 115, 130);
    doc.text(pdfText(s.k), sx + 2.2, sy + 4.2);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.6);
    doc.setTextColor(18, 22, 30);
    doc.text(doc.splitTextToSize(pdfText(s.v), specW - 4)[0] || '', sx + 2.2, sy + 9.2);
  });
  y += specH * 2 + specGap + 6;

  // Compiled Reference Prompt
  const promptBody = (heroIter?.promptUsed || compiledPrompt || '').trim() || 'Sin prompt compilado.';
  ensureSpace(22);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.5);
  doc.setTextColor(96, 106, 122);
  doc.text('PROMPT COMPILADO DE REFERENCIA', marginX, y);
  y += 3.5;

  doc.setFont('courier', 'normal');
  doc.setFontSize(7.2);
  const promptLines: string[] = doc.splitTextToSize(pdfText(promptBody), contentW - 7);
  const lineH = 3.5;

  let lineCursor = 0;
  while (lineCursor < promptLines.length) {
    const availLines = Math.max(4, Math.floor((bottomLimit - y - 6) / lineH));
    const chunk = promptLines.slice(lineCursor, lineCursor + availLines);
    const chunkH = chunk.length * lineH + 5;

    doc.setFillColor(248, 249, 251);
    doc.setDrawColor(224, 229, 237);
    doc.setLineWidth(0.2);
    doc.roundedRect(marginX, y, contentW, chunkH, 1.8, 1.8, 'FD');

    doc.setTextColor(35, 43, 58);
    doc.text(chunk, marginX + 3.5, y + 4.5);

    y += chunkH + 3;
    lineCursor += chunk.length;
    if (lineCursor < promptLines.length) {
      doc.addPage();
      y = 16;
    }
  }

  addPageFooters(
    doc,
    'AI Render Engine Studio · Archivo Local IndexedDB',
    `${project.name} · ${exportDateStr}`
  );

  const blob = doc.output('blob');
  const filename = `resumen_proyecto_${sanitizeArchiveSlug(project.name)}.pdf`;
  return {
    blob,
    filename,
    pageCount: doc.getNumberOfPages(),
  };
}

/**
 * Generates a real downloadable A4 Landscape Commercial Dossier PDF Blob for Step 3 (Web Cliente).
 */
export function buildCommercialDossierPdfBlob(
  config: ProjectShowcaseConfig,
  media: ShowcaseMediaBundle
): GeneratedPdfResult {
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4', compress: true });
  const pageW = 297;
  const pageH = 210;
  const marginX = 15;
  const contentW = pageW - marginX * 2; // 267mm
  const [accR, accG, accB] = hexToRgb(config.accentColor, [198, 152, 82]);

  // ==================== PAGE 1: COVER & HERO ====================
  doc.setFillColor(17, 20, 27);
  doc.rect(0, 0, pageW, pageH, 'F');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(accR, accG, accB);
  doc.text(pdfText(config.brandName.toUpperCase()), marginX, 16);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(22);
  doc.setTextColor(246, 248, 252);
  const headLines = doc.splitTextToSize(pdfText(config.headline), contentW * 0.72);
  doc.text(headLines, marginX, 25);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  doc.setTextColor(176, 185, 200);
  const subY = 25 + headLines.length * 8;
  doc.text(doc.splitTextToSize(pdfText(config.subheadline), contentW * 0.72).slice(0, 2), marginX, subY);

  // Right cover meta badges
  doc.setFont('courier', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(210, 218, 230);
  doc.text(pdfText(config.locationDisplay || ''), pageW - marginX, 18, { align: 'right' });
  doc.text(
    pdfText(`Entrega: ${config.deliveryEstimate || '-'}  ·  Energia: ${config.energyRating || 'A'}`),
    pageW - marginX,
    24,
    { align: 'right' }
  );

  // Hero Visual Frame
  const heroTop = Math.max(46, subY + 10);
  const heroH = 112;
  drawImageInBox(doc, media.heroImageUrl, marginX, heroTop, contentW, heroH, {
    fillBg: [26, 30, 40],
    placeholder: 'Render Principal del Proyecto',
  });

  // Narrative footer strip on Page 1
  const narrY = heroTop + heroH + 8;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(220, 226, 236);
  const narrLines = doc.splitTextToSize(pdfText(config.architecturalNarrative), contentW).slice(0, 3);
  doc.text(narrLines, marginX, narrY);

  // ==================== PAGE 2: COMPARISON & GALLERY ====================
  if (media.before3dImageUrl || media.galleryItems.length > 0) {
    doc.addPage();
    let y = 16;

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(13);
    doc.setTextColor(15, 19, 26);
    doc.text('Visualizacion Arquitectonica y Galeria', marginX, y);
    y += 3;
    doc.setDrawColor(accR, accG, accB);
    doc.setLineWidth(0.6);
    doc.line(marginX, y, marginX + 42, y);
    y += 6;

    if (media.before3dImageUrl && media.afterRenderImageUrl) {
      const cw = (contentW - 6) / 2;
      const ch = 68;
      drawImageInBox(doc, media.before3dImageUrl, marginX, y, cw, ch);
      drawImageInBox(doc, media.afterRenderImageUrl, marginX + cw + 6, y, cw, ch);

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8);
      doc.setTextColor(80, 90, 108);
      doc.text('Modelo 3D Base', marginX, y + ch + 4.5);
      doc.text('Render Fotorrealista Final', marginX + cw + 6, y + ch + 4.5);
      y += ch + 11;
    }

    if (media.galleryItems.length > 0) {
      const items = media.galleryItems.slice(0, 3);
      const gw = (contentW - 8) / 3;
      const gh = 54;
      items.forEach((g, idx) => {
        const gx = marginX + idx * (gw + 4);
        drawImageInBox(doc, g.imageUrl, gx, y, gw, gh);
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(7.8);
        doc.setTextColor(20, 24, 32);
        doc.text(doc.splitTextToSize(pdfText(g.title), gw)[0] || '', gx, y + gh + 4.5);
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(7);
        doc.setTextColor(102, 112, 128);
        doc.text(doc.splitTextToSize(pdfText(g.subtitle), gw)[0] || '', gx, y + gh + 8.2);
      });
    }
  }

  // ==================== PAGE 3: FLOOR PLANS & QUALITIES ====================
  if (config.floorPlans.length > 0 || config.qualitiesList.length > 0) {
    doc.addPage();
    let y = 16;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(13);
    doc.setTextColor(15, 19, 26);
    doc.text('Planos de Distribucion y Memoria de Calidades', marginX, y);
    y += 3;
    doc.setDrawColor(accR, accG, accB);
    doc.setLineWidth(0.6);
    doc.line(marginX, y, marginX + 42, y);
    y += 7;

    const firstPlan = config.floorPlans[0];
    if (firstPlan) {
      drawImageInBox(doc, firstPlan.imageUrl, marginX, y, 145, 96, { placeholder: 'Plano de Planta' });
      const hx = marginX + 152;
      const hw = contentW - 152;
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(10);
      doc.setTextColor(15, 19, 26);
      doc.text(pdfText(firstPlan.title), hx, y + 5);

      let hy = y + 12;
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8.2);
      doc.setTextColor(45, 54, 70);
      (firstPlan.hotspots || []).slice(0, 10).forEach((h, i) => {
        const txt = `${i + 1}. ${h.label}${h.areaM2 ? ` (${h.areaM2})` : ''}${h.description ? ` - ${h.description}` : ''}`;
        const lines = doc.splitTextToSize(pdfText(txt), hw).slice(0, 2);
        doc.text(lines, hx, hy);
        hy += lines.length * 4.2 + 1.8;
      });
      y += 106;
    }

    if (config.qualitiesList.length > 0 && y < pageH - 36) {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(9.5);
      doc.setTextColor(15, 19, 26);
      doc.text('Memoria de Calidades Destacada', marginX, y);
      y += 5;

      const colW = (contentW - 8) / 2;
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8.2);
      doc.setTextColor(48, 56, 72);
      config.qualitiesList.slice(0, 8).forEach((q, idx) => {
        const col = idx % 2;
        const row = Math.floor(idx / 2);
        doc.text(
          doc.splitTextToSize(pdfText(`· ${q}`), colW)[0] || '',
          marginX + col * (colW + 8),
          y + row * 5.2
        );
      });
    }
  }

  // ==================== PAGE 4: UNITS, PAYMENTS & CONTACT ====================
  if (config.properties.length > 0 || config.paymentMilestones.length > 0) {
    doc.addPage();
    let y = 16;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(13);
    doc.setTextColor(15, 19, 26);
    doc.text('Disponibilidad, Precios y Condiciones de Compra', marginX, y);
    y += 3;
    doc.setDrawColor(accR, accG, accB);
    doc.setLineWidth(0.6);
    doc.line(marginX, y, marginX + 42, y);
    y += 7;

    if (config.properties.length > 0) {
      doc.setFillColor(244, 246, 250);
      doc.rect(marginX, y, contentW, 7, 'F');
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7.8);
      doc.setTextColor(80, 90, 108);
      doc.text('UNIDAD', marginX + 3, y + 4.8);
      doc.text('TIPOLOGIA', marginX + 68, y + 4.8);
      doc.text('SUPERFICIE', marginX + 124, y + 4.8);
      doc.text('PROGRAMA', marginX + 158, y + 4.8);
      doc.text('ORIENTACION', marginX + 194, y + 4.8);
      doc.text('ESTADO', marginX + 224, y + 4.8);
      doc.text('PRECIO', pageW - marginX - 3, y + 4.8, { align: 'right' });
      y += 7.5;

      config.properties.forEach((u) => {
        doc.setDrawColor(232, 236, 242);
        doc.line(marginX, y + 6, pageW - marginX, y + 6);
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(8.2);
        doc.setTextColor(18, 22, 30);
        doc.text(pdfText(u.name), marginX + 3, y + 4.2);
        doc.setFont('helvetica', 'normal');
        doc.text(pdfText(u.typology), marginX + 68, y + 4.2);
        doc.setFont('courier', 'normal');
        doc.text(`${u.builtAreaM2} m2`, marginX + 124, y + 4.2);
        doc.text(`${u.bedrooms} Dorm · ${u.bathrooms} Banos`, marginX + 158, y + 4.2);
        doc.setFont('helvetica', 'normal');
        doc.text(pdfText(u.orientation || '-'), marginX + 194, y + 4.2);
        doc.text(pdfText(u.status), marginX + 224, y + 4.2);
        doc.setFont('courier', 'bold');
        doc.text(pdfText(formatEurCurrency(u.priceEur)), pageW - marginX - 3, y + 4.2, {
          align: 'right',
        });
        y += 7;
      });
      y += 8;
    }

    if (config.paymentMilestones.length > 0) {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(9.5);
      doc.setTextColor(15, 19, 26);
      doc.text('Calendario de Pagos Orientativo', marginX, y);
      y += 5;

      const msW = (contentW - (config.paymentMilestones.length - 1) * 4) / Math.max(1, config.paymentMilestones.length);
      config.paymentMilestones.slice(0, 5).forEach((m, idx) => {
        const mx = marginX + idx * (msW + 4);
        doc.setFillColor(248, 249, 251);
        doc.setDrawColor(226, 230, 238);
        doc.roundedRect(mx, y, msW, 20, 2, 2, 'FD');
        doc.setFont('courier', 'bold');
        doc.setFontSize(12);
        doc.setTextColor(accR, accG, accB);
        doc.text(`${m.percentage}%`, mx + 3, y + 8);
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(8);
        doc.setTextColor(20, 24, 32);
        doc.text(doc.splitTextToSize(pdfText(m.stage), msW - 6)[0] || '', mx + 3, y + 13.5);
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(7.2);
        doc.setTextColor(102, 112, 128);
        doc.text(doc.splitTextToSize(pdfText(m.timing), msW - 6)[0] || '', mx + 3, y + 17.8);
      });
      y += 28;
    }

    // Contact Strip
    doc.setFillColor(17, 20, 27);
    doc.roundedRect(marginX, pageH - 34, contentW, 17, 2, 2, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    doc.setTextColor(246, 248, 252);
    doc.text(pdfText(config.agencyName || config.brandName), marginX + 5, pageH - 26.5);
    doc.setFont('courier', 'normal');
    doc.setFontSize(8.2);
    doc.setTextColor(accR, accG, accB);
    doc.text(
      pdfText(`${config.contactEmail || ''}  ·  ${config.contactPhone || ''}`),
      marginX + 5,
      pageH - 21
    );
  }

  addPageFooters(
    doc,
    `${config.brandName} · Dossier Comercial`,
    config.headline || config.brandName
  );

  return {
    blob: doc.output('blob'),
    filename: `dossier_comercial_${sanitizeArchiveSlug(config.headline || config.brandName, 'dossier')}.pdf`,
    pageCount: doc.getNumberOfPages(),
  };
}

/**
 * Generates a real downloadable A4 Portrait Consumption Audit PDF Blob for ConsumptionAnalytics.
 */
export function buildConsumptionAuditPdfBlob(args: {
  series: MonthlyCostPoint[];
  summary: ConsumptionAuditSummary;
  projectName: string;
  currency: 'USD' | 'EUR';
}): GeneratedPdfResult {
  const { series, summary, projectName, currency } = args;
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4', compress: true });
  const pageW = 210;
  const marginX = 14;
  const contentW = pageW - marginX * 2;
  const curLabel = currency === 'EUR' ? 'EUR' : 'USD';
  const fmt = (v: number) => `${curLabel} ${v.toFixed(4)}`;

  let y = 16;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.5);
  doc.setTextColor(180, 116, 18);
  doc.text('AI RENDER ENGINE STUDIO  ·  AUDITORIA DE CONSUMO Y TOKENS', marginX, y);
  y += 6;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(17);
  doc.setTextColor(15, 19, 26);
  doc.text(pdfText(projectName), marginX, y);
  y += 6;

  doc.setFont('courier', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(102, 112, 128);
  doc.text(
    pdfText(`Emitido: ${new Date().toLocaleDateString('es-ES')}  ·  Divisa: ${currency}`),
    marginX,
    y
  );
  y += 4;
  doc.setDrawColor(20, 24, 32);
  doc.setLineWidth(0.5);
  doc.line(marginX, y, pageW - marginX, y);
  y += 6;

  // KPI strip
  const cards = [
    { k: 'GASTO TOTAL', v: fmt(summary.totalSpend) },
    { k: 'RENDERS', v: String(summary.totalRenders) },
    { k: 'SERVICIOS IA', v: String(summary.totalServiceCalls) },
    { k: 'AHORRO EST.', v: fmt(summary.totalSaved) },
  ];
  const cw = (contentW - 9) / 4;
  cards.forEach((c, idx) => {
    const cx = marginX + idx * (cw + 3);
    doc.setFillColor(248, 249, 251);
    doc.setDrawColor(226, 230, 238);
    doc.roundedRect(cx, y, cw, 16, 2, 2, 'FD');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.5);
    doc.setTextColor(102, 112, 128);
    doc.text(c.k, cx + 3, y + 5);
    doc.setFont('courier', 'bold');
    doc.setFontSize(10.5);
    doc.setTextColor(15, 19, 26);
    doc.text(pdfText(c.v), cx + 3, y + 12);
  });
  y += 22;

  // Monthly table
  const has8K = series.some((pt) => pt.count8K > 0 || pt.cost8K > 0);
  doc.setFillColor(244, 246, 250);
  doc.rect(marginX, y, contentW, 6.5, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(has8K ? 6.8 : 7.2);
  doc.setTextColor(80, 90, 108);
  doc.text('MES', marginX + 2.5, y + 4.4);
  if (has8K) {
    doc.text('1K', marginX + 42, y + 4.4, { align: 'right' });
    doc.text('2K', marginX + 64, y + 4.4, { align: 'right' });
    doc.text('4K', marginX + 86, y + 4.4, { align: 'right' });
    doc.text('8K', marginX + 108, y + 4.4, { align: 'right' });
    doc.text('SERV.', marginX + 132, y + 4.4, { align: 'right' });
    doc.text('TOTAL', marginX + 156, y + 4.4, { align: 'right' });
    doc.text('ACUMULADO', pageW - marginX - 2.5, y + 4.4, { align: 'right' });
  } else {
    doc.text('1K', marginX + 46, y + 4.4, { align: 'right' });
    doc.text('2K', marginX + 74, y + 4.4, { align: 'right' });
    doc.text('4K', marginX + 102, y + 4.4, { align: 'right' });
    doc.text('SERVICIOS', marginX + 132, y + 4.4, { align: 'right' });
    doc.text('TOTAL', marginX + 158, y + 4.4, { align: 'right' });
    doc.text('ACUMULADO', pageW - marginX - 2.5, y + 4.4, { align: 'right' });
  }
  y += 7;

  series.forEach((pt) => {
    if (y > 275) {
      doc.addPage();
      y = 16;
    }
    doc.setDrawColor(232, 236, 242);
    doc.line(marginX, y + 5.8, pageW - marginX, y + 5.8);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(has8K ? 7.4 : 7.8);
    doc.setTextColor(20, 24, 32);
    doc.text(pdfText(pt.fullLabel), marginX + 2.5, y + 4);

    doc.setFont('courier', 'normal');
    doc.setFontSize(has8K ? 7.0 : 7.4);
    if (has8K) {
      doc.text(pt.cost1K.toFixed(4), marginX + 42, y + 4, { align: 'right' });
      doc.text(pt.cost2K.toFixed(4), marginX + 64, y + 4, { align: 'right' });
      doc.text(pt.cost4K.toFixed(4), marginX + 86, y + 4, { align: 'right' });
      doc.text(pt.cost8K.toFixed(4), marginX + 108, y + 4, { align: 'right' });
      doc.text(pt.costServices.toFixed(4), marginX + 132, y + 4, { align: 'right' });
      doc.setFont('courier', 'bold');
      doc.text(pt.totalCost.toFixed(4), marginX + 156, y + 4, { align: 'right' });
      doc.text(pt.cumulativeCost.toFixed(4), pageW - marginX - 2.5, y + 4, { align: 'right' });
    } else {
      doc.text(pt.cost1K.toFixed(4), marginX + 46, y + 4, { align: 'right' });
      doc.text(pt.cost2K.toFixed(4), marginX + 74, y + 4, { align: 'right' });
      doc.text(pt.cost4K.toFixed(4), marginX + 102, y + 4, { align: 'right' });
      doc.text(pt.costServices.toFixed(4), marginX + 132, y + 4, { align: 'right' });
      doc.setFont('courier', 'bold');
      doc.text(pt.totalCost.toFixed(4), marginX + 158, y + 4, { align: 'right' });
      doc.text(pt.cumulativeCost.toFixed(4), pageW - marginX - 2.5, y + 4, { align: 'right' });
    }
    y += 6.2;
  });

  addPageFooters(doc, 'AI Render Engine Studio · Auditoria de Consumo', projectName);

  return {
    blob: doc.output('blob'),
    filename: `auditoria_consumo_${sanitizeArchiveSlug(projectName, 'estudio')}.pdf`,
    pageCount: doc.getNumberOfPages(),
  };
}
