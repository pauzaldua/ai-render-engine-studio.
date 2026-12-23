import type {
  PreFlightCostEstimate,
  ResolutionMode,
  ServicePreFlightEstimate,
  TariffConfig,
  ThinkingLevelKey,
  UsageMetadataRecord,
  VideoAspectRatio,
  VideoPreFlightEstimate,
  VideoResolution,
} from '../types/studio';
import {
  DEFAULT_MODEL_ID,
  getModelProfile,
  mergeOutputTokensByRes,
} from './modelCatalog';

export const DEFAULT_VIDEO_PER_SECOND_USD: Record<VideoResolution, number> = {
  '360p': 0.08,
  '720p': 0.15,
  '1080p': 0.3,
  '4k': 0.6,
};

export const ESTIMATED_VIDEO_OUTPUT_TOKENS_PER_SEC: Record<VideoResolution, number> = {
  '360p': 140,
  '720p': 260,
  '1080p': 480,
  '4k': 960,
};

const DEFAULT_PROFILE = getModelProfile(DEFAULT_MODEL_ID);

export const DEFAULT_TARIFF_CONFIG: TariffConfig = {
  modelId: DEFAULT_PROFILE.id,
  eurPerUsd: 0.92,
  inputPerMillionUsd: DEFAULT_PROFILE.tariffsUsd.inputPerMillionUsd,
  thinkingPerMillionUsd: DEFAULT_PROFILE.tariffsUsd.thinkingPerMillionUsd,
  // 1K: 1,120 ($0.0336) | 2K: 1,680 ($0.0504) | 4K: 3,780 ($0.1134) | 8K: 11,340 ($0.3402)
  outputPerMillionUsd: DEFAULT_PROFILE.tariffsUsd.outputPerMillionUsd,
  outputTokensByRes: { ...DEFAULT_PROFILE.outputTokensByRes },
  budgetAlertUsd: 5.0,
  videoPerSecondUsd: { ...DEFAULT_VIDEO_PER_SECOND_USD },
  flashInputPerMillionUsd: 0.3,
  flashOutputPerMillionUsd: 2.5,
  mapsGroundingToolUsd: 0.025,
};

export function createTariffConfigForModel(
  modelId: string,
  base: TariffConfig = DEFAULT_TARIFF_CONFIG
): TariffConfig {
  const profile = getModelProfile(modelId);
  return {
    ...base,
    modelId: profile.id,
    inputPerMillionUsd: profile.tariffsUsd.inputPerMillionUsd,
    thinkingPerMillionUsd: profile.tariffsUsd.thinkingPerMillionUsd,
    outputPerMillionUsd: profile.tariffsUsd.outputPerMillionUsd,
    outputTokensByRes: { ...profile.outputTokensByRes },
  };
}

export const ESTIMATED_THINKING_TOKENS: Record<ThinkingLevelKey, number> = {
  minimal: 0,
  low: 512,
  medium: 1536,
  high: 3584,
};

/**
 * Estimates Gemini multimodal image input tokens based on tiled resolution (768px tiles = 258 tokens/tile).
 */
export function estimateImageInputTokens(width: number, height: number): number {
  if (width <= 0 || height <= 0) return 258;
  if (width <= 384 && height <= 384) return 258;
  const tilesX = Math.ceil(width / 768);
  const tilesY = Math.ceil(height / 768);
  return Math.max(1, tilesX * tilesY) * 258;
}

/**
 * Estimates text prompt tokens (~4 chars per token).
 */
export function estimatePromptTextTokens(prompt: string): number {
  const trimmed = prompt.trim();
  if (!trimmed) return 0;
  return Math.max(1, Math.ceil(trimmed.length / 4));
}

export interface PreFlightInput {
  resolution: ResolutionMode;
  thinkingLevel: ThinkingLevelKey;
  promptText: string;
  optimizedImages: Array<{ width: number; height: number }>;
  originalImages: Array<{ width: number; height: number }>;
  tariffs: TariffConfig;
}

