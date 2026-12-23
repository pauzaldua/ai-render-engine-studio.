import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Download,
  Eraser,
  FileText,
  Film,
  HardDrive,
  Home,
  MapPin,
  Monitor,
  Palette,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Presentation,
  Printer,
  RotateCcw,
  Smartphone,
  Sparkles,
  Tablet,
  Trash2,
  Upload,
  Zap,
} from 'lucide-react';
import type {
  ProjectShowcaseConfig,
  PropertyUnitStatus,
  RenderIteration,
  ServiceCostEvent,
  ShowcaseFloorPlanHotspot,
  ShowcasePropertyUnit,
  ShowcaseThemeId,
  ShowcaseVideoItem,
  StoredAsset,
  StudioProject,
  TariffConfig,
} from '../types/studio';
import {
  calculateAuxServicePreFlightCost,
  calculateAuxServiceRealCost,
  formatBytes,
} from '../utils/costCalculator';
import {
  buildStandaloneShowcaseHtml,
  createBlankShowcaseConfig,
  createBuiltInDemoFloorPlanDataUrl,
  createDefaultShowcaseConfig,
  formatEurCurrency,
  SHOWCASE_THEME_PRESETS,
  type ShowcaseMediaBundle,
} from '../utils/showcaseBuilder';
import { buildCommercialDossierPdfBlob } from '../utils/pdfGenerator';
import { triggerBrowserDownload } from '../utils/exportStudioPack';
import { ShowcaseWebView } from './ShowcaseWebView';

interface ShowcaseBuilderStageProps {
  project: StudioProject;
  iterations: RenderIteration[];
  assetsMap: Record<string, StoredAsset>;
  urlsMap: Record<string, string>;
  projectVideos: ShowcaseVideoItem[];
  tariffs: TariffConfig;
  onUpdateShowcaseConfig: (config: ProjectShowcaseConfig) => void;
  onAddCustomVideo: (video: ShowcaseVideoItem, blob?: Blob) => void;
  onDeleteVideo?: (videoId: string) => void;
  onRecordCostEvent: (event: Omit<ServiceCostEvent, 'id' | 'projectId' | 'createdAt'>) => void;
}

type BuilderTab = 'design' | 'properties' | 'delivery';
type PreviewDevice = 'desktop' | 'tablet' | 'mobile';

async function fileToBase64Raw(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const res = String(reader.result || '');
      const idx = res.indexOf(',');
      resolve(idx >= 0 ? res.slice(idx + 1) : res);
    };
    reader.onerror = () => reject(new Error('No se pudo leer el archivo seleccionado.'));
    reader.readAsDataURL(file);
  });
}

async function blobUrlOrDataUrlToDataUrl(url: string | null, maxLongSide = 1600): Promise<string | null> {
  if (!url) return null;
  if (url.startsWith('data:')) return url;
  try {
    const resp = await fetch(url);
    const blob = await resp.blob();
    if (blob.type.startsWith('video/')) {
      return await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(new Error('Error leyendo vídeo'));
        reader.readAsDataURL(blob);
      });
    }
    const bitmap = await createImageBitmap(blob);
    const scale = Math.min(1, maxLongSide / Math.max(bitmap.width, bitmap.height, 1));
    const w = Math.max(1, Math.round(bitmap.width * scale));
    const h = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(bitmap, 0, 0, w, h);
    bitmap.close();
    return canvas.toDataURL('image/jpeg', 0.88);
  } catch {
    return url;
  }
}

