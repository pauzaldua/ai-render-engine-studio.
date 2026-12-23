import JSZip from 'jszip';
import type {
  RenderIteration,
  RenderPreset,
  ServiceCostEvent,
  StoredAsset,
  StudioProject,
  TariffConfig,
} from '../types/studio';
import {
  base64ToBlob,
  blobToBase64,
  convertBlobForExport,
} from './imageOptimizer';
import {
  getAsset,
  getProjectCostEvents,
  getProjectVideos,
  normalizeStoredIteration,
  normalizeStoredProject,
  putAsset,
  putIteration,
  putProject,
} from './db';
import { normalizeRenderParams } from './presets';
import {
  buildCompleteProjectZipBlob,
  type ArchiveAssetEntry,
  type CompleteProjectArchiveInput,
} from './projectArchive';
import { buildProjectSummaryPdfBlob } from './pdfGenerator';
import {
  buildStandaloneShowcaseHtml,
  createDefaultShowcaseConfig,
  type ShowcaseMediaBundle,
} from './showcaseBuilder';

export function triggerBrowserDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

function sanitizeFilename(input: string): string {
  return input
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_|_$/g, '') || 'proyecto';
}

export async function downloadImageAsset(
  asset: StoredAsset,
  format: 'png' | 'webp',
  filenamePrefix: string
): Promise<void> {
  const converted = await convertBlobForExport(asset.blob, format);
  triggerBrowserDownload(converted, `${sanitizeFilename(filenamePrefix)}.${format}`);
}

