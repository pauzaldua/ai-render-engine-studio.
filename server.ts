import 'dotenv/config';
import crypto from 'crypto';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import { parseStructuredGeoGrounding } from './src/utils/archIntegrations';
import {
  DEFAULT_MODEL_ID,
  getModelProfile,
  MODEL_CATALOG,
  normalizeModelId,
  resolveAspectRatioForModel,
  resolveResolutionForModel,
  resolveThinkingLevelForModel,
} from './src/utils/modelCatalog';
import type {
  DenseMapType,
  RenderBackgroundMode,
  RenderTaskMode,
  ResolutionMode,
  ThinkingLevelKey,
} from './src/types/studio';

const PORT = 3000;
const app = express();

// Bounded in-memory caches (short session TTL) to avoid redundant paid AI / Maps calls
const MAX_CACHE_ENTRIES = 60;
function setBoundedCache<T>(map: Map<string, T>, key: string, value: T): void {
  if (map.size >= MAX_CACHE_ENTRIES) {
    const oldest = map.keys().next().value;
    if (oldest !== undefined) map.delete(oldest);
  }
  map.set(key, value);
}

function sha256Key(parts: string[]): string {
  const hash = crypto.createHash('sha256');
  for (const p of parts) hash.update(p);
  return hash.digest('hex');
}

const mapsGroundingCache = new Map<string, Record<string, unknown>>();
const mapsVisualCache = new Map<string, Record<string, unknown>>();
const animationIdeaCache = new Map<string, Record<string, unknown>>();
const pdfParseCache = new Map<string, Record<string, unknown>>();

function getGoogleMapsKey(): string | null {
  const key = (process.env.VITE_GOOGLE_MAPS_API_KEY || process.env.GOOGLE_MAPS_API_KEY || '').trim();
  return key || null;
}

app.use(express.json({ limit: '60mb' }));

interface RenderImagePayload {
  data: string;
  mimeType: string;
  indexLabel?: string;
  role?: 'base' | 'reference' | 'sitemap' | 'mask';
}

interface RenderRequestBody {
  model?: string;
  prompt?: string;
  aspectRatio?: string;
  imageSize?: ResolutionMode;
  thinkingLevel?: ThinkingLevelKey;
  task?: RenderTaskMode;
  background?: RenderBackgroundMode;
  denseMapType?: DenseMapType;
  useWebGrounding?: boolean;
  images?: RenderImagePayload[];
}

function getGenAIClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY_MISSING');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function getGenAIV1BetaClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY_MISSING');
  }
  return new GoogleGenAI({
    apiKey,
    apiVersion: 'v1beta',
    httpOptions: {
      timeout: 300_000,
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function mapThinkingLevel(level?: string): ThinkingLevel {
  switch (level) {
    case 'high':
      return ThinkingLevel.HIGH;
    case 'medium':
      return ThinkingLevel.MEDIUM;
    case 'low':
      return ThinkingLevel.LOW;
    case 'minimal':
    default:
      return ThinkingLevel.MINIMAL;
  }
}

function normalizeTaskMode(raw?: string): RenderTaskMode {
  switch (raw) {
    case 'upscale':
    case 'layer_decompose':
    case 'dense_maps':
    case 'svg_layering':
      return raw;
    default:
      return 'render';
  }
}

function normalizeBackgroundMode(raw?: string): RenderBackgroundMode {
  if (raw === 'opaque' || raw === 'transparent') return raw;
  return 'auto';
}

function parseResolutionInput(raw?: string): ResolutionMode {
  if (raw === '2K' || raw === '4K' || raw === '8K') return raw;
  return '1K';
}

app.get('/api/health', (_req, res) => {
  res.json({
    status: 'ok',
    apiKeyConfigured: Boolean(process.env.GEMINI_API_KEY),
    mapsKeyConfigured: Boolean(
      process.env.VITE_GOOGLE_MAPS_API_KEY || process.env.GOOGLE_MAPS_API_KEY
    ),
    defaultModel: DEFAULT_MODEL_ID,
    models: MODEL_CATALOG.map((m) => ({
      id: m.id,
      label: m.label,
      supportedResolutions: m.supportedResolutions,
      capabilities: m.capabilities,
    })),
  });
});

app.post('/api/render', async (req, res) => {
  const startedAt = Date.now();
  try {
    const body = req.body as RenderRequestBody;
    const rawModel = body.model?.trim() || DEFAULT_MODEL_ID;
    const modelProfile = getModelProfile(rawModel);
    const sdkModel = normalizeModelId(rawModel);
    const prompt = (body.prompt || '').trim();
    const images = Array.isArray(body.images)
      ? body.images.filter((img) => Boolean(img?.data && img?.mimeType))
      : [];

    const requestedTask = normalizeTaskMode(body.task);
    const requestedBackground = normalizeBackgroundMode(body.background);
    const requestedRes = parseResolutionInput(body.imageSize);
    const requestedThinking = (body.thinkingLevel || modelProfile.defaultThinkingLevel) as ThinkingLevelKey;
    const requestedWebGrounding = Boolean(body.useWebGrounding);

    const degradedParams: string[] = [];

    // Resolve model-safe resolution, aspect ratio, thinking level, and NB3 capabilities
    let imageSize = resolveResolutionForModel(requestedRes, sdkModel);
    if (imageSize !== requestedRes) {
      degradedParams.push(`imageSize:${requestedRes}->${imageSize}`);
    }

    let aspectRatio = resolveAspectRatioForModel(body.aspectRatio, sdkModel);
    if (body.aspectRatio && aspectRatio !== body.aspectRatio) {
      degradedParams.push(`aspectRatio:${body.aspectRatio}->${aspectRatio}`);
    }

    let thinkingLevel = resolveThinkingLevelForModel(requestedThinking, sdkModel);
    if (thinkingLevel !== requestedThinking) {
      degradedParams.push(`thinkingLevel:${requestedThinking}->${thinkingLevel}`);
    }

    let effectiveTask: RenderTaskMode = requestedTask;
    if (
      (requestedTask === 'upscale' && !modelProfile.capabilities.supportsUpscale) ||
      (requestedTask === 'layer_decompose' && !modelProfile.capabilities.supportsLayers) ||
      (requestedTask === 'dense_maps' && !modelProfile.capabilities.supportsDenseMaps) ||
      (requestedTask === 'svg_layering' && !modelProfile.capabilities.supportsSvg)
    ) {
      degradedParams.push(`task:${requestedTask}->render`);
      effectiveTask = 'render';
    }

    let effectiveBackground: RenderBackgroundMode = requestedBackground;
    if (effectiveBackground === 'transparent' && !modelProfile.capabilities.supportsAlpha) {
      degradedParams.push('background:transparent->auto');
      effectiveBackground = 'auto';
    }
    if (effectiveTask === 'layer_decompose' && effectiveBackground === 'transparent') {
      // Per NB3 spec: omit transparent background on layer_decompose so Layer 0 background is preserved
      degradedParams.push('background:omitted_for_layers');
      effectiveBackground = 'auto';
    }

    let effectiveWebGrounding =
      requestedWebGrounding &&
      modelProfile.capabilities.supportsWebGrounding &&
      effectiveTask !== 'upscale' &&
      effectiveTask !== 'svg_layering';
    if (requestedWebGrounding && !effectiveWebGrounding) {
      degradedParams.push('googleSearch:disabled');
    }

    if (effectiveTask !== 'upscale' && !prompt) {
      res.status(400).json({
        error: 'El prompt compilado está vacío.',
        code: 'INVALID_PROMPT',
      });
      return;
    }

    if (images.length === 0) {
      res.status(400).json({
        error: 'Se requiere al menos el Render Base ([Image 1]) para iniciar el renderizado.',
        code: 'MISSING_BASE_IMAGE',
      });
      return;
    }

    let outputBase64: string | null = null;
    let outputMimeType = 'image/png';
    const returnedLayers: Array<{ base64: string; mimeType: string; label: string }> = [];
    let svgContent: string | null = null;
    const textNotes: string[] = [];
    let finishReason: string | null = 'STOP';
    let promptTokenCount = 0;
    let candidatesTokenCount = 0;
    let thoughtsTokenCount = 0;
    let totalTokenCount = 0;

    if (modelProfile.apiMode === 'interactions_v1beta') {
      // ==================== GEMINI NANO BANANA 3 (v1beta Interactions API) ====================
      const aiBeta = getGenAIV1BetaClient();

      if (effectiveTask === 'upscale' && imageSize === '1K') {
        imageSize = '2K';
        degradedParams.push('upscale_imageSize:1K->2K');
      }

      const hasMaskPayload = images.some(
        (img) => img.role === 'mask' || (img.indexLabel || '').toLowerCase().includes('mask')
      );

      // Build v1beta Interactions input blocks
      const inputBlocks: Array<Record<string, unknown>> = [];
      for (let i = 0; i < images.length; i++) {
        const img = images[i];
        const isMask =
          img.role === 'mask' || (img.indexLabel || '').toLowerCase().includes('mask');
        const isBase = i === 0 || img.role === 'base';

        // Upscale mode accepts 1..14 image blocks (base image only for clean archviz upscaling)
        if (effectiveTask === 'upscale' && !isBase && i >= 14) continue;

        const block: Record<string, unknown> = {
          type: 'image',
          data: img.data,
          mime_type: img.mimeType,
        };

        // Hard mask edit annotations on NB3 v1beta when surgical mask is active
        if (hasMaskPayload && (effectiveTask === 'render' || effectiveTask === 'dense_maps')) {
          if (isBase) {
            block.annotations = [{ type: 'image_metadata', reference_type: 'base_image' }];
          } else if (isMask) {
            block.annotations = [{ type: 'image_metadata', reference_type: 'mask' }];
          }
        }

        inputBlocks.push(block);
      }

      // Per NB3 spec: upscale sends ONLY image blocks and NO text block
      if (effectiveTask !== 'upscale' && prompt) {
        inputBlocks.push({ type: 'text', text: prompt });
      }

      // Mutable request flags for explicit per-parameter degradation retries
      let useTaskConfig = effectiveTask === 'upscale' || effectiveTask === 'svg_layering';
      let useThinking = true;
      let useBackground = effectiveBackground !== 'auto' && effectiveTask !== 'upscale';
      let useAspectRatio = effectiveTask !== 'upscale';
      let useTools = effectiveWebGrounding;
      let forcePngMime =
        effectiveBackground === 'transparent' || effectiveTask === 'layer_decompose';
      let currentThinking: ThinkingLevelKey =
        effectiveTask === 'layer_decompose'
          ? 'high'
          : effectiveTask === 'svg_layering'
            ? 'medium'
            : thinkingLevel;
      let currentSize: ResolutionMode = imageSize;
      let currentRatio = aspectRatio;

      const buildNb3Payload = (): Record<string, unknown> => {
        const responseFormat: Record<string, unknown> = {
          type: 'image',
          image_size: currentSize,
        };
        if (useAspectRatio && currentRatio) {
          responseFormat.aspect_ratio = currentRatio;
        }
        if (useBackground && effectiveBackground !== 'auto') {
          responseFormat.background = effectiveBackground;
        }
        if (forcePngMime) {
          responseFormat.mime_type = 'image/png';
        }

        const genConfig: Record<string, unknown> = {};
        if (useThinking && effectiveTask !== 'upscale') {
          genConfig.thinking_level = currentThinking;
        }
        if (useTaskConfig) {
          if (effectiveTask === 'upscale') {
            genConfig.image_config = { task: 'upscale' };
          } else if (effectiveTask === 'svg_layering') {
            genConfig.image_config = { task: 'svg_layering' };
          }
        }

        const payload: Record<string, unknown> = {
          model: sdkModel,
          input:
            effectiveTask === 'upscale' && !useTaskConfig
              ? [...inputBlocks, { type: 'text', text: prompt || `Upscale architectural render faithfully to ${currentSize} with ultra-sharp micro-detail.` }]
              : inputBlocks,
          response_format: responseFormat,
          store: false,
        };
        if (Object.keys(genConfig).length > 0) {
          payload.generation_config = genConfig;
        }
        if (useTools) {
          payload.tools = [
            {
              type: 'google_search',
              search_types: ['web_search', 'image_search'],
            },
          ];
        }
        return payload;
      };

      let interaction: Record<string, unknown> | null = null;
      const maxFallbackAttempts = 4;

      for (let attempt = 0; attempt < maxFallbackAttempts; attempt++) {
        try {
          interaction = (await aiBeta.interactions.create(
            buildNb3Payload() as never,
            { timeout: 300_000 } as never
          )) as unknown as Record<string, unknown>;
          break;
        } catch (err: unknown) {
          const msg = err instanceof Error ? err.message : String(err);
          const lower = msg.toLowerCase();
          let degradedAny = false;

          if (useTools && (lower.includes('google_search') || lower.includes('search_types') || lower.includes('tools'))) {
            useTools = false;
            degradedParams.push('googleSearch');
            degradedAny = true;
          }
          if (useBackground && (lower.includes('background') || lower.includes('mime_type'))) {
            useBackground = false;
            forcePngMime = false;
            degradedParams.push('background');
            degradedAny = true;
          }
          if (useTaskConfig && (lower.includes('image_config') || lower.includes('task') || lower.includes('upscale') || lower.includes('svg_layering'))) {
            useTaskConfig = false;
            degradedParams.push(`task:${effectiveTask}`);
            degradedAny = true;
          }
          if (useThinking && (lower.includes('thinking') || lower.includes('thinking_level'))) {
            useThinking = false;
            degradedParams.push('thinkingConfig');
            degradedAny = true;
          }
          if (useAspectRatio && (lower.includes('aspect_ratio') || lower.includes('aspectratio'))) {
            if (currentRatio !== '16:9') {
              degradedParams.push(`aspectRatio:${currentRatio}->16:9`);
              currentRatio = '16:9';
            } else {
              useAspectRatio = false;
              degradedParams.push('aspectRatio');
            }
            degradedAny = true;
          }
          if (currentSize === '8K' && (lower.includes('8k') || lower.includes('image_size') || lower.includes('2k'))) {
            currentSize = '4K';
            degradedParams.push('imageSize:8K->4K');
            degradedAny = true;
          }

          if (!degradedAny || attempt === maxFallbackAttempts - 1) {
            throw err;
          }
        }
      }

      imageSize = currentSize;
      aspectRatio = currentRatio;
      effectiveWebGrounding = useTools;

      // Collect all outputs across model_output steps (raster images, layers, SVG, text notes)
      const rasterBlocks: Array<{ data: string; mimeType: string }> = [];
      const steps = Array.isArray(interaction?.steps)
        ? (interaction.steps as Array<Record<string, unknown>>)
        : [];

      for (const step of steps) {
        if (step.type !== 'model_output') continue;
        const content = Array.isArray(step.content)
          ? (step.content as Array<Record<string, unknown>>)
          : [];
        for (const block of content) {
          if (block.type === 'image' && typeof block.data === 'string' && block.data.length > 0) {
            const mime = typeof block.mime_type === 'string' ? block.mime_type : 'image/png';
            if (mime.includes('svg')) {
              try {
                svgContent = Buffer.from(block.data, 'base64').toString('utf-8');
              } catch {
                // Ignore malformed svg base64
              }
            } else {
              rasterBlocks.push({ data: block.data, mimeType: mime });
            }
          } else if (block.type === 'text' && typeof block.text === 'string' && block.text.trim()) {
            textNotes.push(block.text.trim());
          }
        }
      }

      // Fallback to interaction.output_image convenience accessor if steps had no raster block
      const directOut = interaction?.output_image as
        | { data?: string; mime_type?: string }
        | undefined;
      if (rasterBlocks.length === 0 && directOut?.data) {
        const mime = directOut.mime_type || 'image/png';
        if (mime.includes('svg') && !svgContent) {
          svgContent = Buffer.from(directOut.data, 'base64').toString('utf-8');
        } else if (!mime.includes('svg')) {
          rasterBlocks.push({ data: directOut.data, mimeType: mime });
        }
      }

      if (rasterBlocks.length > 0) {
        outputBase64 = rasterBlocks[0].data;
        outputMimeType = rasterBlocks[0].mimeType;
        if (rasterBlocks.length > 1 || effectiveTask === 'layer_decompose') {
          rasterBlocks.forEach((blk, idx) => {
            returnedLayers.push({
              base64: blk.data,
              mimeType: blk.mimeType,
              label: idx === 0 ? 'Fondo (Layer 0)' : `Capa ${idx}`,
            });
          });
        }
      } else if (svgContent) {
        // If SVG mode returned SVG without raster preview, encode SVG as primary data too
        outputBase64 = Buffer.from(svgContent, 'utf-8').toString('base64');
        outputMimeType = 'image/svg+xml';
      }

      finishReason = typeof interaction?.status === 'string' ? interaction.status.toUpperCase() : 'STOP';

      const usageRaw = (interaction?.usage ?? interaction?.usageMetadata ?? {}) as Record<
        string,
        unknown
      >;
      promptTokenCount = Number(
        usageRaw.total_input_tokens ?? usageRaw.input_tokens ?? usageRaw.promptTokenCount ?? 0
      );
      thoughtsTokenCount = Number(
        usageRaw.total_thought_tokens ?? usageRaw.thought_tokens ?? usageRaw.thoughtsTokenCount ?? 0
      );
      candidatesTokenCount = Number(
        usageRaw.total_output_tokens ??
          usageRaw.output_tokens ??
          usageRaw.candidatesTokenCount ??
          0
      );
      totalTokenCount = Number(
        usageRaw.total_tokens ??
          usageRaw.totalTokenCount ??
          promptTokenCount + candidatesTokenCount + thoughtsTokenCount
      );
    } else {
      // ==================== LEGACY NANO BANANA 2.1 / STANDARD generateContent ====================
      const ai = getGenAIClient();

      const parts: Array<
        | { inlineData: { data: string; mimeType: string } }
        | { text: string }
      > = [];

      for (const img of images) {
        parts.push({
          inlineData: {
            data: img.data,
            mimeType: img.mimeType,
          },
        });
      }
      parts.push({ text: prompt });

      let useThinking = true;
      let currentRatio = aspectRatio;
      let useSearchTool = effectiveWebGrounding;

      const buildLegacyConfig = (): Record<string, unknown> => {
        const cfg: Record<string, unknown> = {
          responseModalities: ['IMAGE'],
          imageConfig: {
            aspectRatio: currentRatio,
            imageSize,
          },
        };
        if (useThinking) {
          cfg.thinkingConfig = {
            thinkingLevel: mapThinkingLevel(thinkingLevel),
          };
        }
        if (useSearchTool) {
          cfg.tools = [{ googleSearch: {} }];
        }
        return cfg;
      };

      let response: Awaited<ReturnType<typeof ai.models.generateContent>> | null = null;
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          response = await ai.models.generateContent({
            model: sdkModel,
            contents: { parts },
            config: buildLegacyConfig() as never,
          });
          break;
        } catch (err: unknown) {
          const msg = err instanceof Error ? err.message : String(err);
          const lower = msg.toLowerCase();
          let degradedAny = false;

          if (useThinking && (lower.includes('thinking') || lower.includes('thinkinglevel'))) {
            useThinking = false;
            degradedParams.push('thinkingConfig');
            degradedAny = true;
          }
          if (currentRatio !== '4:3' && (lower.includes('aspectratio') || lower.includes('aspect_ratio'))) {
            degradedParams.push(`aspectRatio:${currentRatio}->4:3`);
            currentRatio = '4:3';
            degradedAny = true;
          }
          if (useSearchTool && (lower.includes('googlesearch') || lower.includes('tools'))) {
            useSearchTool = false;
            degradedParams.push('googleSearch');
            degradedAny = true;
          }
          if (!degradedAny || attempt === 2) {
            throw err;
          }
        }
      }

      aspectRatio = currentRatio;
      effectiveWebGrounding = useSearchTool;

      const candidateParts = response?.candidates?.[0]?.content?.parts ?? [];
      for (const part of candidateParts) {
        if (part.inlineData?.data && !outputBase64) {
          outputBase64 = part.inlineData.data;
          outputMimeType = part.inlineData.mimeType ?? 'image/png';
        } else if (part.text) {
          textNotes.push(part.text);
        }
      }

      finishReason = response?.candidates?.[0]?.finishReason ?? 'STOP';
      const usage = response?.usageMetadata ?? {};
      promptTokenCount = Number(usage.promptTokenCount ?? 0);
      candidatesTokenCount = Number(usage.candidatesTokenCount ?? 0);
      thoughtsTokenCount = Number(usage.thoughtsTokenCount ?? 0);
      totalTokenCount = Number(
        usage.totalTokenCount ?? promptTokenCount + candidatesTokenCount + thoughtsTokenCount
      );
    }

    if (!outputBase64) {
      res.status(502).json({
        error: 'El modelo no devolvió ninguna imagen en la respuesta.',
        code: 'NO_IMAGE_RETURNED',
        modelNotes: textNotes.join('\n'),
        finishReason,
      });
      return;
    }

    const fallbackNote =
      degradedParams.length > 0
        ? `Parámetros ajustados automáticamente (${degradedParams.join(', ')}).`
        : null;

    const latencyMs = Date.now() - startedAt;

    res.json({
      imageBase64: outputBase64,
      mimeType: outputMimeType,
      ...(returnedLayers.length > 0 ? { layers: returnedLayers } : {}),
      ...(svgContent ? { svgContent } : {}),
      model: rawModel,
      sdkModel,
      latencyMs,
      usageMetadata: {
        promptTokenCount,
        candidatesTokenCount,
        thoughtsTokenCount,
        totalTokenCount,
      },
      diagnostics: {
        response_modalities: ['IMAGE'],
        imageConfig: { aspectRatio, imageSize },
        thinking_level: thinkingLevel,
        inputImagesCount: images.length,
        fallbackNote,
        degradedParams,
        taskMode: effectiveTask,
        backgroundMode: effectiveBackground,
        webGroundingUsed: effectiveWebGrounding,
        layersCount: returnedLayers.length,
        hasSvg: Boolean(svgContent),
        apiMode: modelProfile.apiMode,
        finishReason,
        textNotes: textNotes.length > 0 ? textNotes.join('\n') : null,
      },
    });
  } catch (err: unknown) {
    const latencyMs = Date.now() - startedAt;
    const rawMsg = err instanceof Error ? err.message : String(err);

    if (rawMsg === 'GEMINI_API_KEY_MISSING') {
      res.status(503).json({
        error: 'No se encontró GEMINI_API_KEY en el entorno del servidor.',
        code: 'API_KEY_MISSING',
        hint: 'Configura o selecciona una clave API con facturación habilitada en Settings > Secrets.',
        latencyMs,
      });
      return;
    }

    let status = 500;
    let code = 'RENDER_ERROR';
    let hint = 'Verifica el modelo seleccionado o los parámetros de imagen en la consola de diagnóstico.';

    if (rawMsg.includes('403') || rawMsg.includes('PERMISSION_DENIED')) {
      status = 403;
      code = 'PERMISSION_DENIED';
      hint = 'Verifica tu clave API de pago en Settings > Secrets.';
    } else if (rawMsg.includes('429') || rawMsg.includes('RESOURCE_EXHAUSTED')) {
      status = 429;
      code = 'RESOURCE_EXHAUSTED';
      hint = 'Cuota excedida. Asegúrate de usar una clave API de pago en Settings > Secrets o espera unos segundos.';
    } else if (rawMsg.includes('404') || rawMsg.includes('NOT_FOUND')) {
      status = 404;
      code = 'MODEL_NOT_FOUND';
      hint = 'El identificador de modelo no es válido o no está disponible. Prueba con gemini-nano-banana-3 o gemini-nano-banana-2.1.';
    } else if (rawMsg.includes('400') || rawMsg.includes('API_KEY_INVALID')) {
      status = 400;
      code = 'BAD_REQUEST';
      hint = 'Revisa los parámetros de entrada (ej. 8K Upscale requiere base >=2K) o tu clave API en Settings > Secrets.';
    }

    res.status(status).json({
      error: rawMsg,
      code,
      hint,
      latencyMs,
    });
  }
});

/**
 * Google Maps Grounding Endpoint (gemini-4-hydrogen + googleMaps tool).
 * Extracts ultra-compact structured ArchViz site parameters (solar, setting, climate/flora, local architecture, light, English render directive)
 * without responseSchema (prohibited with googleMaps tool) + coordinate caching.
 */
app.post('/api/maps/grounding', async (req, res) => {
  const startedAt = Date.now();
  try {
    const { lat, lng, locationLabel, focusQuery, forceRefresh } = req.body as {
      lat?: number;
      lng?: number;
      locationLabel?: string;
      focusQuery?: string;
      forceRefresh?: boolean;
    };

    if (typeof lat !== 'number' || typeof lng !== 'number' || !Number.isFinite(lat) || !Number.isFinite(lng)) {
      res.status(400).json({
        error: 'Coordenadas geográficas (lat, lng) inválidas.',
        code: 'INVALID_COORDINATES',
      });
      return;
    }

    const labelText = (locationLabel || '').trim() || `Coordenadas ${lat.toFixed(5)}, ${lng.toFixed(5)}`;
    const userFocus = (focusQuery || '').trim();
    const cacheKey = `${lat.toFixed(4)},${lng.toFixed(4)}:${userFocus.toLowerCase().slice(0, 80)}`;

    if (!forceRefresh && mapsGroundingCache.has(cacheKey)) {
      const cached = mapsGroundingCache.get(cacheKey)!;
      const savedTok = Number(
        ((cached.usageMetadata as { totalTokenCount?: number } | undefined)?.totalTokenCount) || 520
      );
      res.json({
        ...cached,
        cacheHit: true,
        tokensSaved: savedTok,
        usageMetadata: {
          promptTokenCount: 0,
          candidatesTokenCount: 0,
          thoughtsTokenCount: 0,
          totalTokenCount: 0,
        },
        latencyMs: Date.now() - startedAt,
      });
      return;
    }

    const ai = getGenAIClient();

    const prompt = [
      `ArchViz site analyst. Analyze real site at ${labelText} (${lat.toFixed(5)}, ${lng.toFixed(5)}).`,
      userFocus ? `Focus: ${userFocus}` : '',
      `Reply ONLY with these 6 concise single-line fields (no intro, no extra bullets):`,
      `SOLAR: <orientación solar dominante y exposición en <=10 palabras, español>`,
      `ENTORNO: <urbano/rural/costero/montaña y densidad en <=10 palabras, español>`,
      `CLIMA_FLORA: <clima y 3-4 especies vegetales autóctonas en <=12 palabras, español>`,
      `ARQUITECTURA: <estilo arquitectónico local y 2-3 materiales típicos en <=12 palabras, español>`,
      `LUZ: <calidad de luz natural y atmósfera típica en <=10 palabras, español>`,
      `DIRECTRIZ_EN: <ultra-compact English ArchViz render directive <=130 chars covering flora, soil, local materials & natural light>`,
    ]
      .filter(Boolean)
      .join('\n');

    const response = await ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: prompt,
      config: {
        tools: [{ googleMaps: {} }],
        toolConfig: {
          retrievalConfig: {
            latLng: {
              latitude: lat,
              longitude: lng,
            },
          },
        },
      },
    });

    const rawText = (response.text || '').trim();
    const structured = parseStructuredGeoGrounding(rawText, lat, lng);
    const analysisMarkdown = [
      `Entorno: ${structured.environmentType}`,
      `Orientación solar: ${structured.solarOrientation}`,
      `Clima y flora: ${structured.climateVegetation}`,
      `Arquitectura local: ${structured.localArchStyle}`,
      `Luz natural: ${structured.naturalLight}`,
    ].join('\n');

    const groundingMetadata = response.candidates?.[0]?.groundingMetadata ?? null;
    const usage = response.usageMetadata ?? {};
    const promptTokenCount = Number(usage.promptTokenCount ?? 0);
    const candidatesTokenCount = Number(usage.candidatesTokenCount ?? 0);
    const thoughtsTokenCount = Number(usage.thoughtsTokenCount ?? 0);
    const totalTokenCount = Number(
      usage.totalTokenCount ?? promptTokenCount + candidatesTokenCount + thoughtsTokenCount
    );

    const payload = {
      analysisMarkdown,
      structured,
      groundingMetadata,
      cacheHit: false,
      tokensSaved: 0,
      usageMetadata: {
        promptTokenCount,
        candidatesTokenCount,
        thoughtsTokenCount,
        totalTokenCount,
      },
    };
    setBoundedCache(mapsGroundingCache, cacheKey, payload);

    res.json({
      ...payload,
      latencyMs: Date.now() - startedAt,
    });
  } catch (err: unknown) {
    const rawMsg = err instanceof Error ? err.message : String(err);
    const status = rawMsg === 'GEMINI_API_KEY_MISSING' ? 503 : 500;
    res.status(status).json({
      error: rawMsg,
      hint: 'Verifica que GEMINI_API_KEY esté configurada y activa en Settings > Secrets.',
      latencyMs: Date.now() - startedAt,
    });
  }
});

