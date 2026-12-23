import type {
  RenderIteration,
  StoredAsset,
  StudioProject,
} from '../types/studio';
import {
  getAllProjects,
  putAsset,
  putIteration,
  putProject,
  saveActiveProjectId,
  saveGlobalTelemetry,
} from './db';
import { extractDominantColors, measureImageBlob } from './imageOptimizer';
import { BUILTIN_PRESETS, DEFAULT_RENDER_PARAMS } from './presets';
import { compileArchVizPrompt } from './promptCompiler';
import { calculateRealCostFromUsage, DEFAULT_TARIFF_CONFIG } from './costCalculator';

const SEED_IMAGES = {
  base3d: '/src/assets/images/base_3d_villa_preview_1795605358725.jpg',
  finalVilla: '/src/assets/images/villa_matched_photo_render_1795605398642.jpg',
  limestoneRef: '/src/assets/images/ref_limestone_pbr_1795605360386.jpg',
  siteMap: '/src/assets/images/site_context_aerial_1795605359031.jpg',
};

async function fetchAsStoredAsset(
  id: string,
  name: string,
  url: string,
  extractColors: boolean
): Promise<StoredAsset | null> {
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    const blob = await res.blob();
    const dims = await measureImageBlob(blob);
    const extractedPalette = extractColors ? await extractDominantColors(blob, 5) : undefined;
    return {
      id,
      name,
      mimeType: blob.type || 'image/jpeg',
      width: dims.width,
      height: dims.height,
      originalSizeBytes: blob.size,
      blob,
      extractedPalette,
      createdAt: Date.now(),
    };
  } catch {
    return null;
  }
}

/**
 * Seeds IndexedDB on initial launch with a ready-to-inspect ArchViz project
 * ("Vivienda Unifamiliar - Fachada") and a second camera slot ("Interior Salón").
 */
