export type ResolutionMode = '1K' | '2K' | '4K' | '8K';

export type ThinkingLevelKey = 'minimal' | 'low' | 'medium' | 'high';

export type AspectRatioOption =
  | '1:1'
  | '1:4'
  | '1:8'
  | '2:3'
  | '3:2'
  | '3:4'
  | '4:1'
  | '4:3'
  | '4:5'
  | '5:4'
  | '8:1'
  | '9:16'
  | '16:9'
  | '21:9';

export type RenderTaskMode =
  | 'render'
  | 'upscale'
  | 'layer_decompose'
  | 'dense_maps'
  | 'svg_layering';

export type RenderBackgroundMode = 'auto' | 'opaque' | 'transparent';

export type DenseMapType = 'depth' | 'normals' | 'segmentation';

export type ReferenceRole = 'material_pbr' | 'lighting_atmosphere' | 'photo_quality';

export type ViewportMode = 'vertical' | 'horizontal' | 'diff' | 'toggle';

export type StudioStageMode = 'scene' | 'studio' | 'showcase';

export type StudioSubMode = 'render' | 'video';

export type VideoAspectRatio = '16:9' | '9:16';

export type VideoResolution = '360p' | '720p' | '1080p' | '4k';

export type VideoDurationSeconds =
  | 3
  | 4
  | 5
  | 6
  | 7
  | 8
  | 9
  | 10
  | 11
  | 12
  | 13
  | 14
  | 15;

export type VideoDuration = `${VideoDurationSeconds}s`;

export type ServiceCostCategory =
  | 'video'
  | 'video_extension'
  | 'maps_grounding'
  | 'animation_idea'
  | 'pdf_dossier';

export type FocalLengthOption =
  | '16mm'
  | '24mm Tilt-Shift'
  | '35mm'
  | '50mm'
  | '85mm';

export type LightingScenario =
  | 'Mediodía Mediterráneo'
  | 'Golden Hour'
  | 'Blue Hour interior encendido'
  | 'Overcast suave';

export type ShadowDirection =
  | 'Izquierda 45°'
  | 'Derecha 45°'
  | 'Cenital limpia'
  | 'Rasante lateral';

export type AtmosphereOption =
  | 'Aire Cristalino'
  | 'Bruma Costera Suave'
  | 'Atmósfera Cálida Seca'
  | 'Frescor Post-Lluvia';

export type DynamicRangeOption =
  | 'Highlight Rolloff Natural'
  | 'Alto Contraste Editorial'
  | 'Rango Amplio Fílmico';

export type MaterialCondition = 'obra_nueva' | 'realismo_sutil';

export type RegionalVegetation =
  | 'Mediterránea'
  | 'Atlántica'
  | 'Tropical'
  | 'Urbana';

export interface RenderParams {
  strictGeometryLock: boolean;
  interventionStrength: number; // 10 - 100
  focalLength: FocalLengthOption;
  aperture: number; // 2.8 - 11
  whiteBalanceK: number; // 3200 - 7500
  dynamicRange: DynamicRangeOption;
  filmGrain: number; // 0 - 25
  lightingScenario: LightingScenario;
  shadowDirection: ShadowDirection;
  atmosphere: AtmosphereOption;
  materialCondition: MaterialCondition;
  fresnelGlass: boolean;
  cleanUrbanization: boolean;
  regionalVegetation: RegionalVegetation;
  injectPaletteColors: boolean;
  selectedPaletteHexes: string[];
  maskInstruction: string;
  /** Optional Nano Banana 3 studio modes (all optional for full backward compatibility) */
  taskMode?: RenderTaskMode;
  backgroundMode?: RenderBackgroundMode;
  denseMapType?: DenseMapType;
  useWebGrounding?: boolean;
}

export interface StoredAsset {
  id: string;
  name: string;
  mimeType: string;
  width: number;
  height: number;
  originalSizeBytes: number;
  blob: Blob;
  extractedPalette?: string[];
  createdAt: number;
}

export type ReferenceZoneGroup =
  | 'General'
  | 'Fachada'
  | 'Puertas'
  | 'Interiores'
  | 'Jardín';

export interface ReferenceItem {
  id: string;
  assetId: string;
  role: ReferenceRole;
  assignmentNote: string;
  sendOriginalUncompressed: boolean;
  paletteHexes: string[];
  enabled?: boolean; // defaults to true when undefined
  zoneGroup?: ReferenceZoneGroup; // defaults to 'General'
}

export interface StoredVideoRecord {
  id: string;
  projectId: string;
  title: string;
  caption: string;
  mimeType: string;
  durationLabel?: string;
  blob: Blob;
  createdAt: number;
}

export interface SiteMapItem {
  assetId: string;
  notes: string;
  sendOriginalUncompressed: boolean;
}

export interface MapsGroundingReviewSnippet {
  title?: string;
  uri: string;
}