export function exportPresetJson(preset: RenderPreset): void {
  const payload = {
    schema: 'ai-render-engine-studio/preset@1',
    exportedAt: new Date().toISOString(),
    preset,
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  triggerBrowserDownload(blob, `preset_${sanitizeFilename(preset.name)}.json`);
}

export function parseImportedPresetJson(rawJson: string): RenderPreset {
  const parsed = JSON.parse(rawJson);
  const candidate = parsed?.preset ?? parsed;
  if (!candidate || typeof candidate.name !== 'string' || !candidate.params) {
    throw new Error('Archivo JSON de preset inválido.');
  }
  return {
    id: `preset-imported-${Date.now()}`,
    name: candidate.name.trim() || 'Preset Importado',
    description: typeof candidate.description === 'string' ? candidate.description : 'Importado desde JSON',
    isBuiltIn: false,
    params: normalizeRenderParams(candidate.params),
  };
}

interface SerializedAsset {
  id: string;
  name: string;
  mimeType: string;
  width: number;
  height: number;
  originalSizeBytes: number;
  extractedPalette?: string[];
  createdAt: number;
  base64: string;
}

export async function exportProjectBackupJson(
  project: StudioProject,
  iterations: RenderIteration[],
  tariffs: TariffConfig
): Promise<void> {
  const assetIds = new Set<string>();
  if (project.baseAssetId) assetIds.add(project.baseAssetId);
  if (project.chainedBaseAssetId) assetIds.add(project.chainedBaseAssetId);
  for (const r of project.references) assetIds.add(r.assetId);
  if (project.siteMap) assetIds.add(project.siteMap.assetId);
  for (const iter of iterations) {
    assetIds.add(iter.outputAssetId);
    if (iter.maskAssetId) assetIds.add(iter.maskAssetId);
    if (iter.thumbnailAssetId) assetIds.add(iter.thumbnailAssetId);
    if (iter.layerAssetIds) {
      for (const layer of iter.layerAssetIds) assetIds.add(layer.assetId);
    }
  }

  const serializedAssets: SerializedAsset[] = [];
  for (const id of assetIds) {
    const asset = await getAsset(id);
    if (!asset) continue;
    const base64 = await blobToBase64(asset.blob);
    serializedAssets.push({
      id: asset.id,
      name: asset.name,
      mimeType: asset.mimeType,
      width: asset.width,
      height: asset.height,
      originalSizeBytes: asset.originalSizeBytes,
      extractedPalette: asset.extractedPalette,
      createdAt: asset.createdAt,
      base64,
    });
  }

  const payload = {
    schema: 'ai-render-engine-studio/project-backup@1',
    exportedAt: new Date().toISOString(),
    project,
    iterations,
    tariffs,
    assets: serializedAssets,
  };

  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  triggerBrowserDownload(blob, `backup_${sanitizeFilename(project.name)}.json`);
}

export async function importProjectBackupJson(rawJson: string): Promise<StudioProject> {
  const parsed = JSON.parse(rawJson);
  if (!parsed?.project || !Array.isArray(parsed?.assets)) {
    throw new Error('Archivo JSON de backup de proyecto inválido.');
  }

  const suffix = Math.random().toString(36).slice(2, 7);
  const idMap = new Map<string, string>();

  for (const item of parsed.assets as SerializedAsset[]) {
    const newId = `${item.id}-imp-${suffix}`;
    idMap.set(item.id, newId);
    const blob = base64ToBlob(item.base64, item.mimeType || 'image/png');
    await putAsset({
      id: newId,
      name: item.name,
      mimeType: item.mimeType || 'image/png',
      width: item.width,
      height: item.height,
      originalSizeBytes: item.originalSizeBytes || blob.size,
      blob,
      extractedPalette: item.extractedPalette,
      createdAt: item.createdAt || Date.now(),
    });
  }

  const origProject = parsed.project as StudioProject;
  const newProjectId = `proj-imp-${Date.now()}-${suffix}`;
  const iterIdMap = new Map<string, string>();

  const importedIterations: RenderIteration[] = Array.isArray(parsed.iterations)
    ? parsed.iterations
    : [];

  for (const iter of importedIterations) {
    iterIdMap.set(iter.id, `iter-imp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`);
  }

  for (const iter of importedIterations) {
    const newIter: RenderIteration = normalizeStoredIteration({
      ...iter,
      id: iterIdMap.get(iter.id)!,
      projectId: newProjectId,
      outputAssetId: idMap.get(iter.outputAssetId) ?? iter.outputAssetId,
      maskAssetId: iter.maskAssetId ? (idMap.get(iter.maskAssetId) ?? iter.maskAssetId) : null,
      thumbnailAssetId: iter.thumbnailAssetId
        ? (idMap.get(iter.thumbnailAssetId) ?? iter.thumbnailAssetId)
        : undefined,
      layerAssetIds: iter.layerAssetIds?.map((layer) => ({
        ...layer,
        assetId: idMap.get(layer.assetId) ?? layer.assetId,
      })),
      chainedFromIterationId: iter.chainedFromIterationId
        ? (iterIdMap.get(iter.chainedFromIterationId) ?? null)
        : null,
    });
    await putIteration(newIter);
  }

  const newProject: StudioProject = normalizeStoredProject({
    ...origProject,
    id: newProjectId,
    name: `${origProject.name} (Importado)`,
    updatedAt: Date.now(),
    baseAssetId: origProject.baseAssetId ? (idMap.get(origProject.baseAssetId) ?? null) : null,
    chainedBaseAssetId: origProject.chainedBaseAssetId
      ? (idMap.get(origProject.chainedBaseAssetId) ?? null)
      : null,
    chainedFromIterationId: origProject.chainedFromIterationId
      ? (iterIdMap.get(origProject.chainedFromIterationId) ?? null)
      : null,
    references: (origProject.references || []).map((r) => ({
      ...r,
      id: `ref-imp-${Math.random().toString(36).slice(2, 7)}`,
      assetId: idMap.get(r.assetId) ?? r.assetId,
    })),
    siteMap: origProject.siteMap
      ? {
          ...origProject.siteMap,
          assetId: idMap.get(origProject.siteMap.assetId) ?? origProject.siteMap.assetId,
        }
      : null,
    activeIterationId: origProject.activeIterationId
      ? (iterIdMap.get(origProject.activeIterationId) ?? null)
      : null,
  });

  await putProject(newProject);
  return newProject;
}

/**
 * Generates "Pack Estudio (.ZIP)" client-side via JSZip containing:
 * - render_final.png
 * - render_base_original.png
 * - referencias/
 * - configuracion_render.json
 * - prompt_compilado.txt
 * - informe_costes.json
 */
export async function exportStudioPackZip(args: {
  project: StudioProject;
  activeIteration: RenderIteration | null;
  iterations: RenderIteration[];
  compiledPrompt: string;
  tariffs: TariffConfig;
}): Promise<void> {
  const { project, activeIteration, iterations, compiledPrompt, tariffs } = args;
  const zip = new JSZip();

  // 1. render_final.png (+ optional NB3 layers & SVG)
  if (activeIteration) {
    const finalAsset = await getAsset(activeIteration.outputAssetId);
    if (finalAsset) {
      const pngBlob = await convertBlobForExport(finalAsset.blob, 'png');
      zip.file('render_final.png', pngBlob);
    }
    if (activeIteration.layerAssetIds && activeIteration.layerAssetIds.length > 0) {
      const layersFolder = zip.folder('layers');
      if (layersFolder) {
        for (const layer of activeIteration.layerAssetIds) {
          const layerAsset = await getAsset(layer.assetId);
          if (!layerAsset) continue;
          const idx = String(layer.layerIndex).padStart(2, '0');
          const ext = layerAsset.mimeType.includes('webp') ? 'webp' : 'png';
          layersFolder.file(`layer_${idx}_${sanitizeFilename(layer.label)}.${ext}`, layerAsset.blob);
        }
      }
    }
    if (activeIteration.svgContent && activeIteration.svgContent.trim()) {
      zip.file('render_vectorial.svg', activeIteration.svgContent);
    }
  }

  // 2. render_base_original.png
  if (project.baseAssetId) {
    const baseAsset = await getAsset(project.baseAssetId);
    if (baseAsset) {
      const pngBlob = await convertBlobForExport(baseAsset.blob, 'png');
      zip.file('render_base_original.png', pngBlob);
    }
  }

  // 3. referencias/
  const refFolder = zip.folder('referencias');
  if (refFolder) {
    for (let i = 0; i < project.references.length; i++) {
      const ref = project.references[i];
      const refAsset = await getAsset(ref.assetId);
      if (refAsset) {
        const ext = refAsset.mimeType.includes('png') ? 'png' : 'jpg';
        refFolder.file(`image_${i + 2}_${ref.role}_${sanitizeFilename(refAsset.name)}.${ext}`, refAsset.blob);
      }
    }
    if (project.siteMap) {
      const mapAsset = await getAsset(project.siteMap.assetId);
      if (mapAsset) {
        const ext = mapAsset.mimeType.includes('png') ? 'png' : 'jpg';
        refFolder.file(`emplazamiento_maps_${sanitizeFilename(mapAsset.name)}.${ext}`, mapAsset.blob);
      }
    }
  }

  // 4. configuracion_render.json
  const configPayload = {
    projectName: project.name,
    exportedAt: new Date().toISOString(),
    model: activeIteration?.model ?? tariffs.modelId,
    resolution: activeIteration?.resolution ?? project.resolution,
    thinkingLevel: activeIteration?.thinkingLevel ?? project.thinkingLevel,
    params: activeIteration?.paramsSnapshot ?? project.params,
    references: project.references,
    siteMap: project.siteMap,
    diagnostics: activeIteration?.diagnostics ?? null,
  };
  zip.file('configuracion_render.json', JSON.stringify(configPayload, null, 2));

  // 5. prompt_compilado.txt
  zip.file('prompt_compilado.txt', activeIteration?.promptUsed ?? compiledPrompt);

  // 6. informe_costes.json
  const totalProjectUsd = iterations.reduce((sum, it) => sum + it.realCostUsd, 0);
  const totalSavedUsd = iterations.reduce((sum, it) => sum + (it.estimatedSavingsUsd || 0), 0);
  const costReport = {
    projectName: project.name,
    currencyRateEurPerUsd: tariffs.eurPerUsd,
    tariffsPerMillionTokensUsd: {
      input: tariffs.inputPerMillionUsd,
      thinking: tariffs.thinkingPerMillionUsd,
      output: tariffs.outputPerMillionUsd,
    },
    summary: {
      totalIterations: iterations.length,
      totalCostUsd: Number(totalProjectUsd.toFixed(6)),
      totalCostEur: Number((totalProjectUsd * tariffs.eurPerUsd).toFixed(6)),
      estimatedSavingsUsd: Number(totalSavedUsd.toFixed(6)),
    },
    iterations: iterations.map((it) => ({
      version: it.versionNumber,
      createdAt: new Date(it.createdAt).toISOString(),
      model: it.model,
      resolution: it.resolution,
      thinkingLevel: it.thinkingLevel,
      latencyMs: it.latencyMs,
      usageMetadata: it.usageMetadata,
      realCostUsd: Number(it.realCostUsd.toFixed(6)),
      realCostEur: Number(it.realCostEur.toFixed(6)),
    })),
  };
  zip.file('informe_costes.json', JSON.stringify(costReport, null, 2));

  const zipBlob = await zip.generateAsync({ type: 'blob' });
  triggerBrowserDownload(zipBlob, `pack_estudio_${sanitizeFilename(project.name)}.zip`);
}

async function blobToEmbeddableDataUrl(
  blob: Blob,
  maxLongSide = 1280,
  quality = 0.84
): Promise<string> {
  if (typeof document === 'undefined' || !blob.type.startsWith('image/')) {
    const b64 = await blobToBase64(blob);
    return `data:${blob.type || 'image/jpeg'};base64,${b64}`;
  }
  const objectUrl = URL.createObjectURL(blob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('No se pudo decodificar la imagen'));
      el.src = objectUrl;
    });
    const w = img.naturalWidth || img.width || 1;
    const h = img.naturalHeight || img.height || 1;
    const scale = Math.min(1, maxLongSide / Math.max(w, h));
    const targetW = Math.max(1, Math.round(w * scale));
    const targetH = Math.max(1, Math.round(h * scale));
    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      const b64 = await blobToBase64(blob);
      return `data:${blob.type || 'image/jpeg'};base64,${b64}`;
    }
    ctx.drawImage(img, 0, 0, targetW, targetH);
    return canvas.toDataURL('image/jpeg', quality);
  } catch {
    const b64 = await blobToBase64(blob);
    return `data:${blob.type || 'image/jpeg'};base64,${b64}`;
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export interface CompleteExportArgs {
  project: StudioProject;
  activeIteration: RenderIteration | null;
  iterations: RenderIteration[];
  costEvents?: ServiceCostEvent[];
  compiledPrompt: string;
  tariffs: TariffConfig;
}

/**
 * Hydrates 100% of a project's local IndexedDB data (all assets, all iterations & masks,
 * all videos, all cost events, and an offline Web Cliente HTML copy) into a unified payload.
 */
export async function collectCompleteProjectArchiveInput(
  args: CompleteExportArgs,
  options: { includeOfflineWebsiteHtml?: boolean; includeVideoBlobs?: boolean } = {}
): Promise<CompleteProjectArchiveInput> {
  const { project, activeIteration, iterations, compiledPrompt, tariffs } = args;
  const { includeOfflineWebsiteHtml = true, includeVideoBlobs = true } = options;

  const assetIds = new Set<string>();
  if (project.baseAssetId) assetIds.add(project.baseAssetId);
  if (project.chainedBaseAssetId) assetIds.add(project.chainedBaseAssetId);
  for (const r of project.references) assetIds.add(r.assetId);
  if (project.siteMap) assetIds.add(project.siteMap.assetId);
  for (const it of iterations) {
    assetIds.add(it.outputAssetId);
    if (it.maskAssetId) assetIds.add(it.maskAssetId);
    if (it.layerAssetIds) {
      for (const layer of it.layerAssetIds) assetIds.add(layer.assetId);
    }
  }

  const [fetchedCostEvents, storedVideos] = await Promise.all([
    args.costEvents ? Promise.resolve(args.costEvents) : getProjectCostEvents(project.id),
    getProjectVideos(project.id),
  ]);

  const assetsById: Record<string, ArchiveAssetEntry> = {};
  await Promise.all(
    Array.from(assetIds).map(async (id) => {
      const asset = await getAsset(id);
      if (!asset) return;
      const dataUrl = await blobToEmbeddableDataUrl(asset.blob, 1280, 0.84);
      assetsById[id] = {
        id: asset.id,
        name: asset.name,
        mimeType: asset.mimeType,
        width: asset.width,
        height: asset.height,
        originalSizeBytes: asset.originalSizeBytes,
        blob: asset.blob,
        dataUrl,
      };
    })
  );

  const videos = storedVideos.map((v) => ({
    id: v.id,
    title: v.title,
    caption: v.caption,
    mimeType: v.mimeType,
    durationLabel: v.durationLabel,
    createdAt: v.createdAt,
    blob: includeVideoBlobs ? v.blob : undefined,
  }));

  let standaloneShowcaseHtml: string | null = null;
  if (includeOfflineWebsiteHtml) {
    const showcaseCfg = project.showcaseConfig ?? createDefaultShowcaseConfig(project, iterations);
    const heroIter =
      iterations.find((it) => it.id === showcaseCfg.heroIterationId) ??
      activeIteration ??
      iterations[0] ??
      null;
    const baseDataUrl = project.baseAssetId ? assetsById[project.baseAssetId]?.dataUrl || null : null;
    const heroDataUrl = heroIter ? assetsById[heroIter.outputAssetId]?.dataUrl || null : baseDataUrl;
    const varLeftIter =
      iterations.find((it) => it.id === showcaseCfg.variantCompareLeftId) ?? iterations[0] ?? null;
    const varRightIter =
      iterations.find((it) => it.id === showcaseCfg.variantCompareRightId) ??
      iterations[1] ??
      heroIter;

    const selectedIters =
      showcaseCfg.selectedIterationIds.length > 0
        ? iterations.filter((it) => showcaseCfg.selectedIterationIds.includes(it.id))
        : iterations;

    const media: ShowcaseMediaBundle = {
      heroImageUrl: heroDataUrl,
      before3dImageUrl: baseDataUrl,
      afterRenderImageUrl: heroDataUrl,
      variantCompareLeftUrl: varLeftIter ? assetsById[varLeftIter.outputAssetId]?.dataUrl || null : null,
      variantCompareRightUrl: varRightIter
        ? assetsById[varRightIter.outputAssetId]?.dataUrl || null
        : null,
      galleryItems: selectedIters
        .map((it) => {
          const url = assetsById[it.outputAssetId]?.dataUrl;
          if (!url) return null;
          return {
            id: it.id,
            title: `Render v${it.versionNumber} · ${it.paramsSnapshot.lightingScenario}`,
            subtitle: `${it.paramsSnapshot.focalLength} · ${it.paramsSnapshot.atmosphere}`,
            imageUrl: url,
            resolution: it.resolution,
          };
        })
        .filter((x): x is NonNullable<typeof x> => Boolean(x)),
      materialItems: project.references
        .filter((r) => r.enabled !== false)
        .map((r) => {
          const a = assetsById[r.assetId];
          if (!a?.dataUrl) return null;
          return {
            id: r.id,
            title: r.assignmentNote?.trim() || a.name,
            roleLabel:
              r.role === 'material_pbr'
                ? 'Material PBR'
                : r.role === 'lighting_atmosphere'
                  ? 'Iluminación'
                  : 'Acabado Foto',
            imageUrl: a.dataUrl,
            paletteHexes: r.paletteHexes || [],
          };
        })
        .filter((x): x is NonNullable<typeof x> => Boolean(x)),
      siteMapImageUrl: project.siteMap ? assetsById[project.siteMap.assetId]?.dataUrl || null : null,
      siteGeoSummary: project.siteGeoContext?.groundingSummary || null,
      siteCoordinates: project.siteGeoContext
        ? `${project.siteGeoContext.lat.toFixed(5)}, ${project.siteGeoContext.lng.toFixed(5)}`
        : null,
      siteSources: project.siteGeoContext?.sources || [],
      videos: [],
    };
    standaloneShowcaseHtml = buildStandaloneShowcaseHtml(showcaseCfg, media);
  }

  return {
    project,
    activeIteration,
    iterations,
    costEvents: fetchedCostEvents,
    compiledPrompt,
    tariffs,
    assetsById,
    videos,
    standaloneShowcaseHtml,
    exportedAtIso: new Date().toISOString(),
  };
}

/**
 * Exports EVERYTHING generated in the project into a structured .ZIP archive
 * including the real binary A4 PDF summary report at root.
 */
export async function exportCompleteProjectZip(
  args: CompleteExportArgs
): Promise<{ filename: string; fileCount: number }> {
  const input = await collectCompleteProjectArchiveInput(args, {
    includeOfflineWebsiteHtml: true,
    includeVideoBlobs: true,
  });
  const pdfSummary = buildProjectSummaryPdfBlob(input);
  const result = await buildCompleteProjectZipBlob({
    ...input,
    summaryPdfBlob: pdfSummary.blob,
  });
  triggerBrowserDownload(result.blob, result.filename);
  return { filename: result.filename, fileCount: result.fileCount };
}

/**
 * Generates and directly downloads the structured A4 Project Summary as a real .pdf file.
 */
export async function exportProjectSummaryPdf(
  args: CompleteExportArgs
): Promise<{ filename: string; pageCount: number }> {
  const input = await collectCompleteProjectArchiveInput(args, {
    includeOfflineWebsiteHtml: false,
    includeVideoBlobs: false,
  });
  const pdf = buildProjectSummaryPdfBlob(input);
  triggerBrowserDownload(pdf.blob, pdf.filename);
  return { filename: pdf.filename, pageCount: pdf.pageCount };
}