/**
 * Google Maps Static API server-side proxy for clean visual captures (satellite / terrain / hybrid)
 * without browser CORS errors or exposing keys in image URLs.
 */
app.post('/api/maps/static-view', async (req, res) => {
  try {
    const { lat, lng, zoom, mapType } = req.body as {
      lat?: number;
      lng?: number;
      zoom?: number;
      mapType?: 'satellite' | 'terrain' | 'hybrid' | 'roadmap';
    };

    if (typeof lat !== 'number' || typeof lng !== 'number' || !Number.isFinite(lat) || !Number.isFinite(lng)) {
      res.status(400).json({ error: 'Coordenadas inválidas para captura de mapa.' });
      return;
    }

    const apiKey = getGoogleMapsKey();
    if (!apiKey) {
      res.status(503).json({
        error: 'Clave de Google Maps no configurada en el servidor.',
        code: 'MAPS_KEY_MISSING',
      });
      return;
    }

    const safeZoom = Math.max(10, Math.min(20, Math.round(Number(zoom) || 17)));
    const safeType =
      mapType === 'terrain' || mapType === 'hybrid' || mapType === 'roadmap'
        ? mapType
        : 'satellite';

    const cacheKey = `static:${lat.toFixed(5)},${lng.toFixed(5)}:${safeZoom}:${safeType}`;
    if (mapsVisualCache.has(cacheKey)) {
      res.json({ ...mapsVisualCache.get(cacheKey)!, cacheHit: true });
      return;
    }

    const params = new URLSearchParams({
      center: `${lat.toFixed(6)},${lng.toFixed(6)}`,
      zoom: String(safeZoom),
      size: '640x360',
      scale: '2',
      maptype: safeType,
      format: 'jpg',
      key: apiKey,
    });

    const url = `https://maps.googleapis.com/maps/api/staticmap?${params.toString()}`;
    const resp = await fetch(url);
    if (!resp.ok) {
      res.status(resp.status === 403 ? 403 : 502).json({
        error: `Maps Static API respondió con estado ${resp.status}. Asegúrate de tener habilitada Maps Static API en tu proyecto de Google Cloud.`,
        code: 'MAPS_STATIC_ERROR',
      });
      return;
    }

    const buf = Buffer.from(await resp.arrayBuffer());
    const mimeType = resp.headers.get('content-type') || 'image/jpeg';
    const result = {
      imageBase64: buf.toString('base64'),
      mimeType,
      mapType: safeType,
      zoom: safeZoom,
      cacheHit: false,
    };
    setBoundedCache(mapsVisualCache, cacheKey, result);
    res.json(result);
  } catch (err: unknown) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'No se pudo capturar la vista de Google Maps.',
    });
  }
});