export async function ensureSeedDataLoaded(): Promise<StudioProject[]> {
  const existing = await getAllProjects();
  if (existing.length > 0) return existing;

  const [baseAsset, finalAsset, refAsset, mapAsset] = await Promise.all([
    fetchAsStoredAsset('seed-base-villa', 'Archicad_Villa_Fachada_Base3D.jpg', SEED_IMAGES.base3d, false),
    fetchAsStoredAsset('seed-render-v1', 'Villa_Fachada_Render_2K_v1.jpg', SEED_IMAGES.finalVilla, false),
    fetchAsStoredAsset('seed-ref-limestone', 'Caliza_Mediterranea_PBR.jpg', SEED_IMAGES.limestoneRef, true),
    fetchAsStoredAsset('seed-map-aerial', 'Emplazamiento_Parcela_Maps.jpg', SEED_IMAGES.siteMap, false),
  ]);

  if (baseAsset) await putAsset(baseAsset);
  if (finalAsset) await putAsset(finalAsset);
  if (refAsset) await putAsset(refAsset);
  if (mapAsset) await putAsset(mapAsset);

  const palette = refAsset?.extractedPalette ?? ['#C9B38C', '#A68D68', '#D8C6A5', '#876F4E', '#E3D5BA'];

  const references = refAsset
    ? [
        {
          id: 'seed-ref-item-1',
          assetId: refAsset.id,
          role: 'material_pbr' as const,
          assignmentNote: 'piedra caliza apomazada para muro de planta baja',
          sendOriginalUncompressed: false,
          paletteHexes: palette,
        },
      ]
    : [];

  const siteMap = mapAsset
    ? {
        assetId: mapAsset.id,
        notes: 'entorno mediterráneo con pinos, olivos y muros de piedra seca',
        sendOriginalUncompressed: false,
      }
    : null;

  const initialParams = {
    ...BUILTIN_PRESETS[0].params,
    injectPaletteColors: true,
    selectedPaletteHexes: palette.slice(0, 4),
  };

  const compiled = compileArchVizPrompt({
    params: initialParams,
    resolution: '2K',
    hasBaseImage: Boolean(baseAsset),
    baseAssetId: baseAsset?.id ?? null,
    baseSendOriginal: false,
    isChainedBase: false,
    references,
    siteMap,
    hasActiveMask: false,
  });

  const now = Date.now();
  const project1Id = 'proj-villa-fachada';
  const latestIterationId = 'iter-villa-v5';

  const makeMonthsAgoTimestamp = (monthsAgo: number, dayOfMonth: number): number => {
    const base = new Date(now);
    const d = new Date(base.getFullYear(), base.getMonth() - monthsAgo, Math.min(dayOfMonth, 24), 11, 30, 0, 0);
    return Math.min(d.getTime(), now - 1000 * 60 * 12);
  };

  let seededTotalUsd = 0;
  let seededTotalSavedUsd = 0;
  let seededCount = 0;

  if (finalAsset) {
    const historicalSpecs: Array<{
      id: string;
      versionNumber: number;
      createdAt: number;
      resolution: '1K' | '2K' | '4K';
      thinkingLevel: 'minimal' | 'low' | 'high';
      promptTokens: number;
      candidatesTokens: number;
      thoughtsTokens: number;
      savedUsd: number;
      latencyMs: number;
      isFavorite: boolean;
    }> = [
      {
        id: 'iter-villa-v1',
        versionNumber: 1,
        createdAt: makeMonthsAgoTimestamp(3, 14),
        resolution: '1K',
        thinkingLevel: 'minimal',
        promptTokens: 1680,
        candidatesTokens: 1120,
        thoughtsTokens: 128,
        savedUsd: 0.0815,
        latencyMs: 3920,
        isFavorite: false,
      },
      {
        id: 'iter-villa-v2',
        versionNumber: 2,
        createdAt: makeMonthsAgoTimestamp(2, 9),
        resolution: '1K',
        thinkingLevel: 'low',
        promptTokens: 1840,
        candidatesTokens: 1120,
        thoughtsTokens: 480,
        savedUsd: 0.0794,
        latencyMs: 4410,
        isFavorite: false,
      },
      {
        id: 'iter-villa-v3',
        versionNumber: 3,
        createdAt: makeMonthsAgoTimestamp(2, 21),
        resolution: '2K',
        thinkingLevel: 'low',
        promptTokens: 2150,
        candidatesTokens: 1680,
        thoughtsTokens: 512,
        savedUsd: 0.0658,
        latencyMs: 6180,
        isFavorite: false,
      },
      {
        id: 'iter-villa-v4',
        versionNumber: 4,
        createdAt: makeMonthsAgoTimestamp(1, 16),
        resolution: '4K',
        thinkingLevel: 'high',
        promptTokens: 2480,
        candidatesTokens: 3780,
        thoughtsTokens: 1920,
        savedUsd: 0.0412,
        latencyMs: 9840,
        isFavorite: false,
      },
      {
        id: latestIterationId,
        versionNumber: 5,
        createdAt: now - 1000 * 60 * 12,
        resolution: '2K',
        thinkingLevel: 'low',
        promptTokens: 2296,
        candidatesTokens: 1680,
        thoughtsTokens: 512,
        savedUsd: 0.0642,
        latencyMs: 6420,
        isFavorite: true,
      },
    ];

    for (const spec of historicalSpecs) {
      const usage = {
        promptTokenCount: spec.promptTokens,
        candidatesTokenCount: spec.candidatesTokens,
        thoughtsTokenCount: spec.thoughtsTokens,
        totalTokenCount: spec.promptTokens + spec.candidatesTokens + spec.thoughtsTokens,
      };
      const { realCostUsd, realCostEur } = calculateRealCostFromUsage(
        usage,
        spec.resolution,
        DEFAULT_TARIFF_CONFIG
      );

      const iter: RenderIteration = {
        id: spec.id,
        projectId: project1Id,
        versionNumber: spec.versionNumber,
        createdAt: spec.createdAt,
        resolution: spec.resolution,
        aspectRatio: '16:9',
        thinkingLevel: spec.thinkingLevel,
        model: DEFAULT_TARIFF_CONFIG.modelId,
        promptUsed: compiled.prompt,
        paramsSnapshot: initialParams,
        isFavorite: spec.isFavorite,
        chainedFromIterationId: null,
        hasMask: false,
        usageMetadata: usage,
        realCostUsd,
        realCostEur,
        estimatedSavingsUsd: spec.savedUsd,
        latencyMs: spec.latencyMs,
        outputAssetId: finalAsset.id,
        maskAssetId: null,
        diagnostics: {
          response_modalities: ['IMAGE'],
          imageConfig: { aspectRatio: '16:9', imageSize: spec.resolution },
          thinking_level: spec.thinkingLevel,
          inputImagesCount: 3,
          finishReason: 'STOP',
        },
      };
      await putIteration(iter);
      seededTotalUsd += realCostUsd;
      seededTotalSavedUsd += spec.savedUsd;
      seededCount += 1;
    }
  }

  const project1: StudioProject = {
    id: project1Id,
    name: 'Vivienda Unifamiliar - Fachada',
    createdAt: makeMonthsAgoTimestamp(3, 10),
    updatedAt: now,
    baseAssetId: baseAsset?.id ?? null,
    baseSendOriginal: false,
    chainedBaseAssetId: null,
    chainedFromIterationId: null,
    references,
    siteMap,
    params: initialParams,
    resolution: '1K',
    thinkingLevel: 'minimal',
    manualPromptLocked: false,
    manualPromptText: compiled.prompt,
    totalCostUsd: seededTotalUsd,
    activeIterationId: finalAsset ? latestIterationId : null,
  };

  const project2: StudioProject = {
    id: 'proj-interior-salon',
    name: 'Interior Salón - Luz Natural',
    createdAt: now - 1000 * 60 * 60,
    updatedAt: now - 1000 * 60 * 45,
    baseAssetId: null,
    baseSendOriginal: false,
    chainedBaseAssetId: null,
    chainedFromIterationId: null,
    references: [],
    siteMap: null,
    params: { ...BUILTIN_PRESETS[3].params, selectedPaletteHexes: [] },
    resolution: '1K',
    thinkingLevel: 'minimal',
    manualPromptLocked: false,
    manualPromptText: '',
    totalCostUsd: 0,
    activeIterationId: null,
  };

  await putProject(project1);
  await putProject(project2);
  await saveActiveProjectId(project1.id);
  await saveGlobalTelemetry({
    historicalCostUsd: seededTotalUsd,
    totalRenders: seededCount,
    totalSavedUsd: seededTotalSavedUsd,
  });

  return [project1, project2];
}

export function createBlankProject(name: string): StudioProject {
  const now = Date.now();
  return {
    id: `proj-${now}-${Math.random().toString(36).slice(2, 7)}`,
    name,
    createdAt: now,
    updatedAt: now,
    baseAssetId: null,
    baseSendOriginal: false,
    chainedBaseAssetId: null,
    chainedFromIterationId: null,
    references: [],
    siteMap: null,
    params: { ...DEFAULT_RENDER_PARAMS, selectedPaletteHexes: [] },
    resolution: '1K',
    thinkingLevel: 'minimal',
    manualPromptLocked: false,
    manualPromptText: '',
    totalCostUsd: 0,
    activeIterationId: null,
  };
}
