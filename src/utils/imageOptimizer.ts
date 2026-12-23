import type {
  OptimizedImageResult,
  RenderTaskMode,
  ResolutionMode,
  StoredAsset,
} from '../types/studio';
import {
  computeResizedDimensions,
  getTargetOptimizationSpec,
  type ImageOptimizationRole,
} from './aspectRatio';
import { estimateImageInputTokens } from './costCalculator';

/**
 * In-memory RAM buffer cache so already-optimized images are never re-compressed
 * across repeated iterations with the same role/resolution settings.
 */
const optimizationCache = new Map<string, OptimizedImageResult>();

export function clearOptimizationCacheForAsset(assetId: string): void {
  for (const key of optimizationCache.keys()) {
    if (key.startsWith(`${assetId}:`)) {
      optimizationCache.delete(key);
    }
  }
}

export function getCacheStats(): { entries: number } {
  return { entries: optimizationCache.size };
}

export function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const commaIdx = result.indexOf(',');
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(reader.error ?? new Error('Failed to read blob as base64'));
    reader.readAsDataURL(blob);
  });
}

export function base64ToBlob(base64: string, mimeType: string): Blob {
  const binary = atob(base64);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mimeType });
}

export async function decodeImageBitmapOrElement(
  blob: Blob
): Promise<{ source: CanvasImageSource; width: number; height: number; cleanup: () => void }> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(blob);
      return {
        source: bitmap,
        width: bitmap.width,
        height: bitmap.height,
        cleanup: () => bitmap.close(),
      };
    } catch {
      // Fallback to HTMLImageElement below
    }
  }

  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      resolve({
        source: img,
        width: img.naturalWidth || img.width,
        height: img.naturalHeight || img.height,
        cleanup: () => URL.revokeObjectURL(url),
      });
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('No se pudo decodificar la imagen'));
    };
    img.src = url;
  });
}

export async function measureImageBlob(blob: Blob): Promise<{ width: number; height: number }> {
  const decoded = await decodeImageBitmapOrElement(blob);
  const dims = { width: decoded.width, height: decoded.height };
  decoded.cleanup();
  return dims;
}

async function renderToBlob(
  source: CanvasImageSource,
  width: number,
  height: number,
  mimeType: string,
  quality: number
): Promise<Blob> {
  if (typeof OffscreenCanvas !== 'undefined') {
    const offscreen = new OffscreenCanvas(width, height);
    const ctx = offscreen.getContext('2d');
    if (ctx) {
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(source, 0, 0, width, height);
      try {
        return await offscreen.convertToBlob({ type: mimeType, quality });
      } catch {
        // Fallback if WebP unsupported in headless canvas
        return await offscreen.convertToBlob({ type: 'image/jpeg', quality });
      }
    }
  }

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context unavailable');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(source, 0, 0, width, height);

  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (b) => {
        if (b) resolve(b);
        else reject(new Error('No se pudo codificar la imagen en Canvas'));
      },
      mimeType,
      quality
    );
  });
}

/**
 * Smart Pre-Processor using OffscreenCanvas with RAM caching:
 * Optimizes image resolution & WebP encoding per role and phase,
 * while always preserving the untouched original in IndexedDB.
 */
export async function optimizeAssetForApi(
  asset: StoredAsset,
  role: ImageOptimizationRole,
  resolution: ResolutionMode,
  sendOriginalUncompressed: boolean,
  taskMode: RenderTaskMode = 'render'
): Promise<OptimizedImageResult> {
  const cacheKey = `${asset.id}:${role}:${resolution}:${taskMode}:${sendOriginalUncompressed ? 'orig' : 'opt'}`;
  const cached = optimizationCache.get(cacheKey);
  if (cached) return cached;

  if (sendOriginalUncompressed) {
    const base64 = await blobToBase64(asset.blob);
    const result: OptimizedImageResult = {
      cacheKey,
      base64,
      mimeType: asset.mimeType || 'image/png',
      width: asset.width,
      height: asset.height,
      originalBytes: asset.originalSizeBytes,
      optimizedBytes: asset.blob.size,
      savingsPercent: 0,
      estimatedInputTokens: estimateImageInputTokens(asset.width, asset.height),
      uncompressed: true,
    };
    optimizationCache.set(cacheKey, result);
    return result;
  }

  const spec = getTargetOptimizationSpec(role, resolution, taskMode);
  const targetDims = computeResizedDimensions(asset.width, asset.height, spec.maxLongSide);
  const decoded = await decodeImageBitmapOrElement(asset.blob);

  try {
    const optimizedBlob = await renderToBlob(
      decoded.source,
      targetDims.width,
      targetDims.height,
      spec.mimeType,
      spec.quality
    );
    const base64 = await blobToBase64(optimizedBlob);
    const optimizedBytes = optimizedBlob.size;
    const originalBytes = Math.max(1, asset.originalSizeBytes);
    const savingsPercent = Math.max(
      0,
      Math.round(((originalBytes - optimizedBytes) / originalBytes) * 100)
    );

    const result: OptimizedImageResult = {
      cacheKey,
      base64,
      mimeType: optimizedBlob.type || spec.mimeType,
      width: targetDims.width,
      height: targetDims.height,
      originalBytes,
      optimizedBytes,
      savingsPercent,
      estimatedInputTokens: estimateImageInputTokens(targetDims.width, targetDims.height),
      uncompressed: false,
    };
    optimizationCache.set(cacheKey, result);
    return result;
  } finally {
    decoded.cleanup();
  }
}

/**
 * 0-Token local Canvas dominant 5-color HEX extractor.
 * Quantizes RGB space into 5 perceptual clusters with minimum Euclidean distance separation.
 */