/**
 * Google Street View Static API server-side proxy.
 * Checks free `/streetview/metadata` first so missing imagery never consumes a Street View image credit.
 */
app.post('/api/maps/streetview', async (req, res) => {
  try {
    const { lat, lng, heading, pitch, fov } = req.body as {
      lat?: number;
      lng?: number;
      heading?: number;
      pitch?: number;
      fov?: number;
    };

    if (typeof lat !== 'number' || typeof lng !== 'number' || !Number.isFinite(lat) || !Number.isFinite(lng)) {
      res.status(400).json({ error: 'Coordenadas inválidas para captura Street View.' });
      return;
    }

    const apiKey = getGoogleMapsKey();
    if (!apiKey) {
      res.status(503).json({
        error: 'Clave de Google Maps no configurada en el servidor.',
        code: 'MAPS_KEY_MISSING',
      });
      return;
    }

    const safeHeading = ((Math.round(Number(heading) || 0) % 360) + 360) % 360;
    const safePitch = Math.max(-45, Math.min(45, Math.round(Number(pitch) || 5)));
    const safeFov = Math.max(40, Math.min(100, Math.round(Number(fov) || 85)));

    const cacheKey = `sv:${lat.toFixed(5)},${lng.toFixed(5)}:${safeHeading}:${safePitch}:${safeFov}`;
    if (mapsVisualCache.has(cacheKey)) {
      res.json({ ...mapsVisualCache.get(cacheKey)!, cacheHit: true });
      return;
    }

    // Step 1: Free metadata availability check
    const metaParams = new URLSearchParams({
      location: `${lat.toFixed(6)},${lng.toFixed(6)}`,
      radius: '80',
      source: 'outdoor',
      key: apiKey,
    });
    const metaResp = await fetch(
      `https://maps.googleapis.com/maps/api/streetview/metadata?${metaParams.toString()}`
    );
    if (!metaResp.ok) {
      res.status(metaResp.status === 403 ? 403 : 502).json({
        error: `Street View Metadata respondió con estado ${metaResp.status}. Verifica que Street View Static API esté habilitada.`,
      });
      return;
    }
    const metaJson = (await metaResp.json()) as {
      status?: string;
      pano_id?: string;
      date?: string;
      copyright?: string;
    };
    if (metaJson.status !== 'OK') {
      res.json({
        available: false,
        status: metaJson.status || 'ZERO_RESULTS',
        message: 'No hay cobertura Street View exterior a menos de 80 m de esta parcela.',
      });
      return;
    }

    // Step 2: Fetch clean Street View image (640x360 = 16:9, <=1 tile after 768px WebP)
    const imgParams = new URLSearchParams({
      size: '640x360',
      location: `${lat.toFixed(6)},${lng.toFixed(6)}`,
      heading: String(safeHeading),
      pitch: String(safePitch),
      fov: String(safeFov),
      source: 'outdoor',
      return_error_code: 'true',
      key: apiKey,
    });
    const imgResp = await fetch(
      `https://maps.googleapis.com/maps/api/streetview?${imgParams.toString()}`
    );
    if (!imgResp.ok) {
      res.status(502).json({
        error: `Street View Static API devolvió estado ${imgResp.status}.`,
      });
      return;
    }

    const buf = Buffer.from(await imgResp.arrayBuffer());
    const mimeType = imgResp.headers.get('content-type') || 'image/jpeg';
    const result = {
      available: true,
      imageBase64: buf.toString('base64'),
      mimeType,
      heading: safeHeading,
      date: metaJson.date || null,
      copyright: metaJson.copyright || 'Google Street View',
      cacheHit: false,
    };
    setBoundedCache(mapsVisualCache, cacheKey, result);
    res.json(result);
  } catch (err: unknown) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'No se pudo obtener la vista de Street View.',
    });
  }
});

