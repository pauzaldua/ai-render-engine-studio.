import type {
  AspectRatioOption,
  ResolutionMode,
  ThinkingLevelKey,
} from '../types/studio';

export type ModelApiMode = 'interactions_v1beta' | 'generate_content';

export interface ModelCapabilities {
  supports8K: boolean;
  supportsUpscale: boolean;
  supportsAlpha: boolean;
  supportsLayers: boolean;
  supportsSvg: boolean;
  supportsDenseMaps: boolean;
  supportsWebGrounding: boolean;
}

export interface ModelTariffRatesUsd {
  inputPerMillionUsd: number;
  thinkingPerMillionUsd: number;
  outputPerMillionUsd: number;
}

export interface RenderModelProfile {
  id: string;
  sdkModel: string;
  label: string;
  shortLabel: string;
  badge: string;
  description: string;
  apiMode: ModelApiMode;
  isDefault: boolean;
  isLegacy: boolean;
  supportedResolutions: readonly ResolutionMode[];
  outputTokensByRes: Record<ResolutionMode, number>;
  tariffsUsd: ModelTariffRatesUsd;
  aspectRatios: readonly AspectRatioOption[];
  thinkingLevels: readonly ThinkingLevelKey[];
  defaultThinkingLevel: ThinkingLevelKey;
  capabilities: ModelCapabilities;
}

export const ALL_NB3_ASPECT_RATIOS: readonly AspectRatioOption[] = [
  '1:1',
  '1:4',
  '1:8',
  '2:3',
  '3:2',
  '3:4',
  '4:1',
  '4:3',
  '4:5',
  '5:4',
  '8:1',
  '9:16',
  '16:9',
  '21:9',
] as const;

export const LEGACY_ASPECT_RATIOS: readonly AspectRatioOption[] = [
  '1:1',
  '2:3',
  '3:2',
  '3:4',
  '4:3',
  '4:5',
  '5:4',
  '9:16',
  '16:9',
  '21:9',
] as const;

export const DEFAULT_OUTPUT_TOKENS_BY_RES: Record<ResolutionMode, number> = {
  '1K': 1120,
  '2K': 1680,
  '4K': 3780,
  '8K': 11340,
};

export const DEFAULT_MODEL_ID = 'gemini-nano-banana-3';
export const LEGACY_MODEL_ID = 'gemini-nano-banana-2.1';

export const MODEL_CATALOG: readonly RenderModelProfile[] = [
  {
    id: DEFAULT_MODEL_ID,
    sdkModel: 'gemini-nano-banana-3',
    label: 'Gemini Nano Banana 3 (Master 8K)',
    shortLabel: 'Nano Banana 3',
    badge: 'Principal · 8K',
    description:
      'Modelo principal con salida hasta 8K, Upscale nativo, fondo transparente PNG, capas RGBA, mapas Depth/Normales, SVG por capas y Grounding Google Search.',
    apiMode: 'interactions_v1beta',
    isDefault: true,
    isLegacy: false,
    supportedResolutions: ['1K', '2K', '4K', '8K'],
    outputTokensByRes: {
      '1K': 1120,
      '2K': 1680,
      '4K': 3780,
      '8K': 11340,
    },
    tariffsUsd: {
      inputPerMillionUsd: 1.5,
      thinkingPerMillionUsd: 7.5,
      outputPerMillionUsd: 30.0,
    },
    aspectRatios: ALL_NB3_ASPECT_RATIOS,
    thinkingLevels: ['minimal', 'medium', 'high'],
    defaultThinkingLevel: 'medium',
    capabilities: {
      supports8K: true,
      supportsUpscale: true,
      supportsAlpha: true,
      supportsLayers: true,
      supportsSvg: true,
      supportsDenseMaps: true,
      supportsWebGrounding: true,
    },
  },
  {
    id: LEGACY_MODEL_ID,
    sdkModel: 'gemini-nano-banana-2.1',
    label: 'Gemini Nano Banana 2.1 (Legacy)',
    shortLabel: 'Nano Banana 2.1',
    badge: 'Legacy · 4K',
    description:
      'Modelo anterior compatible con flujos 1K/2K/4K, presets clásicos e iteraciones guardadas en IndexedDB.',
    apiMode: 'generate_content',
    isDefault: false,
    isLegacy: true,
    supportedResolutions: ['1K', '2K', '4K'],
    outputTokensByRes: {
      '1K': 1120,
      '2K': 1680,
      '4K': 3780,
      '8K': 11340,
    },
    tariffsUsd: {
      inputPerMillionUsd: 1.5,
      thinkingPerMillionUsd: 7.5,
      outputPerMillionUsd: 30.0,
    },
    aspectRatios: LEGACY_ASPECT_RATIOS,
    thinkingLevels: ['minimal', 'low', 'medium', 'high'],
    defaultThinkingLevel: 'low',
    capabilities: {
      supports8K: false,
      supportsUpscale: false,
      supportsAlpha: false,
      supportsLayers: false,
      supportsSvg: false,
      supportsDenseMaps: false,
      supportsWebGrounding: false,
    },
  },
] as const;