export async function extractDominantColors(blob: Blob, count = 5): Promise<string[]> {
  const decoded = await decodeImageBitmapOrElement(blob);
  const sampleSize = 64;

  try {
    let imageData: ImageData;
    if (typeof OffscreenCanvas !== 'undefined') {
      const c = new OffscreenCanvas(sampleSize, sampleSize);
      const ctx = c.getContext('2d');
      if (!ctx) return [];
      ctx.drawImage(decoded.source, 0, 0, sampleSize, sampleSize);
      imageData = ctx.getImageData(0, 0, sampleSize, sampleSize);
    } else {
      const c = document.createElement('canvas');
      c.width = sampleSize;
      c.height = sampleSize;
      const ctx = c.getContext('2d');
      if (!ctx) return [];
      ctx.drawImage(decoded.source, 0, 0, sampleSize, sampleSize);
      imageData = ctx.getImageData(0, 0, sampleSize, sampleSize);
    }

    const buckets = new Map<string, { r: number; g: number; b: number; count: number }>();
    const data = imageData.data;

    for (let i = 0; i < data.length; i += 4) {
      const a = data[i + 3];
      if (a < 128) continue;
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      // 24-level coarse quantization
      const qr = Math.round(r / 24) * 24;
      const qg = Math.round(g / 24) * 24;
      const qb = Math.round(b / 24) * 24;
      const key = `${qr},${qg},${qb}`;
      const bucket = buckets.get(key);
      if (bucket) {
        bucket.r += r;
        bucket.g += g;
        bucket.b += b;
        bucket.count += 1;
      } else {
        buckets.set(key, { r, g, b, count: 1 });
      }
    }

    const sorted = Array.from(buckets.values())
      .map((b) => ({
        r: Math.round(b.r / b.count),
        g: Math.round(b.g / b.count),
        b: Math.round(b.b / b.count),
        count: b.count,
      }))
      .sort((a, b) => b.count - a.count);

    const chosen: Array<{ r: number; g: number; b: number }> = [];
    const minDistSq = 42 * 42;

    for (const candidate of sorted) {
      if (chosen.length >= count) break;
      const tooClose = chosen.some((c) => {
        const dr = c.r - candidate.r;
        const dg = c.g - candidate.g;
        const db = c.b - candidate.b;
        return dr * dr + dg * dg + db * db < minDistSq;
      });
      if (!tooClose) {
        chosen.push(candidate);
      }
    }

    // Fill remaining if image was nearly monochromatic
    for (const candidate of sorted) {
      if (chosen.length >= count) break;
      const exists = chosen.some(
        (c) => c.r === candidate.r && c.g === candidate.g && c.b === candidate.b
      );
      if (!exists) chosen.push(candidate);
    }

    return chosen.map(({ r, g, b }) =>
      `#${[r, g, b].map((v) => Math.max(0, Math.min(255, v)).toString(16).padStart(2, '0')).join('').toUpperCase()}`
    );
  } finally {
    decoded.cleanup();
  }
}

/**
 * Converts an image Blob to Lossless PNG or High-Quality WEBP for export.
 */
export async function convertBlobForExport(
  blob: Blob,
  format: 'png' | 'webp'
): Promise<Blob> {
  const targetMime = format === 'png' ? 'image/png' : 'image/webp';
  if (blob.type === targetMime && format === 'png') {
    return blob;
  }
  const decoded = await decodeImageBitmapOrElement(blob);
  try {
    return await renderToBlob(
      decoded.source,
      decoded.width,
      decoded.height,
      targetMime,
      format === 'png' ? 1.0 : 0.94
    );
  } finally {
    decoded.cleanup();
  }
}

/**
 * Downscales any image Blob to <=512px WebP/JPEG (strictly 1 Gemini vision tile = 258 tokens)
 * for ultra-low-cost Vision AI analysis (e.g., video animation ideation).
 */
export async function optimizeBlobForVisionIdea(blob: Blob): Promise<{
  base64: string;
  mimeType: string;
  width: number;
  height: number;
  originalBytes: number;
  optimizedBytes: number;
  tokensSaved: number;
}> {
  const decoded = await decodeImageBitmapOrElement(blob);
  try {
    const origTokens = estimateImageInputTokens(decoded.width, decoded.height);
    const dims = computeResizedDimensions(decoded.width, decoded.height, 512);
    const optBlob = await renderToBlob(decoded.source, dims.width, dims.height, 'image/jpeg', 0.82);
    const base64 = await blobToBase64(optBlob);
    const optTokens = estimateImageInputTokens(dims.width, dims.height);
    return {
      base64,
      mimeType: optBlob.type || 'image/jpeg',
      width: dims.width,
      height: dims.height,
      originalBytes: blob.size,
      optimizedBytes: optBlob.size,
      tokensSaved: Math.max(0, origTokens - optTokens),
    };
  } finally {
    decoded.cleanup();
  }
}

/**
 * Generates a lightweight thumbnail Blob (default <= 360px) for fast HistoryFilmstrip rendering
 * without decoding full 4K/8K masters in the strip.
 */
export async function createThumbnailBlob(
  blob: Blob,
  maxLongSide = 360
): Promise<{ blob: Blob; width: number; height: number }> {
  const decoded = await decodeImageBitmapOrElement(blob);
  try {
    const dims = computeResizedDimensions(decoded.width, decoded.height, maxLongSide);
    const thumbBlob = await renderToBlob(
      decoded.source,
      dims.width,
      dims.height,
      'image/webp',
      0.82
    );
    return {
      blob: thumbBlob,
      width: dims.width,
      height: dims.height,
    };
  } finally {
    decoded.cleanup();
  }
}