export function calculatePreFlightCost(input: PreFlightInput): PreFlightCostEstimate {
  const { resolution, thinkingLevel, promptText, optimizedImages, originalImages, tariffs } = input;
  const profile = getModelProfile(tariffs.modelId);
  const outputTokensMap = mergeOutputTokensByRes(tariffs.modelId, tariffs.outputTokensByRes);

  const inputRate = Number.isFinite(tariffs.inputPerMillionUsd)
    ? tariffs.inputPerMillionUsd
    : profile.tariffsUsd.inputPerMillionUsd;
  const thinkingRate = Number.isFinite(tariffs.thinkingPerMillionUsd)
    ? tariffs.thinkingPerMillionUsd
    : profile.tariffsUsd.thinkingPerMillionUsd;
  const outputRate = Number.isFinite(tariffs.outputPerMillionUsd)
    ? tariffs.outputPerMillionUsd
    : profile.tariffsUsd.outputPerMillionUsd;

  const promptTokens = estimatePromptTextTokens(promptText);
  const optimizedImageTokens = optimizedImages.reduce(
    (sum, img) => sum + estimateImageInputTokens(img.width, img.height),
    0
  );
  const inputTokens = promptTokens + optimizedImageTokens;
  const thinkingTokens = ESTIMATED_THINKING_TOKENS[thinkingLevel] ?? 0;
  const outputTokens = outputTokensMap[resolution] ?? profile.outputTokensByRes['1K'];
  const totalTokens = inputTokens + thinkingTokens + outputTokens;

  const inputCostUsd = (inputTokens / 1_000_000) * inputRate;
  const thinkingCostUsd = (thinkingTokens / 1_000_000) * thinkingRate;
  const outputCostUsd = (outputTokens / 1_000_000) * outputRate;
  const totalCostUsd = inputCostUsd + thinkingCostUsd + outputCostUsd;
  const totalCostEur = totalCostUsd * tariffs.eurPerUsd;

  // Baseline comparison: uncompressed images sent straight to 4K with same thinking level
  const uncompressedImageTokens = originalImages.reduce(
    (sum, img) => sum + estimateImageInputTokens(img.width, img.height),
    0
  );
  const baselineInputUsd = ((promptTokens + uncompressedImageTokens) / 1_000_000) * inputRate;
  const baselineOutputUsd = (outputTokensMap['4K'] / 1_000_000) * outputRate;
  const baseline4KUncompressedUsd = baselineInputUsd + thinkingCostUsd + baselineOutputUsd;

  const savedUsd = Math.max(0, baseline4KUncompressedUsd - totalCostUsd);
  const savedEur = savedUsd * tariffs.eurPerUsd;
  const savedPercent =
    baseline4KUncompressedUsd > 0 ? Math.round((savedUsd / baseline4KUncompressedUsd) * 100) : 0;

  return {
    inputTokens,
    thinkingTokens,
    outputTokens,
    totalTokens,
    inputCostUsd,
    thinkingCostUsd,
    outputCostUsd,
    totalCostUsd,
    totalCostEur,
    baseline4KUncompressedUsd,
    savedUsd,
    savedEur,
    savedPercent,
  };
}

/**
 * Calculates exact realized financial cost from post-generation `usageMetadata`.
 */
export function calculateRealCostFromUsage(
  usage: UsageMetadataRecord,
  resolution: ResolutionMode,
  tariffs: TariffConfig
): { realCostUsd: number; realCostEur: number } {
  const profile = getModelProfile(tariffs.modelId);
  const outputTokensMap = mergeOutputTokensByRes(tariffs.modelId, tariffs.outputTokensByRes);

  const inputRate = Number.isFinite(tariffs.inputPerMillionUsd)
    ? tariffs.inputPerMillionUsd
    : profile.tariffsUsd.inputPerMillionUsd;
  const thinkingRate = Number.isFinite(tariffs.thinkingPerMillionUsd)
    ? tariffs.thinkingPerMillionUsd
    : profile.tariffsUsd.thinkingPerMillionUsd;
  const outputRate = Number.isFinite(tariffs.outputPerMillionUsd)
    ? tariffs.outputPerMillionUsd
    : profile.tariffsUsd.outputPerMillionUsd;

  const inputTokens = Math.max(0, usage.promptTokenCount || 0);
  const thinkingTokens = Math.max(0, usage.thoughtsTokenCount || 0);
  const outputTokens =
    usage.candidatesTokenCount && usage.candidatesTokenCount > 0
      ? usage.candidatesTokenCount
      : outputTokensMap[resolution] ?? profile.outputTokensByRes['1K'];

  const inputUsd = (inputTokens / 1_000_000) * inputRate;
  const thinkingUsd = (thinkingTokens / 1_000_000) * thinkingRate;
  const outputUsd = (outputTokens / 1_000_000) * outputRate;

  const realCostUsd = inputUsd + thinkingUsd + outputUsd;
  const realCostEur = realCostUsd * tariffs.eurPerUsd;

  return { realCostUsd, realCostEur };
}