export interface MapsGroundingSource {
  title: string;
  uri: string;
  placeId?: string;
  reviewSnippets?: MapsGroundingReviewSnippet[];
}

export interface SiteGeoStructured {
  solarOrientation: string;
  environmentType: string;
  climateVegetation: string;
  localArchStyle: string;
  naturalLight: string;
  renderDirectiveEn: string;
}

export interface SiteGeoContext {
  lat: number;
  lng: number;
  label: string;
  groundingSummary: string;
  structured?: SiteGeoStructured | null;
  suggestedVegetation?: RegionalVegetation | null;
  sources: MapsGroundingSource[];
  cacheHit?: boolean;
  tokensSaved?: number;
  updatedAt: number;
}

export interface UsageMetadataRecord {
  promptTokenCount: number;
  candidatesTokenCount: number;
  thoughtsTokenCount: number;
  totalTokenCount: number;
}

export interface RenderLayerAssetRef {
  assetId: string;
  label: string;
  mimeType?: string;
  layerIndex: number;
}

export interface RenderDiagnostics {
  response_modalities: string[];
  imageConfig: {
    aspectRatio: string;
    imageSize: string;
  };
  thinking_level: ThinkingLevelKey;
  inputImagesCount: number;
  fallbackNote?: string | null;
  degradedParams?: string[];
  taskMode?: RenderTaskMode;
  backgroundMode?: RenderBackgroundMode;
  webGroundingUsed?: boolean;
  layersCount?: number;
  hasSvg?: boolean;
  apiMode?: 'interactions_v1beta' | 'generate_content';
  finishReason?: string | null;
  textNotes?: string | null;
}

export interface RenderIteration {
  id: string;
  projectId: string;
  versionNumber: number;
  createdAt: number;
  resolution: ResolutionMode;
  aspectRatio: AspectRatioOption;
  thinkingLevel: ThinkingLevelKey;
  model: string;
  promptUsed: string;
  paramsSnapshot: RenderParams;
  isFavorite: boolean;
  chainedFromIterationId?: string | null;
  hasMask: boolean;
  usageMetadata: UsageMetadataRecord;
  estimatedCostUsd?: number;
  realCostUsd: number;
  realCostEur: number;
  estimatedSavingsUsd: number;
  latencyMs: number;
  outputAssetId: string;
  /** Lightweight thumbnail asset (<=360px) for fast HistoryFilmstrip rendering on 8K / layered outputs */
  thumbnailAssetId?: string | null;
  maskAssetId?: string | null;
  /** Optional decomposed RGBA PNG layers returned by Nano Banana 3 */
  layerAssetIds?: RenderLayerAssetRef[];
  /** Optional layered SVG markup returned by Nano Banana 3 svg_layering mode */
  svgContent?: string | null;
  taskMode?: RenderTaskMode;
  backgroundMode?: RenderBackgroundMode;
  diagnostics: RenderDiagnostics;
  animationSceneSummary?: string;
  animationIdea?: string;
  animationRecommendedPreset?: string;
  animationIdeaSource?: 'deterministic' | 'ai_vision';
  animationIdeaRealCostUsd?: number;
}

export interface ServiceCostEvent {
  id: string;
  projectId: string;
  createdAt: number;
  category: ServiceCostCategory;
  label: string;
  model: string;
  estimatedCostUsd: number;
  realCostUsd: number;
  realCostEur: number;
  inputTokens: number;
  outputTokens: number;
  thinkingTokens: number;
  latencyMs?: number;
  metadata?: {
    durationSeconds?: number;
    resolution?: VideoResolution;
    aspectRatio?: VideoAspectRatio;
    hasEndFrame?: boolean;
  };
}

export type ShowcaseThemeId = 'obsidian' | 'travertino' | 'costa';
export type ShowcaseTypographyId = 'editorial' | 'architectural';
export type PropertyUnitStatus = 'Disponible' | 'Reservada' | 'Vendida';

export interface ShowcasePropertyUnit {
  id: string;
  name: string;
  typology: string;
  priceEur: number;
  builtAreaM2: number;
  plotOrTerraceM2: number;
  bedrooms: number;
  bathrooms: number;
  orientation: string;
  floorLevel: string;
  status: PropertyUnitStatus;
  summary: string;
  highlights: string[];
}

export interface ShowcaseFloorPlanHotspot {
  id: string;
  label: string;
  areaM2: string;
  xPercent: number; // 0 - 100
  yPercent: number; // 0 - 100
  description: string;
}

export interface ShowcaseFloorPlanItem {
  id: string;
  title: string;
  subtitle: string;
  imageUrl: string;
  propertyUnitId?: string | null; // null or 'all' = shared across all properties
  hotspots: ShowcaseFloorPlanHotspot[];
}