interface OmniVideoOutput {
  data?: string;
  mime_type?: string;
  uri?: string;
}

interface ExtractedUsage {
  promptTokenCount: number;
  candidatesTokenCount: number;
  thoughtsTokenCount: number;
  totalTokenCount: number;
}

function extractUsageFromInteraction(interaction: unknown): ExtractedUsage | null {
  if (!interaction || typeof interaction !== 'object') return null;
  const obj = interaction as Record<string, unknown>;
  const raw = (obj.usage ?? obj.usage_metadata ?? obj.usageMetadata) as
    | Record<string, unknown>
    | undefined;
  if (!raw || typeof raw !== 'object') return null;

  const promptTokenCount = Number(
    raw.total_input_tokens ?? raw.input_tokens ?? raw.prompt_token_count ?? raw.promptTokenCount ?? 0
  );
  const candidatesTokenCount = Number(
    raw.total_output_tokens ??
      raw.output_tokens ??
      raw.candidates_token_count ??
      raw.candidatesTokenCount ??
      0
  );
  const thoughtsTokenCount = Number(
    raw.total_thought_tokens ??
      raw.thought_tokens ??
      raw.thoughts_token_count ??
      raw.thoughtsTokenCount ??
      0
  );
  const totalTokenCount = Number(
    raw.total_tokens ??
      raw.total_token_count ??
      raw.totalTokenCount ??
      promptTokenCount + candidatesTokenCount + thoughtsTokenCount
  );

  if (promptTokenCount === 0 && candidatesTokenCount === 0 && totalTokenCount === 0) {
    return null;
  }

  return {
    promptTokenCount,
    candidatesTokenCount,
    thoughtsTokenCount,
    totalTokenCount,
  };
}