/**
 * Real-time Pre-Flight cost calculator for Gemini Omni Flash (`gemini-omni-1.2-flash`) video generation & extension.
 * Dynamically updates with duration (3s–15s), resolution (360p/720p/1080p/4k), end-frame interpolation, and prompt size.
 */
export function calculateVideoPreFlightCost(input: {
  durationSeconds: number;
  resolution: VideoResolution;
  aspectRatio: VideoAspectRatio;
  promptText: string;
  hasStartFrame: boolean;
  hasEndFrame?: boolean;
  isExtension?: boolean;
  tariffs: TariffConfig;
}): VideoPreFlightEstimate {
  const {
    resolution,
    aspectRatio,
    promptText,
    hasStartFrame,
    hasEndFrame = false,
    isExtension = false,
    tariffs,
  } = input;

  const maxAllowed = isExtension || hasEndFrame ? 10 : 15;
  const durationSeconds = Math.max(3, Math.min(maxAllowed, Math.round(input.durationSeconds)));

  const rateMap = tariffs.videoPerSecondUsd ?? DEFAULT_VIDEO_PER_SECOND_USD;
  const ratePerSecondUsd = rateMap[resolution] ?? DEFAULT_VIDEO_PER_SECOND_USD['720p'];

  // Start/end frames are optimized to 1280px max (~2 tiles = 516 tokens per frame)
  const frameTokens =
    (hasStartFrame && !isExtension ? 516 : 0) +
    (hasEndFrame && !isExtension ? 516 : 0) +
    (isExtension ? 780 : 0);
  const promptTokens = estimatePromptTextTokens(promptText);
  const inputTokens = frameTokens + promptTokens;

  const flashInRate = tariffs.flashInputPerMillionUsd ?? DEFAULT_TARIFF_CONFIG.flashInputPerMillionUsd;
  const inputCostUsd = (inputTokens / 1_000_000) * flashInRate;

  // Video generation billed per output second at resolution tier
  const videoOutputCostUsd = durationSeconds * ratePerSecondUsd;
  const estimatedOutputTokens =
    durationSeconds * (ESTIMATED_VIDEO_OUTPUT_TOKENS_PER_SEC[resolution] ?? 260);

  const totalCostUsd = inputCostUsd + videoOutputCostUsd;
  const totalCostEur = totalCostUsd * tariffs.eurPerUsd;

  return {
    durationSeconds,
    resolution,
    aspectRatio,
    ratePerSecondUsd,
    inputTokens,
    estimatedOutputTokens,
    inputCostUsd,
    videoOutputCostUsd,
    totalCostUsd,
    totalCostEur,
  };
}

/**
 * Computes realized video cost after Omni Flash completes, incorporating actual API usage tokens if returned.
 */
export function calculateVideoRealCost(input: {
  durationSeconds: number;
  resolution: VideoResolution;
  usageMetadata?: Partial<UsageMetadataRecord> | null;
  fallbackInputTokens: number;
  tariffs: TariffConfig;
}): {
  realCostUsd: number;
  realCostEur: number;
  inputTokens: number;
  outputTokens: number;
  thinkingTokens: number;
} {
  const { durationSeconds, resolution, usageMetadata, fallbackInputTokens, tariffs } = input;
  const rateMap = tariffs.videoPerSecondUsd ?? DEFAULT_VIDEO_PER_SECOND_USD;
  const ratePerSecondUsd = rateMap[resolution] ?? DEFAULT_VIDEO_PER_SECOND_USD['720p'];
  const flashInRate = tariffs.flashInputPerMillionUsd ?? DEFAULT_TARIFF_CONFIG.flashInputPerMillionUsd;

  const inputTokens = Math.max(
    0,
    usageMetadata?.promptTokenCount && usageMetadata.promptTokenCount > 0
      ? usageMetadata.promptTokenCount
      : fallbackInputTokens
  );
  const outputTokens = Math.max(
    0,
    usageMetadata?.candidatesTokenCount && usageMetadata.candidatesTokenCount > 0
      ? usageMetadata.candidatesTokenCount
      : durationSeconds * (ESTIMATED_VIDEO_OUTPUT_TOKENS_PER_SEC[resolution] ?? 260)
  );
  const thinkingTokens = Math.max(0, usageMetadata?.thoughtsTokenCount ?? 0);

  const inputCostUsd = (inputTokens / 1_000_000) * flashInRate;
  const thinkingCostUsd = (thinkingTokens / 1_000_000) * (tariffs.flashOutputPerMillionUsd ?? 2.5);
  const videoOutputCostUsd = durationSeconds * ratePerSecondUsd;
  const realCostUsd = inputCostUsd + thinkingCostUsd + videoOutputCostUsd;
  const realCostEur = realCostUsd * tariffs.eurPerUsd;

  return {
    realCostUsd,
    realCostEur,
    inputTokens,
    outputTokens,
    thinkingTokens,
  };
}

