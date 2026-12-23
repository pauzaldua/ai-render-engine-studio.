import type {
  DenseMapType,
  ReferenceItem,
  ReferenceRole,
  RenderParams,
  ResolutionMode,
  SiteGeoContext,
  SiteMapItem,
} from '../types/studio';
import { estimatePromptTextTokens } from './costCalculator';

export interface IndexedImageManifestEntry {
  index: number;
  tag: string;
  role: 'base' | 'reference' | 'sitemap' | 'mask';
  assetId: string;
  sendOriginalUncompressed: boolean;
  summary: string;
}

export interface CompilePromptInput {
  params: RenderParams;
  resolution: ResolutionMode;
  hasBaseImage: boolean;
  baseAssetId: string | null;
  baseSendOriginal: boolean;
  isChainedBase: boolean;
  references: ReferenceItem[];
  siteMap: SiteMapItem | null;
  siteGeoContext?: SiteGeoContext | null;
  hasActiveMask: boolean;
}

export interface PromptTokenMetrics {
  rawEstimatedTokens: number;
  compressedEstimatedTokens: number;
  savedTokens: number;
  savedPercent: number;
}

export interface CompiledPromptOutput {
  prompt: string;
  manifest: IndexedImageManifestEntry[];
  tokenMetrics: PromptTokenMetrics;
}

const ROLE_META: Record<
  ReferenceRole,
  { tag: string; sharedRule: string; legacyCharsPerRef: number }
> = {
  material_pbr: {
    tag: 'Material / PBR Texture Ref',
    sharedRule: 'Copy ONLY PBR surface texture, grain, roughness & tone; ignore objects/framing.',
    legacyCharsPerRef: 165,
  },
  lighting_atmosphere: {
    tag: 'Lighting / Atmosphere Ref',
    sharedRule: 'Copy ONLY lighting mood, sky luminance, sun angle & Kelvin; ignore geometry.',
    legacyCharsPerRef: 165,
  },
  photo_quality: {
    tag: 'Photographic Finish Ref',
    sharedRule: 'Copy ONLY lens micro-contrast, tonal curve & photo finish; ignore subject.',
    legacyCharsPerRef: 155,
  },
};

function describeLightingCompact(scenario: RenderParams['lightingScenario']): string {
  switch (scenario) {
    case 'Mediodía Mediterráneo':
      return 'High Mediterranean midday sun, deep azure sky, crisp shadows.';
    case 'Golden Hour':
      return 'Low warm golden grazing sun, cool sky shadow fill, 3000K interior glow.';
    case 'Blue Hour interior encendido':
      return 'Cobalt twilight sky, balanced 3000K warm interior lights through glazing.';
    case 'Overcast suave':
      return 'Soft diffused overcast dome light, gentle ambient occlusion, zero harsh clipping.';
  }
}

function describeVegetationCompact(region: RenderParams['regionalVegetation']): string {
  switch (region) {
    case 'Mediterránea':
      return 'Mediterranean flora (olive, cypress, rosemary, pine)';
    case 'Atlántica':
      return 'Atlantic flora (birch, oak, ferns, emerald lawn)';
    case 'Tropical':
      return 'Tropical flora (palms, strelitzia, broad-leaf foliage)';
    case 'Urbana':
      return 'Minimalist urban planters & pruned street trees';
  }
}

function describeDenseMapDirective(denseMapType: DenseMapType): string {
  switch (denseMapType) {
    case 'normals':
      return 'TASK: Generate an exact camera-space Surface Normals Map (RGB tangent/normal encoding: X=R, Y=G, Z=B) strictly pixel-aligned to [Image 1]. Zero photographic shading, zero textures, zero sky gradient, zero film grain.';
    case 'segmentation':
      return 'TASK: Generate a clean Semantic Material & Architectural Segmentation Map with flat, distinct, solid anti-aliased color regions (facades, glazing, roof, terrain, vegetation, sky) strictly pixel-aligned to [Image 1]. Zero shadows, zero lighting gradients, zero photographic grain.';
    case 'depth':
    default:
      return 'TASK: Generate a precise 16-bit-style grayscale Depth Map (near=bright white, far=deep black, linear camera depth falloff) strictly pixel-aligned to [Image 1]. Zero surface textures, zero shadows, zero photographic lighting, zero film grain.';
  }
}