function extractVideoFromInteraction(interaction: unknown): OmniVideoOutput | null {
  if (!interaction || typeof interaction !== 'object') return null;
  const obj = interaction as Record<string, unknown>;

  const direct = obj.output_video as OmniVideoOutput | undefined;
  if (direct && (direct.data || direct.uri)) {
    return direct;
  }

  const outputs = Array.isArray(obj.outputs) ? obj.outputs : [];
  for (const item of outputs) {
    if (item && typeof item === 'object') {
      const rec = item as Record<string, unknown>;
      if (rec.type === 'video' && (typeof rec.data === 'string' || typeof rec.uri === 'string')) {
        return {
          data: typeof rec.data === 'string' ? rec.data : undefined,
          mime_type: typeof rec.mime_type === 'string' ? rec.mime_type : 'video/mp4',
          uri: typeof rec.uri === 'string' ? rec.uri : undefined,
        };
      }
    }
  }

  const steps = Array.isArray(obj.steps) ? obj.steps : [];
  for (const step of steps) {
    if (step && typeof step === 'object') {
      const content = Array.isArray((step as Record<string, unknown>).content)
        ? ((step as Record<string, unknown>).content as Array<Record<string, unknown>>)
        : [];
      for (const c of content) {
        if (c.type === 'video' && (typeof c.data === 'string' || typeof c.uri === 'string')) {
          return {
            data: typeof c.data === 'string' ? c.data : undefined,
            mime_type: typeof c.mime_type === 'string' ? c.mime_type : 'video/mp4',
            uri: typeof c.uri === 'string' ? c.uri : undefined,
          };
        }
      }
    }
  }

  return null;
}

async function hydrateVideoBase64IfUriOnly(videoPart: OmniVideoOutput | null): Promise<{
  videoBase64: string | null;
  videoUri: string | null;
  mimeType: string;
}> {
  if (!videoPart) {
    return { videoBase64: null, videoUri: null, mimeType: 'video/mp4' };
  }
  const mimeType = videoPart.mime_type || 'video/mp4';
  if (videoPart.data) {
    return { videoBase64: videoPart.data, videoUri: videoPart.uri ?? null, mimeType };
  }
  if (videoPart.uri && process.env.GEMINI_API_KEY) {
    try {
      const downloadResp = await fetch(videoPart.uri, {
        headers: { 'x-goog-api-key': process.env.GEMINI_API_KEY },
      });
      if (downloadResp.ok) {
        const arrBuf = await downloadResp.arrayBuffer();
        const b64 = Buffer.from(arrBuf).toString('base64');
        const ct = downloadResp.headers.get('content-type') || mimeType;
        return { videoBase64: b64, videoUri: videoPart.uri, mimeType: ct };
      }
    } catch {
      // Fallback to returning the URI directly if download fails
    }
  }
  return { videoBase64: null, videoUri: videoPart.uri ?? null, mimeType };
}

function parseSafeVideoDuration(
  rawDuration: unknown,
  maxSeconds: number
): { durationStr: string; durationSeconds: number } {
  const num =
    typeof rawDuration === 'number'
      ? rawDuration
      : typeof rawDuration === 'string'
        ? Number(rawDuration.replace(/s$/i, ''))
        : 5;
  const clamped = Number.isFinite(num)
    ? Math.max(3, Math.min(maxSeconds, Math.round(num)))
    : 5;
  return { durationStr: `${clamped}s`, durationSeconds: clamped };
}

function parseSafeVideoResolution(rawRes: unknown): '360p' | '720p' | '1080p' | '4k' {
  if (rawRes === '360p' || rawRes === '720p' || rawRes === '1080p' || rawRes === '4k') {
    return rawRes;
  }
  return '720p';
}

/**
 * Multimodal Vision Endpoint (`gemini-3.1-flash-lite` + ThinkingLevel.MINIMAL + SHA-256 cache):
 * Ultra-low-token vision analysis of a 512px architectural image to craft a bespoke camera animation idea.
 */
app.post('/api/image/animation-idea', async (req, res) => {
  const startedAt = Date.now();
  try {
    const { imageBase64, mimeType, lightingScenario, focalLength, siteLabel } = req.body as {
      imageBase64?: string;
      mimeType?: string;
      lightingScenario?: string;
      focalLength?: string;
      siteLabel?: string;
    };

    if (!imageBase64) {
      res.status(400).json({ error: 'Se requiere la imagen renderizada para generar su idea de animación.' });
      return;
    }

    const cacheKey = sha256Key([
      imageBase64.slice(0, 4096),
      String(imageBase64.length),
      lightingScenario || '',
      focalLength || '',
      siteLabel || '',
    ]);
    if (animationIdeaCache.has(cacheKey)) {
      const cached = animationIdeaCache.get(cacheKey)!;
      const savedTok = Number(
        ((cached.usageMetadata as { totalTokenCount?: number } | undefined)?.totalTokenCount) || 560
      );
      res.json({
        ...cached,
        cacheHit: true,
        tokensSaved: savedTok,
        usageMetadata: {
          promptTokenCount: 0,
          candidatesTokenCount: 0,
          thoughtsTokenCount: 0,
          totalTokenCount: 0,
        },
        latencyMs: Date.now() - startedAt,
      });
      return;
    }

    const ai = getGenAIClient();
    const ctx = [lightingScenario, focalLength, siteLabel].filter(Boolean).join(' · ');

    const instruction = [
      'ArchViz DoP. Inspect this architectural image (materials, water, foliage, lighting, glazing).',
      ctx ? `Context: ${ctx}.` : '',
      'Return JSON in Spanish:',
      '- sceneDescription: 1-2 short technical sentences describing visible architectural elements.',
      '- videoIdeaPrompt: 2 sentences cinematic camera & subtle physics animation prompt preserving strict geometry.',
      '- recommendedPresetId: one of "dolly-lateral"|"drone-reveal"|"golden-light-shift"|"push-in-glazing".',
    ]
      .filter(Boolean)
      .join('\n');

    const response = await ai.models.generateContent({
      model: 'gemini-3.1-flash-lite',
      contents: {
        parts: [
          {
            inlineData: {
              mimeType: mimeType || 'image/jpeg',
              data: imageBase64,
            },
          },
          { text: instruction },
        ],
      },
      config: {
        thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL },
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            sceneDescription: { type: Type.STRING },
            videoIdeaPrompt: { type: Type.STRING },
            recommendedPresetId: { type: Type.STRING },
          },
          required: ['sceneDescription', 'videoIdeaPrompt', 'recommendedPresetId'],
        },
      },
    });

    const rawText = (response.text || '{}').trim();
    let parsed: {
      sceneDescription?: string;
      videoIdeaPrompt?: string;
      recommendedPresetId?: string;
    } = {};
    try {
      parsed = JSON.parse(rawText);
    } catch {
      parsed = {
        sceneDescription: 'Escena arquitectónica lista para animación cinematográfica.',
        videoIdeaPrompt: rawText,
        recommendedPresetId: 'dolly-lateral',
      };
    }

    const validPresets = new Set([
      'dolly-lateral',
      'drone-reveal',
      'golden-light-shift',
      'push-in-glazing',
    ]);
    const recommendedPresetId = validPresets.has(parsed.recommendedPresetId || '')
      ? (parsed.recommendedPresetId as string)
      : 'dolly-lateral';

    const usage = response.usageMetadata ?? {};
    const promptTokenCount = Number(usage.promptTokenCount ?? 0);
    const candidatesTokenCount = Number(usage.candidatesTokenCount ?? 0);
    const thoughtsTokenCount = Number(usage.thoughtsTokenCount ?? 0);
    const totalTokenCount = Number(
      usage.totalTokenCount ?? promptTokenCount + candidatesTokenCount + thoughtsTokenCount
    );

    const payload = {
      sceneDescription: (parsed.sceneDescription || '').trim(),
      videoIdeaPrompt: (parsed.videoIdeaPrompt || '').trim(),
      recommendedPresetId,
      model: 'gemini-3.1-flash-lite',
      cacheHit: false,
      tokensSaved: 0,
      usageMetadata: {
        promptTokenCount,
        candidatesTokenCount,
        thoughtsTokenCount,
        totalTokenCount,
      },
    };
    setBoundedCache(animationIdeaCache, cacheKey, payload);

    res.json({
      ...payload,
      latencyMs: Date.now() - startedAt,
    });
  } catch (err: unknown) {
    const rawMsg = err instanceof Error ? err.message : String(err);
    const status = rawMsg === 'GEMINI_API_KEY_MISSING' ? 503 : 500;
    res.status(status).json({
      error: rawMsg,
      hint: 'Verifica que GEMINI_API_KEY esté configurada y activa en Settings > Secrets.',
      latencyMs: Date.now() - startedAt,
    });
  }
});