/**
 * Pre-Flight cost estimate for auxiliary paid AI services (Maps Grounding, Vision Animation Idea, and PDF Dossier Extraction).
 */
export function calculateAuxServicePreFlightCost(input: {
  category: 'maps_grounding' | 'animation_idea' | 'pdf_dossier';
  promptText: string;
  imageCount?: number;
  pdfSizeBytes?: number;
  tariffs: TariffConfig;
}): ServicePreFlightEstimate {
  const { category, promptText, imageCount = 0, pdfSizeBytes = 0, tariffs } = input;
  const flashInRate = tariffs.flashInputPerMillionUsd ?? DEFAULT_TARIFF_CONFIG.flashInputPerMillionUsd;
  const flashOutRate = tariffs.flashOutputPerMillionUsd ?? DEFAULT_TARIFF_CONFIG.flashOutputPerMillionUsd;

  const promptTokens = estimatePromptTextTokens(promptText) + (category === 'pdf_dossier' ? 320 : 180);
  const imageTokens = Math.max(0, imageCount) * 516;
  // Gemini charges ~258 tokens per PDF page; estimate ~1 page per 110 KB (minimum 2 pages when a PDF is attached)
  const pdfTokens =
    category === 'pdf_dossier' && pdfSizeBytes > 0
      ? Math.max(2, Math.min(80, Math.ceil(pdfSizeBytes / 110_000))) * 258
      : 0;
  const inputTokens = promptTokens + imageTokens + pdfTokens;
  const estimatedOutputTokens =
    category === 'pdf_dossier' ? 980 : category === 'maps_grounding' ? 420 : 240;
  const toolFeeUsd =
    category === 'maps_grounding'
      ? tariffs.mapsGroundingToolUsd ?? DEFAULT_TARIFF_CONFIG.mapsGroundingToolUsd
      : 0;

  const totalCostUsd =
    (inputTokens / 1_000_000) * flashInRate +
    (estimatedOutputTokens / 1_000_000) * flashOutRate +
    toolFeeUsd;

  return {
    category,
    inputTokens,
    estimatedOutputTokens,
    toolFeeUsd,
    totalCostUsd,
    totalCostEur: totalCostUsd * tariffs.eurPerUsd,
  };
}

/**
 * Realized cost calculator for auxiliary Gemini Flash services (`maps_grounding`, `animation_idea`, `pdf_dossier`).
 */
export function calculateAuxServiceRealCost(input: {
  category: 'maps_grounding' | 'animation_idea' | 'pdf_dossier';
  usageMetadata?: Partial<UsageMetadataRecord> | null;
  fallbackEstimate: ServicePreFlightEstimate;
  tariffs: TariffConfig;
}): {
  realCostUsd: number;
  realCostEur: number;
  inputTokens: number;
  outputTokens: number;
  thinkingTokens: number;
} {
  const { category, usageMetadata, fallbackEstimate, tariffs } = input;
  const flashInRate = tariffs.flashInputPerMillionUsd ?? DEFAULT_TARIFF_CONFIG.flashInputPerMillionUsd;
  const flashOutRate = tariffs.flashOutputPerMillionUsd ?? DEFAULT_TARIFF_CONFIG.flashOutputPerMillionUsd;
  const toolFeeUsd =
    category === 'maps_grounding'
      ? tariffs.mapsGroundingToolUsd ?? DEFAULT_TARIFF_CONFIG.mapsGroundingToolUsd
      : 0;

  const inputTokens =
    usageMetadata?.promptTokenCount && usageMetadata.promptTokenCount > 0
      ? usageMetadata.promptTokenCount
      : fallbackEstimate.inputTokens;
  const outputTokens =
    usageMetadata?.candidatesTokenCount && usageMetadata.candidatesTokenCount > 0
      ? usageMetadata.candidatesTokenCount
      : fallbackEstimate.estimatedOutputTokens;
  const thinkingTokens = Math.max(0, usageMetadata?.thoughtsTokenCount ?? 0);

  const realCostUsd =
    (inputTokens / 1_000_000) * flashInRate +
    ((outputTokens + thinkingTokens) / 1_000_000) * flashOutRate +
    toolFeeUsd;

  return {
    realCostUsd,
    realCostEur: realCostUsd * tariffs.eurPerUsd,
    inputTokens,
    outputTokens,
    thinkingTokens,
  };
}

