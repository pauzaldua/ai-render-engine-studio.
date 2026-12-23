import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Columns2, Film, Loader2 } from 'lucide-react';
import type {
  GlobalTelemetry,
  LightingScenario,
  OptimizedImageResult,
  ProjectShowcaseConfig,
  ReferenceItem,
  RegionalVegetation,
  RenderIteration,
  RenderLayerAssetRef,
  RenderParams,
  RenderPreset,
  ResolutionMode,
  ServiceCostEvent,
  ShowcaseVideoItem,
  SiteGeoContext,
  SiteMapItem,
  StoredAsset,
  StoredVideoRecord,
  StudioProject,
  StudioStageMode,
  StudioSubMode,
  TariffConfig,
  ThinkingLevelKey,
  ViewportMode,
} from './types/studio';
import {
  deleteIterationRecord,
  deleteProjectRecord,
  deleteVideoRecord,
  getAllCostEvents,
  getAllIterations,
  getAllPresets,
  getAllProjects,
  getAssetsByIds,
  getProjectIterations,
  getProjectVideos,
  loadActiveProjectId,
  loadGlobalTelemetry,
  loadTariffConfig,
  putAsset,
  putCostEvent,
  putIteration,
  putPreset,
  putProject,
  putVideoRecord,
  saveActiveProjectId,
  saveGlobalTelemetry,
  saveTariffConfig,
  studioUrlManager,
} from './utils/db';
import { buildBaselineAnimationIdea } from './utils/archIntegrations';
import { createBlankProject, ensureSeedDataLoaded } from './utils/seedData';
import {
  base64ToBlob,
  clearOptimizationCacheForAsset,
  createThumbnailBlob,
  extractDominantColors,
  measureImageBlob,
  optimizeAssetForApi,
} from './utils/imageOptimizer';
import { detectClosestAspectRatio } from './utils/aspectRatio';
import { compileArchVizPrompt } from './utils/promptCompiler';
import {
  calculatePreFlightCost,
  calculateRealCostFromUsage,
  createTariffConfigForModel,
  DEFAULT_TARIFF_CONFIG,
} from './utils/costCalculator';
import {
  getModelProfile,
  mergeOutputTokensByRes,
  resolveResolutionForModel,
  resolveThinkingLevelForModel,
} from './utils/modelCatalog';
import {
  importProjectBackupJson,
  parseImportedPresetJson,
} from './utils/exportStudioPack';
import { TopBar } from './components/TopBar';
import { InputsPanel } from './components/InputsPanel';
import { StudioViewport } from './components/StudioViewport';
import { ControlsPanel } from './components/ControlsPanel';
import { HistoryFilmstrip } from './components/HistoryFilmstrip';
import { BudgetSimulatorModal } from './components/BudgetSimulatorModal';
import { ExportModal } from './components/ExportModal';
import { ProjectManagerModal } from './components/ProjectManagerModal';
import { SiteMapsStage } from './components/SiteMapsStage';
import { VideoStudioStage } from './components/VideoStudioStage';
import { ShowcaseBuilderStage } from './components/ShowcaseBuilderStage';

class StudioErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { hasError: boolean; message: string }
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error) {
    return { hasError: true, message: error?.message || 'Error inesperado en la aplicación.' };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="h-screen w-screen bg-[#F4F5F7] text-[#111827] flex flex-col items-center justify-center p-6 text-center gap-3">
          <h1 className="text-base font-semibold">Se produjo un error inesperado en el estudio</h1>
          <p className="text-xs font-mono text-[#667085] max-w-lg">{this.state.message}</p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="h-9 px-4 rounded-md bg-[#111827] hover:bg-[#1F2937] text-white text-xs font-medium cursor-pointer"
          >
            Recargar estudio
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

function StudioApp() {
  const [booting, setBooting] = useState(true);
  const [projects, setProjects] = useState<StudioProject[]>([]);
  const [activeProjectId, setActiveProjectId] = useState<string | null>(null);
  const [iterations, setIterations] = useState<RenderIteration[]>([]);
  const [allIterations, setAllIterations] = useState<RenderIteration[]>([]);
  const [allCostEvents, setAllCostEvents] = useState<ServiceCostEvent[]>([]);
  const [assetsMap, setAssetsMap] = useState<Record<string, StoredAsset>>({});
  const [urlsMap, setUrlsMap] = useState<Record<string, string>>({});
  const [presets, setPresets] = useState<RenderPreset[]>([]);
  const [activePresetId, setActivePresetId] = useState<string | null>(
    'preset-obra-nueva-exterior'
  );
  const [tariffs, setTariffs] = useState<TariffConfig>(DEFAULT_TARIFF_CONFIG);
  const [telemetry, setTelemetry] = useState<GlobalTelemetry>({
    historicalCostUsd: 0,
    totalRenders: 0,
    totalSavedUsd: 0,
  });
  const [sessionCostUsd, setSessionCostUsd] = useState(0);

  // Optimization previews (cached in RAM by imageOptimizer)
  const [baseOptInfo, setBaseOptInfo] = useState<OptimizedImageResult | null>(null);
  const [refOptInfos, setRefOptInfos] = useState<Record<string, OptimizedImageResult>>({});
  const [siteMapOptInfo, setSiteMapOptInfo] = useState<OptimizedImageResult | null>(null);

  // Viewport & 3-Step Linear Pipeline states
  const [stageMode, setStageMode] = useState<StudioStageMode>('studio');
  const [studioSubMode, setStudioSubMode] = useState<StudioSubMode>('render');
  const [projectVideosByProject, setProjectVideosByProject] = useState<
    Record<string, ShowcaseVideoItem[]>
  >({});
  const [videoSourceIterationId, setVideoSourceIterationId] = useState<string | null>(null);
  const [pendingVideoIdea, setPendingVideoIdea] = useState<{
    iterationId: string;
    prompt: string;
    presetId?: string;
  } | null>(null);
  const [viewportMode, setViewportMode] = useState<ViewportMode>('vertical');
  const [showOriginalToggle, setShowOriginalToggle] = useState(false);
  const [cleanViewport, setCleanViewport] = useState(false);
  const [leftPanelOpen, setLeftPanelOpen] = useState(true);
  const [rightPanelOpen, setRightPanelOpen] = useState(true);
  const [maskActive, setMaskActive] = useState(false);
  const maskExporterRef = useRef<() => Promise<Blob | null>>(async () => null);
  const quickUploadInputRef = useRef<HTMLInputElement>(null);

  // Rendering & Modals
  const [isRendering, setIsRendering] = useState(false);
  const [batchProgressLabel, setBatchProgressLabel] = useState<string | null>(null);
  const [renderError, setRenderError] = useState<{ message: string; hint?: string } | null>(null);
  const [simulatorOpen, setSimulatorOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [projectModalOpen, setProjectModalOpen] = useState(false);

  const activeProject = useMemo(
    () => projects.find((p) => p.id === activeProjectId) ?? projects[0] ?? null,
    [projects, activeProjectId]
  );

  // Hydrate studio from IndexedDB on initial load
  useEffect(() => {
    let mounted = true;
    (async () => {
      try {
        const seededProjects = await ensureSeedDataLoaded();
        const [
          loadedPresets,
          loadedTariffs,
          loadedTelemetry,
          savedActiveId,
          loadedAllIterations,
          loadedAllCostEvents,
        ] = await Promise.all([
          getAllPresets(),
          loadTariffConfig(),
          loadGlobalTelemetry(),
          loadActiveProjectId(),
          getAllIterations(),
          getAllCostEvents(),
        ]);

        if (!mounted) return;
        setProjects(seededProjects);
        setPresets(loadedPresets);
        setTariffs(loadedTariffs);
        setTelemetry(loadedTelemetry);
        setAllIterations(loadedAllIterations);
        setAllCostEvents(loadedAllCostEvents);
        const initialId =
          seededProjects.find((p) => p.id === savedActiveId)?.id ??
          seededProjects[0]?.id ??
          null;
        setActiveProjectId(initialId);
      } finally {
        if (mounted) setBooting(false);
      }
    })();
    return () => {
      mounted = false;
      studioUrlManager.revokeAll();
    };
  }, []);

  // Load iterations, videos, and active assets whenever active project switches; revoke unused ObjectURLs
  const hydrateProjectResources = useCallback(async (project: StudioProject | null) => {
    if (!project) return;
    const [iters, storedVideos] = await Promise.all([
      getProjectIterations(project.id),
      getProjectVideos(project.id),
    ]);
    setIterations(iters);

    const neededIds = new Set<string>();
    if (project.baseAssetId) neededIds.add(project.baseAssetId);
    if (project.chainedBaseAssetId) neededIds.add(project.chainedBaseAssetId);
    for (const r of project.references) neededIds.add(r.assetId);
    if (project.siteMap) neededIds.add(project.siteMap.assetId);
    for (const it of iters) {
      neededIds.add(it.outputAssetId);
      if (it.thumbnailAssetId) neededIds.add(it.thumbnailAssetId);
      if (it.maskAssetId) neededIds.add(it.maskAssetId);
      if (it.layerAssetIds) {
        for (const layer of it.layerAssetIds) {
          neededIds.add(layer.assetId);
        }
      }
    }
    for (const v of storedVideos) {
      neededIds.add(`vid:${v.id}`);
    }

    const loadedAssets = await getAssetsByIds(Array.from(neededIds));
    // Free inactive ObjectURLs to avoid RAM leaks
    studioUrlManager.retainOnly(neededIds);

    const nextUrls: Record<string, string> = {};
    for (const [id, asset] of Object.entries(loadedAssets)) {
      nextUrls[id] = studioUrlManager.getUrl(id, asset.blob);
    }

    const hydratedVideos: ShowcaseVideoItem[] = storedVideos.map((v) => ({
      id: v.id,
      title: v.title,
      caption: v.caption,
      videoUrl: studioUrlManager.getUrl(`vid:${v.id}`, v.blob),
      mimeType: v.mimeType,
      durationLabel: v.durationLabel,
    }));

    setProjectVideosByProject((prev) => ({
      ...prev,
      [project.id]: hydratedVideos,
    }));
    setAssetsMap(loadedAssets);
    setUrlsMap(nextUrls);
  }, []);

  const persistProjectVideo = useCallback(
    async (projectId: string, video: ShowcaseVideoItem, blob?: Blob) => {
      let resolvedVideo = video;
      if (blob) {
        const record: StoredVideoRecord = {
          id: video.id,
          projectId,
          title: video.title,
          caption: video.caption,
          mimeType: video.mimeType || blob.type || 'video/mp4',
          durationLabel: video.durationLabel,
          createdAt: Date.now(),
          blob,
        };
        await putVideoRecord(record);
        resolvedVideo = {
          ...video,
          videoUrl: studioUrlManager.getUrl(`vid:${video.id}`, blob),
        };
      }
      setProjectVideosByProject((prev) => ({
        ...prev,
        [projectId]: [resolvedVideo, ...(prev[projectId] || []).filter((v) => v.id !== resolvedVideo.id)],
      }));
    },
    []
  );

  const handleDeleteProjectVideo = useCallback(async (projectId: string, videoId: string) => {
    await deleteVideoRecord(videoId);
    setProjectVideosByProject((prev) => ({
      ...prev,
      [projectId]: (prev[projectId] || []).filter((v) => v.id !== videoId),
    }));
  }, []);

  useEffect(() => {
    if (activeProject) {
      hydrateProjectResources(activeProject);
    }
  }, [activeProject?.id, hydrateProjectResources]);

  // Persist project updates to IndexedDB
  const updateActiveProject = useCallback(
    (updater: (prev: StudioProject) => StudioProject) => {
      if (!activeProject) return;
      const updated = { ...updater(activeProject), updatedAt: Date.now() };
      setProjects((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
      putProject(updated).catch(console.error);
    },
    [activeProject]
  );

  // Persist edits to a single iteration (e.g., personalized animation description/idea)
  const handleUpdateIteration = useCallback(async (updated: RenderIteration) => {
    await putIteration(updated);
    setIterations((prev) => prev.map((it) => (it.id === updated.id ? updated : it)));
    setAllIterations((prev) => prev.map((it) => (it.id === updated.id ? updated : it)));
  }, []);

  // Record any paid auxiliary AI service call (Video, Extension, Maps Grounding, Vision Idea)
  const recordServiceCostEvent = useCallback(
    async (eventInput: Omit<ServiceCostEvent, 'id' | 'createdAt'>) => {
      const ev: ServiceCostEvent = {
        ...eventInput,
        id: `cost-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        createdAt: Date.now(),
      };
      await putCostEvent(ev);
      setAllCostEvents((prev) => [ev, ...prev]);

      setSessionCostUsd((prev) => prev + ev.realCostUsd);
      setProjects((prev) =>
        prev.map((p) => {
          if (p.id !== ev.projectId) return p;
          const nextProj = {
            ...p,
            totalCostUsd: p.totalCostUsd + ev.realCostUsd,
            updatedAt: Date.now(),
          };
          putProject(nextProj).catch(console.error);
          return nextProj;
        })
      );

      setTelemetry((prev) => {
        const next: GlobalTelemetry = {
          ...prev,
          historicalCostUsd: prev.historicalCostUsd + ev.realCostUsd,
        };
        saveGlobalTelemetry(next).catch(console.error);
        return next;
      });
    },
    []
  );

  // Determine effective base asset (supports chaining an iteration while keeping Original intact)
  const originalBaseAsset = activeProject?.baseAssetId
    ? assetsMap[activeProject.baseAssetId] ?? null
    : null;
  const activeBaseAssetId =
    activeProject?.chainedBaseAssetId ?? activeProject?.baseAssetId ?? null;
  const activeBaseAsset = activeBaseAssetId ? assetsMap[activeBaseAssetId] ?? null : null;

  const activeModelProfile = useMemo(
    () => getModelProfile(tariffs.modelId),
    [tariffs.modelId]
  );

  const detectedAspectRatio = useMemo(() => {
    if (!activeBaseAsset) return '16:9' as const;
    return detectClosestAspectRatio(
      activeBaseAsset.width,
      activeBaseAsset.height,
      activeModelProfile.aspectRatios
    );
  }, [activeBaseAsset, activeModelProfile.aspectRatios]);

  // Pre-process images in OffscreenCanvas & cache buffers in RAM
  useEffect(() => {
    if (!activeProject) return;
    let cancelled = false;
    const activeTaskMode = activeProject.params.taskMode ?? 'render';

    (async () => {
      if (activeBaseAsset) {
        const res = await optimizeAssetForApi(
          activeBaseAsset,
          'base',
          activeProject.resolution,
          activeProject.baseSendOriginal,
          activeTaskMode
        );
        if (!cancelled) setBaseOptInfo(res);
      } else if (!cancelled) {
        setBaseOptInfo(null);
      }

      const nextRefInfos: Record<string, OptimizedImageResult> = {};
      for (const ref of activeProject.references) {
        if (ref.enabled === false) continue;
        const refAsset = assetsMap[ref.assetId];
        if (!refAsset) continue;
        nextRefInfos[ref.id] = await optimizeAssetForApi(
          refAsset,
          'reference',
          activeProject.resolution,
          ref.sendOriginalUncompressed,
          activeTaskMode
        );
      }
      if (!cancelled) setRefOptInfos(nextRefInfos);

      if (activeProject.siteMap) {
        const mapAsset = assetsMap[activeProject.siteMap.assetId];
        if (mapAsset) {
          const mapRes = await optimizeAssetForApi(
            mapAsset,
            'sitemap',
            activeProject.resolution,
            activeProject.siteMap.sendOriginalUncompressed,
            activeTaskMode
          );
          if (!cancelled) setSiteMapOptInfo(mapRes);
        }
      } else if (!cancelled) {
        setSiteMapOptInfo(null);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [
    activeBaseAsset,
    activeProject?.resolution,
    activeProject?.baseSendOriginal,
    activeProject?.params.taskMode,
    activeProject?.references,
    activeProject?.siteMap,
    assetsMap,
  ]);

  // Deterministic 0-Token Prompt Compilation with semantic compression metrics
  const compiledResult = useMemo(() => {
    if (!activeProject) {
      return {
        prompt: '',
        manifest: [],
        tokenMetrics: {
          rawEstimatedTokens: 0,
          compressedEstimatedTokens: 0,
          savedTokens: 0,
          savedPercent: 0,
        },
      };
    }
    return compileArchVizPrompt({
      params: activeProject.params,
      resolution: activeProject.resolution,
      hasBaseImage: Boolean(activeBaseAsset),
      baseAssetId: activeBaseAssetId,
      baseSendOriginal: activeProject.baseSendOriginal,
      isChainedBase: Boolean(activeProject.chainedBaseAssetId),
      references: activeProject.references,
      siteMap: activeProject.siteMap,
      siteGeoContext: activeProject.siteGeoContext,
      hasActiveMask: maskActive,
    });
  }, [activeProject, activeBaseAsset, activeBaseAssetId, maskActive]);

  const effectivePrompt = activeProject?.manualPromptLocked
    ? activeProject.manualPromptText
    : compiledResult.prompt;

  // Real-time Pre-Flight Cost Estimation
  const preFlight = useMemo(() => {
    if (!activeProject) {
      return calculatePreFlightCost({
        resolution: '1K',
        thinkingLevel: 'low',
        promptText: '',
        optimizedImages: [],
        originalImages: [],
        tariffs,
      });
    }

    const optimizedImages: Array<{ width: number; height: number }> = [];
    const originalImages: Array<{ width: number; height: number }> = [];

    if (activeBaseAsset) {
      originalImages.push({ width: activeBaseAsset.width, height: activeBaseAsset.height });
      optimizedImages.push(
        baseOptInfo
          ? { width: baseOptInfo.width, height: baseOptInfo.height }
          : { width: activeBaseAsset.width, height: activeBaseAsset.height }
      );
    }
    for (const ref of activeProject.references) {
      if (ref.enabled === false) continue;
      const a = assetsMap[ref.assetId];
      if (!a) continue;
      originalImages.push({ width: a.width, height: a.height });
      const opt = refOptInfos[ref.id];
      optimizedImages.push(
        opt ? { width: opt.width, height: opt.height } : { width: a.width, height: a.height }
      );
    }
    if (activeProject.siteMap) {
      const a = assetsMap[activeProject.siteMap.assetId];
      if (a) {
        originalImages.push({ width: a.width, height: a.height });
        optimizedImages.push(
          siteMapOptInfo
            ? { width: siteMapOptInfo.width, height: siteMapOptInfo.height }
            : { width: a.width, height: a.height }
        );
      }
    }
    if (maskActive && activeBaseAsset) {
      optimizedImages.push({ width: 1024, height: 576 });
      originalImages.push({ width: 1024, height: 576 });
    }

    return calculatePreFlightCost({
      resolution: activeProject.resolution,
      thinkingLevel: activeProject.thinkingLevel,
      promptText: effectivePrompt,
      optimizedImages,
      originalImages,
      tariffs,
    });
  }, [
    activeProject,
    activeBaseAsset,
    baseOptInfo,
    refOptInfos,
    siteMapOptInfo,
    assetsMap,
    maskActive,
    effectivePrompt,
    tariffs,
  ]);

  // Upload Handlers
  const storeUploadedFile = useCallback(async (file: File, extractColors: boolean) => {
    const dims = await measureImageBlob(file);
    const palette = extractColors ? await extractDominantColors(file, 5) : undefined;
    const asset: StoredAsset = {
      id: `asset-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      name: file.name,
      mimeType: file.type || 'image/png',
      width: dims.width,
      height: dims.height,
      originalSizeBytes: file.size,
      blob: file,
      extractedPalette: palette,
      createdAt: Date.now(),
    };
    await putAsset(asset);
    const url = studioUrlManager.getUrl(asset.id, asset.blob);
    setAssetsMap((prev) => ({ ...prev, [asset.id]: asset }));
    setUrlsMap((prev) => ({ ...prev, [asset.id]: url }));
    return asset;
  }, []);

  const handleUploadBase = useCallback(
    async (file: File) => {
      const asset = await storeUploadedFile(file, false);
      updateActiveProject((prev) => ({
        ...prev,
        baseAssetId: asset.id,
        chainedBaseAssetId: null,
        chainedFromIterationId: null,
      }));
    },
    [storeUploadedFile, updateActiveProject]
  );

  const handleUploadReferences = useCallback(
    async (files: FileList) => {
      const addedRefs: ReferenceItem[] = [];
      const newHexes: string[] = [];

      for (const file of Array.from(files)) {
        if (!file.type.startsWith('image/')) continue;
        const asset = await storeUploadedFile(file, true);
        const hexes = asset.extractedPalette ?? [];
        addedRefs.push({
          id: `ref-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          assetId: asset.id,
          role: 'material_pbr',
          assignmentNote: '',
          sendOriginalUncompressed: false,
          paletteHexes: hexes,
          enabled: true,
          zoneGroup: 'General',
        });
        for (const h of hexes.slice(0, 3)) {
          if (!newHexes.includes(h)) newHexes.push(h);
        }
      }

      if (addedRefs.length > 0) {
        updateActiveProject((prev) => ({
          ...prev,
          references: [...prev.references, ...addedRefs],
          params: {
            ...prev.params,
            selectedPaletteHexes:
              prev.params.selectedPaletteHexes.length > 0
                ? prev.params.selectedPaletteHexes
                : newHexes.slice(0, 5),
          },
        }));
      }
    },
    [storeUploadedFile, updateActiveProject]
  );

  const handleUploadSiteMap = useCallback(
    async (file: File, noteOverride?: string) => {
      const asset = await storeUploadedFile(file, false);
      updateActiveProject((prev) => ({
        ...prev,
        siteMap: {
          assetId: asset.id,
          notes: noteOverride ?? prev.siteMap?.notes ?? '',
          sendOriginalUncompressed: false,
        },
      }));
    },
    [storeUploadedFile, updateActiveProject]
  );

  const handleCaptureSiteVisual = useCallback(
    async (file: File, target: 'sitemap' | 'reference', note: string) => {
      if (target === 'sitemap') {
        await handleUploadSiteMap(file, note);
        return;
      }
      const asset = await storeUploadedFile(file, true);
      const hexes = asset.extractedPalette ?? [];
      const refItem: ReferenceItem = {
        id: `ref-maps-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        assetId: asset.id,
        role: 'lighting_atmosphere',
        assignmentNote: note,
        sendOriginalUncompressed: false,
        paletteHexes: hexes,
        enabled: true,
        zoneGroup: 'Jardín',
      };
      updateActiveProject((prev) => ({
        ...prev,
        references: [...prev.references, refItem],
      }));
    },
    [handleUploadSiteMap, storeUploadedFile, updateActiveProject]
  );

  // Main Render Pipeline (Calls Server-Side /api/render with @google/genai)
  const executeRender = useCallback(
    async (override?: {
      resolution?: ResolutionMode;
      params?: RenderParams;
      thinkingLevel?: ThinkingLevelKey;
      skipBusyGuard?: boolean;
    }): Promise<boolean> => {
      if (!activeProject || !activeBaseAsset || (isRendering && !override?.skipBusyGuard)) {
        return false;
      }
      setIsRendering(true);
      setRenderError(null);

      try {
        const targetRes = resolveResolutionForModel(
          override?.resolution ?? activeProject.resolution,
          tariffs.modelId
        );
        const targetParams = override?.params ?? activeProject.params;
        const targetThinking = resolveThinkingLevelForModel(
          override?.thinkingLevel ?? activeProject.thinkingLevel,
          tariffs.modelId
        );
        const targetTask = targetParams.taskMode ?? 'render';
        const targetBackground = targetParams.backgroundMode ?? 'auto';
        const targetDenseMapType = targetParams.denseMapType ?? 'depth';
        const targetWebGrounding = Boolean(targetParams.useWebGrounding);

        // Re-compile prompt if override was provided (e.g. Promote to 2K/4K/8K or Batch Lighting)
        const promptToSend = override
          ? compileArchVizPrompt({
              params: targetParams,
              resolution: targetRes,
              hasBaseImage: true,
              baseAssetId: activeBaseAsset.id,
              baseSendOriginal: activeProject.baseSendOriginal,
              isChainedBase: Boolean(activeProject.chainedBaseAssetId),
              references: activeProject.references,
              siteMap: activeProject.siteMap,
              siteGeoContext: activeProject.siteGeoContext,
              hasActiveMask: maskActive,
            }).prompt
          : effectivePrompt;

        // Build strictly ordered multimodal payload: [Image 1: Base], [Image 2..N: Active Refs], [Image X: SiteMap], [Image M: Mask]
        const payloadImages: Array<{
          data: string;
          mimeType: string;
          indexLabel: string;
          role: 'base' | 'reference' | 'sitemap' | 'mask';
        }> = [];

        const baseOptimized = await optimizeAssetForApi(
          activeBaseAsset,
          'base',
          targetRes,
          activeProject.baseSendOriginal,
          targetTask
        );
        payloadImages.push({
          data: baseOptimized.base64,
          mimeType: baseOptimized.mimeType,
          indexLabel: '[Image 1: Base 3D Render]',
          role: 'base',
        });

        let imgIndex = 2;
        const activeRefs = activeProject.references.filter((r) => r.enabled !== false);
        for (const ref of activeRefs) {
          const refAsset = assetsMap[ref.assetId];
          if (!refAsset) continue;
          const refOpt = await optimizeAssetForApi(
            refAsset,
            'reference',
            targetRes,
            ref.sendOriginalUncompressed,
            targetTask
          );
          payloadImages.push({
            data: refOpt.base64,
            mimeType: refOpt.mimeType,
            indexLabel: `[Image ${imgIndex}: ${ref.role}]`,
            role: 'reference',
          });
          imgIndex++;
        }

        if (activeProject.siteMap) {
          const mapAsset = assetsMap[activeProject.siteMap.assetId];
          if (mapAsset) {
            const mapOpt = await optimizeAssetForApi(
              mapAsset,
              'sitemap',
              targetRes,
              activeProject.siteMap.sendOriginalUncompressed,
              targetTask
            );
            payloadImages.push({
              data: mapOpt.base64,
              mimeType: mapOpt.mimeType,
              indexLabel: `[Image ${imgIndex}: Site Map]`,
              role: 'sitemap',
            });
            imgIndex++;
          }
        }

        let storedMaskAssetId: string | null = null;
        if (maskActive) {
          const maskBlob = await maskExporterRef.current();
          if (maskBlob) {
            const maskDims = await measureImageBlob(maskBlob);
            const maskAsset: StoredAsset = {
              id: `mask-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
              name: `mask_${Date.now()}.png`,
              mimeType: 'image/png',
              width: maskDims.width,
              height: maskDims.height,
              originalSizeBytes: maskBlob.size,
              blob: maskBlob,
              createdAt: Date.now(),
            };
            await putAsset(maskAsset);
            storedMaskAssetId = maskAsset.id;
            const maskOpt = await optimizeAssetForApi(maskAsset, 'mask', targetRes, true, targetTask);
            payloadImages.push({
              data: maskOpt.base64,
              mimeType: 'image/png',
              indexLabel: `[Image ${imgIndex}: Surgical Mask]`,
              role: 'mask',
            });
          }
        }

        const response = await fetch('/api/render', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            model: tariffs.modelId,
            prompt: promptToSend,
            aspectRatio: detectedAspectRatio,
            imageSize: targetRes,
            thinkingLevel: targetThinking,
            task: targetTask,
            background: targetBackground,
            denseMapType: targetDenseMapType,
            useWebGrounding: targetWebGrounding,
            images: payloadImages,
          }),
        });

        const data = await response.json();
        if (!response.ok) {
          setRenderError({
            message: data.error || `Error del servidor (${response.status})`,
            hint: data.hint,
          });
          return false;
        }

        // Persist output image Blob natively in IndexedDB
        const outputBlob = base64ToBlob(data.imageBase64, data.mimeType || 'image/png');
        const outDims = await measureImageBlob(outputBlob);
        const nowTs = Date.now();
        const nextVersion =
          iterations.reduce((max, it) => Math.max(max, it.versionNumber), 0) + 1;

        const outputAsset: StoredAsset = {
          id: `render-${nowTs}-${Math.random().toString(36).slice(2, 6)}`,
          name: `${activeProject.name}_v${nextVersion}_${targetRes}.png`,
          mimeType: data.mimeType || 'image/png',
          width: outDims.width,
          height: outDims.height,
          originalSizeBytes: outputBlob.size,
          blob: outputBlob,
          createdAt: nowTs,
        };
        await putAsset(outputAsset);

        const newAssetsBatch: Record<string, StoredAsset> = {
          [outputAsset.id]: outputAsset,
        };
        const newUrlsBatch: Record<string, string> = {
          [outputAsset.id]: studioUrlManager.getUrl(outputAsset.id, outputAsset.blob),
        };

        // Generate lightweight thumbnail (<=360px) for 4K/8K or layered renders so HistoryFilmstrip stays instant
        let thumbnailAssetId: string | null = null;
        if (targetRes === '8K' || targetRes === '4K' || (Array.isArray(data.layers) && data.layers.length > 0)) {
          try {
            const thumb = await createThumbnailBlob(outputBlob, 360);
            const thumbAsset: StoredAsset = {
              id: `thumb-${nowTs}-${Math.random().toString(36).slice(2, 6)}`,
              name: `${activeProject.name}_v${nextVersion}_thumb.webp`,
              mimeType: thumb.blob.type || 'image/webp',
              width: thumb.width,
              height: thumb.height,
              originalSizeBytes: thumb.blob.size,
              blob: thumb.blob,
              createdAt: nowTs,
            };
            await putAsset(thumbAsset);
            thumbnailAssetId = thumbAsset.id;
            newAssetsBatch[thumbAsset.id] = thumbAsset;
            newUrlsBatch[thumbAsset.id] = studioUrlManager.getUrl(thumbAsset.id, thumbAsset.blob);
          } catch {
            thumbnailAssetId = null;
          }
        }

        // Persist optional NB3 decomposed PNG layers
        const layerAssetIds: RenderLayerAssetRef[] = [];
        if (Array.isArray(data.layers) && data.layers.length > 0) {
          for (let i = 0; i < data.layers.length; i++) {
            const rawLayer = data.layers[i] as {
              index?: number;
              label?: string;
              mimeType?: string;
              imageBase64?: string;
            };
            if (!rawLayer?.imageBase64) continue;
            const layerMime = rawLayer.mimeType || 'image/png';
            const layerBlob = base64ToBlob(rawLayer.imageBase64, layerMime);
            let layerDims = outDims;
            try {
              layerDims = await measureImageBlob(layerBlob);
            } catch {
              layerDims = outDims;
            }
            const layerIdx = typeof rawLayer.index === 'number' ? rawLayer.index : i;
            const layerLabel = rawLayer.label || (layerIdx === 0 ? 'Fondo' : `Capa ${layerIdx}`);
            const layerAsset: StoredAsset = {
              id: `layer-${nowTs}-${layerIdx}-${Math.random().toString(36).slice(2, 5)}`,
              name: `${activeProject.name}_v${nextVersion}_layer_${layerIdx}.png`,
              mimeType: layerMime,
              width: layerDims.width,
              height: layerDims.height,
              originalSizeBytes: layerBlob.size,
              blob: layerBlob,
              createdAt: nowTs,
            };
            await putAsset(layerAsset);
            newAssetsBatch[layerAsset.id] = layerAsset;
            newUrlsBatch[layerAsset.id] = studioUrlManager.getUrl(layerAsset.id, layerAsset.blob);
            layerAssetIds.push({
              assetId: layerAsset.id,
              label: layerLabel,
              mimeType: layerMime,
              layerIndex: layerIdx,
            });
          }
        }

        const mergedOutputTokens = mergeOutputTokensByRes(tariffs.modelId, tariffs.outputTokensByRes);
        const usage = data.usageMetadata ?? {
          promptTokenCount: preFlight.inputTokens,
          candidatesTokenCount: mergedOutputTokens[targetRes],
          thoughtsTokenCount: preFlight.thinkingTokens,
          totalTokenCount: preFlight.totalTokens,
        };

        const { realCostUsd, realCostEur } = calculateRealCostFromUsage(
          usage,
          targetRes,
          tariffs
        );

        const baselineIdea = buildBaselineAnimationIdea({
          lightingScenario: targetParams.lightingScenario,
          focalLength: targetParams.focalLength,
          regionalVegetation: targetParams.regionalVegetation,
          atmosphere: targetParams.atmosphere,
          materialNotes: activeProject.references
            .filter((r) => r.enabled !== false)
            .map((r) => r.assignmentNote)
            .filter(Boolean),
          siteLabel: activeProject.siteGeoContext?.label ?? null,
        });

        const newIteration: RenderIteration = {
          id: `iter-${nowTs}-${Math.random().toString(36).slice(2, 6)}`,
          projectId: activeProject.id,
          versionNumber: nextVersion,
          createdAt: nowTs,
          resolution: targetRes,
          aspectRatio: detectedAspectRatio,
          thinkingLevel: targetThinking,
          model: data.model || tariffs.modelId,
          promptUsed: promptToSend,
          paramsSnapshot: { ...targetParams },
          isFavorite: false,
          chainedFromIterationId: activeProject.chainedFromIterationId,
          hasMask: Boolean(storedMaskAssetId),
          usageMetadata: usage,
          estimatedCostUsd: preFlight.totalCostUsd,
          realCostUsd,
          realCostEur,
          estimatedSavingsUsd: preFlight.savedUsd,
          latencyMs: data.latencyMs || 0,
          outputAssetId: outputAsset.id,
          thumbnailAssetId,
          maskAssetId: storedMaskAssetId,
          layerAssetIds: layerAssetIds.length > 0 ? layerAssetIds : undefined,
          svgContent: typeof data.svgContent === 'string' && data.svgContent.trim() ? data.svgContent : null,
          taskMode: targetTask,
          backgroundMode: targetBackground,
          animationSceneSummary: baselineIdea.sceneSummary,
          animationIdea: baselineIdea.videoIdeaPrompt,
          animationRecommendedPreset: baselineIdea.recommendedPresetId,
          animationIdeaSource: 'deterministic',
          diagnostics: data.diagnostics ?? {
            response_modalities: ['IMAGE'],
            imageConfig: { aspectRatio: detectedAspectRatio, imageSize: targetRes },
            thinking_level: targetThinking,
            inputImagesCount: payloadImages.length,
            taskMode: targetTask,
            backgroundMode: targetBackground,
            webGrounding: targetWebGrounding,
          },
        };

        await putIteration(newIteration);

        setAssetsMap((prev) => ({ ...prev, ...newAssetsBatch }));
        setUrlsMap((prev) => ({ ...prev, ...newUrlsBatch }));
        setIterations((prev) => [newIteration, ...prev]);
        setAllIterations((prev) => [newIteration, ...prev]);

        // Update project & global telemetry counters
        updateActiveProject((prev) => ({
          ...prev,
          resolution: targetRes,
          thinkingLevel: targetThinking,
          totalCostUsd: prev.totalCostUsd + realCostUsd,
          activeIterationId: newIteration.id,
        }));

        setSessionCostUsd((prev) => prev + realCostUsd);
        const nextTelemetry: GlobalTelemetry = {
          historicalCostUsd: telemetry.historicalCostUsd + realCostUsd,
          totalRenders: telemetry.totalRenders + 1,
          totalSavedUsd: telemetry.totalSavedUsd + preFlight.savedUsd,
        };
        setTelemetry(nextTelemetry);
        await saveGlobalTelemetry(nextTelemetry);
        return true;
      } catch (err) {
        setRenderError({
          message:
            err instanceof Error
              ? err.message
              : 'Error de red al conectar con el servidor de renderizado.',
          hint: 'Comprueba que el servidor local esté activo y tu clave API configurada.',
        });
        return false;
      } finally {
        setIsRendering(false);
      }
    },
    [
      activeProject,
      activeBaseAsset,
      isRendering,
      effectivePrompt,
      maskActive,
      assetsMap,
      tariffs,
      detectedAspectRatio,
      iterations,
      preFlight,
      updateActiveProject,
      telemetry,
    ]
  );

  const executeBatchLighting = useCallback(
    async (scenarios: LightingScenario[]) => {
      if (!activeProject || !activeBaseAsset || isRendering || scenarios.length === 0) return;
      try {
        for (let i = 0; i < scenarios.length; i++) {
          const sc = scenarios[i];
          setBatchProgressLabel(`Lote ${i + 1}/${scenarios.length} · ${sc}`);
          const ok = await executeRender({
            params: { ...activeProject.params, lightingScenario: sc },
            skipBusyGuard: true,
          });
          if (!ok) break;
        }
      } finally {
        setBatchProgressLabel(null);
      }
    },
    [activeProject, activeBaseAsset, isRendering, executeRender]
  );

  // Studio Keyboard Shortcuts (Space: Toggle A/B, Ctrl+Enter: Render, F: Clean Viewport)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isTyping =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);

      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
        e.preventDefault();
        executeRender();
        return;
      }

      if (isTyping || simulatorOpen || exportOpen || projectModalOpen) return;

      if (e.code === 'Space' && stageMode === 'studio' && studioSubMode === 'render') {
        e.preventDefault();
        if (viewportMode !== 'toggle') {
          setViewportMode('toggle');
          setShowOriginalToggle(true);
        } else {
          setShowOriginalToggle((v) => !v);
        }
      } else if (e.key === 'f' || e.key === 'F') {
        e.preventDefault();
        setCleanViewport((v) => !v);
      } else if (e.key === '[') {
        e.preventDefault();
        setLeftPanelOpen((v) => !v);
      } else if (e.key === ']') {
        e.preventDefault();
        setRightPanelOpen((v) => !v);
      } else if (e.altKey && ['1', '2', '3'].includes(e.key)) {
        e.preventDefault();
        const order: StudioStageMode[] = ['scene', 'studio', 'showcase'];
        const targetStage = order[Number(e.key) - 1];
        if (targetStage) setStageMode(targetStage);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [executeRender, viewportMode, stageMode, studioSubMode, simulatorOpen, exportOpen, projectModalOpen]);

  // Project Management Handlers
  const handleSelectProject = async (id: string) => {
    setActiveProjectId(id);
    setRenderError(null);
    await saveActiveProjectId(id);
  };

  const handleCreateProject = async (name: string) => {
    const fresh = createBlankProject(name);
    await putProject(fresh);
    setProjects((prev) => [fresh, ...prev]);
    setActiveProjectId(fresh.id);
    await saveActiveProjectId(fresh.id);
  };

  const handleRenameProject = async (id: string, name: string) => {
    const target = projects.find((p) => p.id === id);
    if (!target) return;
    const updated = { ...target, name, updatedAt: Date.now() };
    await putProject(updated);
    setProjects((prev) => prev.map((p) => (p.id === id ? updated : p)));
  };

  const handleDuplicateProject = async (id: string) => {
    const source = projects.find((p) => p.id === id);
    if (!source) return;
    const clone: StudioProject = {
      ...source,
      id: `proj-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      name: `${source.name} (Copia)`,
      createdAt: Date.now(),
      updatedAt: Date.now(),
      totalCostUsd: 0,
      activeIterationId: null,
      chainedBaseAssetId: null,
      chainedFromIterationId: null,
    };
    await putProject(clone);
    setProjects((prev) => [clone, ...prev]);
    setActiveProjectId(clone.id);
    await saveActiveProjectId(clone.id);
  };

  const handleDeleteProject = async (id: string) => {
    if (projects.length <= 1) return;
    await deleteProjectRecord(id);
    const remaining = projects.filter((p) => p.id !== id);
    setProjects(remaining);
    setAllIterations((prev) => prev.filter((it) => it.projectId !== id));
    setAllCostEvents((prev) => prev.filter((ev) => ev.projectId !== id));
    if (activeProjectId === id) {
      const nextId = remaining[0]?.id ?? null;
      setActiveProjectId(nextId);
      await saveActiveProjectId(nextId);
    }
  };

  if (booting || !activeProject) {
    return (
      <div className="h-screen w-screen bg-[#F4F5F7] flex flex-col items-center justify-center gap-3 text-[#475467]">
        <Loader2 className="w-5 h-5 text-[#1D4ED8] animate-spin" aria-hidden="true" />
        <p className="text-xs font-mono">Inicializando AI Render Engine Studio...</p>
      </div>
    );
  }

  const activeIteration =
    iterations.find((it) => it.id === activeProject.activeIterationId) ??
    iterations[0] ??
    null;

  const activeOutputAsset = activeIteration
    ? assetsMap[activeIteration.outputAssetId] ?? null
    : null;

  return (
    <div className="h-screen w-screen bg-[#F4F5F7] text-[#111827] flex flex-col overflow-hidden">
      <input
        ref={quickUploadInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) handleUploadBase(f);
          e.target.value = '';
        }}
      />

      <TopBar
        stageMode={stageMode}
        studioSubMode={studioSubMode}
        onChangeStageMode={setStageMode}
        leftPanelOpen={leftPanelOpen}
        rightPanelOpen={rightPanelOpen}
        onToggleLeftPanel={() => setLeftPanelOpen((v) => !v)}
        onToggleRightPanel={() => setRightPanelOpen((v) => !v)}
        projects={projects}
        activeProject={activeProject}
        onSelectProject={handleSelectProject}
        onOpenProjectManager={() => setProjectModalOpen(true)}
        onChangeResolution={(res) =>
          updateActiveProject((prev) => {
            const clampedRes = resolveResolutionForModel(res, tariffs.modelId);
            const desiredThinking: ThinkingLevelKey =
              clampedRes === '1K'
                ? 'minimal'
                : prev.thinkingLevel === 'minimal'
                  ? 'medium'
                  : prev.thinkingLevel;
            return {
              ...prev,
              resolution: clampedRes,
              thinkingLevel: resolveThinkingLevelForModel(desiredThinking, tariffs.modelId),
            };
          })
        }
        onChangeThinkingLevel={(level) =>
          updateActiveProject((prev) => ({
            ...prev,
            thinkingLevel: resolveThinkingLevelForModel(level, tariffs.modelId),
          }))
        }
        onChangeModelId={async (modelId) => {
          const next = createTariffConfigForModel(modelId, tariffs);
          setTariffs(next);
          await saveTariffConfig(next);
          const profile = getModelProfile(next.modelId);
          updateActiveProject((prev) => ({
            ...prev,
            resolution: resolveResolutionForModel(prev.resolution, next.modelId),
            thinkingLevel: resolveThinkingLevelForModel(prev.thinkingLevel, next.modelId),
            params: {
              ...prev.params,
              taskMode:
                (prev.params.taskMode === 'upscale' && !profile.capabilities.supportsUpscale) ||
                (prev.params.taskMode === 'layer_decompose' && !profile.capabilities.supportsLayers) ||
                (prev.params.taskMode === 'dense_maps' && !profile.capabilities.supportsDenseMaps) ||
                (prev.params.taskMode === 'svg_layering' && !profile.capabilities.supportsSvg)
                  ? 'render'
                  : prev.params.taskMode ?? 'render',
              backgroundMode: !profile.capabilities.supportsAlpha
                ? 'auto'
                : prev.params.backgroundMode ?? 'auto',
              useWebGrounding: !profile.capabilities.supportsWebGrounding
                ? false
                : Boolean(prev.params.useWebGrounding),
            },
          }));
        }}
        preFlight={preFlight}
        promptSavedPercent={compiledResult.tokenMetrics.savedPercent}
        sessionCostUsd={sessionCostUsd}
        telemetry={telemetry}
        tariffs={tariffs}
        isRendering={isRendering}
        canRender={Boolean(activeBaseAsset)}
        onTriggerRender={() => executeRender()}
        onOpenSimulator={() => setSimulatorOpen(true)}
        onOpenExport={() => setExportOpen(true)}
        cleanViewport={cleanViewport}
        onToggleCleanViewport={() => setCleanViewport((v) => !v)}
      />

      {/* Main 3-Step Linear Studio Workspace */}
      <div className="flex-1 min-h-0 flex overflow-hidden">
        {/* STEP 1: ESCENA (Base 3D + Referencias + Asistente Inteligente Google Maps) */}
        {stageMode === 'scene' && (
          <div className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-hidden">
            <InputsPanel
              wideLayout={true}
              baseAsset={originalBaseAsset}
              activeBaseAsset={activeBaseAsset}
              baseUrl={activeProject.baseAssetId ? urlsMap[activeProject.baseAssetId] ?? null : null}
              activeBaseUrl={activeBaseAssetId ? urlsMap[activeBaseAssetId] ?? null : null}
              isChainedBase={Boolean(activeProject.chainedBaseAssetId)}
              detectedAspectRatio={detectedAspectRatio}
              baseSendOriginal={activeProject.baseSendOriginal}
              baseOptInfo={baseOptInfo}
              resolution={activeProject.resolution}
              onUploadBase={handleUploadBase}
              onToggleBaseSendOriginal={(val) =>
                updateActiveProject((prev) => ({ ...prev, baseSendOriginal: val }))
              }
              onClearChainedBase={() =>
                updateActiveProject((prev) => ({
                  ...prev,
                  chainedBaseAssetId: null,
                  chainedFromIterationId: null,
                }))
              }
              references={activeProject.references}
              assetsMap={assetsMap}
              urlsMap={urlsMap}
              refOptInfos={refOptInfos}
              onUploadReference={handleUploadReferences}
              onUpdateReference={(refId, patch) =>
                updateActiveProject((prev) => ({
                  ...prev,
                  references: prev.references.map((r) =>
                    r.id === refId ? { ...r, ...patch } : r
                  ),
                }))
              }
              onRemoveReference={(refId) => {
                const target = activeProject.references.find((r) => r.id === refId);
                if (target) clearOptimizationCacheForAsset(target.assetId);
                updateActiveProject((prev) => ({
                  ...prev,
                  references: prev.references.filter((r) => r.id !== refId),
                }));
              }}
              selectedPaletteHexes={activeProject.params.selectedPaletteHexes}
              injectPaletteColors={activeProject.params.injectPaletteColors}
              onTogglePaletteHex={(hex) =>
                updateActiveProject((prev) => {
                  const exists = prev.params.selectedPaletteHexes.includes(hex);
                  return {
                    ...prev,
                    params: {
                      ...prev.params,
                      selectedPaletteHexes: exists
                        ? prev.params.selectedPaletteHexes.filter((h) => h !== hex)
                        : [...prev.params.selectedPaletteHexes, hex],
                    },
                  };
                })
              }
              onToggleInjectPalette={(val) =>
                updateActiveProject((prev) => ({
                  ...prev,
                  params: { ...prev.params, injectPaletteColors: val },
                }))
              }
              siteMap={activeProject.siteMap}
              siteMapAsset={
                activeProject.siteMap ? assetsMap[activeProject.siteMap.assetId] ?? null : null
              }
              siteMapUrl={
                activeProject.siteMap ? urlsMap[activeProject.siteMap.assetId] ?? null : null
              }
              siteMapOptInfo={siteMapOptInfo}
              siteGeoContext={activeProject.siteGeoContext}
              onUploadSiteMap={handleUploadSiteMap}
              onUpdateSiteMap={(patch: Partial<SiteMapItem>) =>
                updateActiveProject((prev) => ({
                  ...prev,
                  siteMap: prev.siteMap ? { ...prev.siteMap, ...patch } : null,
                }))
              }
              onRemoveSiteMap={() => {
                if (activeProject.siteMap) {
                  clearOptimizationCacheForAsset(activeProject.siteMap.assetId);
                }
                updateActiveProject((prev) => ({ ...prev, siteMap: null }));
              }}
              onClearSiteGeoContext={() =>
                updateActiveProject((prev) => ({ ...prev, siteGeoContext: null }))
              }
            />

            <SiteMapsStage
              projectId={activeProject.id}
              tariffs={tariffs}
              siteGeoContext={activeProject.siteGeoContext}
              onRecordCostEvent={recordServiceCostEvent}
              onCaptureSiteVisual={handleCaptureSiteVisual}
              onApplyGeoContext={(
                ctx: SiteGeoContext,
                applyVegetation: RegionalVegetation | null
              ) => {
                updateActiveProject((prev) => ({
                  ...prev,
                  siteGeoContext: ctx,
                  params: applyVegetation
                    ? { ...prev.params, regionalVegetation: applyVegetation }
                    : prev.params,
                }));
              }}
            />
          </div>
        )}

        {/* STEP 2: ESTUDIO (Render A/B + Vídeo Cinema) */}
        {stageMode === 'studio' && (
          <>
            {!cleanViewport && leftPanelOpen && (
              <InputsPanel
                baseAsset={originalBaseAsset}
                activeBaseAsset={activeBaseAsset}
                baseUrl={activeProject.baseAssetId ? urlsMap[activeProject.baseAssetId] ?? null : null}
                activeBaseUrl={activeBaseAssetId ? urlsMap[activeBaseAssetId] ?? null : null}
                isChainedBase={Boolean(activeProject.chainedBaseAssetId)}
                detectedAspectRatio={detectedAspectRatio}
                baseSendOriginal={activeProject.baseSendOriginal}
                baseOptInfo={baseOptInfo}
                resolution={activeProject.resolution}
                onUploadBase={handleUploadBase}
                onToggleBaseSendOriginal={(val) =>
                  updateActiveProject((prev) => ({ ...prev, baseSendOriginal: val }))
                }
                onClearChainedBase={() =>
                  updateActiveProject((prev) => ({
                    ...prev,
                    chainedBaseAssetId: null,
                    chainedFromIterationId: null,
                  }))
                }
                references={activeProject.references}
                assetsMap={assetsMap}
                urlsMap={urlsMap}
                refOptInfos={refOptInfos}
                onUploadReference={handleUploadReferences}
                onUpdateReference={(refId, patch) =>
                  updateActiveProject((prev) => ({
                    ...prev,
                    references: prev.references.map((r) =>
                      r.id === refId ? { ...r, ...patch } : r
                    ),
                  }))
                }
                onRemoveReference={(refId) => {
                  const target = activeProject.references.find((r) => r.id === refId);
                  if (target) clearOptimizationCacheForAsset(target.assetId);
                  updateActiveProject((prev) => ({
                    ...prev,
                    references: prev.references.filter((r) => r.id !== refId),
                  }));
                }}
                selectedPaletteHexes={activeProject.params.selectedPaletteHexes}
                injectPaletteColors={activeProject.params.injectPaletteColors}
                onTogglePaletteHex={(hex) =>
                  updateActiveProject((prev) => {
                    const exists = prev.params.selectedPaletteHexes.includes(hex);
                    return {
                      ...prev,
                      params: {
                        ...prev.params,
                        selectedPaletteHexes: exists
                          ? prev.params.selectedPaletteHexes.filter((h) => h !== hex)
                          : [...prev.params.selectedPaletteHexes, hex],
                      },
                    };
                  })
                }
                onToggleInjectPalette={(val) =>
                  updateActiveProject((prev) => ({
                    ...prev,
                    params: { ...prev.params, injectPaletteColors: val },
                  }))
                }
                siteMap={activeProject.siteMap}
                siteMapAsset={
                  activeProject.siteMap ? assetsMap[activeProject.siteMap.assetId] ?? null : null
                }
                siteMapUrl={
                  activeProject.siteMap ? urlsMap[activeProject.siteMap.assetId] ?? null : null
                }
                siteMapOptInfo={siteMapOptInfo}
                siteGeoContext={activeProject.siteGeoContext}
                onUploadSiteMap={handleUploadSiteMap}
                onUpdateSiteMap={(patch: Partial<SiteMapItem>) =>
                  updateActiveProject((prev) => ({
                    ...prev,
                    siteMap: prev.siteMap ? { ...prev.siteMap, ...patch } : null,
                  }))
                }
                onRemoveSiteMap={() => {
                  if (activeProject.siteMap) {
                    clearOptimizationCacheForAsset(activeProject.siteMap.assetId);
                  }
                  updateActiveProject((prev) => ({ ...prev, siteMap: null }));
                }}
                onClearSiteGeoContext={() =>
                  updateActiveProject((prev) => ({ ...prev, siteGeoContext: null }))
                }
                onOpenMapsStage={() => setStageMode('scene')}
              />
            )}

            <div className="flex-1 min-w-0 flex flex-col overflow-hidden">
              {/* Clean Sub-Mode Switcher: Render A/B | Vídeo Cinema */}
              {!cleanViewport && (
                <div className="h-10 shrink-0 px-4 bg-white border-b border-[#E2E6EC] flex items-center justify-between gap-3">
                  <div
                    role="tablist"
                    aria-label="Submodo de Estudio"
                    className="flex items-center bg-[#F1F3F6] border border-[#E2E6EC] rounded-md p-0.5"
                  >
                    <button
                      type="button"
                      role="tab"
                      aria-selected={studioSubMode === 'render'}
                      data-testid="studio-submode-render"
                      onClick={() => setStudioSubMode('render')}
                      className={`h-6.5 px-2.5 rounded-[5px] text-[11.5px] font-medium flex items-center gap-1.5 transition-all cursor-pointer ${
                        studioSubMode === 'render'
                          ? 'bg-white text-[#111827] shadow-[0_1px_2px_rgba(17,24,39,0.08)] ring-1 ring-[#D0D5DD] font-semibold'
                          : 'text-[#667085] hover:text-[#111827]'
                      }`}
                    >
                      <Columns2
                        className={`w-3.5 h-3.5 ${
                          studioSubMode === 'render' ? 'text-[#1D4ED8]' : 'text-[#98A2B3]'
                        }`}
                        aria-hidden="true"
                      />
                      <span>Render A/B</span>
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={studioSubMode === 'video'}
                      data-testid="studio-submode-video"
                      onClick={() => setStudioSubMode('video')}
                      className={`h-6.5 px-2.5 rounded-[5px] text-[11.5px] font-medium flex items-center gap-1.5 transition-all cursor-pointer ${
                        studioSubMode === 'video'
                          ? 'bg-white text-[#111827] shadow-[0_1px_2px_rgba(17,24,39,0.08)] ring-1 ring-[#D0D5DD] font-semibold'
                          : 'text-[#667085] hover:text-[#111827]'
                      }`}
                    >
                      <Film
                        className={`w-3.5 h-3.5 ${
                          studioSubMode === 'video' ? 'text-[#1D4ED8]' : 'text-[#98A2B3]'
                        }`}
                        aria-hidden="true"
                      />
                      <span>Vídeo Cinema</span>
                    </button>
                  </div>

                  {activeProject.siteGeoContext && (
                    <button
                      type="button"
                      onClick={() => setStageMode('scene')}
                      className="hidden md:flex items-center gap-2 text-[11px] font-mono text-[#475467] hover:text-[#1D4ED8] transition-colors cursor-pointer truncate max-w-[300px]"
                      title="Contexto geográfico activo · clic para editar en Escena"
                    >
                      <span className="text-[#047857] font-semibold">Maps</span>
                      <span className="text-[#CBD2DC]">·</span>
                      <span className="truncate">{activeProject.siteGeoContext.label}</span>
                    </button>
                  )}
                </div>
              )}

              {studioSubMode === 'render' ? (
                <StudioViewport
                  baseAsset={activeBaseAsset}
                  baseUrl={activeBaseAssetId ? urlsMap[activeBaseAssetId] ?? null : null}
                  renderUrl={activeIteration ? urlsMap[activeIteration.outputAssetId] ?? null : null}
                  urlsMap={urlsMap}
                  supports8K={activeModelProfile.capabilities.supports8K}
                  renderResolutionLabel={
                    activeIteration
                      ? `v${activeIteration.versionNumber} · ${activeIteration.resolution}`
                      : null
                  }
                  activeIteration={activeIteration}
                  siteLabel={activeProject.siteGeoContext?.label ?? null}
                  onAnimateWithIdea={(iter, ideaText, presetId) => {
                    setVideoSourceIterationId(iter.id);
                    setPendingVideoIdea({
                      iterationId: iter.id,
                      prompt: ideaText,
                      presetId,
                    });
                    setStudioSubMode('video');
                  }}
                  onPromoteIteration={(iter, targetRes) => {
                    const resolvedRes = resolveResolutionForModel(targetRes, tariffs.modelId);
                    const nextThinking = resolveThinkingLevelForModel(
                      iter.thinkingLevel === 'minimal' ? 'medium' : iter.thinkingLevel,
                      tariffs.modelId
                    );
                    updateActiveProject((prev) => ({
                      ...prev,
                      resolution: resolvedRes,
                      params: { ...iter.paramsSnapshot },
                      thinkingLevel: nextThinking,
                    }));
                    executeRender({
                      resolution: resolvedRes,
                      params: iter.paramsSnapshot,
                      thinkingLevel: nextThinking,
                    });
                  }}
                  viewportMode={viewportMode}
                  onChangeViewportMode={setViewportMode}
                  showOriginalToggle={showOriginalToggle}
                  onSetShowOriginalToggle={setShowOriginalToggle}
                  isRendering={isRendering}
                  renderError={renderError}
                  onDismissError={() => setRenderError(null)}
                  maskActive={maskActive}
                  onMaskPresenceChange={setMaskActive}
                  maskInstruction={activeProject.params.maskInstruction}
                  onChangeMaskInstruction={(val) =>
                    updateActiveProject((prev) => ({
                      ...prev,
                      params: { ...prev.params, maskInstruction: val },
                    }))
                  }
                  registerMaskExporter={(fn) => {
                    maskExporterRef.current = fn;
                  }}
                  onUploadBaseClick={() => quickUploadInputRef.current?.click()}
                />
              ) : (
                <VideoStudioStage
                  projectId={activeProject.id}
                  iterations={iterations}
                  activeIterationId={activeIteration?.id ?? null}
                  baseAsset={activeBaseAsset}
                  assetsMap={assetsMap}
                  urlsMap={urlsMap}
                  lightingScenario={activeProject.params.lightingScenario}
                  siteLabel={activeProject.siteGeoContext?.label ?? null}
                  tariffs={tariffs}
                  initialSourceIterationId={videoSourceIterationId}
                  initialVideoIdea={pendingVideoIdea}
                  onUpdateIteration={handleUpdateIteration}
                  onRecordCostEvent={recordServiceCostEvent}
                  onVideoCreated={(video, blob) => {
                    void persistProjectVideo(activeProject.id, video, blob);
                  }}
                />
              )}
            </div>

            {!cleanViewport && rightPanelOpen && studioSubMode === 'render' && (
              <ControlsPanel
                params={activeProject.params}
                onUpdateParams={(patch) => {
                  setActivePresetId(null);
                  updateActiveProject((prev) => ({
                    ...prev,
                    params: { ...prev.params, ...patch },
                  }));
                }}
                presets={presets}
                activePresetId={activePresetId}
                onApplyPreset={(preset) => {
                  setActivePresetId(preset.id);
                  updateActiveProject((prev) => ({
                    ...prev,
                    params: {
                      ...preset.params,
                      selectedPaletteHexes: prev.params.selectedPaletteHexes,
                      maskInstruction: prev.params.maskInstruction,
                    },
                  }));
                }}
                onSaveNewPreset={async (name, description) => {
                  const newPreset: RenderPreset = {
                    id: `preset-custom-${Date.now()}`,
                    name,
                    description,
                    isBuiltIn: false,
                    params: { ...activeProject.params },
                  };
                  await putPreset(newPreset);
                  setPresets((prev) => [...prev, newPreset]);
                  setActivePresetId(newPreset.id);
                }}
                compiledPrompt={compiledResult.prompt}
                promptTokenMetrics={compiledResult.tokenMetrics}
                preFlight={preFlight}
                manualPromptLocked={activeProject.manualPromptLocked}
                manualPromptText={activeProject.manualPromptText}
                onTogglePromptLock={() =>
                  updateActiveProject((prev) => ({
                    ...prev,
                    manualPromptLocked: !prev.manualPromptLocked,
                    manualPromptText: !prev.manualPromptLocked
                      ? compiledResult.prompt
                      : prev.manualPromptText,
                  }))
                }
                onChangeManualPrompt={(text) =>
                  updateActiveProject((prev) => ({ ...prev, manualPromptText: text }))
                }
                manifest={compiledResult.manifest}
                tariffs={tariffs}
                resolution={activeProject.resolution}
                thinkingLevel={activeProject.thinkingLevel}
                lastIteration={activeIteration}
                singleRenderEstimatedUsd={preFlight.totalCostUsd}
                isRendering={isRendering}
                canRender={Boolean(activeBaseAsset)}
                batchProgressLabel={batchProgressLabel}
                onTriggerBatchLighting={executeBatchLighting}
              />
            )}
          </>
        )}

        {/* STEP 3: WEB CLIENTE (Presentación Comercial, Dossier PDF A4 & HTML Autónoma) */}
        {stageMode === 'showcase' && (
          <ShowcaseBuilderStage
            project={activeProject}
            iterations={iterations}
            assetsMap={assetsMap}
            urlsMap={urlsMap}
            projectVideos={projectVideosByProject[activeProject.id] || []}
            tariffs={tariffs}
            onUpdateShowcaseConfig={(nextConfig: ProjectShowcaseConfig) => {
              updateActiveProject((prev) => ({
                ...prev,
                showcaseConfig: nextConfig,
              }));
            }}
            onAddCustomVideo={(video: ShowcaseVideoItem, blob?: Blob) => {
              void persistProjectVideo(activeProject.id, video, blob);
            }}
            onDeleteVideo={(videoId: string) => {
              void handleDeleteProjectVideo(activeProject.id, videoId);
            }}
            onRecordCostEvent={(ev) => {
              void recordServiceCostEvent({
                ...ev,
                projectId: activeProject.id,
              });
            }}
          />
        )}
      </div>

      {/* Bottom Versioned History Filmstrip & Consumption Analytics (only in Step 2 Estudio) */}
      {!cleanViewport && stageMode === 'studio' && (
        <HistoryFilmstrip
          iterations={iterations}
          allIterations={allIterations}
          projectCostEvents={allCostEvents.filter((ev) => ev.projectId === activeProject.id)}
          allCostEvents={allCostEvents}
          activeProjectName={activeProject.name}
          tariffs={tariffs}
          activeIterationId={activeIteration?.id ?? null}
          chainedFromIterationId={activeProject.chainedFromIterationId}
          urlsMap={urlsMap}
          isRendering={isRendering}
          onSelectIteration={(id) => {
            updateActiveProject((prev) => ({ ...prev, activeIterationId: id }));
            if (studioSubMode === 'video') {
              setVideoSourceIterationId(id);
            }
          }}
          onToggleFavorite={async (id) => {
            const target = iterations.find((it) => it.id === id);
            if (!target) return;
            const updated = { ...target, isFavorite: !target.isFavorite };
            await putIteration(updated);
            setIterations((prev) => prev.map((it) => (it.id === id ? updated : it)));
          }}
          onRestoreParams={(iter) => {
            setActivePresetId(null);
            updateActiveProject((prev) => ({
              ...prev,
              params: { ...iter.paramsSnapshot },
              thinkingLevel: iter.thinkingLevel,
            }));
          }}
          onPromoteIteration={(iter, targetRes) => {
            const resolvedRes = resolveResolutionForModel(targetRes, tariffs.modelId);
            const nextThinking = resolveThinkingLevelForModel(
              iter.thinkingLevel === 'minimal' ? 'medium' : iter.thinkingLevel,
              tariffs.modelId
            );
            updateActiveProject((prev) => ({
              ...prev,
              resolution: resolvedRes,
              params: { ...iter.paramsSnapshot },
              thinkingLevel: nextThinking,
            }));
            executeRender({
              resolution: resolvedRes,
              params: iter.paramsSnapshot,
              thinkingLevel: nextThinking,
            });
          }}
          onChainAsBase={(iter) => {
            const alreadyChained = activeProject.chainedFromIterationId === iter.id;
            updateActiveProject((prev) => ({
              ...prev,
              chainedBaseAssetId: alreadyChained ? null : iter.outputAssetId,
              chainedFromIterationId: alreadyChained ? null : iter.id,
            }));
          }}
          onAnimateIteration={(iter) => {
            setVideoSourceIterationId(iter.id);
            setStudioSubMode('video');
          }}
          onDeleteIteration={async (id) => {
            await deleteIterationRecord(id);
            const remaining = iterations.filter((it) => it.id !== id);
            setIterations(remaining);
            setAllIterations((prev) => prev.filter((it) => it.id !== id));
            if (activeProject.activeIterationId === id) {
              updateActiveProject((prev) => ({
                ...prev,
                activeIterationId: remaining[0]?.id ?? null,
                chainedBaseAssetId:
                  prev.chainedFromIterationId === id ? null : prev.chainedBaseAssetId,
                chainedFromIterationId:
                  prev.chainedFromIterationId === id ? null : prev.chainedFromIterationId,
              }));
            }
          }}
        />
      )}

      {/* Modals */}
      <BudgetSimulatorModal
        open={simulatorOpen}
        onClose={() => setSimulatorOpen(false)}
        tariffs={tariffs}
        onSaveTariffs={async (next) => {
          setTariffs(next);
          await saveTariffConfig(next);
          const profile = getModelProfile(next.modelId);
          updateActiveProject((prev) => ({
            ...prev,
            resolution: resolveResolutionForModel(prev.resolution, next.modelId),
            thinkingLevel: resolveThinkingLevelForModel(prev.thinkingLevel, next.modelId),
            params: {
              ...prev.params,
              taskMode:
                (prev.params.taskMode === 'upscale' && !profile.capabilities.supportsUpscale) ||
                (prev.params.taskMode === 'layer_decompose' && !profile.capabilities.supportsLayers) ||
                (prev.params.taskMode === 'dense_maps' && !profile.capabilities.supportsDenseMaps) ||
                (prev.params.taskMode === 'svg_layering' && !profile.capabilities.supportsSvg)
                  ? 'render'
                  : prev.params.taskMode ?? 'render',
              backgroundMode: !profile.capabilities.supportsAlpha
                ? 'auto'
                : prev.params.backgroundMode ?? 'auto',
              useWebGrounding: !profile.capabilities.supportsWebGrounding
                ? false
                : Boolean(prev.params.useWebGrounding),
            },
          }));
        }}
        sessionCostUsd={sessionCostUsd}
        activeProject={activeProject}
        telemetry={telemetry}
        avgInputTokens={preFlight.inputTokens}
      />

      <ExportModal
        open={exportOpen}
        onClose={() => setExportOpen(false)}
        project={activeProject}
        activeIteration={activeIteration}
        activeOutputAsset={activeOutputAsset}
        iterations={iterations}
        costEvents={allCostEvents.filter((ev) => ev.projectId === activeProject.id)}
        projectVideosCount={(projectVideosByProject[activeProject.id] || []).length}
        compiledPrompt={effectivePrompt}
        tariffs={tariffs}
        onImportPresetFile={async (file) => {
          const text = await file.text();
          const imported = parseImportedPresetJson(text);
          await putPreset(imported);
          setPresets((prev) => [...prev, imported]);
          setActivePresetId(imported.id);
          updateActiveProject((prev) => ({ ...prev, params: { ...imported.params } }));
        }}
        onImportBackupFile={async (file) => {
          const text = await file.text();
          const restored = await importProjectBackupJson(text);
          const [all, refreshedIters] = await Promise.all([
            getAllProjects(),
            getAllIterations(),
          ]);
          setProjects(all);
          setAllIterations(refreshedIters);
          setActiveProjectId(restored.id);
          await saveActiveProjectId(restored.id);
        }}
      />

      <ProjectManagerModal
        open={projectModalOpen}
        onClose={() => setProjectModalOpen(false)}
        projects={projects}
        activeProjectId={activeProject.id}
        onSelectProject={handleSelectProject}
        onCreateProject={handleCreateProject}
        onRenameProject={handleRenameProject}
        onDuplicateProject={handleDuplicateProject}
        onDeleteProject={handleDeleteProject}
      />
    </div>
  );
}

export default function App() {
  return (
    <StudioErrorBoundary>
      <StudioApp />
    </StudioErrorBoundary>
  );
}