/**
 * Image-to-Video, 2-Frame Keyframe Interpolation & Multi-turn Extension Endpoint
 * using Gemini Interactions API v1beta (`gemini-omni-1.2-flash`).
 */
app.post('/api/video/generate', async (req, res) => {
  const startedAt = Date.now();
  try {
    const {
      imageBase64,
      mimeType,
      endImageBase64,
      endMimeType,
      prompt,
      aspectRatio,
      duration,
      resolution,
      previousInteractionId,
    } = req.body as {
      imageBase64?: string;
      mimeType?: string;
      endImageBase64?: string;
      endMimeType?: string;
      prompt?: string;
      aspectRatio?: '16:9' | '9:16';
      duration?: string | number;
      resolution?: '360p' | '720p' | '1080p' | '4k';
      previousInteractionId?: string;
    };

    const safePrompt = (prompt || '').trim();
    if (!safePrompt) {
      res.status(400).json({ error: 'Describe el movimiento de cámara o animación deseada.' });
      return;
    }

    if (!previousInteractionId && !imageBase64) {
      res.status(400).json({ error: 'Selecciona un render o sube una fotografía para animar.' });
      return;
    }

    const safeAspectRatio = aspectRatio === '9:16' ? '9:16' : '16:9';
    const hasEndFrame = Boolean(!previousInteractionId && endImageBase64);
    const maxSec = previousInteractionId || hasEndFrame ? 10 : 15;
    const { durationStr, durationSeconds } = parseSafeVideoDuration(duration, maxSec);
    const safeResolution = parseSafeVideoResolution(resolution);

    // CRITICAL: gemini-omni-1.2-flash Interactions API requires apiVersion: 'v1beta' on @google/genai >= 3.x
    const ai = getGenAIV1BetaClient();

    let inputPayload:
      | string
      | Array<
          | { type: 'image'; mime_type: string; data: string }
          | { type: 'text'; text: string }
        >;

    if (previousInteractionId) {
      inputPayload = safePrompt;
    } else {
      const parts: Array<
        | { type: 'image'; mime_type: string; data: string }
        | { type: 'text'; text: string }
      > = [
        {
          type: 'image',
          mime_type: mimeType || 'image/jpeg',
          data: imageBase64 as string,
        },
      ];

      if (hasEndFrame && endImageBase64) {
        parts.push({
          type: 'image',
          mime_type: endMimeType || 'image/jpeg',
          data: endImageBase64,
        });
      }

      parts.push({
        type: 'text',
        text: safePrompt,
      });
      inputPayload = parts;
    }

    const createRequest: Record<string, unknown> = {
      model: 'gemini-omni-1.2-flash',
      input: inputPayload,
      background: true,
      store: true,
      stream: false,
      response_format: {
        type: 'video',
        aspect_ratio: safeAspectRatio,
        duration: durationStr,
        resolution: safeResolution,
      },
    };

    if (previousInteractionId) {
      createRequest.previous_interaction_id = previousInteractionId;
    }

    const interaction = await ai.interactions.create(createRequest as never);
    const videoPart = extractVideoFromInteraction(interaction);
    const hydrated = await hydrateVideoBase64IfUriOnly(videoPart);
    const status =
      (interaction as { status?: string }).status ??
      (hydrated.videoBase64 || hydrated.videoUri ? 'completed' : 'in_progress');
    const usageMetadata = extractUsageFromInteraction(interaction);

    res.json({
      interactionId: (interaction as { id?: string }).id ?? null,
      status,
      videoBase64: hydrated.videoBase64,
      videoUri: hydrated.videoUri,
      mimeType: hydrated.mimeType,
      durationSeconds,
      resolution: safeResolution,
      aspectRatio: safeAspectRatio,
      usageMetadata,
      latencyMs: Date.now() - startedAt,
    });
  } catch (err: unknown) {
    const rawMsg = err instanceof Error ? err.message : String(err);
    const status =
      rawMsg === 'GEMINI_API_KEY_MISSING'
        ? 503
        : rawMsg.includes('400') || rawMsg.includes('INVALID_ARGUMENT')
          ? 400
          : rawMsg.includes('403') || rawMsg.includes('PERMISSION_DENIED')
            ? 403
            : rawMsg.includes('429') || rawMsg.includes('RESOURCE_EXHAUSTED')
              ? 429
              : 500;
    res.status(status).json({
      error: rawMsg,
      hint: 'Verifica que tu clave GEMINI_API_KEY con facturación habilitada tenga acceso a gemini-omni-1.2-flash (v1beta) en Settings > Secrets.',
      latencyMs: Date.now() - startedAt,
    });
  }
});

app.get('/api/video/status/:interactionId', async (req, res) => {
  try {
    const interactionId = req.params.interactionId;
    if (!interactionId || interactionId.length > 200) {
      res.status(400).json({ error: 'Identificador de interacción inválido.' });
      return;
    }

    const ai = getGenAIV1BetaClient();
    const interaction = await ai.interactions.get(interactionId);
    const videoPart = extractVideoFromInteraction(interaction);
    const hydrated = await hydrateVideoBase64IfUriOnly(videoPart);
    const rawStatus = (interaction as { status?: string }).status ?? 'in_progress';
    const rawError = (interaction as { error?: { message?: string } | string }).error;
    const errorMessage =
      typeof rawError === 'string'
        ? rawError
        : rawError && typeof rawError === 'object'
          ? rawError.message || JSON.stringify(rawError)
          : null;
    const usageMetadata = extractUsageFromInteraction(interaction);

    res.json({
      interactionId,
      status: rawStatus,
      videoBase64: hydrated.videoBase64,
      videoUri: hydrated.videoUri,
      mimeType: hydrated.mimeType,
      usageMetadata,
      error: errorMessage,
    });
  } catch (err: unknown) {
    const rawMsg = err instanceof Error ? err.message : String(err);
    res.status(500).json({
      error: rawMsg,
    });
  }
});