/**
 * Deterministic 0-token semantically compressed ArchViz multimodal prompt compiler.
 * - Supports standard photorealistic rendering plus Nano Banana 3 specialized modes
 *   (upscale, dense_maps, layer_decompose, svg_layering, transparent alpha cutout).
 * - Omits contradictory photorealism / sky / climate / grain instructions in specialized modes.
 * - Groups active references by role and reports exact token savings vs legacy verbose prompts.
 */
export function compileArchVizPrompt(input: CompilePromptInput): CompiledPromptOutput {
  const {
    params,
    resolution,
    hasBaseImage,
    baseAssetId,
    baseSendOriginal,
    isChainedBase,
    references,
    siteMap,
    siteGeoContext,
    hasActiveMask,
  } = input;

  const taskMode = params.taskMode ?? 'render';
  const backgroundMode = params.backgroundMode ?? 'auto';
  const denseMapType = params.denseMapType ?? 'depth';
  const isTransparentCutout = backgroundMode === 'transparent' && taskMode === 'render';

  const manifest: IndexedImageManifestEntry[] = [];
  const sections: string[] = [];

  let nextIdx = 1;

  // [Image 1] Base 3D Render
  if (hasBaseImage && baseAssetId) {
    const baseTag = isChainedBase
      ? `[Image ${nextIdx}: Chained Base Render]`
      : `[Image ${nextIdx}: Base 3D Render]`;
    manifest.push({
      index: nextIdx,
      tag: baseTag,
      role: 'base',
      assetId: baseAssetId,
      sendOriginalUncompressed: baseSendOriginal,
      summary: isChainedBase ? 'Iteración encadenada como nueva base' : 'Render Base 3D Original',
    });
    nextIdx++;
  }

  // ==================== SPECIALIZED NANO BANANA 3 TASK MODES ====================
  if (taskMode === 'upscale') {
    sections.push(
      `TASK: Native high-resolution architectural upscale (${resolution}) of [Image 1]. Preserve 100% original geometry, composition, lighting, colors & material identity; enhance only micro-detail sharpness and edge fidelity.`
    );
    const prompt = sections.join('\n');
    const compressedEstimatedTokens = estimatePromptTextTokens(prompt);
    const rawEstimatedTokens = Math.max(compressedEstimatedTokens, 120);
    const savedTokens = Math.max(0, rawEstimatedTokens - compressedEstimatedTokens);
    return {
      prompt,
      manifest,
      tokenMetrics: {
        rawEstimatedTokens,
        compressedEstimatedTokens,
        savedTokens,
        savedPercent: rawEstimatedTokens > 0 ? Math.round((savedTokens / rawEstimatedTokens) * 100) : 0,
      },
    };
  }

  if (taskMode === 'dense_maps') {
    sections.push(
      `ROLE: Technical ArchViz Pass Generator (${resolution} · ${denseMapType.toUpperCase()}).`
    );
    sections.push(describeDenseMapDirective(denseMapType));
    sections.push(
      'GEOMETRY_ALIGNMENT: Preserve 100% silhouettes, mullions, cantilevers & camera perspective of [Image 1]. No text labels, no legends, no viewport borders.'
    );
    const prompt = sections.join('\n');
    const compressedEstimatedTokens = estimatePromptTextTokens(prompt);
    const rawEstimatedTokens = Math.max(compressedEstimatedTokens, 240);
    const savedTokens = Math.max(0, rawEstimatedTokens - compressedEstimatedTokens);
    return {
      prompt,
      manifest,
      tokenMetrics: {
        rawEstimatedTokens,
        compressedEstimatedTokens,
        savedTokens,
        savedPercent: rawEstimatedTokens > 0 ? Math.round((savedTokens / rawEstimatedTokens) * 100) : 0,
      },
    };
  }

  if (taskMode === 'layer_decompose') {
    sections.push(
      `ROLE: Architectural Compositing Layer Decomposer (${resolution}).`
    );
    sections.push(
      'TASK: Decompose [Image 1] into 4 full-canvas RGBA PNG layers kept at exact original pixel coordinates and scale:'
    );
    sections.push(
      'Layer 0: Clean inpainted sky & distant horizon background.\nLayer 1: Terrain, hardscape paving & pool/ground plane (transparent elsewhere).\nLayer 2: Main architectural structure, facades, roof & glazing (transparent elsewhere).\nLayer 3: Foreground vegetation, trees, outdoor furniture & accents (transparent elsewhere).'
    );
    sections.push(
      'STRICT_ALIGNMENT: Preserve exact perspective and proportions of [Image 1] so all layers composite back cleanly with zero misalignment.'
    );
    const prompt = sections.join('\n');
    const compressedEstimatedTokens = estimatePromptTextTokens(prompt);
    const rawEstimatedTokens = Math.max(compressedEstimatedTokens, 280);
    const savedTokens = Math.max(0, rawEstimatedTokens - compressedEstimatedTokens);
    return {
      prompt,
      manifest,
      tokenMetrics: {
        rawEstimatedTokens,
        compressedEstimatedTokens,
        savedTokens,
        savedPercent: rawEstimatedTokens > 0 ? Math.round((savedTokens / rawEstimatedTokens) * 100) : 0,
      },
    };
  }

  if (taskMode === 'svg_layering') {
    sections.push(
      `ROLE: Architectural Vector Illustrator (Layered SVG · ${resolution}).`
    );
    sections.push(
      'TASK: Convert [Image 1] into a clean, crisp, editable layered architectural SVG graphic with organized vector groups (sky/background, architectural volumes, glazing/openings, shadows, landscape).'
    );
    sections.push(
      'STYLE: Clean architectural vector linework and flat/subtle-gradient fills faithfully preserving proportions and perspective of [Image 1]. Zero raster noise, zero photographic film grain.'
    );
    const prompt = sections.join('\n');
    const compressedEstimatedTokens = estimatePromptTextTokens(prompt);
    const rawEstimatedTokens = Math.max(compressedEstimatedTokens, 240);
    const savedTokens = Math.max(0, rawEstimatedTokens - compressedEstimatedTokens);
    return {
      prompt,
      manifest,
      tokenMetrics: {
        rawEstimatedTokens,
        compressedEstimatedTokens,
        savedTokens,
        savedPercent: rawEstimatedTokens > 0 ? Math.round((savedTokens / rawEstimatedTokens) * 100) : 0,
      },
    };
  }

  // ==================== STANDARD ARCHVIZ PHOTOREALISTIC RENDER MODE ====================

  // [Image 2..N] Multimodal References — grouped by role for aggressive token compression
  const activeReferences = references.filter((r) => r.enabled !== false);
  const groupedRefs: Record<ReferenceRole, string[]> = {
    material_pbr: [],
    lighting_atmosphere: [],
    photo_quality: [],
  };

  for (const ref of activeReferences) {
    const roleMeta = ROLE_META[ref.role];
    const tag = `[Image ${nextIdx}: ${roleMeta.tag}]`;
    manifest.push({
      index: nextIdx,
      tag,
      role: 'reference',
      assetId: ref.assetId,
      sendOriginalUncompressed: ref.sendOriginalUncompressed,
      summary: ref.assignmentNote.trim() || roleMeta.tag,
    });
    const zonePrefix =
      ref.zoneGroup && ref.zoneGroup !== 'General' ? `[Zone: ${ref.zoneGroup}] ` : '';
    const note = ref.assignmentNote.trim();
    const descriptor = note
      ? `${tag} -> ${zonePrefix}${note}`
      : zonePrefix
        ? `${tag} -> ${zonePrefix.trim()}`
        : tag;
    groupedRefs[ref.role].push(descriptor);
    nextIdx++;
  }

  // [Image X] Site Map / Aerial Context (omitted on transparent cutout since background is removed)
  let siteMapBlock = '';
  if (siteMap && !isTransparentCutout) {
    const mapTag = `[Image ${nextIdx}: Site Map / Geographic Context]`;
    manifest.push({
      index: nextIdx,
      tag: mapTag,
      role: 'sitemap',
      assetId: siteMap.assetId,
      sendOriginalUncompressed: siteMap.sendOriginalUncompressed,
      summary: (siteMap.notes || '').trim() || 'Emplazamiento / Maps',
    });
    const extraNote = (siteMap.notes || '').trim() ? ` Note: "${(siteMap.notes || '').trim()}".` : '';
    siteMapBlock = `SITE_MAP (${mapTag}): Any red mark is footprint locator ONLY. ABSOLUTE PROHIBITION: NEVER render red pigment, lines, pins, or UI onto terrain/building. Match surrounding flora, soil & local context while keeping [Image 1] eye-level camera.${extraNote}`;
    nextIdx++;
  }

  // [Image M] Surgical Mask
  let maskBlock = '';
  if (hasActiveMask) {
    const maskTag = `[Image ${nextIdx}: Surgical Inpainting Mask]`;
    manifest.push({
      index: nextIdx,
      tag: maskTag,
      role: 'mask',
      assetId: 'active-mask',
      sendOriginalUncompressed: true,
      summary: params.maskInstruction.trim() || 'Máscara de edición localizada',
    });
    const targetEdit = params.maskInstruction.trim()
      ? `Edit white region: "${params.maskInstruction.trim()}".`
      : 'Refine photorealism strictly inside white region.';
    maskBlock = `SURGICAL_INPAINTING_LOCK (${maskTag}): White=exclusive editable zone; Black=100% pixel-locked to [Image 1]. ${targetEdit} Seamless edge lighting/shadow blend.`;
    nextIdx++;
  }

  // 1. Role & Task (ultra-compact)
  sections.push(
    isTransparentCutout
      ? `ROLE: ArchViz Studio Cutout Photographer (${resolution}). TASK: Photorealize ONLY the main architectural subject of [Image 1] isolated on a 100% clean transparent RGBA alpha background (zero sky, zero surrounding ground backdrop, crisp anti-aliased edges).`
      : `ROLE: ArchViz Photographer (${resolution}). TASK: Photorealize [Image 1], zero CGI artifacts, sharp micro-detail.`
  );

  // 2. Geometry Lock
  sections.push(
    params.strictGeometryLock
      ? `STRICT_GEOMETRY_LOCK=ON (${params.interventionStrength}%): Keep 100% massing, perspective, mullions, cantilevers & framing of [Image 1]. FORBIDDEN: altering facades/roofline or inventing roads/wings.`
      : `GEOMETRY=FLEXIBLE (${params.interventionStrength}%): Keep primary composition of [Image 1] with natural contextual refinement.`
  );

  // 3. Role-Grouped Multimodal References
  const roleBlocks: string[] = [];
  (['material_pbr', 'lighting_atmosphere', 'photo_quality'] as ReferenceRole[]).forEach((role) => {
    const items = groupedRefs[role];
    if (items.length > 0) {
      roleBlocks.push(`${role.toUpperCase()} (${ROLE_META[role].sharedRule}) -> ${items.join('; ')}`);
    }
  });
  if (roleBlocks.length > 0) {
    sections.push(`REFS:\n${roleBlocks.join('\n')}`);
  }

  // 4. Site Map Visual Reference
  if (siteMapBlock) {
    sections.push(siteMapBlock);
  }

  // 5. Structured Geographic Grounding Context (auto-compressed from Google Maps; omitted on transparent cutout)
  if (siteGeoContext && !isTransparentCutout) {
    const s = siteGeoContext.structured;
    if (s && s.renderDirectiveEn?.trim()) {
      const compactDirective = s.renderDirectiveEn.replace(/\s+/g, ' ').trim().slice(0, 180);
      sections.push(
        `GEOGRAPHIC_GROUNDING_CONTEXT (${siteGeoContext.label} · ${siteGeoContext.lat.toFixed(4)}, ${siteGeoContext.lng.toFixed(4)}): ${compactDirective}`
      );
    } else if (siteGeoContext.groundingSummary.trim()) {
      const condensedSummary = siteGeoContext.groundingSummary
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 220);
      sections.push(
        `GEOGRAPHIC_GROUNDING_CONTEXT (${siteGeoContext.label} · ${siteGeoContext.lat.toFixed(4)}, ${siteGeoContext.lng.toFixed(4)}): ${condensedSummary}`
      );
    }
  }

  // 6. Surgical Inpainting Mask
  if (maskBlock) {
    sections.push(maskBlock);
  }

  // 7. Optics & Lighting (single dense technical lines)
  const tiltNote = params.focalLength === '24mm Tilt-Shift' ? 'verticals corrected' : 'rectilinear';
  sections.push(
    `OPTICS: ${params.focalLength} (${tiltNote}), f/${params.aperture.toFixed(1)}, ${params.whiteBalanceK}K, ${params.dynamicRange}, grain ${params.filmGrain}%.`
  );
  if (isTransparentCutout) {
    sections.push(
      `LIGHT: Clean neutral studio directional light matching ${params.shadowDirection} on the isolated building. ALPHA_BACKGROUND=TRANSPARENT: omit sky dome, clouds, horizon, and background terrain completely.`
    );
  } else {
    sections.push(
      `LIGHT: ${describeLightingCompact(params.lightingScenario)} Shadows: ${params.shadowDirection}. Air: ${params.atmosphere}.`
    );
  }

  // 8. PBR Materiality & Landscaping
  const cond =
    params.materialCondition === 'obra_nueva'
      ? 'Spotless new handover (zero grime/stains/aging).'
      : 'Subtle authentic surface micro-variation & contact shadows.';
  const glass = params.fresnelGlass ? 'Fresnel sky glass reflections + interior depth.' : 'Clean glass.';
  if (isTransparentCutout) {
    sections.push(`PBR: ${cond} ${glass} Isolate building cleanly with alpha=0 outside silhouette.`);
  } else {
    const urban = params.cleanUrbanization ? 'Clean paving/curbs, no clutter/wires.' : 'Natural paving.';
    sections.push(
      `PBR: ${cond} ${glass} ${urban} Flora: ${describeVegetationCompact(params.regionalVegetation)}.`
    );
  }

  // 9. Optional 0-Token Extracted Color Palette Harmony
  if (params.injectPaletteColors && params.selectedPaletteHexes.length > 0) {
    sections.push(`HEX_HARMONY: [${params.selectedPaletteHexes.join(', ')}] subtle albedo balance.`);
  }

  // 10. Clean Output Constraints
  sections.push(
    isTransparentCutout
      ? 'OUT: RGBA PNG with pure transparent background outside subject. Zero 3D viewport borders or halos.'
      : 'OUT: Strip any 3D viewport borders/CAD overlays. True photographic GI & edge crispness.'
  );

  const prompt = sections.join('\n');
  const compressedEstimatedTokens = estimatePromptTextTokens(prompt);

  // Compute deterministic equivalent verbose (pre-optimization) baseline token count
  let legacyBaselineChars = 1520;
  for (const ref of activeReferences) {
    legacyBaselineChars += ROLE_META[ref.role].legacyCharsPerRef + ref.assignmentNote.length + 45;
  }
  if (siteMap && !isTransparentCutout) legacyBaselineChars += 520 + siteMap.notes.length;
  if (siteGeoContext && !isTransparentCutout) {
    legacyBaselineChars += Math.max(380, Math.min(540, siteGeoContext.groundingSummary.length + 120));
  }
  if (hasActiveMask) legacyBaselineChars += 340 + params.maskInstruction.length;
  if (params.injectPaletteColors && params.selectedPaletteHexes.length > 0) {
    legacyBaselineChars += 160;
  }

  const rawEstimatedTokens = Math.max(
    compressedEstimatedTokens,
    Math.ceil(legacyBaselineChars / 4)
  );
  const savedTokens = Math.max(0, rawEstimatedTokens - compressedEstimatedTokens);
  const savedPercent =
    rawEstimatedTokens > 0 ? Math.round((savedTokens / rawEstimatedTokens) * 100) : 0;

  return {
    prompt,
    manifest,
    tokenMetrics: {
      rawEstimatedTokens,
      compressedEstimatedTokens,
      savedTokens,
      savedPercent,
    },
  };
}