export interface BudgetSimulationInput {
  drafts1K: number;
  finals2K: number;
  finals4K: number;
  finals8K?: number;
  thinkingLevel: ThinkingLevelKey;
  avgInputTokensPerCall: number;
  tariffs: TariffConfig;
}

export interface BudgetSimulationResult {
  totalCalls: number;
  draft1KCostUsd: number;
  final2KCostUsd: number;
  final4KCostUsd: number;
  final8KCostUsd: number;
  totalUsd: number;
  totalEur: number;
  ifAllWere4KUsd: number;
  savingsVsAll4KUsd: number;
  savingsPercent: number;
  exceedsAlert: boolean;
}

export function simulateProjectBudget(input: BudgetSimulationInput): BudgetSimulationResult {
  const {
    drafts1K,
    finals2K,
    finals4K,
    finals8K = 0,
    thinkingLevel,
    avgInputTokensPerCall,
    tariffs,
  } = input;
  const thinkingTokens = ESTIMATED_THINKING_TOKENS[thinkingLevel] ?? 0;
  const outputTokensByRes = mergeOutputTokensByRes(tariffs.modelId, tariffs.outputTokensByRes);

  const perCallOverheadUsd =
    (avgInputTokensPerCall / 1_000_000) * tariffs.inputPerMillionUsd +
    (thinkingTokens / 1_000_000) * tariffs.thinkingPerMillionUsd;

  const cost1K = perCallOverheadUsd + (outputTokensByRes['1K'] / 1_000_000) * tariffs.outputPerMillionUsd;
  const cost2K = perCallOverheadUsd + (outputTokensByRes['2K'] / 1_000_000) * tariffs.outputPerMillionUsd;
  const cost4K = perCallOverheadUsd + (outputTokensByRes['4K'] / 1_000_000) * tariffs.outputPerMillionUsd;
  const cost8K = perCallOverheadUsd + (outputTokensByRes['8K'] / 1_000_000) * tariffs.outputPerMillionUsd;

  const draft1KCostUsd = drafts1K * cost1K;
  const final2KCostUsd = finals2K * cost2K;
  const final4KCostUsd = finals4K * cost4K;
  const final8KCostUsd = finals8K * cost8K;
  const totalUsd = draft1KCostUsd + final2KCostUsd + final4KCostUsd + final8KCostUsd;
  const totalEur = totalUsd * tariffs.eurPerUsd;
  const totalCalls = drafts1K + finals2K + finals4K + finals8K;
  const ifAllWere4KUsd = totalCalls * cost4K;
  const savingsVsAll4KUsd = Math.max(0, ifAllWere4KUsd - totalUsd);
  const savingsPercent = ifAllWere4KUsd > 0 ? Math.round((savingsVsAll4KUsd / ifAllWere4KUsd) * 100) : 0;

  return {
    totalCalls,
    draft1KCostUsd,
    final2KCostUsd,
    final4KCostUsd,
    final8KCostUsd,
    totalUsd,
    totalEur,
    ifAllWere4KUsd,
    savingsVsAll4KUsd,
    savingsPercent,
    exceedsAlert: totalUsd > tariffs.budgetAlertUsd,
  };
}

export function formatCurrency(amount: number, currency: 'USD' | 'EUR', decimals = 4): string {
  const symbol = currency === 'USD' ? '$' : '€';
  return `${symbol}${amount.toFixed(decimals)}`;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}