export interface ShowcaseVideoItem {
  id: string;
  title: string;
  caption: string;
  videoUrl: string;
  mimeType: string;
  durationLabel?: string;
}

export type ShowcaseLeadStatus = 'new' | 'contacted' | 'scheduled' | 'closed';

export interface ShowcaseLeadRecord {
  id: string;
  showcaseId: string;
  ownerId: string;
  clientName: string;
  clientEmail: string;
  clientPhone: string;
  propertyInterest: string;
  message: string;
  status: ShowcaseLeadStatus;
  createdAt: number;
}

export interface ShowcasePaymentMilestone {
  id: string;
  stage: string;
  percentage: number;
  timing: string;
}

export interface ShowcaseSectionVisibility {
  beforeAfter: boolean;
  variantCompare?: boolean;
  properties: boolean;
  floorPlans: boolean;
  gallery: boolean;
  videos: boolean;
  materialsAndLocation: boolean;
  financing: boolean;
  contactForm: boolean;
}

export interface ProjectShowcaseConfig {
  theme: ShowcaseThemeId;
  typography: ShowcaseTypographyId;
  accentColor: string;
  brandName: string;
  headline: string;
  subheadline: string;
  locationDisplay: string;
  architecturalNarrative: string;
  deliveryEstimate: string;
  energyRating: string;
  heroIterationId: string | null;
  selectedIterationIds: string[];
  variantCompareLeftId?: string | null;
  variantCompareRightId?: string | null;
  variantCompareLeftLabel?: string;
  variantCompareRightLabel?: string;
  properties: ShowcasePropertyUnit[];
  floorPlans: ShowcaseFloorPlanItem[];
  paymentMilestones: ShowcasePaymentMilestone[];
  qualitiesList: string[];
  agencyName: string;
  contactEmail: string;
  contactPhone: string;
  ctaLabel: string;
  sections: ShowcaseSectionVisibility;
  sourcePdfName?: string | null;
  lastPdfRealCostUsd?: number | null;
  publishedShowcaseId?: string | null;
  publishedOwnerId?: string | null;
  publishedAt?: number | null;
  updatedAt: number;
}

export interface StudioProject {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  baseAssetId: string | null;
  baseSendOriginal: boolean;
  chainedBaseAssetId: string | null;
  chainedFromIterationId: string | null;
  references: ReferenceItem[];
  siteMap: SiteMapItem | null;
  siteGeoContext?: SiteGeoContext | null;
  params: RenderParams;
  resolution: ResolutionMode;
  thinkingLevel: ThinkingLevelKey;
  manualPromptLocked: boolean;
  manualPromptText: string;
  totalCostUsd: number;
  activeIterationId: string | null;
  showcaseConfig?: ProjectShowcaseConfig | null;
}

export interface RenderPreset {
  id: string;
  name: string;
  description: string;
  isBuiltIn: boolean;
  params: RenderParams;
}

export interface TariffConfig {
  modelId: string;
  eurPerUsd: number;
  inputPerMillionUsd: number;
  thinkingPerMillionUsd: number;
  outputPerMillionUsd: number;
  outputTokensByRes: Record<ResolutionMode, number>;
  budgetAlertUsd: number;
  videoPerSecondUsd: Record<VideoResolution, number>;
  flashInputPerMillionUsd: number;
  flashOutputPerMillionUsd: number;
  mapsGroundingToolUsd: number;
}

export interface GlobalTelemetry {
  historicalCostUsd: number;
  totalRenders: number;
  totalSavedUsd: number;
}

export interface OptimizedImageResult {
  cacheKey: string;
  base64: string;
  mimeType: string;
  width: number;
  height: number;
  originalBytes: number;
  optimizedBytes: number;
  savingsPercent: number;
  estimatedInputTokens: number;
  uncompressed: boolean;
}

export interface PreFlightCostEstimate {
  inputTokens: number;
  thinkingTokens: number;
  outputTokens: number;
  totalTokens: number;
  inputCostUsd: number;
  thinkingCostUsd: number;
  outputCostUsd: number;
  totalCostUsd: number;
  totalCostEur: number;
  baseline4KUncompressedUsd: number;
  savedUsd: number;
  savedEur: number;
  savedPercent: number;
}

export interface VideoPreFlightEstimate {
  durationSeconds: number;
  resolution: VideoResolution;
  aspectRatio: VideoAspectRatio;
  ratePerSecondUsd: number;
  inputTokens: number;
  estimatedOutputTokens: number;
  inputCostUsd: number;
  videoOutputCostUsd: number;
  totalCostUsd: number;
  totalCostEur: number;
}

export interface ServicePreFlightEstimate {
  category: 'maps_grounding' | 'animation_idea' | 'pdf_dossier';
  inputTokens: number;
  estimatedOutputTokens: number;
  toolFeeUsd: number;
  totalCostUsd: number;
  totalCostEur: number;
}
