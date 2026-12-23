import type {
  AspectRatioOption,
  RenderTaskMode,
  ResolutionMode,
} from '../types/studio';

export interface AspectRatioSpec {
  id: AspectRatioOption;
  numeric: number;
}

/**
 * Official Nano Banana 3 aspect ratios (14 supported formats), ordered cleanly.
 * Includes standard ArchViz ratios plus 21:9, 4:5, 5:4, 2:3, 3:4, and extreme panoramics.
 */
export const SUPPORTED_ASPECT_RATIOS: readonly AspectRatioSpec[] = [
  { id: '8:1', numeric: 8 },
  { id: '4:1', numeric: 4 },
  { id: '21:9', numeric: 21 / 9 },
  { id: '16:9', numeric: 16 / 9 },
  { id: '3:2', numeric: 3 / 2 },
  { id: '4:3', numeric: 4 / 3 },
  { id: '5:4', numeric: 5 / 4 },
  { id: '1:1', numeric: 1 },
  { id: '4:5', numeric: 4 / 5 },
  { id: '3:4', numeric: 3 / 4 },
  { id: '2:3', numeric: 2 / 3 },
  { id: '9:16', numeric: 9 / 16 },
  { id: '1:4', numeric: 1 / 4 },
  { id: '1:8', numeric: 1 / 8 },
];

/**
 * Automatically selects the closest supported aspect ratio to the base 3D render
 * without cropping or stretching architectural geometry.
 * Optional `allowedRatios` restricts matching to the active model's supported set.
 */
export function detectClosestAspectRatio(
  width: number,
  height: number,
  allowedRatios?: readonly AspectRatioOption[]
): AspectRatioOption {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    return '16:9';
  }
  const pool =
    allowedRatios && allowedRatios.length > 0
      ? SUPPORTED_ASPECT_RATIOS.filter((spec) => allowedRatios.includes(spec.id))
      : SUPPORTED_ASPECT_RATIOS;

  const candidates = pool.length > 0 ? pool : SUPPORTED_ASPECT_RATIOS;
  const target = width / height;
  let best = candidates[0];
  let bestDiff = Math.abs(Math.log(target / best.numeric));

  for (let i = 1; i < candidates.length; i++) {
    const candidate = candidates[i];
    const diff = Math.abs(Math.log(target / candidate.numeric));
    if (diff < bestDiff) {
      bestDiff = diff;
      best = candidate;
    }
  }
  return best.id;
}

export type ImageOptimizationRole = 'base' | 'reference' | 'sitemap' | 'mask';

export interface OptimizationTargetSpec {
  maxLongSide: number;
  minLongSide?: number;
  quality: number;
  mimeType: 'image/webp' | 'image/png';
  phaseLabel: string;
}

/**
 * Role, resolution, and task-aware downscaling rules:
 * - Base Render [Image 1]:
 *   - Upscale to 8K: NEVER downscale below 2048px (allows up to 4096px WebP 96% to preserve 2K+ detail required by NB3 8K upscale).
 *   - Draft 1K -> 1280px WebP 90% (unless upscale, which preserves >=2048px).
 *   - Production 2K/4K/8K -> 2048px WebP 95%.
 * - Material / Style / Quality References [Image 2..N]: 768px WebP 85%.
 * - Site Context / Aerial Google Maps [Image X]: 768px in 1K, 1024px in 2K/4K/8K.
 * - Inpainting Mask [Image M]: matches Base Render resolution as crisp PNG.
 */
export function getTargetOptimizationSpec(
  role: ImageOptimizationRole,
  resolution: ResolutionMode,
  taskMode: RenderTaskMode = 'render'
): OptimizationTargetSpec {
  if (role === 'base') {
    if (taskMode === 'upscale' && resolution === '8K') {
      return {
        maxLongSide: 4096,
        minLongSide: 2048,
        quality: 0.96,
        mimeType: 'image/webp',
        phaseLabel: 'Upscale 8K (>=2048px · máx 4096px WebP 96%)',
      };
    }
    if (taskMode === 'upscale') {
      return {
        maxLongSide: 2048,
        minLongSide: 2048,
        quality: 0.95,
        mimeType: 'image/webp',
        phaseLabel: `Upscale ${resolution} (2048px WebP 95%)`,
      };
    }
    if (resolution === '1K') {
      return {
        maxLongSide: 1280,
        quality: 0.9,
        mimeType: 'image/webp',
        phaseLabel: 'Draft 1K (1280px WebP 90%)',
      };
    }
    return {
      maxLongSide: 2048,
      quality: 0.95,
      mimeType: 'image/webp',
      phaseLabel: `Production ${resolution} (2048px WebP 95%)`,
    };
  }

  if (role === 'sitemap') {
    if (resolution === '1K') {
      return {
        maxLongSide: 768,
        quality: 0.82,
        mimeType: 'image/webp',
        phaseLabel: 'Emplazamiento 1K (768px WebP · 1 tile)',
      };
    }
    return {
      maxLongSide: 1024,
      quality: 0.85,
      mimeType: 'image/webp',
      phaseLabel: 'Emplazamiento Maps (1024px WebP 85%)',
    };
  }

  if (role === 'mask') {
    return {
      maxLongSide: resolution === '1K' ? 1280 : 2048,
      quality: 1,
      mimeType: 'image/png',
      phaseLabel: 'Máscara Inpainting (PNG)',
    };
  }

  return {
    maxLongSide: 768,
    quality: 0.85,
    mimeType: 'image/webp',
    phaseLabel: 'Referencia PBR/Estilo (768px WebP 85%)',
  };
}

/**
 * Computes resized pixel dimensions preserving exact aspect ratio (never upscales).
 */
export function computeResizedDimensions(
  width: number,
  height: number,
  maxLongSide: number
): { width: number; height: number } {
  if (width <= 0 || height <= 0) {
    return { width: maxLongSide, height: maxLongSide };
  }
  const longSide = Math.max(width, height);
  if (longSide <= maxLongSide) {
    return { width: Math.round(width), height: Math.round(height) };
  }
  const scale = maxLongSide / longSide;
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}