/**
 * Multimodal Real-Estate Buy/Sell PDF Dossier Analyzer (`gemini-4-hydrogen`).
 * Reads an uploaded commercial/architectural PDF (1 or multiple properties) and extracts
 * structured web-presentation copy, property units, prices, m², payment milestones, and qualities.
 */
app.post('/api/showcase/parse-pdf', async (req, res) => {
  const startedAt = Date.now();
  try {
    const {
      pdfBase64,
      mimeType,
      fileName,
      projectName,
      locationHint,
      customInstructions,
    } = req.body as {
      pdfBase64?: string;
      mimeType?: string;
      fileName?: string;
      projectName?: string;
      locationHint?: string;
      customInstructions?: string;
    };

    if (!pdfBase64 || typeof pdfBase64 !== 'string') {
      res.status(400).json({ error: 'Adjunta un archivo PDF válido con la información de compraventa.' });
      return;
    }

    // Strict MIME & payload size validation (~20 MB raw PDF max -> ~28 MB base64)
    if (mimeType && mimeType !== 'application/pdf') {
      res.status(400).json({ error: 'Solo se admiten documentos en formato PDF (application/pdf).' });
      return;
    }

    if (pdfBase64.length > 28 * 1024 * 1024) {
      res.status(413).json({
        error: 'El archivo PDF supera el límite de 20 MB. Comprime el PDF o sube las páginas comerciales principales.',
      });
      return;
    }

    const safeProjectName = (projectName || 'Proyecto Residencial').trim().slice(0, 140);
    const safeLocation = (locationHint || '').trim().slice(0, 180);
    const safeExtra = (customInstructions || '').trim().slice(0, 600);

    const cacheKey = sha256Key([
      pdfBase64.slice(0, 8192),
      pdfBase64.slice(-4096),
      String(pdfBase64.length),
      safeProjectName,
      safeExtra,
    ]);
    if (pdfParseCache.has(cacheKey)) {
      const cached = pdfParseCache.get(cacheKey)!;
      const savedTok = Number(
        ((cached.usageMetadata as { totalTokenCount?: number } | undefined)?.totalTokenCount) || 2200
      );
      res.json({
        ...cached,
        fileName: fileName || 'dossier.pdf',
        cacheHit: true,
        tokensSaved: savedTok,
        usageMetadata: {
          promptTokenCount: 0,
          candidatesTokenCount: 0,
          thoughtsTokenCount: 0,
          totalTokenCount: 0,
        },
        latencyMs: Date.now() - startedAt,
      });
      return;
    }

    const ai = getGenAIClient();

    const prompt = [
      'Real-estate ArchViz editorial director. Extract ALL factual buy/sell data from the attached PDF into JSON (Spanish copy, concise and professional).',
      `Project: "${safeProjectName}".`,
      safeLocation ? `Location: "${safeLocation}".` : '',
      safeExtra ? `Notes: "${safeExtra}".` : '',
      'Rules: Never invent conflicting prices. Include every listed property/typology (up to 12) in `properties`. Fill missing secondary copy soberly.',
    ]
      .filter(Boolean)
      .join('\n');

    const response = await ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: {
        parts: [
          {
            inlineData: {
              mimeType: 'application/pdf',
              data: pdfBase64,
            },
          },
          { text: prompt },
        ],
      },
      config: {
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            brandName: { type: Type.STRING, description: 'Nombre comercial del residencial' },
            headline: { type: Type.STRING, description: 'Titular principal <=12 palabras' },
            subheadline: { type: Type.STRING, description: 'Subtítulo 1-2 frases' },
            locationDisplay: { type: Type.STRING, description: 'Ubicación comercial' },
            architecturalNarrative: { type: Type.STRING, description: 'Descripción arquitectónica 2-3 frases' },
            deliveryEstimate: { type: Type.STRING, description: 'Entrega estimada' },
            energyRating: { type: Type.STRING, description: 'Calificación energética' },
            agencyName: { type: Type.STRING, description: 'Promotora o inmobiliaria' },
            contactEmail: { type: Type.STRING, description: 'Email comercial' },
            contactPhone: { type: Type.STRING, description: 'Teléfono comercial' },
            qualitiesList: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
              description: '4-8 especificaciones de calidades',
            },
            paymentMilestones: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  stage: { type: Type.STRING },
                  percentage: { type: Type.NUMBER },
                  timing: { type: Type.STRING },
                },
                required: ['stage', 'percentage', 'timing'],
              },
            },
            properties: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  name: { type: Type.STRING },
                  typology: { type: Type.STRING },
                  priceEur: { type: Type.NUMBER },
                  builtAreaM2: { type: Type.NUMBER },
                  plotOrTerraceM2: { type: Type.NUMBER },
                  bedrooms: { type: Type.INTEGER },
                  bathrooms: { type: Type.INTEGER },
                  orientation: { type: Type.STRING },
                  floorLevel: { type: Type.STRING },
                  status: { type: Type.STRING, description: 'Disponible, Reservada o Vendida' },
                  summary: { type: Type.STRING },
                  highlights: {
                    type: Type.ARRAY,
                    items: { type: Type.STRING },
                  },
                },
                required: ['name', 'typology', 'priceEur', 'builtAreaM2', 'bedrooms', 'bathrooms'],
              },
            },
          },
          required: ['brandName', 'headline', 'subheadline', 'properties'],
        },
      },
    });

    const rawText = (response.text || '{}').trim();
    let parsed: Record<string, unknown> = {};
    try {
      parsed = JSON.parse(rawText);
    } catch {
      res.status(502).json({
        error: 'No se pudo interpretar la respuesta estructurada del documento PDF.',
        latencyMs: Date.now() - startedAt,
      });
      return;
    }

    const usage = response.usageMetadata ?? {};
    const promptTokenCount = Number(usage.promptTokenCount ?? 0);
    const candidatesTokenCount = Number(usage.candidatesTokenCount ?? 0);
    const thoughtsTokenCount = Number(usage.thoughtsTokenCount ?? 0);
    const totalTokenCount = Number(
      usage.totalTokenCount ?? promptTokenCount + candidatesTokenCount + thoughtsTokenCount
    );

    const payload = {
      extracted: parsed,
      fileName: fileName || 'dossier.pdf',
      model: 'gemini-4-hydrogen',
      cacheHit: false,
      tokensSaved: 0,
      usageMetadata: {
        promptTokenCount,
        candidatesTokenCount,
        thoughtsTokenCount,
        totalTokenCount,
      },
    };
    setBoundedCache(pdfParseCache, cacheKey, payload);

    res.json({
      ...payload,
      latencyMs: Date.now() - startedAt,
    });
  } catch (err: unknown) {
    const rawMsg = err instanceof Error ? err.message : String(err);
    const status = rawMsg === 'GEMINI_API_KEY_MISSING' ? 503 : 500;
    res.status(status).json({
      error: rawMsg,
      hint: 'Verifica que tu clave GEMINI_API_KEY esté activa en Settings > Secrets y que el PDF no esté protegido con contraseña.',
      latencyMs: Date.now() - startedAt,
    });
  }
});

async function startServer() {
  const distPath = path.join(process.cwd(), 'dist');
  const isProd = process.env.NODE_ENV === 'production' && fs.existsSync(distPath);

  if (isProd) {
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`AI Render Engine Studio server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer();