/**
 * Normalizes model IDs across legacy `models/...` prefixes and bare IDs.
 */
export function normalizeModelId(rawModelId?: string | null): string {
  const trimmed = (rawModelId || DEFAULT_MODEL_ID).trim();
  if (!trimmed) return DEFAULT_MODEL_ID;
  return trimmed.startsWith('models/') ? trimmed.slice('models/'.length) : trimmed;
}

/**
 * Resolves the model profile from the single unified catalog.
 * Handles both bare IDs (`gemini-nano-banana-3`) and legacy prefixed IDs (`models/gemini-nano-banana-2.1`).
 * Unknown custom model IDs inherit a safe generate_content profile (up to 4K).
 */
export function getModelProfile(modelId?: string | null): RenderModelProfile {
  const normalized = normalizeModelId(modelId);
  const exact = MODEL_CATALOG.find(
    (m) => m.id === normalized || m.sdkModel === normalized
  );
  if (exact) return exact;

  // Match versioned nano-banana-3 aliases if entered manually
  if (normalized.includes('nano-banana-3')) {
    return {
      ...MODEL_CATALOG[0],
      id: normalized,
      sdkModel: normalized,
      label: normalized,
      shortLabel: normalized,
    };
  }

  // Safe custom / legacy fallback profile
  return {
    ...MODEL_CATALOG[1],
    id: normalized,
    sdkModel: normalized,
    label: normalized,
    shortLabel: normalized,
    badge: 'Personalizado',
    isDefault: false,
    isLegacy: true,
  };
}

export function isNanoBanana3Model(modelId?: string | null): boolean {
  const profile = getModelProfile(modelId);
  return profile.apiMode === 'interactions_v1beta';
}

/**
 * Clamps resolution to what the active model supports (e.g., 8K -> 4K on Nano Banana 2.1).
 */
export function resolveResolutionForModel(
  resolution: ResolutionMode,
  modelId?: string | null
): ResolutionMode {
  const profile = getModelProfile(modelId);
  if (profile.supportedResolutions.includes(resolution)) {
    return resolution;
  }
  return profile.supportedResolutions[profile.supportedResolutions.length - 1] ?? '4K';
}

/**
 * Maps thinking level safely to a value supported by the active model.
 * Note: Nano Banana 3 accepts minimal | medium | high (rejects low with 400 INVALID_ARGUMENT).
 */
export function resolveThinkingLevelForModel(
  level: ThinkingLevelKey,
  modelId?: string | null
): ThinkingLevelKey {
  const profile = getModelProfile(modelId);
  if (profile.thinkingLevels.includes(level)) {
    return level;
  }
  if (level === 'low' && profile.thinkingLevels.includes('medium')) {
    return 'medium';
  }
  return profile.defaultThinkingLevel;
}

/**
 * Ensures aspect ratio is supported by the selected model; degrades extreme NB3 panoramic ratios gracefully.
 */
export function resolveAspectRatioForModel(
  ratio: string | undefined,
  modelId?: string | null
): AspectRatioOption {
  const profile = getModelProfile(modelId);
  if (ratio && (profile.aspectRatios as readonly string[]).includes(ratio)) {
    return ratio as AspectRatioOption;
  }
  // Graceful fallback for NB3-only panoramic ratios on legacy models
  if (ratio === '4:1' || ratio === '8:1') return '21:9';
  if (ratio === '1:4' || ratio === '1:8') return '9:16';
  return '16:9';
}

/**
 * Returns default per-model output token map merged safely with any user overrides.
 */
export function mergeOutputTokensByRes(
  modelId?: string | null,
  overrides?: Partial<Record<ResolutionMode, number>> | null
): Record<ResolutionMode, number> {
  const profile = getModelProfile(modelId);
  return {
    '1K': overrides?.['1K'] && overrides['1K'] > 0 ? overrides['1K'] : profile.outputTokensByRes['1K'],
    '2K': overrides?.['2K'] && overrides['2K'] > 0 ? overrides['2K'] : profile.outputTokensByRes['2K'],
    '4K': overrides?.['4K'] && overrides['4K'] > 0 ? overrides['4K'] : profile.outputTokensByRes['4K'],
    '8K': overrides?.['8K'] && overrides['8K'] > 0 ? overrides['8K'] : profile.outputTokensByRes['8K'],
  };
}