export const ShowcaseBuilderStage: React.FC<ShowcaseBuilderStageProps> = ({
  project,
  iterations,
  assetsMap,
  urlsMap,
  projectVideos,
  tariffs,
  onUpdateShowcaseConfig,
  onAddCustomVideo,
  onDeleteVideo,
  onRecordCostEvent,
}) => {
  const pdfInputRef = useRef<HTMLInputElement | null>(null);
  const floorPlanInputRef = useRef<HTMLInputElement | null>(null);
  const videoInputRef = useRef<HTMLInputElement | null>(null);

  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [activeTab, setActiveTab] = useState<BuilderTab>('design');
  const [previewDevice, setPreviewDevice] = useState<PreviewDevice>('desktop');
  const [presentationMode, setPresentationMode] = useState(false);

  const [selectedHotspotByPlan, setSelectedHotspotByPlan] = useState<Record<string, string>>({});
  const draggingPlanRef = useRef<{ fpId: string; hsId: string } | null>(null);

  const [selectedPdfFile, setSelectedPdfFile] = useState<File | null>(null);
  const [pdfInstructions, setPdfInstructions] = useState('');
  const [parsingPdf, setParsingPdf] = useState(false);
  const [pdfError, setPdfError] = useState<string | null>(null);
  const [pdfSuccessMsg, setPdfSuccessMsg] = useState<string | null>(null);
  const [exportingHtml, setExportingHtml] = useState(false);
  const [exportingDossier, setExportingDossier] = useState(false);

  const config: ProjectShowcaseConfig = useMemo(() => {
    if (project.showcaseConfig) return project.showcaseConfig;
    const demoFp =
      typeof document !== 'undefined' ? createBuiltInDemoFloorPlanDataUrl().dataUrl : '';
    return createDefaultShowcaseConfig(project, iterations, demoFp);
  }, [project, iterations]);

  useEffect(() => {
    if (!project.showcaseConfig) {
      onUpdateShowcaseConfig(config);
    }
  }, [project.id]);

  useEffect(() => {
    if (!presentationMode) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setPresentationMode(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [presentationMode]);

  const patchConfig = (patch: Partial<ProjectShowcaseConfig>) => {
    onUpdateShowcaseConfig({
      ...config,
      ...patch,
      updatedAt: Date.now(),
    });
  };

  const pdfPreFlight = useMemo(() => {
    return calculateAuxServicePreFlightCost({
      category: 'pdf_dossier',
      promptText: `${project.name} ${pdfInstructions}`,
      pdfSizeBytes: selectedPdfFile?.size ?? 350_000,
      tariffs,
    });
  }, [project.name, pdfInstructions, selectedPdfFile, tariffs]);

  const mediaBundle: ShowcaseMediaBundle = useMemo(() => {
    const sortedIters = [...iterations].sort((a, b) => b.versionNumber - a.versionNumber);
    const heroIter =
      sortedIters.find((it) => it.id === config.heroIterationId) ??
      sortedIters.find((it) => it.isFavorite) ??
      sortedIters[0] ??
      null;

    const selectedSet = new Set(config.selectedIterationIds);
    const galleryIters =
      config.selectedIterationIds.length > 0
        ? sortedIters.filter((it) => selectedSet.has(it.id))
        : sortedIters.slice(0, 6);

    const galleryItems = galleryIters
      .map((it) => {
        const imageUrl = urlsMap[it.outputAssetId] ?? '';
        if (!imageUrl) return null;
        return {
          id: it.id,
          title: `Render v${it.versionNumber} · ${it.paramsSnapshot.lightingScenario}`,
          subtitle: `${it.paramsSnapshot.focalLength} · ${it.paramsSnapshot.atmosphere}`,
          imageUrl,
          resolution: it.resolution,
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);

    const roleLabelMap: Record<string, string> = {
      material_pbr: 'Material PBR',
      lighting_atmosphere: 'Iluminación',
      photo_quality: 'Calidad Editorial',
    };

    const materialItems = project.references.map((ref, idx) => ({
      id: ref.id,
      title: ref.assignmentNote.trim() || assetsMap[ref.assetId]?.name || `Material ${idx + 1}`,
      roleLabel: roleLabelMap[ref.role] ?? 'Referencia',
      imageUrl: urlsMap[ref.assetId] ?? '',
      paletteHexes: ref.paletteHexes ?? [],
    }));

    const baseUrl = project.baseAssetId ? urlsMap[project.baseAssetId] ?? null : null;
    const heroUrl = heroIter ? urlsMap[heroIter.outputAssetId] ?? baseUrl : baseUrl;

    const variantLeftIter =
      sortedIters.find((it) => it.id === config.variantCompareLeftId) ?? sortedIters[0] ?? null;
    const variantRightIter =
      sortedIters.find((it) => it.id === config.variantCompareRightId) ??
      (sortedIters.length > 1 ? sortedIters[1] : null);

    const variantCompareLeftUrl = variantLeftIter ? urlsMap[variantLeftIter.outputAssetId] ?? null : null;
    const variantCompareRightUrl = variantRightIter
      ? urlsMap[variantRightIter.outputAssetId] ?? null
      : null;

    return {
      heroImageUrl: heroUrl,
      before3dImageUrl: baseUrl,
      afterRenderImageUrl: heroUrl,
      variantCompareLeftUrl,
      variantCompareRightUrl,
      galleryItems,
      materialItems,
      siteMapImageUrl: project.siteMap ? urlsMap[project.siteMap.assetId] ?? null : null,
      siteGeoSummary: project.siteGeoContext?.groundingSummary ?? null,
      siteCoordinates: project.siteGeoContext
        ? `${project.siteGeoContext.label} (${project.siteGeoContext.lat.toFixed(4)}, ${project.siteGeoContext.lng.toFixed(4)})`
        : null,
      siteSources:
        project.siteGeoContext?.sources?.map((s) => ({ title: s.title, uri: s.uri })) ?? [],
      videos: projectVideos,
    };
  }, [
    project,
    iterations,
    assetsMap,
    urlsMap,
    config.heroIterationId,
    config.selectedIterationIds,
    config.variantCompareLeftId,
    config.variantCompareRightId,
    projectVideos,
  ]);

  const handleSelectPdf = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.type !== 'application/pdf' && !file.name.toLowerCase().endsWith('.pdf')) {
      setPdfError('Por favor selecciona un documento en formato .PDF.');
      return;
    }
    if (file.size > 20 * 1024 * 1024) {
      setPdfError('El PDF supera el límite de 20 MB.');
      return;
    }
    setPdfError(null);
    setPdfSuccessMsg(null);
    setSelectedPdfFile(file);
  };

  const handleParsePdfWithAI = async () => {
    if (!selectedPdfFile || parsingPdf) return;
    setParsingPdf(true);
    setPdfError(null);
    setPdfSuccessMsg(null);
    try {
      const pdfBase64 = await fileToBase64Raw(selectedPdfFile);
      const resp = await fetch('/api/showcase/parse-pdf', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          pdfBase64,
          mimeType: 'application/pdf',
          fileName: selectedPdfFile.name,
          projectName: project.name,
          locationHint: project.siteGeoContext?.label ?? config.locationDisplay,
          customInstructions: pdfInstructions,
        }),
      });
      const data = await resp.json();
      if (!resp.ok) {
        throw new Error(data.error || 'No se pudo analizar el PDF.');
      }

      const cacheHit = Boolean(data.cacheHit);
      const tokensSaved = Number(data.tokensSaved || 0);
      const realCost = cacheHit
        ? {
            realCostUsd: 0,
            realCostEur: 0,
            inputTokens: 0,
            outputTokens: 0,
            thinkingTokens: 0,
          }
        : calculateAuxServiceRealCost({
            category: 'pdf_dossier',
            usageMetadata: data.usageMetadata,
            fallbackEstimate: pdfPreFlight,
            tariffs,
          });

      if (!cacheHit) {
        onRecordCostEvent({
          category: 'pdf_dossier',
          label: `Dossier PDF · ${selectedPdfFile.name}`,
          model: data.model || 'gemini-4-hydrogen',
          estimatedCostUsd: pdfPreFlight.totalCostUsd,
          realCostUsd: realCost.realCostUsd,
          realCostEur: realCost.realCostEur,
          inputTokens: realCost.inputTokens,
          outputTokens: realCost.outputTokens,
          thinkingTokens: realCost.thinkingTokens,
          latencyMs: data.latencyMs,
        });
      }

      const ext = data.extracted || {};
      const validStatuses = new Set<PropertyUnitStatus>(['Disponible', 'Reservada', 'Vendida']);
      const parsedUnits: ShowcasePropertyUnit[] = Array.isArray(ext.properties)
        ? ext.properties
            .filter((u: unknown) => u && typeof u === 'object')
            .map((u: Record<string, unknown>, idx: number) => ({
              id: `pdf-unit-${Date.now()}-${idx}`,
              name: String(u.name || `Propiedad ${idx + 1}`),
              typology: String(u.typology || 'Residencia'),
              priceEur: Math.max(0, Number(u.priceEur || 0)),
              builtAreaM2: Math.max(0, Number(u.builtAreaM2 || 0)),
              plotOrTerraceM2: Math.max(0, Number(u.plotOrTerraceM2 || 0)),
              bedrooms: Math.max(0, Math.round(Number(u.bedrooms || 0))),
              bathrooms: Math.max(0, Math.round(Number(u.bathrooms || 0))),
              orientation: String(u.orientation || 'Sur'),
              floorLevel: String(u.floorLevel || 'Completa'),
              status: validStatuses.has(String(u.status) as PropertyUnitStatus)
                ? (String(u.status) as PropertyUnitStatus)
                : 'Disponible',
              summary: String(u.summary || ''),
              highlights: Array.isArray(u.highlights)
                ? u.highlights.map((h) => String(h)).filter(Boolean)
                : [],
            }))
        : config.properties;

      const parsedMilestones =
        Array.isArray(ext.paymentMilestones) && ext.paymentMilestones.length > 0
          ? ext.paymentMilestones.map((m: Record<string, unknown>, idx: number) => ({
              id: `pdf-pm-${idx}`,
              stage: String(m.stage || `Hito ${idx + 1}`),
              percentage: Math.max(0, Math.min(100, Number(m.percentage || 0))),
              timing: String(m.timing || ''),
            }))
          : config.paymentMilestones;

      patchConfig({
        brandName: String(ext.brandName || config.brandName),
        headline: String(ext.headline || config.headline),
        subheadline: String(ext.subheadline || config.subheadline),
        locationDisplay: String(ext.locationDisplay || config.locationDisplay),
        architecturalNarrative: String(ext.architecturalNarrative || config.architecturalNarrative),
        deliveryEstimate: String(ext.deliveryEstimate || config.deliveryEstimate),
        energyRating: String(ext.energyRating || config.energyRating),
        agencyName: String(ext.agencyName || config.agencyName),
        contactEmail: String(ext.contactEmail || config.contactEmail),
        contactPhone: String(ext.contactPhone || config.contactPhone),
        qualitiesList:
          Array.isArray(ext.qualitiesList) && ext.qualitiesList.length > 0
            ? ext.qualitiesList.map((q: unknown) => String(q)).filter(Boolean)
            : config.qualitiesList,
        paymentMilestones: parsedMilestones,
        properties: parsedUnits.length > 0 ? parsedUnits : config.properties,
        sourcePdfName: selectedPdfFile.name,
        lastPdfRealCostUsd: realCost.realCostUsd,
      });

      setPdfSuccessMsg(
        cacheHit
          ? `PDF integrado desde caché SHA-256 (${parsedUnits.length} prop.) · 0 tokens (-${tokensSaved || 1800} tok ahorrados)`
          : `PDF integrado (${parsedUnits.length} ${parsedUnits.length === 1 ? 'propiedad' : 'propiedades'}) · Real: $${realCost.realCostUsd.toFixed(4)}`
      );
    } catch (err) {
      setPdfError(err instanceof Error ? err.message : 'Error analizando el documento PDF.');
    } finally {
      setParsingPdf(false);
    }
  };

  const handleUploadFloorPlan = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const objUrl = URL.createObjectURL(file);
    const dataUrl = await blobUrlOrDataUrlToDataUrl(objUrl, 1600);
    URL.revokeObjectURL(objUrl);
    if (!dataUrl) return;

    const newFp = {
      id: `fp-${Date.now()}`,
      title: file.name.replace(/\.[^.]+$/, ''),
      subtitle: 'Plano arquitectónico interactivo',
      imageUrl: dataUrl,
      hotspots: [
        {
          id: `hs-${Date.now()}-1`,
          label: 'Estancia Principal',
          areaM2: '38 m²',
          xPercent: 48,
          yPercent: 52,
          description: 'Zona diáfana principal con iluminación natural directa.',
        },
      ],
    };
    patchConfig({
      floorPlans: [...config.floorPlans, newFp],
      sections: { ...config.sections, floorPlans: true },
    });
  };

  const handleUploadVideo = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const url = URL.createObjectURL(file);
    onAddCustomVideo(
      {
        id: `vid-custom-${Date.now()}`,
        title: file.name.replace(/\.[^.]+$/, ''),
        caption: 'Recorrido arquitectónico subido manualmente',
        videoUrl: url,
        mimeType: file.type || 'video/mp4',
      },
      file
    );
    patchConfig({ sections: { ...config.sections, videos: true } });
  };

  const buildEmbeddedMediaBundle = async (
    includeVideos: boolean,
    maxLongSide = 1600
  ): Promise<ShowcaseMediaBundle> => {
    const heroCap = maxLongSide;
    const secondaryCap = Math.min(maxLongSide, 1400);
    const galleryCap = Math.min(maxLongSide, 1500);
    const matCap = Math.min(maxLongSide, 768);

    const [heroData, beforeData, afterData, siteMapData, varLeftData, varRightData] =
      await Promise.all([
        blobUrlOrDataUrlToDataUrl(mediaBundle.heroImageUrl, heroCap),
        blobUrlOrDataUrlToDataUrl(mediaBundle.before3dImageUrl, secondaryCap),
        blobUrlOrDataUrlToDataUrl(mediaBundle.afterRenderImageUrl, heroCap),
        blobUrlOrDataUrlToDataUrl(mediaBundle.siteMapImageUrl, Math.min(maxLongSide, 1200)),
        blobUrlOrDataUrlToDataUrl(mediaBundle.variantCompareLeftUrl ?? null, galleryCap),
        blobUrlOrDataUrlToDataUrl(mediaBundle.variantCompareRightUrl ?? null, galleryCap),
      ]);

    const embeddedGallery = await Promise.all(
      mediaBundle.galleryItems.map(async (g) => ({
        ...g,
        imageUrl: (await blobUrlOrDataUrlToDataUrl(g.imageUrl, galleryCap)) || '',
      }))
    );

    const embeddedMaterials = await Promise.all(
      mediaBundle.materialItems.slice(0, 12).map(async (m) => ({
        ...m,
        imageUrl: (await blobUrlOrDataUrlToDataUrl(m.imageUrl, matCap)) || '',
      }))
    );

    const embeddedVideos = includeVideos
      ? await Promise.all(
          mediaBundle.videos.slice(0, 3).map(async (v) => ({
            ...v,
            videoUrl: (await blobUrlOrDataUrlToDataUrl(v.videoUrl)) || v.videoUrl,
          }))
        )
      : [];

    return {
      ...mediaBundle,
      heroImageUrl: heroData,
      before3dImageUrl: beforeData,
      afterRenderImageUrl: afterData,
      variantCompareLeftUrl: varLeftData,
      variantCompareRightUrl: varRightData,
      siteMapImageUrl: siteMapData,
      galleryItems: embeddedGallery,
      materialItems: embeddedMaterials,
      videos: embeddedVideos,
    };
  };

  const getProjectSlug = () =>
    config.brandName
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'proyecto';

  const handleDownloadStandaloneHtml = async () => {
    if (exportingHtml) return;
    setExportingHtml(true);
    try {
      const embedded = await buildEmbeddedMediaBundle(true);
      const html = buildStandaloneShowcaseHtml(config, embedded);
      const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
      const dlUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = dlUrl;
      a.download = `presentacion-${getProjectSlug()}.html`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(dlUrl), 1500);
    } finally {
      setExportingHtml(false);
    }
  };

  const handlePrintCommercialDossier = async () => {
    if (exportingDossier) return;
    setExportingDossier(true);
    try {
      const embedded = await buildEmbeddedMediaBundle(false);
      const pdf = buildCommercialDossierPdfBlob(config, embedded);
      triggerBrowserDownload(pdf.blob, pdf.filename);
    } finally {
      setExportingDossier(false);
    }
  };

  const updateHotspotFromPointer = (
    e: React.PointerEvent<HTMLDivElement>,
    fpId: string,
    hsId: string
  ) => {
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const xPct = Math.max(4, Math.min(96, Math.round(((e.clientX - rect.left) / rect.width) * 100)));
    const yPct = Math.max(4, Math.min(96, Math.round(((e.clientY - rect.top) / rect.height) * 100)));
    updateHotspot(fpId, hsId, { xPercent: xPct, yPercent: yPct });
  };

  const addPropertyUnit = () => {
    const newUnit: ShowcasePropertyUnit = {
      id: `unit-${Date.now()}`,
      name: `Unidad ${config.properties.length + 1}`,
      typology: 'Vivienda Obra Nueva',
      priceEur: 980000,
      builtAreaM2: 210,
      plotOrTerraceM2: 120,
      bedrooms: 3,
      bathrooms: 3,
      orientation: 'Sur',
      floorLevel: 'Planta 1',
      status: 'Disponible',
      summary: 'Distribución contemporánea con amplia terraza soleada y acabados en piedra natural.',
      highlights: ['Terraza panorámica', 'Cocina equipada de diseño', 'Domótica y aerotermia'],
    };
    patchConfig({ properties: [...config.properties, newUnit] });
  };

  const updateUnit = (unitId: string, patch: Partial<ShowcasePropertyUnit>) => {
    patchConfig({
      properties: config.properties.map((u) => (u.id === unitId ? { ...u, ...patch } : u)),
    });
  };

  const removeUnit = (unitId: string) => {
    patchConfig({
      properties: config.properties.filter((u) => u.id !== unitId),
    });
  };

  const updateHotspot = (
    fpId: string,
    hsId: string,
    patch: Partial<ShowcaseFloorPlanHotspot>
  ) => {
    patchConfig({
      floorPlans: config.floorPlans.map((fp) =>
        fp.id === fpId
          ? {
              ...fp,
              hotspots: fp.hotspots.map((h) => (h.id === hsId ? { ...h, ...patch } : h)),
            }
          : fp
      ),
    });
  };

  const addHotspot = (fpId: string) => {
    patchConfig({
      floorPlans: config.floorPlans.map((fp) =>
        fp.id === fpId
          ? {
              ...fp,
              hotspots: [
                ...fp.hotspots,
                {
                  id: `hs-${Date.now()}`,
                  label: `Estancia ${fp.hotspots.length + 1}`,
                  areaM2: '20 m²',
                  xPercent: 50,
                  yPercent: 50,
                  description: 'Espacio arquitectónico con iluminación natural.',
                },
              ],
            }
          : fp
      ),
    });
  };

  const removeHotspot = (fpId: string, hsId: string) => {
    patchConfig({
      floorPlans: config.floorPlans.map((fp) =>
        fp.id === fpId
          ? { ...fp, hotspots: fp.hotspots.filter((h) => h.id !== hsId) }
          : fp
      ),
    });
  };

  const previewFrameWidth =
    previewDevice === 'mobile'
      ? 'max-w-[400px]'
      : previewDevice === 'tablet'
        ? 'max-w-[820px]'
        : 'max-w-none';

  return (
    <div className="flex-1 flex flex-col min-w-0 min-h-0 bg-[#F4F5F7] overflow-hidden">
      {/* Hidden File Inputs */}
      <input
        ref={pdfInputRef}
        type="file"
        accept="application/pdf,.pdf"
        onChange={handleSelectPdf}
        className="hidden"
      />
      <input
        ref={floorPlanInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        onChange={handleUploadFloorPlan}
        className="hidden"
      />
      <input
        ref={videoInputRef}
        type="file"
        accept="video/mp4,video/webm"
        onChange={handleUploadVideo}
        className="hidden"
      />

      {/* Top Builder Action Bar */}
      <div className="shrink-0 h-11 px-4 bg-white border-b border-[#E2E6EC] flex items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={() => setSidebarOpen((v) => !v)}
            className="h-7.5 px-2.5 rounded-lg bg-[#F8F9FB] hover:bg-[#F1F3F6] border border-[#E2E6EC] text-[11.5px] font-medium text-[#344054] hover:text-[#111827] flex items-center gap-1.5 transition-colors cursor-pointer shrink-0 whitespace-nowrap"
          >
            {sidebarOpen ? (
              <PanelLeftClose className="w-3.5 h-3.5 text-[#667085]" />
            ) : (
              <PanelLeftOpen className="w-3.5 h-3.5 text-[#667085]" />
            )}
            <span className="hidden sm:inline">{sidebarOpen ? 'Ocultar Editor' : 'Personalizar'}</span>
          </button>

          <span className="text-[11px] font-mono text-[#667085] truncate">
            {config.sourcePdfName
              ? `PDF: ${config.sourcePdfName}`
              : 'Web Interactiva sincronizada con el proyecto'}
          </span>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {/* Responsive Preview Switcher */}
          <div className="hidden lg:flex items-center bg-[#F1F3F6] border border-[#E2E6EC] rounded-lg p-0.5">
            {(
              [
                { id: 'desktop', icon: Monitor, title: 'Escritorio' },
                { id: 'tablet', icon: Tablet, title: 'Tablet' },
                { id: 'mobile', icon: Smartphone, title: 'Móvil' },
              ] as Array<{ id: PreviewDevice; icon: React.ElementType; title: string }>
            ).map(({ id, icon: Icon, title }) => (
              <button
                key={id}
                type="button"
                title={title}
                onClick={() => setPreviewDevice(id)}
                className={`p-1.5 rounded-md transition-colors cursor-pointer ${
                  previewDevice === id
                    ? 'bg-white text-[#111827] shadow-[0_1px_2px_rgba(15,23,42,0.08)]'
                    : 'text-[#667085] hover:text-[#111827]'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
              </button>
            ))}
          </div>

          {/* Primary Client Deliverables: Dossier PDF A4 + Offline Standalone HTML */}
          <div className="flex items-center bg-[#F8F9FB] border border-[#E2E6EC] rounded-lg p-0.5 gap-0.5">
            <button
              type="button"
              data-testid="showcase-print-dossier-btn"
              onClick={handlePrintCommercialDossier}
              disabled={exportingDossier}
              title="Generar Dossier Comercial A4 horizontal imprimible / guardar como PDF"
              className="h-7 px-2.5 rounded-md hover:bg-white text-[11.5px] font-medium text-[#344054] hover:text-[#111827] flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
            >
              <Printer className="w-3.5 h-3.5 text-[#1D4ED8]" />
              <span>{exportingDossier ? 'PDF...' : 'Dossier PDF A4'}</span>
            </button>

            <button
              type="button"
              data-testid="showcase-download-html-btn"
              onClick={handleDownloadStandaloneHtml}
              disabled={exportingHtml}
              title="Descargar presentación interactiva en un único archivo .HTML autónomo offline"
              className="h-7 px-2.5 rounded-md hover:bg-white text-[11.5px] font-medium text-[#344054] hover:text-[#111827] flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5 text-[#047857]" />
              <span>{exportingHtml ? 'HTML...' : 'Web .HTML Offline'}</span>
            </button>
          </div>

          <button
            type="button"
            data-testid="showcase-present-btn"
            onClick={() => setPresentationMode(true)}
            className="h-8 px-3.5 rounded-lg bg-[#111827] hover:bg-[#1F2937] text-white text-[11.5px] font-semibold flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shadow-[0_1px_2px_rgba(15,23,42,0.14)]"
          >
            <Presentation className="w-3.5 h-3.5" />
            <span>Presentar</span>
          </button>
        </div>
      </div>

      {/* Main Split: Left Customizer Panel + Right Live Interactive Website */}
      <div className="flex-1 flex min-h-0 overflow-hidden">
        {/* LEFT CUSTOMIZER SIDEBAR */}
        {sidebarOpen && (
          <aside className="w-[344px] shrink-0 bg-white border-r border-[#E2E6EC] flex flex-col min-h-0">
            {/* PDF Commercial Dossier Ingestion Card */}
            <div className="p-3.5 border-b border-[#E2E6EC] bg-[#F8F9FB] space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-[11.5px] font-semibold text-[#111827] truncate">
                  <FileText className="w-3.5 h-3.5 text-[#1D4ED8] shrink-0" />
                  <span className="truncate">Dossier PDF Compraventa</span>
                </div>
                <span
                  data-testid="showcase-pdf-cache-badge"
                  className="text-[10px] font-mono text-[#047857] tabular-nums flex items-center gap-1 whitespace-nowrap shrink-0"
                  title="Caché SHA-256 activa: re-analizar un PDF ya procesado consume 0 tokens"
                >
                  <Zap className="w-3 h-3 shrink-0" aria-hidden="true" />
                  Caché · ~${pdfPreFlight.totalCostUsd.toFixed(3)}
                </span>
              </div>

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  data-testid="showcase-upload-pdf-btn"
                  onClick={() => pdfInputRef.current?.click()}
                  className="flex-1 h-8.5 px-2.5 rounded-lg bg-white hover:bg-[#EFF6FF] border border-dashed border-[#CBD2DC] hover:border-[#93C5FD] text-[11px] font-medium text-[#344054] flex items-center justify-center gap-1.5 truncate cursor-pointer transition-colors"
                >
                  <Upload className="w-3.5 h-3.5 text-[#1D4ED8] shrink-0" />
                  <span className="truncate">
                    {selectedPdfFile
                      ? `${selectedPdfFile.name} (${formatBytes(selectedPdfFile.size)})`
                      : 'Subir PDF con precios, calidades y unidades'}
                  </span>
                </button>
              </div>

              {selectedPdfFile && (
                <div className="space-y-2">
                  <input
                    type="text"
                    value={pdfInstructions}
                    onChange={(e) => setPdfInstructions(e.target.value)}
                    placeholder="Enfoque opcional (ej. cliente inversor, destacar pagos...)"
                    className="w-full h-8 px-2.5 rounded-lg bg-white border border-[#D0D5DD] focus:border-[#1D4ED8] text-[11px] text-[#111827] placeholder:text-[#98A2B3] outline-none"
                  />
                  <div className="flex items-center justify-between gap-2 text-[10px] font-mono text-[#667085] tabular-nums">
                    <span>
                      ~{pdfPreFlight.inputTokens} tok in · ~{pdfPreFlight.estimatedOutputTokens} out
                    </span>
                    <span className="text-[#111827] font-medium">
                      ${pdfPreFlight.totalCostUsd.toFixed(4)} / €{pdfPreFlight.totalCostEur.toFixed(4)}
                    </span>
                  </div>
                  <button
                    type="button"
                    data-testid="showcase-parse-pdf-btn"
                    onClick={handleParsePdfWithAI}
                    disabled={parsingPdf}
                    className="w-full h-8 rounded-lg bg-[#111827] hover:bg-[#1F2937] text-white text-[11px] font-semibold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 transition-colors"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>
                      {parsingPdf ? 'Analizando PDF y generando web...' : 'Extraer PDF y Actualizar Web'}
                    </span>
                  </button>
                </div>
              )}

              {pdfError && (
                <div className="text-[11px] text-[#B91C1C] bg-[#FEF2F2] border border-[#FECACA] rounded-lg px-2.5 py-1.5">
                  {pdfError}
                </div>
              )}
              {pdfSuccessMsg && (
                <div className="text-[11px] text-[#047857] bg-[#ECFDF5] border border-[#A7F3D0] rounded-lg px-2.5 py-1.5 flex items-center gap-1.5">
                  <Check className="w-3.5 h-3.5 shrink-0" />
                  <span>{pdfSuccessMsg}</span>
                </div>
              )}
            </div>

            {/* Streamlined 3-Tab Configurator */}
            <div className="grid grid-cols-3 border-b border-[#E2E6EC] bg-white shrink-0">
              {(
                [
                  { id: 'design', label: 'Diseño y Textos', icon: Palette },
                  { id: 'properties', label: 'Unidades y Planos', icon: Home },
                  { id: 'delivery', label: 'Entrega', icon: Download },
                ] as Array<{ id: BuilderTab; label: string; icon: React.ElementType }>
              ).map(({ id, label, icon: Icon }) => (
                <button
                  key={id}
                  type="button"
                  data-testid={`showcase-tab-${id}`}
                  onClick={() => setActiveTab(id)}
                  className={`relative h-11 px-1 text-[10.5px] font-medium flex flex-col items-center justify-center gap-0.5 border-b-2 transition-colors cursor-pointer ${
                    activeTab === id
                      ? 'border-[#1D4ED8] text-[#1D4ED8] bg-[#EFF6FF]/45'
                      : 'border-transparent text-[#667085] hover:text-[#111827] hover:bg-[#F8F9FB]'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  <span className="truncate">{label}</span>
                </button>
              ))}
            </div>

            {/* Scrollable Tab Controls */}
            <div className="flex-1 overflow-y-auto p-3.5 space-y-4">
              {/* TAB: DESIGN */}
              {activeTab === 'design' && (
                <>
                  <div className="space-y-2">
                    <div className="text-[10.5px] font-mono uppercase tracking-wider text-[#667085]">
                      Estilo Arquitectónico
                    </div>
                    <div className="space-y-1.5">
                      {(Object.keys(SHOWCASE_THEME_PRESETS) as ShowcaseThemeId[]).map((tid) => {
                        const preset = SHOWCASE_THEME_PRESETS[tid];
                        const active = config.theme === tid;
                        return (
                          <button
                            key={tid}
                            type="button"
                            data-testid={`showcase-theme-${tid}`}
                            onClick={() =>
                              patchConfig({
                                theme: tid,
                                accentColor: preset.defaultAccent,
                              })
                            }
                            className={`w-full p-2.5 rounded-lg border text-left transition-colors cursor-pointer ${
                              active
                                ? 'bg-[#EFF6FF] border-[#93C5FD]'
                                : 'bg-[#F8F9FB] border-[#E2E6EC] hover:border-[#CBD2DC] hover:bg-white'
                            }`}
                          >
                            <div className="flex items-center justify-between">
                              <span
                                className={`text-[12px] font-semibold ${
                                  active ? 'text-[#1D4ED8]' : 'text-[#111827]'
                                }`}
                              >
                                {preset.name}
                              </span>
                              <div className="flex items-center gap-1">
                                <span
                                  style={{ backgroundColor: preset.bg }}
                                  className="w-3.5 h-3.5 rounded-sm border border-[#CBD2DC]"
                                />
                                <span
                                  style={{ backgroundColor: preset.defaultAccent }}
                                  className="w-3.5 h-3.5 rounded-sm border border-[#CBD2DC]"
                                />
                              </div>
                            </div>
                            <div className="text-[10.5px] text-[#667085] mt-0.5">
                              {preset.description}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Typography & Accent Color */}
                  <div className="grid grid-cols-2 gap-3">
                    <div className="space-y-1.5">
                      <div className="text-[10.5px] font-mono uppercase tracking-wider text-[#667085]">
                        Tipografía
                      </div>
                      <div className="flex flex-col gap-1">
                        {[
                          { id: 'editorial', label: 'Editorial Serif' },
                          { id: 'architectural', label: 'Geométrica Sans' },
                        ].map((t) => (
                          <button
                            key={t.id}
                            type="button"
                            onClick={() =>
                              patchConfig({
                                typography: t.id as ProjectShowcaseConfig['typography'],
                              })
                            }
                            className={`h-7.5 px-2.5 rounded-lg border text-[11px] font-medium text-left cursor-pointer transition-colors ${
                              config.typography === t.id
                                ? 'bg-[#EFF6FF] border-[#93C5FD] text-[#1D4ED8]'
                                : 'bg-[#F8F9FB] border-[#E2E6EC] text-[#475467] hover:bg-white'
                            }`}
                          >
                            {t.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="space-y-1.5">
                      <div className="text-[10.5px] font-mono uppercase tracking-wider text-[#667085]">
                        Color Acento
                      </div>
                      <div className="flex items-center gap-1.5 flex-wrap">
                        {['#C89B54', '#8F6230', '#1D4E89', '#0F766E', '#B45309'].map((hex) => (
                          <button
                            key={hex}
                            type="button"
                            onClick={() => patchConfig({ accentColor: hex })}
                            style={{ backgroundColor: hex }}
                            className={`w-6 h-6 rounded-md border cursor-pointer transition-transform ${
                              config.accentColor.toLowerCase() === hex.toLowerCase()
                                ? 'border-[#111827] ring-2 ring-[#1D4ED8]/30 scale-105'
                                : 'border-[#CBD2DC]'
                            }`}
                          />
                        ))}
                        <input
                          type="color"
                          value={config.accentColor}
                          onChange={(e) => patchConfig({ accentColor: e.target.value })}
                          className="w-6 h-6 rounded-md bg-white border border-[#D0D5DD] cursor-pointer"
                          title="Color personalizado"
                        />
                      </div>
                    </div>
                  </div>

                  {/* Sections Visibility Toggles */}
                  <div className="space-y-1.5">
                    <div className="text-[10.5px] font-mono uppercase tracking-wider text-[#667085]">
                      Secciones Interactivas Activas
                    </div>
                    <div className="divide-y divide-[#EEF0F4] border border-[#E2E6EC] rounded-lg overflow-hidden bg-white">
                      {(
                        [
                          { key: 'beforeAfter', label: 'Comparador Antes (3D) / Después' },
                          { key: 'variantCompare', label: 'Comparador Acabados / Iluminación' },
                          { key: 'properties', label: 'Dossier y Selector de Propiedades' },
                          { key: 'floorPlans', label: 'Planimetría Interactiva con Hotspots' },
                          { key: 'gallery', label: 'Galería Editorial Bento + Lightbox' },
                          { key: 'videos', label: 'Reproductor de Vídeos / Animaciones' },
                          { key: 'materialsAndLocation', label: 'Materialidad PBR & Emplazamiento' },
                          { key: 'financing', label: 'Simulador Hipotecario & Plan de Pagos' },
                          { key: 'contactForm', label: 'Formulario de Visita Privada' },
                        ] as Array<{ key: keyof ProjectShowcaseConfig['sections']; label: string }>
                      ).map(({ key, label }) => (
                        <label
                          key={key}
                          className="flex items-center justify-between px-2.5 py-2 hover:bg-[#F8F9FB] text-[11px] text-[#344054] cursor-pointer transition-colors"
                        >
                          <span>{label}</span>
                          <input
                            type="checkbox"
                            checked={config.sections[key] !== false}
                            onChange={(e) =>
                              patchConfig({
                                sections: { ...config.sections, [key]: e.target.checked },
                              })
                            }
                            className="accent-[#1D4ED8] w-3.5 h-3.5 cursor-pointer"
                          />
                        </label>
                      ))}
                    </div>
                  </div>

                  {/* Textos y Contacto */}
                  <div className="pt-3.5 border-t border-[#EEF0F4] space-y-2.5">
                    <div className="text-[10.5px] font-mono uppercase tracking-wider text-[#667085]">
                      Textos Comerciales y Contacto
                    </div>
                    {[
                      { key: 'brandName', label: 'Marca / Promoción' },
                      { key: 'locationDisplay', label: 'Ubicación comercial' },
                      { key: 'headline', label: 'Titular principal (Hero)' },
                      { key: 'deliveryEstimate', label: 'Entrega estimada' },
                      { key: 'energyRating', label: 'Certificación energética' },
                      { key: 'agencyName', label: 'Promotora / Estudio' },
                      { key: 'contactEmail', label: 'Email comercial' },
                      { key: 'contactPhone', label: 'Teléfono comercial' },
                      { key: 'ctaLabel', label: 'Botón principal (CTA)' },
                    ].map(({ key, label }) => (
                      <label key={key} className="block space-y-1">
                        <span className="text-[10.5px] font-medium text-[#475467]">{label}</span>
                        <input
                          type="text"
                          value={String(config[key as keyof ProjectShowcaseConfig] ?? '')}
                          onChange={(e) => patchConfig({ [key]: e.target.value })}
                          className="w-full h-8 px-2.5 rounded-lg bg-white border border-[#D0D5DD] focus:border-[#1D4ED8] text-[11.5px] text-[#111827] outline-none"
                        />
                      </label>
                    ))}

                    <label className="block space-y-1">
                      <span className="text-[10.5px] font-medium text-[#475467]">Subtítulo Hero</span>
                      <textarea
                        rows={2}
                        value={config.subheadline}
                        onChange={(e) => patchConfig({ subheadline: e.target.value })}
                        className="w-full p-2 rounded-lg bg-white border border-[#D0D5DD] focus:border-[#1D4ED8] text-[11.5px] text-[#111827] outline-none"
                      />
                    </label>

                    <label className="block space-y-1">
                      <span className="text-[10.5px] font-medium text-[#475467]">
                        Memoria Arquitectónica
                      </span>
                      <textarea
                        rows={3}
                        value={config.architecturalNarrative}
                        onChange={(e) => patchConfig({ architecturalNarrative: e.target.value })}
                        className="w-full p-2 rounded-lg bg-white border border-[#D0D5DD] focus:border-[#1D4ED8] text-[11.5px] text-[#111827] outline-none"
                      />
                    </label>

                    <div className="text-[11px] text-[#475467] bg-[#F8F9FB] border border-[#E2E6EC] rounded-lg px-3 py-2 flex items-center justify-between">
                      <span className="flex items-center gap-1.5">
                        <MapPin className="w-3.5 h-3.5 text-[#1D4ED8]" />
                        <span>Desde</span>
                      </span>
                      <span className="font-mono text-[#111827] font-semibold tabular-nums">
                        {config.properties[0]
                          ? formatEurCurrency(config.properties[0].priceEur)
                          : '—'}
                      </span>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-2 pt-3 border-t border-[#EEF0F4]">
                    <button
                      type="button"
                      data-testid="showcase-start-blank-btn"
                      onClick={() => {
                        onUpdateShowcaseConfig(createBlankShowcaseConfig(project, iterations));
                      }}
                      title="Vacía textos, unidades y planos demo para empezar con tu proyecto real desde cero"
                      className="h-8 px-2.5 rounded-lg bg-[#FEF2F2] hover:bg-[#FEE2E2] border border-[#FECACA] text-[11px] font-medium text-[#B91C1C] flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                    >
                      <Eraser className="w-3.5 h-3.5" />
                      <span>Empezar limpio</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const demoFp = createBuiltInDemoFloorPlanDataUrl().dataUrl;
                        onUpdateShowcaseConfig(createDefaultShowcaseConfig(project, iterations, demoFp));
                      }}
                      className="h-8 px-2.5 rounded-lg bg-[#F8F9FB] hover:bg-[#F1F3F6] border border-[#E2E6EC] text-[11px] font-medium text-[#475467] hover:text-[#111827] flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>Cargar Demo</span>
                    </button>
                  </div>
                </>
              )}

              {/* TAB: PROPERTIES / UNITS */}
              {activeTab === 'properties' && (
                <div className="space-y-3.5">
                  <div className="flex items-center justify-between">
                    <span className="text-[10.5px] font-mono uppercase tracking-wider text-[#667085]">
                      Propiedades ({config.properties.length})
                    </span>
                    <button
                      type="button"
                      data-testid="showcase-add-unit-btn"
                      onClick={addPropertyUnit}
                      className="h-7 px-2.5 rounded-lg bg-[#EFF6FF] hover:bg-[#DBEAFE] border border-[#BFDBFE] text-[#1D4ED8] text-[10.5px] font-semibold flex items-center gap-1 cursor-pointer transition-colors"
                    >
                      <Plus className="w-3 h-3" />
                      <span>Añadir Propiedad</span>
                    </button>
                  </div>

                  {config.properties.map((unit) => (
                    <div
                      key={unit.id}
                      className="p-3 rounded-lg bg-[#F8F9FB] border border-[#E2E6EC] space-y-2.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <input
                          type="text"
                          value={unit.name}
                          onChange={(e) => updateUnit(unit.id, { name: e.target.value })}
                          className="flex-1 bg-transparent text-[12px] font-semibold text-[#111827] outline-none border-b border-transparent focus:border-[#1D4ED8]"
                        />
                        <button
                          type="button"
                          onClick={() => removeUnit(unit.id)}
                          disabled={config.properties.length <= 1}
                          className="text-[#98A2B3] hover:text-[#B91C1C] disabled:opacity-30 cursor-pointer transition-colors"
                          title="Eliminar propiedad"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>

                      <div className="grid grid-cols-2 gap-1.5">
                        <input
                          type="text"
                          value={unit.typology}
                          onChange={(e) => updateUnit(unit.id, { typology: e.target.value })}
                          placeholder="Tipología"
                          className="h-7.5 px-2 rounded-md bg-white border border-[#D0D5DD] text-[11px] text-[#111827] outline-none focus:border-[#1D4ED8]"
                        />
                        <select
                          value={unit.status}
                          onChange={(e) =>
                            updateUnit(unit.id, { status: e.target.value as PropertyUnitStatus })
                          }
                          className="studio-select h-7.5 px-2 rounded-md bg-white border border-[#D0D5DD] text-[11px] text-[#111827] outline-none focus:border-[#1D4ED8]"
                        >
                          <option value="Disponible">Disponible</option>
                          <option value="Reservada">Reservada</option>
                          <option value="Vendida">Vendida</option>
                        </select>
                      </div>

                      <div className="grid grid-cols-3 gap-1.5 text-[10px]">
                        <label className="space-y-0.5">
                          <span className="text-[#667085]">Precio (€)</span>
                          <input
                            type="number"
                            value={unit.priceEur}
                            onChange={(e) =>
                              updateUnit(unit.id, { priceEur: Number(e.target.value) || 0 })
                            }
                            className="w-full h-7.5 px-2 rounded-md bg-white border border-[#D0D5DD] text-[11px] font-mono font-semibold text-[#1D4ED8] tabular-nums outline-none focus:border-[#1D4ED8]"
                          />
                        </label>
                        <label className="space-y-0.5">
                          <span className="text-[#667085]">Const. m²</span>
                          <input
                            type="number"
                            value={unit.builtAreaM2}
                            onChange={(e) =>
                              updateUnit(unit.id, { builtAreaM2: Number(e.target.value) || 0 })
                            }
                            className="w-full h-7.5 px-2 rounded-md bg-white border border-[#D0D5DD] text-[11px] font-mono text-[#111827] tabular-nums outline-none focus:border-[#1D4ED8]"
                          />
                        </label>
                        <label className="space-y-0.5">
                          <span className="text-[#667085]">Parcela m²</span>
                          <input
                            type="number"
                            value={unit.plotOrTerraceM2}
                            onChange={(e) =>
                              updateUnit(unit.id, { plotOrTerraceM2: Number(e.target.value) || 0 })
                            }
                            className="w-full h-7.5 px-2 rounded-md bg-white border border-[#D0D5DD] text-[11px] font-mono text-[#111827] tabular-nums outline-none focus:border-[#1D4ED8]"
                          />
                        </label>
                      </div>

                      <div className="grid grid-cols-3 gap-1.5 text-[10px]">
                        <label className="space-y-0.5">
                          <span className="text-[#667085]">Dorm.</span>
                          <input
                            type="number"
                            value={unit.bedrooms}
                            onChange={(e) =>
                              updateUnit(unit.id, { bedrooms: Number(e.target.value) || 0 })
                            }
                            className="w-full h-7.5 px-2 rounded-md bg-white border border-[#D0D5DD] text-[11px] font-mono text-[#111827] outline-none focus:border-[#1D4ED8]"
                          />
                        </label>
                        <label className="space-y-0.5">
                          <span className="text-[#667085]">Baños</span>
                          <input
                            type="number"
                            value={unit.bathrooms}
                            onChange={(e) =>
                              updateUnit(unit.id, { bathrooms: Number(e.target.value) || 0 })
                            }
                            className="w-full h-7.5 px-2 rounded-md bg-white border border-[#D0D5DD] text-[11px] font-mono text-[#111827] outline-none focus:border-[#1D4ED8]"
                          />
                        </label>
                        <label className="space-y-0.5">
                          <span className="text-[#667085]">Orientación</span>
                          <input
                            type="text"
                            value={unit.orientation}
                            onChange={(e) => updateUnit(unit.id, { orientation: e.target.value })}
                            className="w-full h-7.5 px-2 rounded-md bg-white border border-[#D0D5DD] text-[11px] text-[#111827] outline-none focus:border-[#1D4ED8]"
                          />
                        </label>
                      </div>

                      <textarea
                        rows={2}
                        value={unit.summary}
                        onChange={(e) => updateUnit(unit.id, { summary: e.target.value })}
                        placeholder="Descripción comercial de la unidad..."
                        className="w-full p-2 rounded-md bg-white border border-[#D0D5DD] text-[11px] text-[#344054] outline-none focus:border-[#1D4ED8]"
                      />
                    </div>
                  ))}

                  {/* Floor Plans, Gallery Renders & Videos */}
                  <div className="pt-3.5 border-t border-[#EEF0F4] space-y-4">
                    {/* Hero & Gallery Renders */}
                    <div className="space-y-2">
                      <div className="text-[10.5px] font-mono uppercase tracking-wider text-[#667085]">
                        Renders en Galería ({iterations.length} disponibles)
                      </div>
                      {iterations.length === 0 ? (
                        <div className="text-[11px] text-[#667085] p-3 rounded-lg bg-[#F8F9FB] border border-dashed border-[#D0D5DD]">
                          Genera renders en el Comparador A/B para verlos automáticamente aquí.
                        </div>
                      ) : (
                        <div className="grid grid-cols-2 gap-2">
                          {iterations.map((it) => {
                            const isSelected =
                              config.selectedIterationIds.length === 0 ||
                              config.selectedIterationIds.includes(it.id);
                            const isHero = config.heroIterationId === it.id;
                            return (
                              <div
                                key={it.id}
                                className={`rounded-lg border overflow-hidden bg-white ${
                                  isHero ? 'border-[#1D4ED8] ring-1 ring-[#1D4ED8]/20' : 'border-[#E2E6EC]'
                                }`}
                              >
                                <img
                                  src={urlsMap[it.outputAssetId]}
                                  alt={`Render v${it.versionNumber}`}
                                  className="w-full h-16 object-cover"
                                />
                                <div className="p-1.5 flex items-center justify-between gap-1 text-[10px]">
                                  <button
                                    type="button"
                                    onClick={() => patchConfig({ heroIterationId: it.id })}
                                    className={`px-1.5 py-0.5 rounded cursor-pointer font-medium transition-colors ${
                                      isHero
                                        ? 'bg-[#111827] text-white'
                                        : 'bg-[#F1F3F6] text-[#475467] hover:text-[#111827]'
                                    }`}
                                  >
                                    {isHero ? 'Portada' : 'Usar Hero'}
                                  </button>
                                  <input
                                    type="checkbox"
                                    checked={isSelected}
                                    title="Incluir en galería"
                                    onChange={(e) => {
                                      const base =
                                        config.selectedIterationIds.length > 0
                                          ? config.selectedIterationIds
                                          : iterations.map((x) => x.id);
                                      const next = e.target.checked
                                        ? Array.from(new Set([...base, it.id]))
                                        : base.filter((id) => id !== it.id);
                                      patchConfig({ selectedIterationIds: next });
                                    }}
                                    className="accent-[#1D4ED8] cursor-pointer"
                                  />
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>

                    {/* Client Finish / Lighting Variant Comparator Setup */}
                    {iterations.length >= 2 && (
                      <div className="p-3 rounded-lg bg-[#F8F9FB] border border-[#E2E6EC] space-y-2">
                        <div className="text-[10.5px] font-mono uppercase tracking-wider text-[#1D4ED8] font-medium">
                          Comparador de Acabados / Iluminación
                        </div>
                        <div className="grid grid-cols-2 gap-2">
                          <label className="space-y-1">
                            <span className="text-[10px] text-[#667085]">Propuesta A (Izq.)</span>
                            <select
                              value={config.variantCompareLeftId ?? iterations[0]?.id ?? ''}
                              onChange={(e) => patchConfig({ variantCompareLeftId: e.target.value })}
                              className="studio-select w-full h-7 px-1.5 rounded-md bg-white border border-[#D0D5DD] text-[10.5px] text-[#111827]"
                            >
                              {iterations.map((it) => (
                                <option key={it.id} value={it.id}>
                                  v{it.versionNumber} · {it.paramsSnapshot.lightingScenario}
                                </option>
                              ))}
                            </select>
                            <input
                              type="text"
                              value={config.variantCompareLeftLabel ?? 'Propuesta A'}
                              onChange={(e) => patchConfig({ variantCompareLeftLabel: e.target.value })}
                              placeholder="Etiqueta A"
                              className="w-full h-7 px-1.5 rounded-md bg-white border border-[#D0D5DD] text-[10.5px] text-[#344054]"
                            />
                          </label>
                          <label className="space-y-1">
                            <span className="text-[10px] text-[#667085]">Propuesta B (Der.)</span>
                            <select
                              value={config.variantCompareRightId ?? iterations[1]?.id ?? ''}
                              onChange={(e) => patchConfig({ variantCompareRightId: e.target.value })}
                              className="studio-select w-full h-7 px-1.5 rounded-md bg-white border border-[#D0D5DD] text-[10.5px] text-[#111827]"
                            >
                              {iterations.map((it) => (
                                <option key={it.id} value={it.id}>
                                  v{it.versionNumber} · {it.paramsSnapshot.lightingScenario}
                                </option>
                              ))}
                            </select>
                            <input
                              type="text"
                              value={config.variantCompareRightLabel ?? 'Propuesta B'}
                              onChange={(e) => patchConfig({ variantCompareRightLabel: e.target.value })}
                              placeholder="Etiqueta B"
                              className="w-full h-7 px-1.5 rounded-md bg-white border border-[#D0D5DD] text-[10.5px] text-[#344054]"
                            />
                          </label>
                        </div>
                      </div>
                    )}

                    {/* Interactive Floor Plans & Clickable/Draggable Hotspots */}
                    <div className="space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="text-[10.5px] font-mono uppercase tracking-wider text-[#667085]">
                          Planos Interactivos ({config.floorPlans.length})
                        </span>
                        <button
                          type="button"
                          onClick={() => floorPlanInputRef.current?.click()}
                          className="h-7 px-2.5 rounded-lg bg-[#EFF6FF] hover:bg-[#DBEAFE] border border-[#BFDBFE] text-[#1D4ED8] text-[10.5px] font-semibold flex items-center gap-1 cursor-pointer transition-colors"
                        >
                          <Upload className="w-3 h-3" />
                          <span>Subir Plano</span>
                        </button>
                      </div>

                      {config.floorPlans.map((fp) => {
                        const activeHsId =
                          selectedHotspotByPlan[fp.id] &&
                          fp.hotspots.some((h) => h.id === selectedHotspotByPlan[fp.id])
                            ? selectedHotspotByPlan[fp.id]
                            : fp.hotspots[0]?.id ?? null;

                        return (
                          <div
                            key={fp.id}
                            className="p-3 rounded-lg bg-[#F8F9FB] border border-[#E2E6EC] space-y-2"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <input
                                type="text"
                                value={fp.title}
                                onChange={(e) =>
                                  patchConfig({
                                    floorPlans: config.floorPlans.map((x) =>
                                      x.id === fp.id ? { ...x, title: e.target.value } : x
                                    ),
                                  })
                                }
                                className="flex-1 bg-transparent text-[11.5px] font-semibold text-[#111827] outline-none"
                              />
                              <button
                                type="button"
                                onClick={() => addHotspot(fp.id)}
                                className="text-[10.5px] font-medium text-[#1D4ED8] hover:underline cursor-pointer shrink-0"
                              >
                                + Punto
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  patchConfig({
                                    floorPlans: config.floorPlans.filter((x) => x.id !== fp.id),
                                  })
                                }
                                title="Eliminar plano"
                                className="text-[#98A2B3] hover:text-[#B91C1C] cursor-pointer shrink-0"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>

                            {/* Associate Floor Plan to Specific Property Unit */}
                            <label className="flex items-center justify-between gap-2 text-[10.5px] text-[#475467]">
                              <span>Propiedad asociada</span>
                              <select
                                data-testid={`floorplan-unit-select-${fp.id}`}
                                value={fp.propertyUnitId ?? 'all'}
                                onChange={(e) =>
                                  patchConfig({
                                    floorPlans: config.floorPlans.map((x) =>
                                      x.id === fp.id
                                        ? { ...x, propertyUnitId: e.target.value }
                                        : x
                                    ),
                                  })
                                }
                                className="studio-select h-7 px-2 rounded-md bg-white border border-[#D0D5DD] text-[10.5px] text-[#111827] max-w-[165px]"
                              >
                                <option value="all">Todas las propiedades</option>
                                {config.properties.map((u) => (
                                  <option key={u.id} value={u.id}>
                                    {u.name}
                                  </option>
                                ))}
                              </select>
                            </label>

                            {/* Interactive Click / Drag Mini-Canvas for Hotspot Positioning */}
                            {fp.imageUrl && (
                              <div className="space-y-1">
                                <div
                                  data-testid={`floorplan-mini-canvas-${fp.id}`}
                                  onPointerDown={(e) => {
                                    if (!activeHsId) return;
                                    draggingPlanRef.current = { fpId: fp.id, hsId: activeHsId };
                                    e.currentTarget.setPointerCapture(e.pointerId);
                                    updateHotspotFromPointer(e, fp.id, activeHsId);
                                  }}
                                  onPointerMove={(e) => {
                                    if (
                                      draggingPlanRef.current &&
                                      draggingPlanRef.current.fpId === fp.id
                                    ) {
                                      updateHotspotFromPointer(
                                        e,
                                        fp.id,
                                        draggingPlanRef.current.hsId
                                      );
                                    }
                                  }}
                                  onPointerUp={() => {
                                    draggingPlanRef.current = null;
                                  }}
                                  className="relative w-full h-36 rounded-lg overflow-hidden border border-[#D0D5DD] bg-[#FAF9F6] cursor-crosshair select-none touch-none"
                                >
                                  <img
                                    src={fp.imageUrl}
                                    alt={fp.title}
                                    draggable={false}
                                    className="w-full h-full object-contain pointer-events-none"
                                  />
                                  {fp.hotspots.map((hs, idx) => {
                                    const isSel = hs.id === activeHsId;
                                    return (
                                      <button
                                        key={hs.id}
                                        type="button"
                                        onPointerDown={(e) => {
                                          e.stopPropagation();
                                          setSelectedHotspotByPlan((prev) => ({
                                            ...prev,
                                            [fp.id]: hs.id,
                                          }));
                                          draggingPlanRef.current = { fpId: fp.id, hsId: hs.id };
                                        }}
                                        style={{
                                          left: `${hs.xPercent}%`,
                                          top: `${hs.yPercent}%`,
                                        }}
                                        className={`absolute -translate-x-1/2 -translate-y-1/2 w-5 h-5 rounded-full border text-[9px] font-mono font-bold flex items-center justify-center cursor-grab active:cursor-grabbing ${
                                          isSel
                                            ? 'bg-[#1D4ED8] text-white border-white ring-2 ring-[#1D4ED8]/40 z-10'
                                            : 'bg-[#111827] text-white border-white'
                                        }`}
                                        title={`${hs.label} (${hs.xPercent}%, ${hs.yPercent}%)`}
                                      >
                                        {idx + 1}
                                      </button>
                                    );
                                  })}
                                </div>
                                <div className="text-[10px] font-mono text-[#667085]">
                                  Haz clic o arrastra sobre el plano para mover el punto activo
                                </div>
                              </div>
                            )}

                            <div className="space-y-1.5">
                              {fp.hotspots.map((hs, idx) => {
                                const isSel = hs.id === activeHsId;
                                return (
                                  <div
                                    key={hs.id}
                                    onClick={() =>
                                      setSelectedHotspotByPlan((prev) => ({
                                        ...prev,
                                        [fp.id]: hs.id,
                                      }))
                                    }
                                    className={`p-2 rounded-md border space-y-1 cursor-pointer transition-colors ${
                                      isSel
                                        ? 'bg-[#EFF6FF] border-[#93C5FD]'
                                        : 'bg-white border-[#E2E6EC] hover:border-[#CBD2DC]'
                                    }`}
                                  >
                                    <div className="flex items-center gap-1.5">
                                      <span className="text-[10px] font-mono font-semibold text-[#1D4ED8]">
                                        0{idx + 1}
                                      </span>
                                      <input
                                        type="text"
                                        value={hs.label}
                                        onChange={(e) =>
                                          updateHotspot(fp.id, hs.id, { label: e.target.value })
                                        }
                                        className="flex-1 bg-transparent text-[11px] font-medium text-[#111827] outline-none"
                                      />
                                      <input
                                        type="text"
                                        value={hs.areaM2}
                                        onChange={(e) =>
                                          updateHotspot(fp.id, hs.id, { areaM2: e.target.value })
                                        }
                                        className="w-14 bg-[#F8F9FB] border border-[#E2E6EC] px-1.5 py-0.5 rounded text-[10px] font-mono text-[#344054]"
                                      />
                                      <button
                                        type="button"
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          removeHotspot(fp.id, hs.id);
                                        }}
                                        className="text-[#98A2B3] hover:text-[#B91C1C] cursor-pointer"
                                      >
                                        <Trash2 className="w-3 h-3" />
                                      </button>
                                    </div>
                                    <div className="flex items-center justify-between text-[9.5px] font-mono text-[#667085]">
                                      <span>
                                        Posición X:{hs.xPercent}% · Y:{hs.yPercent}%
                                      </span>
                                      {isSel && (
                                        <span className="text-[#1D4ED8] font-medium">Activo en plano</span>
                                      )}
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        );
                      })}
                    </div>

                    {/* Videos / Animations (Persisted in IndexedDB) */}
                    <div className="space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="text-[10.5px] font-mono uppercase tracking-wider text-[#667085]">
                          Vídeos & Animaciones ({projectVideos.length})
                        </span>
                        <button
                          type="button"
                          onClick={() => videoInputRef.current?.click()}
                          className="h-7 px-2.5 rounded-lg bg-[#F8F9FB] hover:bg-[#F1F3F6] border border-[#E2E6EC] text-[#344054] text-[10.5px] font-medium flex items-center gap-1 cursor-pointer transition-colors"
                        >
                          <Film className="w-3 h-3 text-[#1D4ED8]" />
                          <span>Subir MP4</span>
                        </button>
                      </div>
                      {projectVideos.length === 0 ? (
                        <div className="text-[11px] text-[#667085] p-3 rounded-lg bg-[#F8F9FB] border border-dashed border-[#D0D5DD]">
                          Los vídeos creados en «Vídeo Cinema» o subidos aquí se guardan en local
                          para sobrevivir recargas.
                        </div>
                      ) : (
                        <div className="space-y-1.5">
                          {projectVideos.map((v) => (
                            <div
                              key={v.id}
                              className="px-2.5 py-2 rounded-lg bg-[#F8F9FB] border border-[#E2E6EC] text-[11px] text-[#111827] flex items-center justify-between gap-2"
                            >
                              <span className="truncate font-medium">{v.title}</span>
                              <div className="flex items-center gap-2 shrink-0">
                                <span className="text-[10px] font-mono text-[#1D4ED8]">
                                  {v.durationLabel || 'Vídeo'}
                                </span>
                                {onDeleteVideo && (
                                  <button
                                    type="button"
                                    onClick={() => onDeleteVideo(v.id)}
                                    title="Eliminar vídeo guardado"
                                    className="text-[#98A2B3] hover:text-[#B91C1C] cursor-pointer"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                )}
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              )}

              {/* TAB: ENTREGA (100% LOCAL: DOSSIER PDF A4 & WEB .HTML OFFLINE) */}
              {activeTab === 'delivery' && (
                <div className="space-y-3.5">
                  <div className="p-3.5 rounded-xl bg-[#F8F9FB] border border-[#E2E6EC] space-y-3">
                    <div className="text-[10.5px] font-mono uppercase tracking-wider text-[#1D4ED8] font-semibold">
                      Entrega Directa al Cliente
                    </div>
                    <p className="text-[11.5px] text-[#475467] leading-relaxed">
                      Exporta tu presentación comercial en formato imprimible o como web interactiva
                      autónoma en un único archivo que funciona sin conexión a internet.
                    </p>
                    <div className="grid grid-cols-1 gap-2">
                      <button
                        type="button"
                        data-testid="delivery-print-dossier-btn"
                        onClick={handlePrintCommercialDossier}
                        disabled={exportingDossier}
                        className="w-full h-9.5 px-3 rounded-lg bg-[#111827] hover:bg-[#1F2937] text-white text-[11.5px] font-semibold flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 transition-colors"
                      >
                        <Printer className="w-4 h-4 shrink-0" />
                        <span>
                          {exportingDossier
                            ? 'Preparando PDF...'
                            : 'Exportar Dossier PDF A4'}
                        </span>
                      </button>

                      <button
                        type="button"
                        data-testid="delivery-download-html-btn"
                        onClick={handleDownloadStandaloneHtml}
                        disabled={exportingHtml}
                        className="w-full h-9.5 px-3 rounded-lg bg-[#ECFDF5] hover:bg-[#D1FAE5] border border-[#A7F3D0] text-[#047857] text-[11.5px] font-semibold flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 transition-colors"
                      >
                        <Download className="w-4 h-4 shrink-0" />
                        <span>
                          {exportingHtml
                            ? 'Empaquetando HTML...'
                            : 'Descargar Web .HTML Offline'}
                        </span>
                      </button>
                    </div>
                  </div>

                  {/* Local-Only IndexedDB Persistence Status */}
                  <div
                    data-testid="showcase-local-only-card"
                    className="p-3.5 rounded-xl bg-white border border-[#E2E6EC] space-y-1.5"
                  >
                    <div className="flex items-center gap-1.5 text-[10.5px] font-mono uppercase tracking-wider text-[#047857] font-semibold">
                      <HardDrive className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                      <span>100% Local · IndexedDB</span>
                    </div>
                    <p className="text-[11px] text-[#667085] leading-relaxed">
                      Todos tus proyectos, planos, renders, vídeos y textos comerciales se guardan
                      exclusivamente en el almacenamiento local de tu navegador, sin cuentas ni
                      servidores en la nube.
                    </p>
                  </div>
                </div>
              )}
            </div>
          </aside>
        )}

        {/* RIGHT LIVE INTERACTIVE WEBSITE PREVIEW */}
        <div className="flex-1 min-w-0 min-h-0 overflow-y-auto drafting-canvas p-0 sm:p-4">
          <div
            className={`mx-auto w-full ${previewFrameWidth} rounded-none sm:rounded-xl overflow-hidden border border-[#D5DBE3] shadow-[0_12px_36px_rgba(15,23,42,0.08)] transition-all`}
          >
            <ShowcaseWebView config={config} media={mediaBundle} />
          </div>
        </div>
      </div>

      {/* FULLSCREEN LIVE CLIENT PRESENTATION MODE OVERLAY */}
      {presentationMode && (
        <div
          data-testid="showcase-fullscreen-overlay"
          className="fixed inset-0 z-50 overflow-y-auto bg-[#F4F5F7]"
        >
          <ShowcaseWebView
            config={config}
            media={mediaBundle}
            presentationMode
            onExitPresentation={() => setPresentationMode(false)}
            onExportHtml={handleDownloadStandaloneHtml}
          />
        </div>
      )}
    </div>
  );
};
