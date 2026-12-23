import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeResizedDimensions,
  detectClosestAspectRatio,
  getTargetOptimizationSpec,
} from './aspectRatio';
import {
  calculateAuxServicePreFlightCost,
  calculateAuxServiceRealCost,
  calculatePreFlightCost,
  calculateRealCostFromUsage,
  calculateVideoPreFlightCost,
  calculateVideoRealCost,
  DEFAULT_TARIFF_CONFIG,
  simulateProjectBudget,
} from './costCalculator';
import { compileArchVizPrompt } from './promptCompiler';
import { BUILTIN_PRESETS, DEFAULT_RENDER_PARAMS } from './presets';
import {
  buildArchitecturalVideoPrompt,
  buildBaselineAnimationIdea,
  detectVegetationFromGrounding,
  extractGroundingSources,
  focalLengthToVerticalFov,
  lightingScenarioToSunPreset,
  parseStructuredGeoGrounding,
} from './archIntegrations';
import {
  buildMonthlyCostSeries,
  buildTokenDistribution,
  computeConsumptionSummary,
  formatCompactTokens,
} from './consumptionAnalytics';
import type { RenderIteration, ServiceCostEvent } from '../types/studio';

test('detectClosestAspectRatio matches standard ArchViz formats without distortion', () => {
  assert.equal(detectClosestAspectRatio(2560, 1440), '16:9');
  assert.equal(detectClosestAspectRatio(1920, 1080), '16:9');
  assert.equal(detectClosestAspectRatio(2400, 1800), '4:3');
  assert.equal(detectClosestAspectRatio(3000, 2000), '3:2');
  assert.equal(detectClosestAspectRatio(2000, 2000), '1:1');
  assert.equal(detectClosestAspectRatio(1080, 1920), '9:16');
});

test('getTargetOptimizationSpec enforces role and phase downscaling specs', () => {
  const draftBase = getTargetOptimizationSpec('base', '1K');
  assert.equal(draftBase.maxLongSide, 1280);
  assert.equal(draftBase.quality, 0.9);
  assert.equal(draftBase.mimeType, 'image/webp');

  const prod2K = getTargetOptimizationSpec('base', '2K');
  assert.equal(prod2K.maxLongSide, 2048);
  assert.equal(prod2K.quality, 0.95);

  const prod4K = getTargetOptimizationSpec('base', '4K');
  assert.equal(prod4K.maxLongSide, 2048);
  assert.equal(prod4K.quality, 0.95);

  const refSpec = getTargetOptimizationSpec('reference', '4K');
  assert.equal(refSpec.maxLongSide, 768);
  assert.equal(refSpec.quality, 0.85);

  const mapSpec = getTargetOptimizationSpec('sitemap', '4K');
  assert.equal(mapSpec.maxLongSide, 1024);
  assert.equal(mapSpec.quality, 0.85);
});

test('computeResizedDimensions scales down proportionally and never upscales', () => {
  const scaled = computeResizedDimensions(3840, 2160, 1280);
  assert.deepEqual(scaled, { width: 1280, height: 720 });

  const small = computeResizedDimensions(640, 480, 1280);
  assert.deepEqual(small, { width: 640, height: 480 });
});

test('calculatePreFlightCost matches exact 1K/2K/4K output token tariffs and savings math', () => {
  const draft1K = calculatePreFlightCost({
    resolution: '1K',
    thinkingLevel: 'minimal',
    promptText: 'A'.repeat(400),
    optimizedImages: [{ width: 1280, height: 720 }],
    originalImages: [{ width: 3840, height: 2160 }],
    tariffs: DEFAULT_TARIFF_CONFIG,
  });

  assert.equal(draft1K.outputTokens, 1120);
  assert.ok(Math.abs(draft1K.outputCostUsd - 0.0336) < 0.0001);
  assert.ok(draft1K.savedUsd > 0.07);
  assert.ok(draft1K.savedPercent >= 60);

  const prod2K = calculatePreFlightCost({
    resolution: '2K',
    thinkingLevel: 'low',
    promptText: 'A'.repeat(400),
    optimizedImages: [{ width: 2048, height: 1152 }],
    originalImages: [{ width: 3840, height: 2160 }],
    tariffs: DEFAULT_TARIFF_CONFIG,
  });
  assert.equal(prod2K.outputTokens, 1680);
  assert.ok(Math.abs(prod2K.outputCostUsd - 0.0504) < 0.0001);

  const prod4K = calculatePreFlightCost({
    resolution: '4K',
    thinkingLevel: 'high',
    promptText: 'A'.repeat(400),
    optimizedImages: [{ width: 2048, height: 1152 }],
    originalImages: [{ width: 3840, height: 2160 }],
    tariffs: DEFAULT_TARIFF_CONFIG,
  });
  assert.equal(prod4K.outputTokens, 3780);
  assert.ok(Math.abs(prod4K.outputCostUsd - 0.1134) < 0.0001);
  assert.ok(prod4K.thinkingCostUsd > 0);
});

test('calculateRealCostFromUsage computes exact post-generation cost', () => {
  const { realCostUsd, realCostEur } = calculateRealCostFromUsage(
    {
      promptTokenCount: 1000,
      candidatesTokenCount: 1120,
      thoughtsTokenCount: 500,
      totalTokenCount: 2620,
    },
    '1K',
    DEFAULT_TARIFF_CONFIG
  );
  // 1000 * 1.5/1M = 0.0015; 500 * 7.5/1M = 0.00375; 1120 * 30/1M = 0.0336 -> 0.03885
  assert.ok(Math.abs(realCostUsd - 0.03885) < 0.00001);
  assert.ok(Math.abs(realCostEur - 0.03885 * 0.92) < 0.00001);
});

test('simulateProjectBudget accurately computes totals and threshold alerts', () => {
  const sim = simulateProjectBudget({
    drafts1K: 10,
    finals2K: 2,
    finals4K: 1,
    thinkingLevel: 'low',
    avgInputTokensPerCall: 1500,
    tariffs: { ...DEFAULT_TARIFF_CONFIG, budgetAlertUsd: 0.5 },
  });
  assert.equal(sim.totalCalls, 13);
  assert.ok(sim.totalUsd > 0.5);
  assert.equal(sim.exceedsAlert, true);
  assert.ok(sim.savingsVsAll4KUsd > 0.8);
});

test('compileArchVizPrompt strictly indexes multimodal images, red-map rules, geo grounding, and surgical mask', () => {
  const compiled = compileArchVizPrompt({
    params: {
      ...DEFAULT_RENDER_PARAMS,
      strictGeometryLock: true,
      injectPaletteColors: true,
      selectedPaletteHexes: ['#D7C3A3', '#F5F4F0'],
      maskInstruction: 'cambiar pavimento por piedra caliza',
    },
    resolution: '2K',
    hasBaseImage: true,
    baseAssetId: 'base-1',
    baseSendOriginal: false,
    isChainedBase: false,
    references: [
      {
        id: 'r1',
        assetId: 'ref-1',
        role: 'material_pbr',
        assignmentNote: 'piedra caliza para muro de planta baja',
        sendOriginalUncompressed: false,
        paletteHexes: ['#D7C3A3'],
      },
    ],
    siteMap: {
      assetId: 'map-1',
      notes: 'parcela en pendiente sur',
      sendOriginalUncompressed: false,
    },
    siteGeoContext: {
      lat: 39.5696,
      lng: 2.6502,
      label: 'Costa de Mallorca',
      groundingSummary: 'Entorno costero mediterráneo con piedra marés y pinar.',
      suggestedVegetation: 'Mediterránea',
      sources: [],
      updatedAt: 1,
    },
    hasActiveMask: true,
  });

  assert.equal(compiled.manifest.length, 4);
  assert.equal(compiled.manifest[0].tag, '[Image 1: Base 3D Render]');
  assert.equal(compiled.manifest[1].tag, '[Image 2: Material / PBR Texture Ref]');
  assert.equal(compiled.manifest[2].tag, '[Image 3: Site Map / Geographic Context]');
  assert.equal(compiled.manifest[3].tag, '[Image 4: Surgical Inpainting Mask]');

  assert.match(compiled.prompt, /STRICT_GEOMETRY_LOCK=ON/);
  assert.match(compiled.prompt, /piedra caliza para muro de planta baja/);
  assert.match(compiled.prompt, /ABSOLUTE PROHIBITION: NEVER render red pigment/);
  assert.match(compiled.prompt, /GEOGRAPHIC_GROUNDING_CONTEXT \(Costa de Mallorca/);
  assert.match(compiled.prompt, /SURGICAL_INPAINTING_LOCK/);
  assert.match(compiled.prompt, /cambiar pavimento por piedra caliza/);
  assert.match(compiled.prompt, /#D7C3A3, #F5F4F0/);
});

test('BUILTIN_PRESETS provides all 4 required studio presets', () => {
  assert.equal(BUILTIN_PRESETS.length, 4);
  assert.equal(BUILTIN_PRESETS[0].name, 'Obra Nueva Exterior');
  assert.equal(BUILTIN_PRESETS[1].name, 'Integración en Parcela Real');
  assert.equal(BUILTIN_PRESETS[2].name, 'Golden Hour Residencial');
  assert.equal(BUILTIN_PRESETS[3].name, 'Interior Minimalista Luz Natural');
});

test('3D optics, Maps Grounding parser, and Video prompt builder are deterministic', () => {
  // 24mm full-frame vertical FOV is ~53.13 deg
  assert.ok(Math.abs(focalLengthToVerticalFov(24) - 53.13) < 0.05);
  assert.ok(focalLengthToVerticalFov(16) > focalLengthToVerticalFov(50));

  const blueHour = lightingScenarioToSunPreset('Blue Hour interior encendido');
  assert.ok(blueHour.interiorGlow > 2.5);
  assert.ok(blueHour.elevationDeg < 15);

  const sources = extractGroundingSources({
    groundingChunks: [
      {
        maps: {
          title: 'Mirador Costero',
          uri: 'https://maps.google.com/?cid=123',
          placeAnswerSources: {
            reviewSnippets: [{ title: 'Vista al mar', googleMapsUri: 'https://maps.google.com/review/1' }],
          },
        },
      },
      {
        maps: {
          title: 'Duplicado',
          uri: 'https://maps.google.com/?cid=123',
        },
      },
    ],
  });
  assert.equal(sources.length, 1);
  assert.equal(sources[0].title, 'Mirador Costero');
  assert.equal(sources[0].reviewSnippets?.length, 1);

  assert.equal(detectVegetationFromGrounding('Zona con olivos y pino carrasco en Mallorca'), 'Mediterránea');
  assert.equal(detectVegetationFromGrounding('Pradera verde en Galicia con robles y helechos'), 'Atlántica');

  const vidPrompt = buildArchitecturalVideoPrompt({
    presetId: 'dolly-lateral',
    customPrompt: '',
    aspectRatio: '9:16',
    lightingScenario: 'Golden Hour',
  });
  assert.match(vidPrompt, /9:16/);
  assert.match(vidPrompt, /Golden Hour/);
});

test('buildMonthlyCostSeries and computeConsumptionSummary accurately aggregate monthly costs, tiers, cumulative carry-over, and currency', () => {
  const makeIter = (
    id: string,
    year: number,
    monthIndex0: number,
    resolution: '1K' | '2K' | '4K',
    realCostUsd: number,
    estimatedSavingsUsd: number
  ): RenderIteration => ({
    id,
    projectId: 'proj-1',
    versionNumber: 1,
    createdAt: new Date(year, monthIndex0, 15, 10, 0, 0).getTime(),
    resolution,
    aspectRatio: '16:9',
    thinkingLevel: 'low',
    model: 'models/gemini-nano-banana-2.1',
    promptUsed: '',
    paramsSnapshot: DEFAULT_RENDER_PARAMS,
    isFavorite: false,
    chainedFromIterationId: null,
    hasMask: false,
    usageMetadata: {
      promptTokenCount: 1000,
      candidatesTokenCount: 1120,
      thoughtsTokenCount: 0,
      totalTokenCount: 2120,
    },
    realCostUsd,
    realCostEur: realCostUsd * 0.92,
    estimatedSavingsUsd,
    latencyMs: 2500,
    outputAssetId: 'a1',
    maskAssetId: null,
    diagnostics: {
      response_modalities: ['IMAGE'],
      imageConfig: { aspectRatio: '16:9', imageSize: resolution },
      thinking_level: 'low',
      inputImagesCount: 1,
    },
  });

  // Reference date: Nov 2026 -> 6M window covers Jun..Nov 2026
  const refTs = new Date(2026, 10, 20).getTime();
  const sampleIters: RenderIteration[] = [
    // Prior to 6M window (Feb 2026) -> should still count toward running cumulativeCost
    makeIter('i-old', 2026, 1, '1K', 0.05, 0.02),
    // Aug 2026: 1K + 2K
    makeIter('i-aug-1', 2026, 7, '1K', 0.04, 0.05),
    makeIter('i-aug-2', 2026, 7, '2K', 0.06, 0.04),
    // Oct 2026: 4K Master (peak month)
    makeIter('i-oct-1', 2026, 9, '4K', 0.15, 0.03),
    // Nov 2026: 2K
    makeIter('i-nov-1', 2026, 10, '2K', 0.07, 0.06),
  ];

  const series6M = buildMonthlyCostSeries({
    iterations: sampleIters,
    currency: 'USD',
    eurPerUsd: 0.92,
    range: '6m',
    referenceTimestamp: refTs,
  });

  assert.equal(series6M.length, 6);
  assert.equal(series6M[0].monthKey, '2026-06');
  assert.equal(series6M[5].monthKey, '2026-11');

  // Jun 2026 carries prior 0.05 cumulative spend
  assert.ok(Math.abs(series6M[0].cumulativeCost - 0.05) < 0.0001);

  const aug = series6M.find((p) => p.monthKey === '2026-08')!;
  assert.equal(aug.rendersCount, 2);
  assert.equal(aug.count1K, 1);
  assert.equal(aug.count2K, 1);
  assert.ok(Math.abs(aug.cost1K - 0.04) < 0.0001);
  assert.ok(Math.abs(aug.cost2K - 0.06) < 0.0001);
  assert.ok(Math.abs(aug.totalCost - 0.1) < 0.0001);
  assert.ok(Math.abs(aug.cumulativeCost - 0.15) < 0.0001);

  const nov = series6M[5];
  // 0.05 (prior) + 0.10 (aug) + 0.15 (oct) + 0.07 (nov) = 0.37
  assert.ok(Math.abs(nov.cumulativeCost - 0.37) < 0.0001);

  const summaryUsd = computeConsumptionSummary(series6M, 0.25, 'USD', 0.92);
  // Visible 6M window total = 0.10 + 0.15 + 0.07 = 0.32
  assert.ok(Math.abs(summaryUsd.totalSpend - 0.32) < 0.0001);
  assert.equal(summaryUsd.totalRenders, 4);
  assert.equal(summaryUsd.peakMonthLabel, 'Oct 26');
  assert.ok(Math.abs(summaryUsd.peakMonthCost - 0.15) < 0.0001);
  assert.equal(summaryUsd.exceedsBudget, true);

  // EUR conversion + 'all' range includes Feb 2026 through Nov 2026 (10 months)
  const seriesAllEur = buildMonthlyCostSeries({
    iterations: sampleIters,
    currency: 'EUR',
    eurPerUsd: 0.92,
    range: 'all',
    referenceTimestamp: refTs,
  });
  assert.equal(seriesAllEur.length, 10);
  assert.equal(seriesAllEur[0].monthKey, '2026-02');
  assert.ok(Math.abs(seriesAllEur[9].cumulativeCost - 0.37 * 0.92) < 0.0005);

  // Empty state returns contiguous 6 months with zero totals
  const emptySeries = buildMonthlyCostSeries({
    iterations: [],
    currency: 'USD',
    eurPerUsd: 0.92,
    range: '6m',
    referenceTimestamp: refTs,
  });
  assert.equal(emptySeries.length, 6);
  const emptySummary = computeConsumptionSummary(emptySeries, 5, 'USD', 0.92);
  assert.equal(emptySummary.totalSpend, 0);
  assert.equal(emptySummary.totalRenders, 0);
  assert.equal(emptySummary.peakMonthLabel, null);
  assert.equal(emptySummary.inputOutputRatio, 0);

  // Verify input/output token aggregation, ratio, distribution, and compact formatter
  assert.equal(aug.inputTokens, 2000);
  assert.equal(aug.outputTokens, 2240);
  assert.ok(Math.abs(aug.inputOutputRatio - 0.89) < 0.01);
  assert.equal(summaryUsd.totalInputTokens, 4000);
  assert.equal(summaryUsd.totalOutputTokens, 4480);
  assert.equal(summaryUsd.totalThinkingTokens, 0);
  assert.ok(Math.abs(summaryUsd.inputOutputRatio - 0.89) < 0.01);

  const dist = buildTokenDistribution(summaryUsd);
  assert.equal(dist.length, 3);
  assert.equal(dist[0].key, 'input');
  assert.equal(dist[1].key, 'output');
  assert.equal(dist[0].sharePercent + dist[1].sharePercent + dist[2].sharePercent, 100);

  assert.equal(formatCompactTokens(850), '850');
  assert.equal(formatCompactTokens(12500), '12.5k');
  assert.equal(formatCompactTokens(1450000), '1.45M');
});

test('calculateVideoPreFlightCost and calculateVideoRealCost scale with duration, quality, end-frame clamping, and extensions', () => {
  const est5s720 = calculateVideoPreFlightCost({
    durationSeconds: 5,
    resolution: '720p',
    aspectRatio: '16:9',
    promptText: 'Slow dolly across limestone facade',
    hasStartFrame: true,
    tariffs: DEFAULT_TARIFF_CONFIG,
  });
  const est10s720 = calculateVideoPreFlightCost({
    durationSeconds: 10,
    resolution: '720p',
    aspectRatio: '16:9',
    promptText: 'Slow dolly across limestone facade',
    hasStartFrame: true,
    tariffs: DEFAULT_TARIFF_CONFIG,
  });
  const est10s1080 = calculateVideoPreFlightCost({
    durationSeconds: 10,
    resolution: '1080p',
    aspectRatio: '16:9',
    promptText: 'Slow dolly across limestone facade',
    hasStartFrame: true,
    tariffs: DEFAULT_TARIFF_CONFIG,
  });
  const est10s4k = calculateVideoPreFlightCost({
    durationSeconds: 10,
    resolution: '4k',
    aspectRatio: '16:9',
    promptText: 'Slow dolly across limestone facade',
    hasStartFrame: true,
    tariffs: DEFAULT_TARIFF_CONFIG,
  });

  // 5s * $0.15/s = $0.75 + tiny input cost
  assert.ok(est5s720.videoOutputCostUsd === 0.75);
  assert.ok(est10s720.totalCostUsd > est5s720.totalCostUsd);
  assert.ok(est10s1080.totalCostUsd > est10s720.totalCostUsd);
  assert.ok(est10s4k.totalCostUsd > est10s1080.totalCostUsd);
  assert.equal(est10s4k.videoOutputCostUsd, 6.0);

  // 2-frame interpolation clamps max duration from 15s down to 10s and adds second frame tokens
  const estInterp = calculateVideoPreFlightCost({
    durationSeconds: 15,
    resolution: '720p',
    aspectRatio: '16:9',
    promptText: 'Interpolate sunrise to noon',
    hasStartFrame: true,
    hasEndFrame: true,
    tariffs: DEFAULT_TARIFF_CONFIG,
  });
  assert.equal(estInterp.durationSeconds, 10);
  assert.ok(estInterp.inputTokens > est10s720.inputTokens);

  // Realized video cost honors returned usageMetadata
  const realVid = calculateVideoRealCost({
    durationSeconds: 8,
    resolution: '1080p',
    usageMetadata: {
      promptTokenCount: 900,
      candidatesTokenCount: 3840,
      thoughtsTokenCount: 0,
    },
    fallbackInputTokens: 600,
    tariffs: DEFAULT_TARIFF_CONFIG,
  });
  assert.equal(realVid.inputTokens, 900);
  assert.equal(realVid.outputTokens, 3840);
  // 8 * 0.30 = 2.40 + 900 * 0.30 / 1M = 2.40027
  assert.ok(Math.abs(realVid.realCostUsd - 2.40027) < 0.0001);
});

test('calculateAuxServicePreFlightCost, calculateAuxServiceRealCost, buildBaselineAnimationIdea, and ServiceCostEvent monthly audit', () => {
  const mapsEst = calculateAuxServicePreFlightCost({
    category: 'maps_grounding',
    promptText: 'Análisis parcela Mallorca',
    imageCount: 0,
    tariffs: DEFAULT_TARIFF_CONFIG,
  });
  assert.equal(mapsEst.toolFeeUsd, DEFAULT_TARIFF_CONFIG.mapsGroundingToolUsd);
  assert.ok(mapsEst.totalCostUsd > 0.025);

  const ideaEst = calculateAuxServicePreFlightCost({
    category: 'animation_idea',
    promptText: 'Fachada piedra caliza',
    imageCount: 1,
    tariffs: DEFAULT_TARIFF_CONFIG,
  });
  assert.equal(ideaEst.toolFeeUsd, 0);
  assert.ok(ideaEst.inputTokens >= 516);

  const ideaReal = calculateAuxServiceRealCost({
    category: 'animation_idea',
    usageMetadata: { promptTokenCount: 700, candidatesTokenCount: 180, thoughtsTokenCount: 40 },
    fallbackEstimate: ideaEst,
    tariffs: DEFAULT_TARIFF_CONFIG,
  });
  assert.equal(ideaReal.inputTokens, 700);
  assert.equal(ideaReal.outputTokens, 180);
  assert.ok(ideaReal.realCostUsd > 0);

  const baselineIdea = buildBaselineAnimationIdea({
    lightingScenario: 'Golden Hour',
    focalLength: '24mm Tilt-Shift',
    regionalVegetation: 'Mediterránea',
    atmosphere: 'Limpio',
    materialNotes: ['piedra marés', 'roble natural'],
    siteLabel: 'Mallorca',
  });
  assert.match(baselineIdea.sceneSummary, /Golden Hour/);
  assert.match(baselineIdea.sceneSummary, /Mallorca/);
  assert.equal(baselineIdea.recommendedPresetId, 'golden-light-shift');
  assert.match(baselineIdea.videoIdeaPrompt, /olivos|mediterráneos/i);

  // Verify ServiceCostEvent rolls into monthly series & summary
  const refTs = new Date(2026, 10, 20).getTime();
  const events: ServiceCostEvent[] = [
    {
      id: 'ev-1',
      projectId: 'proj-1',
      createdAt: new Date(2026, 10, 12).getTime(),
      category: 'video',
      label: 'Vídeo 5s · 720p',
      model: 'gemini-omni-1.2-flash',
      estimatedCostUsd: 0.7502,
      realCostUsd: 0.7503,
      realCostEur: 0.6903,
      inputTokens: 600,
      outputTokens: 1300,
      thinkingTokens: 0,
    },
  ];
  const series = buildMonthlyCostSeries({
    iterations: [],
    costEvents: events,
    currency: 'USD',
    eurPerUsd: 0.92,
    range: '6m',
    referenceTimestamp: refTs,
  });
  const nov = series[5];
  assert.equal(nov.servicesCount, 1);
  assert.ok(Math.abs(nov.costServices - 0.7503) < 0.0001);
  assert.ok(Math.abs(nov.totalCost - 0.7503) < 0.0001);
  assert.equal(nov.inputTokens, 600);
  assert.equal(nov.outputTokens, 1300);

  const summary = computeConsumptionSummary(series, 5, 'USD', 0.92);
  assert.equal(summary.totalServiceCalls, 1);
  assert.ok(Math.abs(summary.totalSpend - 0.7503) < 0.0001);
});

test('Phase 2 token compression: promptCompiler deduplicates roles, injects compact Maps directive, and sitemap uses 768px in 1K', () => {
  // 1. Structured Google Maps grounding parser extracts 6 fields + compact English directive
  const rawGrounding = [
    'SOLAR: Hemisferio norte · exposición suroeste con sol bajo en tarde',
    'ENTORNO: Costero mediterráneo en ladera con vistas al mar',
    'CLIMA_FLORA: Pinar autóctono, olivos, lavanda y suelo calizo',
    'ARQUITECTURA: Piedra marés apomazada, revoco blanco mate y pérgolas de roble',
    'LUZ: Luz marina nítida con reflejo azulado en sombras',
    'DIRECTRIZ_EN: Coastal Mallorca limestone hillside, pine & olive flora, south-west sea light, matte white plaster & mares stone.',
  ].join('\n');

  const structured = parseStructuredGeoGrounding(rawGrounding, 39.5505, 2.597);
  assert.match(structured.solarOrientation, /suroeste/i);
  assert.match(structured.environmentType, /Costero mediterráneo/i);
  assert.match(structured.climateVegetation, /Pinar autóctono/i);
  assert.match(structured.localArchStyle, /marés/i);
  assert.match(structured.naturalLight, /marina nítida/i);
  assert.match(structured.renderDirectiveEn, /Coastal Mallorca limestone hillside/);

  // Fallback for unstructured text respects southern hemisphere solar defaults
  const fallbackSouth = parseStructuredGeoGrounding('Entorno costero abierto.', -33.8688, 151.2093);
  assert.match(fallbackSouth.solarOrientation, /Hemisferio sur/i);
  assert.ok(fallbackSouth.renderDirectiveEn.includes('-33.869'));

  // 2. Role-grouped prompt compression saves >=30% tokens and prefers compact renderDirectiveEn
  const compiled = compileArchVizPrompt({
    params: DEFAULT_RENDER_PARAMS,
    resolution: '1K',
    hasBaseImage: true,
    baseAssetId: 'base-1',
    baseSendOriginal: false,
    isChainedBase: false,
    references: [
      {
        id: 'r1',
        assetId: 'a1',
        role: 'material_pbr',
        assignmentNote: 'Piedra caliza Fachada',
        sendOriginalUncompressed: false,
        paletteHexes: ['#D7C3A3'],
        enabled: true,
        zoneGroup: 'Fachada',
      },
      {
        id: 'r2',
        assetId: 'a2',
        role: 'material_pbr',
        assignmentNote: 'Roble natural pérgola',
        sendOriginalUncompressed: false,
        paletteHexes: ['#9C7B56'],
        enabled: true,
        zoneGroup: 'Interiores',
      },
      {
        id: 'r3',
        assetId: 'a3',
        role: 'lighting_atmosphere',
        assignmentNote: 'Cielo dorado suave',
        sendOriginalUncompressed: false,
        paletteHexes: [],
        enabled: true,
      },
    ],
    siteMap: {
      assetId: 'site-1',
      notes: 'Captura Satélite',
      sendOriginalUncompressed: false,
    },
    siteGeoContext: {
      lat: 39.5505,
      lng: 2.597,
      label: 'Costa de Mallorca',
      groundingSummary: 'Texto largo en español que no debería duplicarse cuando existe renderDirectiveEn compacto.',
      structured,
      suggestedVegetation: 'Mediterránea',
      sources: [],
      updatedAt: 1700000000000,
    },
    hasActiveMask: false,
  });

  assert.equal(compiled.manifest.length, 5);
  assert.ok(compiled.tokenMetrics.savedPercent >= 30, `Expected >=30% token savings, got ${compiled.tokenMetrics.savedPercent}%`);
  assert.ok(compiled.tokenMetrics.compressedEstimatedTokens < compiled.tokenMetrics.rawEstimatedTokens);
  // Shared role directive appears once for material_pbr even with 2 material refs
  const materialRuleMatches = compiled.prompt.match(/Copy ONLY PBR surface texture/g) || [];
  assert.equal(materialRuleMatches.length, 1);
  // Compact English directive is injected instead of verbose Spanish summary
  assert.ok(compiled.prompt.includes('Coastal Mallorca limestone hillside'));
  assert.ok(!compiled.prompt.includes('no debería duplicarse'));

  // 3. Site map optimization uses 768px (1 tile = 258 tokens) in 1K draft, 1024px in 2K/4K
  const site1K = getTargetOptimizationSpec('sitemap', '1K');
  const site4K = getTargetOptimizationSpec('sitemap', '4K');
  assert.equal(site1K.maxLongSide, 768);
  assert.equal(site4K.maxLongSide, 1024);
});

test('pdf_dossier pre-flight/realized cost calculation scales with PDF byte size', () => {
  const smallPdf = calculateAuxServicePreFlightCost({
    category: 'pdf_dossier',
    promptText: 'Extraer propiedades de dossier comercial',
    pdfSizeBytes: 180 * 1024,
    tariffs: DEFAULT_TARIFF_CONFIG,
  });
  const largePdf = calculateAuxServicePreFlightCost({
    category: 'pdf_dossier',
    promptText: 'Extraer propiedades de dossier comercial',
    pdfSizeBytes: 4 * 1024 * 1024,
    tariffs: DEFAULT_TARIFF_CONFIG,
  });

  assert.equal(smallPdf.category, 'pdf_dossier');
  assert.equal(smallPdf.toolFeeUsd, 0);
  assert.ok(largePdf.inputTokens > smallPdf.inputTokens);
  assert.ok(largePdf.totalCostUsd > smallPdf.totalCostUsd);

  const realPdf = calculateAuxServiceRealCost({
    category: 'pdf_dossier',
    usageMetadata: {
      promptTokenCount: 4200,
      candidatesTokenCount: 1100,
      thoughtsTokenCount: 120,
    },
    fallbackEstimate: smallPdf,
    tariffs: DEFAULT_TARIFF_CONFIG,
  });
  assert.equal(realPdf.inputTokens, 4200);
  assert.equal(realPdf.outputTokens, 1100);
  assert.equal(realPdf.thinkingTokens, 120);
  assert.ok(realPdf.realCostUsd > 0);
});

test('showcaseBuilder computes mortgage breakdown and generates XSS-safe standalone interactive HTML', async () => {
  const {
    buildStandaloneShowcaseHtml,
    computeMortgageBreakdown,
    createDefaultShowcaseConfig,
    sanitizeHexColor,
    sanitizeMediaUrl,
  } = await import('./showcaseBuilder');

  // 1. Mortgage math check: €1,000,000 property, 20% down, 3.2% annual, 25y, 10% tax
  const mort = computeMortgageBreakdown({
    priceEur: 1_000_000,
    builtAreaM2: 250,
    downPaymentPct: 20,
    annualInterestPct: 3.2,
    years: 25,
    taxesPct: 10,
  });
  assert.equal(mort.downPaymentEur, 200_000);
  assert.equal(mort.financedPrincipalEur, 800_000);
  assert.equal(mort.estimatedTaxesAndFeesEur, 100_000);
  assert.equal(mort.initialCashRequiredEur, 300_000);
  assert.equal(mort.pricePerM2Eur, 4000);
  // Standard 800k @ 3.2% / 300 months is ~$3,878/mo
  assert.ok(mort.monthlyPaymentEur > 3850 && mort.monthlyPaymentEur < 3910);

  // 2. Sanitizers strip unsafe payloads
  assert.equal(sanitizeHexColor('#C8A26A', '#000000'), '#C8A26A');
  assert.equal(sanitizeHexColor('red; background:url(x)', '#112233'), '#112233');
  assert.equal(sanitizeMediaUrl('javascript:alert(1)'), '');
  assert.equal(sanitizeMediaUrl('data:image/png;base64,AAAA'), 'data:image/png;base64,AAAA');
  assert.equal(sanitizeMediaUrl('https://example.com/render.jpg'), 'https://example.com/render.jpg');

  // 3. Standalone HTML output includes multi-unit specs and escapes injected script payloads
  const mockProject = {
    id: 'p-test',
    name: 'Residencial <script>alert(1)</script> Mar',
    createdAt: 1,
    updatedAt: 1,
    baseAssetId: null,
    baseSendOriginal: false,
    chainedBaseAssetId: null,
    chainedFromIterationId: null,
    references: [],
    siteMap: null,
    siteGeoContext: {
      lat: 39.55,
      lng: 2.59,
      label: 'Costa de Mallorca',
      groundingSummary: 'Pinar mediterráneo y piedra caliza',
      suggestedVegetation: 'Mediterránea' as const,
      sources: [],
      updatedAt: 1,
    },
    params: DEFAULT_RENDER_PARAMS,
    resolution: '2K' as const,
    thinkingLevel: 'low' as const,
    manualPromptLocked: false,
    manualPromptText: '',
    totalCostUsd: 0,
    activeIterationId: null,
  };

  const baseCfg = createDefaultShowcaseConfig(mockProject, [], 'data:image/png;base64,PLAN');
  baseCfg.accentColor = 'javascript:bad';
  baseCfg.properties[0].name = 'Villa <img src=x onerror=alert(2)> Alpha';

  const html = buildStandaloneShowcaseHtml(baseCfg, {
    heroImageUrl: 'data:image/jpeg;base64,HERO',
    before3dImageUrl: 'data:image/jpeg;base64,BEFORE',
    afterRenderImageUrl: 'data:image/jpeg;base64,AFTER',
    galleryItems: [
      {
        id: 'g1',
        title: 'Fachada Sur',
        subtitle: 'v1 · 2K',
        imageUrl: 'data:image/jpeg;base64,GAL1',
        resolution: '2K',
      },
    ],
    materialItems: [
      {
        id: 'm1',
        title: 'Caliza Capri',
        roleLabel: 'Material PBR',
        imageUrl: 'data:image/jpeg;base64,MAT1',
        paletteHexes: ['#D7C3A3'],
      },
    ],
    siteMapImageUrl: 'javascript:alert(3)',
    siteGeoSummary: 'Entorno costero',
    siteCoordinates: '39.5500, 2.5900',
    siteSources: [{ title: 'Cala', uri: 'javascript:alert(4)' }],
    videos: [],
  });

  assert.match(html, /^<!doctype html>/i);
  assert.ok(!html.includes('<script>alert(1)</script>'), 'Raw script tag must be escaped');
  assert.ok(!html.includes('<img src=x onerror=alert(2)>'), 'Raw HTML payload must be escaped');
  assert.ok(!html.includes('javascript:alert(3)'), 'Unsafe javascript: URL must be stripped');
  assert.ok(!html.includes('javascript:alert(4)'), 'Unsafe source URL must be stripped');
  assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.match(html, /Fachada Sur/);
  assert.match(html, /Caliza Capri/);
});

test('buildReactTemplateShowcasePayload serializes assets, floor plans, metadata, and sanitizes URLs for React templates', async () => {
  const {
    buildPrintableDossierHtml,
    buildReactTemplatePreviewJson,
    buildReactTemplateShowcasePayload,
    computeReactTemplatePayloadStats,
    createBlankShowcaseConfig,
    createDefaultShowcaseConfig,
    serializeReactTemplateShowcaseJson,
  } = await import('./showcaseBuilder');
  const { buildConsumptionAuditCsv } = await import('./consumptionAnalytics');

  const sharedHeroDataUrl = `data:image/jpeg;base64,${'A'.repeat(240)}`;
  const baseDataUrl = 'data:image/jpeg;base64,BASE3D';
  const planDataUrl = 'data:image/png;base64,FLOORPLAN';
  const matDataUrl = 'data:image/jpeg;base64,LIMESTONE';

  const mockProject = {
    id: 'proj-villa-sol',
    name: 'Villa Sol Mediterráneo',
    createdAt: 1700000000000,
    updatedAt: 1700005000000,
    baseAssetId: 'asset-base',
    baseSendOriginal: false,
    chainedBaseAssetId: null,
    chainedFromIterationId: null,
    references: [
      {
        id: 'ref-active',
        assetId: 'asset-mat-1',
        role: 'material_pbr' as const,
        assignmentNote: 'Piedra caliza apomazada',
        sendOriginalUncompressed: false,
        paletteHexes: ['#D7C3A3', 'bad-color'],
        enabled: true,
        zoneGroup: 'Fachada' as const,
      },
      {
        id: 'ref-disabled',
        assetId: 'asset-mat-2',
        role: 'material_pbr' as const,
        assignmentNote: 'Mármol descartado',
        sendOriginalUncompressed: false,
        paletteHexes: ['#111111'],
        enabled: false,
        zoneGroup: 'Interiores' as const,
      },
    ],
    siteMap: null,
    siteGeoContext: {
      lat: 39.5505,
      lng: 2.597,
      label: 'Son Vida, Mallorca',
      groundingSummary: 'Parcela elevada con vistas al mar y pinar autóctono.',
      suggestedVegetation: 'Mediterránea' as const,
      sources: [
        { title: 'Mirador Sur', uri: 'https://maps.google.com/?q=39.55,2.59' },
        { title: 'Malicioso', uri: 'javascript:alert(9)' },
      ],
      updatedAt: 1700004000000,
    },
    params: {
      ...DEFAULT_RENDER_PARAMS,
      selectedPaletteHexes: ['#D7C3A3', 'javascript:bad'],
    },
    resolution: '2K' as const,
    thinkingLevel: 'low' as const,
    manualPromptLocked: false,
    manualPromptText: '',
    totalCostUsd: 0.18,
    activeIterationId: 'iter-2',
  };

  // Active-only reference filtering & zone prefix in promptCompiler
  const compiled = compileArchVizPrompt({
    params: mockProject.params,
    resolution: '2K',
    hasBaseImage: true,
    baseAssetId: 'asset-base',
    baseSendOriginal: false,
    isChainedBase: false,
    references: mockProject.references,
    siteMap: null,
    siteGeoContext: mockProject.siteGeoContext,
    hasActiveMask: false,
  });
  assert.equal(compiled.manifest.length, 2, 'Disabled references must be excluded from manifest');
  assert.match(compiled.prompt, /\[Zone: Fachada\]/);
  assert.ok(!compiled.prompt.includes('Mármol descartado'));

  const mockIters: RenderIteration[] = [
    {
      id: 'iter-2',
      projectId: mockProject.id,
      versionNumber: 2,
      createdAt: 1700003000000,
      resolution: '2K',
      aspectRatio: '16:9',
      thinkingLevel: 'low',
      model: 'models/gemini-nano-banana-2.1',
      promptUsed: 'prompt',
      paramsSnapshot: { ...DEFAULT_RENDER_PARAMS, lightingScenario: 'Golden Hour' },
      isFavorite: true,
      chainedFromIterationId: null,
      hasMask: false,
      usageMetadata: {
        promptTokenCount: 1200,
        candidatesTokenCount: 1680,
        thoughtsTokenCount: 0,
        totalTokenCount: 2880,
      },
      realCostUsd: 0.08,
      realCostEur: 0.0736,
      estimatedSavingsUsd: 0.04,
      latencyMs: 3200,
      outputAssetId: 'asset-render-2',
      maskAssetId: null,
      diagnostics: {
        response_modalities: ['IMAGE'],
        imageConfig: { aspectRatio: '16:9', imageSize: '2K' },
        thinking_level: 'low',
        inputImagesCount: 2,
      },
    },
  ];

  const cfg = createDefaultShowcaseConfig(mockProject, mockIters, planDataUrl);
  cfg.floorPlans[0].propertyUnitId = cfg.properties[0].id;
  cfg.floorPlans[0].hotspots[0].xPercent = 140; // out of bounds -> should clamp to 100

  const media = {
    heroImageUrl: sharedHeroDataUrl,
    before3dImageUrl: baseDataUrl,
    afterRenderImageUrl: sharedHeroDataUrl, // identical to hero -> deduplicated assetId
    variantCompareLeftUrl: baseDataUrl,
    variantCompareRightUrl: sharedHeroDataUrl,
    galleryItems: [
      {
        id: 'iter-2',
        title: 'Render v2 · Golden Hour',
        subtitle: '24mm Tilt-Shift · Aire Cristalino',
        imageUrl: sharedHeroDataUrl,
        resolution: '2K',
      },
    ],
    materialItems: [
      {
        id: 'ref-active',
        title: 'Piedra caliza apomazada',
        roleLabel: 'Material PBR',
        imageUrl: matDataUrl,
        paletteHexes: ['#D7C3A3', 'javascript:evil'],
      },
    ],
    siteMapImageUrl: 'javascript:alert(1)',
    siteGeoSummary: mockProject.siteGeoContext.groundingSummary,
    siteCoordinates: '39.5505, 2.5970',
    siteSources: mockProject.siteGeoContext.sources,
    videos: [
      {
        id: 'vid-1',
        title: 'Recorrido Fachada',
        caption: 'Travelling 5s',
        videoUrl: 'data:video/mp4;base64,VIDEO',
        mimeType: 'video/mp4',
        durationLabel: '5 seg',
      },
    ],
  };

  // 1. Embedded Data-URL mode
  const embeddedPayload = buildReactTemplateShowcasePayload({
    project: mockProject,
    config: cfg,
    media,
    iterations: mockIters,
    embedAssetsAsDataUrls: true,
    includeVideos: false,
    maxImageLongSide: 1600,
    exportedAtIso: '2026-11-27T10:00:00.000Z',
  });

  assert.equal(embeddedPayload.schemaVersion, '1.0.0');
  assert.equal(embeddedPayload.templateTarget, 'react-archviz-showcase');
  assert.equal(embeddedPayload.projectMetadata.projectId, 'proj-villa-sol');
  assert.equal(embeddedPayload.projectMetadata.iterationsCatalog.length, 1);
  assert.equal(embeddedPayload.projectMetadata.geoContext?.sources[1].uri, '');
  assert.equal(embeddedPayload.location.siteMapImageUrl, null, 'Unsafe javascript: siteMap stripped');
  assert.equal(
    embeddedPayload.hero.assetId,
    embeddedPayload.comparators.beforeAfter.afterAssetId,
    'Identical hero/after URIs must deduplicate to a single assetId'
  );
  assert.equal(embeddedPayload.floorPlans.length, 1);
  assert.equal(embeddedPayload.floorPlans[0].propertyUnitId, cfg.properties[0].id);
  assert.equal(embeddedPayload.floorPlans[0].hotspots[0].xPercent, 100);
  assert.equal(embeddedPayload.materials[0].zoneGroup, 'Fachada');
  assert.equal(embeddedPayload.materials[0].paletteHexes[1], '#888888');
  assert.equal(embeddedPayload.videos[0].videoUrl, './assets/video-1.mp4');

  const rawJson = serializeReactTemplateShowcaseJson(embeddedPayload, true);
  const parsed = JSON.parse(rawJson);
  assert.equal(parsed.schemaVersion, '1.0.0');
  assert.equal(parsed.properties.length, 2);

  const stats = computeReactTemplatePayloadStats(embeddedPayload, rawJson);
  assert.equal(stats.floorPlanCount, 1);
  assert.equal(stats.hotspotCount, 4);
  assert.equal(stats.propertyCount, 2);
  assert.ok(stats.embeddedAssetCount >= 4);
  assert.ok(stats.byteSize > 500);

  // Preview JSON compacts long base64 strings while staying valid JSON
  const previewStr = buildReactTemplatePreviewJson(embeddedPayload, true);
  const parsedPreview = JSON.parse(previewStr);
  assert.match(parsedPreview.hero.imageUrl, /<base64 ~\d+ KB>/);

  // 2. Non-embedded manifest mode normalizes data:/blob: URLs to ./assets/*
  const manifestPayload = buildReactTemplateShowcasePayload({
    project: mockProject,
    config: cfg,
    media: { ...media, before3dImageUrl: 'blob:http://localhost:3000/fake-blob-id' },
    iterations: mockIters,
    embedAssetsAsDataUrls: false,
    includeVideos: false,
  });
  assert.match(manifestPayload.hero.imageUrl || '', /^\.\/assets\/.+\.jpg$/);
  assert.match(manifestPayload.comparators.beforeAfter.beforeImageUrl || '', /^\.\/assets\/.+\.jpg$/);
  assert.equal(Object.values(manifestPayload.assets).every((a) => !a.embedded), true);

  // 3. Blank config, printable dossier, and CSV audit smoke tests
  const blank = createBlankShowcaseConfig(mockProject, mockIters);
  assert.equal(blank.properties.length, 0);
  assert.equal(blank.floorPlans.length, 0);

  const dossierHtml = buildPrintableDossierHtml(cfg, media);
  assert.match(dossierHtml, /@page/);
  assert.match(dossierHtml, /Villa Sol Mediterráneo/i);

  const series = buildMonthlyCostSeries({
    iterations: mockIters,
    costEvents: [],
    currency: 'USD',
    eurPerUsd: 0.92,
    range: '6m',
    referenceTimestamp: 1700005000000,
  });
  const summary = computeConsumptionSummary(series, 5, 'USD', 0.92);
  const csv = buildConsumptionAuditCsv({
    series,
    summary,
    projectName: mockProject.name,
    currency: 'USD',
  });
  assert.match(csv, /Proyecto,Mes,Coste 1K/);
  assert.match(csv, /Villa Sol Mediterráneo/);
  assert.match(csv, /TOTAL PERIODO/);
});

test('projectArchive consolidates costs, builds XSS-safe A4 summary HTML, and packs complete multi-folder ZIP', async () => {
  const JSZip = (await import('jszip')).default;
  const {
    buildCompleteProjectZipBlob,
    buildProjectSummaryPdfHtml,
    computeProjectArchiveAudit,
    sanitizeArchiveSlug,
  } = await import('./projectArchive');
  const { createDefaultShowcaseConfig } = await import('./showcaseBuilder');

  assert.equal(sanitizeArchiveSlug('Residencial Bahía Azul 2026!'), 'residencial_bahia_azul_2026');

  const pngBytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13]);
  const baseBlob = new Blob([pngBytes], { type: 'image/png' });
  const refBlob = new Blob([pngBytes], { type: 'image/webp' });
  const siteBlob = new Blob([pngBytes], { type: 'image/jpeg' });
  const render1Blob = new Blob([pngBytes], { type: 'image/png' });
  const render2Blob = new Blob([pngBytes], { type: 'image/png' });
  const maskBlob = new Blob([pngBytes], { type: 'image/png' });
  const videoBlob = new Blob([new Uint8Array([0, 0, 0, 24, 102, 116, 121, 112])], {
    type: 'video/mp4',
  });

  const mockProject = {
    id: 'proj-archive-1',
    name: 'Villa Horizonte <script>alert(1)</script>',
    createdAt: 1700000000000,
    updatedAt: 1700010000000,
    baseAssetId: 'asset-base',
    baseSendOriginal: false,
    chainedBaseAssetId: null,
    chainedFromIterationId: null,
    references: [
      {
        id: 'ref-1',
        assetId: 'asset-ref-1',
        role: 'material_pbr' as const,
        assignmentNote: 'Piedra caliza <img src=x onerror=alert(2)> fachada sur',
        sendOriginalUncompressed: false,
        paletteHexes: ['#D7C3A3', 'javascript:bad'],
        enabled: true,
        zoneGroup: 'Fachada' as const,
      },
    ],
    siteMap: {
      assetId: 'asset-site',
      notes: 'Parcela orientada al sur',
      sendOriginalUncompressed: false,
    },
    siteGeoContext: {
      lat: 39.5505,
      lng: 2.597,
      label: 'Costa de Mallorca',
      groundingSummary: 'Entorno costero mediterráneo con pinares y luz cálida.',
      structured: {
        solarOrientation: 'Suroeste · sol bajo en tarde',
        environmentType: 'Costero mediterráneo',
        climateVegetation: 'Pinar autóctono y olivos',
        localArchStyle: 'Piedra marés y revoco blanco',
        naturalLight: 'Luz marina nítida',
        renderDirectiveEn: 'Coastal Mallorca limestone hillside, south-west golden light.',
      },
      suggestedVegetation: 'Mediterránea' as const,
      sources: [
        { title: 'Mirador Sur', uri: 'https://maps.google.com/?q=39.55,2.59' },
        { title: 'Malicioso', uri: 'javascript:alert(3)' },
      ],
      updatedAt: 1700002000000,
    },
    params: {
      ...DEFAULT_RENDER_PARAMS,
      lightingScenario: 'Golden Hour' as const,
      selectedPaletteHexes: ['#D7C3A3', '#F4F1EA'],
    },
    resolution: '2K' as const,
    thinkingLevel: 'low' as const,
    manualPromptLocked: false,
    manualPromptText: '',
    totalCostUsd: 0.19,
    activeIterationId: 'iter-2',
    showcaseConfig: undefined as ReturnType<typeof createDefaultShowcaseConfig> | undefined,
  };

  const mockIters: RenderIteration[] = [
    {
      id: 'iter-1',
      projectId: mockProject.id,
      versionNumber: 1,
      createdAt: 1700003000000,
      resolution: '1K',
      aspectRatio: '16:9',
      thinkingLevel: 'minimal',
      model: 'models/gemini-nano-banana-2.1',
      promptUsed: 'Prompt borrador v1',
      paramsSnapshot: { ...DEFAULT_RENDER_PARAMS, lightingScenario: 'Blue Hour interior encendido' },
      isFavorite: false,
      chainedFromIterationId: null,
      hasMask: false,
      usageMetadata: {
        promptTokenCount: 900,
        candidatesTokenCount: 1120,
        thoughtsTokenCount: 0,
        totalTokenCount: 2020,
      },
      realCostUsd: 0.04,
      realCostEur: 0.0368,
      estimatedSavingsUsd: 0.07,
      latencyMs: 2100,
      outputAssetId: 'asset-r1',
      maskAssetId: null,
      diagnostics: {
        response_modalities: ['IMAGE'],
        imageConfig: { aspectRatio: '16:9', imageSize: '1K' },
        thinking_level: 'minimal',
        inputImagesCount: 2,
      },
    },
    {
      id: 'iter-2',
      projectId: mockProject.id,
      versionNumber: 2,
      createdAt: 1700005000000,
      resolution: '4K',
      aspectRatio: '16:9',
      thinkingLevel: 'high',
      model: 'models/gemini-nano-banana-2.1',
      promptUsed: 'Prompt final 4K con máscara quirúrgica',
      paramsSnapshot: { ...DEFAULT_RENDER_PARAMS, lightingScenario: 'Golden Hour' },
      isFavorite: true,
      chainedFromIterationId: 'iter-1',
      hasMask: true,
      usageMetadata: {
        promptTokenCount: 1400,
        candidatesTokenCount: 3780,
        thoughtsTokenCount: 600,
        totalTokenCount: 5780,
      },
      realCostUsd: 0.15,
      realCostEur: 0.138,
      estimatedSavingsUsd: 0.02,
      latencyMs: 4800,
      outputAssetId: 'asset-r2',
      maskAssetId: 'asset-mask-2',
      diagnostics: {
        response_modalities: ['IMAGE'],
        imageConfig: { aspectRatio: '16:9', imageSize: '4K' },
        thinking_level: 'high',
        inputImagesCount: 3,
      },
    },
  ];

  const floorPlanDataUrl = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg==';
  const showcaseCfg = createDefaultShowcaseConfig(mockProject, mockIters, floorPlanDataUrl);
  showcaseCfg.floorPlans[0].hotspots[0].label = 'Salón <script>xss()</script>';
  mockProject.showcaseConfig = showcaseCfg;

  const mockCostEvents: ServiceCostEvent[] = [
    {
      id: 'ev-vid',
      projectId: mockProject.id,
      createdAt: 1700006000000,
      category: 'video',
      label: 'Recorrido Fachada 5s · 720p',
      model: 'gemini-omni-1.2-flash',
      estimatedCostUsd: 0.75,
      realCostUsd: 0.76,
      realCostEur: 0.6992,
      inputTokens: 500,
      outputTokens: 1200,
      thinkingTokens: 0,
    },
    {
      id: 'ev-maps',
      projectId: mockProject.id,
      createdAt: 1700002000000,
      category: 'maps_grounding',
      label: 'Análisis solar Mallorca',
      model: 'gemini-2.5-flash',
      estimatedCostUsd: 0.026,
      realCostUsd: 0.026,
      realCostEur: 0.0239,
      inputTokens: 200,
      outputTokens: 150,
      thinkingTokens: 0,
    },
  ];

  // 1. Audit math consolidation
  const audit = computeProjectArchiveAudit(mockIters, mockCostEvents, 0.92);
  assert.equal(audit.rendersCount, 2);
  assert.equal(audit.rendersByRes['1K'].count, 1);
  assert.equal(audit.rendersByRes['4K'].count, 1);
  assert.ok(Math.abs(audit.rendersCostUsd - 0.19) < 0.0001);
  assert.ok(Math.abs(audit.servicesCostUsd - 0.786) < 0.0001);
  assert.ok(Math.abs(audit.totalCostUsd - 0.976) < 0.0001);
  assert.ok(Math.abs(audit.totalCostEur - 0.976 * 0.92) < 0.0005);
  assert.equal(audit.totalInputTokens, 900 + 1400 + 500 + 200);
  assert.equal(audit.totalOutputTokens, 1120 + 3780 + 1200 + 150);
  assert.equal(audit.totalThinkingTokens, 600);

  const archiveInput = {
    project: mockProject,
    activeIteration: mockIters[1],
    iterations: mockIters,
    costEvents: mockCostEvents,
    compiledPrompt: 'STRICT_GEOMETRY_LOCK=ON :: Coastal Mallorca limestone hillside',
    tariffs: DEFAULT_TARIFF_CONFIG,
    assetsById: {
      'asset-base': {
        id: 'asset-base',
        name: 'base_3d.png',
        mimeType: 'image/png',
        width: 1920,
        height: 1080,
        originalSizeBytes: 12000,
        blob: baseBlob,
        dataUrl: floorPlanDataUrl,
      },
      'asset-ref-1': {
        id: 'asset-ref-1',
        name: 'caliza.webp',
        mimeType: 'image/webp',
        width: 768,
        height: 768,
        originalSizeBytes: 4200,
        blob: refBlob,
        dataUrl: floorPlanDataUrl,
      },
      'asset-site': {
        id: 'asset-site',
        name: 'parcela_satelite.jpg',
        mimeType: 'image/jpeg',
        width: 1024,
        height: 1024,
        originalSizeBytes: 8500,
        blob: siteBlob,
        dataUrl: floorPlanDataUrl,
      },
      'asset-r1': {
        id: 'asset-r1',
        name: 'render_v1.png',
        mimeType: 'image/png',
        width: 1280,
        height: 720,
        originalSizeBytes: 15000,
        blob: render1Blob,
        dataUrl: floorPlanDataUrl,
      },
      'asset-r2': {
        id: 'asset-r2',
        name: 'render_v2.png',
        mimeType: 'image/png',
        width: 3840,
        height: 2160,
        originalSizeBytes: 42000,
        blob: render2Blob,
        dataUrl: floorPlanDataUrl,
      },
      'asset-mask-2': {
        id: 'asset-mask-2',
        name: 'mascara_v2.png',
        mimeType: 'image/png',
        width: 1920,
        height: 1080,
        originalSizeBytes: 3100,
        blob: maskBlob,
        dataUrl: floorPlanDataUrl,
      },
    },
    videos: [
      {
        id: 'vid-1',
        title: 'Recorrido Fachada Sur',
        caption: 'Travelling cinematográfico 5s',
        mimeType: 'video/mp4',
        durationLabel: '5s · 720p',
        createdAt: 1700006000000,
        blob: videoBlob,
      },
    ],
    standaloneShowcaseHtml: '<!doctype html><html><body>Web Cliente Offline</body></html>',
    exportedAtIso: '2026-12-03T12:00:00.000Z',
  };

  // 2. Structured A4 PDF Summary HTML check (XSS-safe + complete sections)
  const pdfHtml = buildProjectSummaryPdfHtml(archiveInput);
  assert.match(pdfHtml, /^<!doctype html>/i);
  assert.match(pdfHtml, /@page\s*\{\s*size:\s*A4 portrait/i);
  assert.ok(!pdfHtml.includes('<script>alert(1)</script>'), 'Project name XSS must be escaped');
  assert.ok(!pdfHtml.includes('<img src=x onerror=alert(2)>'), 'Reference note XSS must be escaped');
  assert.ok(!pdfHtml.includes('<script>xss()</script>'), 'Hotspot XSS must be escaped');
  assert.ok(!pdfHtml.includes('javascript:alert(3)'), 'Unsafe source URL must be stripped');
  assert.match(pdfHtml, /Coastal Mallorca limestone hillside/);
  assert.match(pdfHtml, /#D7C3A3/);
  assert.match(pdfHtml, /v01|v1/i);
  assert.match(pdfHtml, /v02|v2/i);
  assert.match(pdfHtml, /Recorrido Fachada Sur/);

  // 3. Complete ZIP archive structure verification
  const zipRes = await buildCompleteProjectZipBlob(archiveInput);
  assert.ok(zipRes.filename.startsWith('proyecto_completo_') && zipRes.filename.endsWith('.zip'));
  assert.ok(zipRes.fileCount >= 14);

  const loadedZip = await JSZip.loadAsync(await zipRes.blob.arrayBuffer());
  const allPaths = Object.keys(loadedZip.files);

  assert.ok(allPaths.includes('LEEME_INDICE.txt'));
  assert.ok(allPaths.includes('informe_resumen_proyecto.html'));
  assert.ok(allPaths.includes('01_escena_y_referencias/base_3d_original.png'));
  assert.ok(allPaths.includes('01_escena_y_referencias/contexto_geografico_maps.json'));
  assert.ok(allPaths.some((p) => p.startsWith('01_escena_y_referencias/ref_01_')));
  assert.ok(allPaths.some((p) => p.startsWith('01_escena_y_referencias/emplazamiento_mapa')));
  assert.ok(allPaths.some((p) => p.startsWith('02_renders_generados/render_principal_v02')));
  assert.ok(allPaths.some((p) => p.startsWith('02_renders_generados/v01_1K_')));
  assert.ok(allPaths.some((p) => p.startsWith('02_renders_generados/v02_4K_')));
  assert.ok(allPaths.some((p) => p.startsWith('02_renders_generados/v02_mascara_edicion')));
  assert.ok(allPaths.includes('02_renders_generados/catalogo_renders.json'));
  assert.ok(allPaths.some((p) => p.startsWith('03_videos_animaciones/video_01_')));
  assert.ok(allPaths.includes('03_videos_animaciones/catalogo_videos.json'));
  assert.ok(allPaths.some((p) => p.startsWith('04_planos_y_web_cliente/plano_01_')));
  assert.ok(allPaths.includes('04_planos_y_web_cliente/web_cliente_offline.html'));
  assert.ok(allPaths.includes('04_planos_y_web_cliente/datos_web_cliente.json'));
  assert.ok(allPaths.includes('05_datos_tecnicos_y_costes/configuracion_proyecto.json'));
  assert.ok(allPaths.includes('05_datos_tecnicos_y_costes/prompt_compilado_actual.txt'));
  assert.ok(allPaths.includes('05_datos_tecnicos_y_costes/historial_prompts.txt'));
  assert.ok(allPaths.includes('05_datos_tecnicos_y_costes/auditoria_costes_y_tokens.json'));

  const auditJson = JSON.parse(
    await loadedZip.file('05_datos_tecnicos_y_costes/auditoria_costes_y_tokens.json')!.async('string')
  );
  assert.equal(auditJson.summary.rendersCount, 2);
  assert.equal(auditJson.summary.servicesCount, 2);
  assert.ok(Math.abs(auditJson.summary.totalCostUsd - 0.976) < 0.0001);

  // 4. Real binary PDF generation (Project Summary + Commercial Dossier + Consumption Audit + ZIP root embed)
  const {
    buildCommercialDossierPdfBlob,
    buildConsumptionAuditPdfBlob,
    buildProjectSummaryPdfBlob,
  } = await import('./pdfGenerator');

  const summaryPdf = buildProjectSummaryPdfBlob(archiveInput);
  assert.ok(summaryPdf.filename.startsWith('resumen_proyecto_') && summaryPdf.filename.endsWith('.pdf'));
  assert.ok(summaryPdf.pageCount >= 1);
  assert.equal(summaryPdf.blob.type, 'application/pdf');
  const summaryPdfHead = Buffer.from(await summaryPdf.blob.arrayBuffer()).subarray(0, 5).toString('ascii');
  assert.equal(summaryPdfHead, '%PDF-');

  const zipWithPdf = await buildCompleteProjectZipBlob({
    ...archiveInput,
    summaryPdfBlob: summaryPdf.blob,
  });
  const loadedZipWithPdf = await JSZip.loadAsync(await zipWithPdf.blob.arrayBuffer());
  assert.ok(loadedZipWithPdf.file('informe_resumen_proyecto.pdf'), 'ZIP must embed binary PDF summary at root');

  const dossierPdf = buildCommercialDossierPdfBlob(showcaseCfg, {
    heroImageUrl: floorPlanDataUrl,
    before3dImageUrl: floorPlanDataUrl,
    afterRenderImageUrl: floorPlanDataUrl,
    galleryItems: [{ id: 'g1', title: 'Fachada Sur', subtitle: 'v2 · 4K', imageUrl: floorPlanDataUrl, resolution: '4K' }],
    materialItems: [],
    siteMapImageUrl: null,
    siteGeoSummary: null,
    siteCoordinates: null,
    siteSources: [],
    videos: [],
  });
  assert.ok(dossierPdf.filename.endsWith('.pdf'));
  assert.ok(dossierPdf.pageCount >= 2);
  const dossierHead = Buffer.from(await dossierPdf.blob.arrayBuffer()).subarray(0, 5).toString('ascii');
  assert.equal(dossierHead, '%PDF-');

  const series = buildMonthlyCostSeries({
    iterations: mockIters,
    costEvents: mockCostEvents,
    currency: 'EUR',
    eurPerUsd: 0.92,
    range: '6m',
    referenceTimestamp: 1700010000000,
  });
  const summary = computeConsumptionSummary(series, 5, 'EUR', 0.92);
  const auditPdf = buildConsumptionAuditPdfBlob({
    series,
    summary,
    projectName: mockProject.name,
    currency: 'EUR',
  });
  assert.ok(auditPdf.filename.endsWith('.pdf'));
  const auditHead = Buffer.from(await auditPdf.blob.arrayBuffer()).subarray(0, 5).toString('ascii');
  assert.equal(auditHead, '%PDF-');
});

test('Nano Banana 3 catalog, capability clamping, 8K costing, and 14 aspect ratios work with full NB2.1 compatibility', async () => {
  const {
    DEFAULT_MODEL_ID,
    LEGACY_MODEL_ID,
    MODEL_CATALOG,
    getModelProfile,
    mergeOutputTokensByRes,
    normalizeModelId,
    resolveAspectRatioForModel,
    resolveResolutionForModel,
    resolveThinkingLevelForModel,
  } = await import('./modelCatalog');

  assert.equal(DEFAULT_MODEL_ID, 'gemini-nano-banana-3');
  assert.equal(LEGACY_MODEL_ID, 'gemini-nano-banana-2.1');
  assert.equal(MODEL_CATALOG.length, 2);

  const nb3 = getModelProfile(DEFAULT_MODEL_ID);
  const nb21 = getModelProfile(LEGACY_MODEL_ID);
  assert.equal(nb3.aspectRatios.length, 14);
  assert.equal(nb3.capabilities.supports8K, true);
  assert.equal(nb3.capabilities.supportsUpscale, true);
  assert.equal(nb3.capabilities.supportsAlpha, true);
  assert.equal(nb3.capabilities.supportsLayers, true);
  assert.equal(nb3.capabilities.supportsSvg, true);
  assert.equal(nb3.capabilities.supportsDenseMaps, true);
  assert.equal(nb3.capabilities.supportsWebGrounding, true);
  assert.deepEqual(nb3.thinkingLevels, ['minimal', 'medium', 'high']);

  assert.equal(nb21.capabilities.supports8K, false);
  assert.equal(nb21.capabilities.supportsUpscale, false);
  assert.equal(nb21.capabilities.supportsAlpha, false);
  assert.equal(nb21.capabilities.supportsLayers, false);
  assert.equal(nb21.capabilities.supportsSvg, false);
  assert.equal(nb21.capabilities.supportsDenseMaps, false);
  assert.equal(nb21.capabilities.supportsWebGrounding, false);
  assert.deepEqual(nb21.thinkingLevels, ['minimal', 'low', 'medium', 'high']);

  // Clamping helpers prevent invalid cross-model parameters
  assert.equal(normalizeModelId('models/gemini-nano-banana-3'), 'gemini-nano-banana-3');
  assert.equal(normalizeModelId('models/gemini-nano-banana-2.1'), 'gemini-nano-banana-2.1');
  assert.equal(resolveResolutionForModel('8K', LEGACY_MODEL_ID), '4K');
  assert.equal(resolveResolutionForModel('8K', DEFAULT_MODEL_ID), '8K');
  assert.equal(resolveThinkingLevelForModel('low', DEFAULT_MODEL_ID), 'medium');
  assert.equal(resolveThinkingLevelForModel('low', LEGACY_MODEL_ID), 'low');
  assert.equal(resolveAspectRatioForModel('4:1', DEFAULT_MODEL_ID), '4:1');
  assert.equal(resolveAspectRatioForModel('4:1', LEGACY_MODEL_ID), '21:9');
  assert.equal(resolveAspectRatioForModel('1:8', LEGACY_MODEL_ID), '9:16');

  // Legacy tariff table without 8K merges safely
  const mergedTokens = mergeOutputTokensByRes(DEFAULT_MODEL_ID, { '1K': 1120, '2K': 1680, '4K': 3780 });
  assert.equal(mergedTokens['8K'], 11340);

  // 14 official NB3 aspect ratio detection & upscale 8K optimization protection
  assert.equal(detectClosestAspectRatio(2560, 1080), '21:9');
  assert.equal(detectClosestAspectRatio(1600, 2000), '4:5');
  assert.equal(detectClosestAspectRatio(2000, 1600), '5:4');
  assert.equal(detectClosestAspectRatio(1200, 1800), '2:3');
  assert.equal(detectClosestAspectRatio(1500, 2000), '3:4');
  assert.equal(detectClosestAspectRatio(4000, 1000), '4:1');
  assert.equal(detectClosestAspectRatio(4000, 1000, nb21.aspectRatios), '21:9');

  const upscale8KSpec = getTargetOptimizationSpec('base', '8K', 'upscale');
  assert.ok(upscale8KSpec.maxLongSide >= 2048, '8K upscale must preserve >=2K base resolution');
  assert.equal(upscale8KSpec.mimeType, 'image/webp');
  assert.ok(upscale8KSpec.quality >= 0.95);

  // 8K output tokens (11340) -> 11340 * $30 / 1M = $0.3402
  const prod8K = calculatePreFlightCost({
    resolution: '8K',
    thinkingLevel: 'medium',
    promptText: 'A'.repeat(400),
    optimizedImages: [{ width: 2048, height: 1152 }],
    originalImages: [{ width: 3840, height: 2160 }],
    tariffs: DEFAULT_TARIFF_CONFIG,
  });
  assert.equal(prod8K.outputTokens, 11340);
  assert.ok(Math.abs(prod8K.outputCostUsd - 0.3402) < 0.0001);

  const real8K = calculateRealCostFromUsage(
    { promptTokenCount: 1000, candidatesTokenCount: 11340, thoughtsTokenCount: 0, totalTokenCount: 12340 },
    '8K',
    DEFAULT_TARIFF_CONFIG
  );
  // 1000*1.5/1M + 11340*30/1M = 0.0015 + 0.3402 = 0.3417
  assert.ok(Math.abs(real8K.realCostUsd - 0.3417) < 0.00001);

  const simWith8K = simulateProjectBudget({
    drafts1K: 4,
    finals2K: 2,
    finals4K: 1,
    finals8K: 2,
    thinkingLevel: 'medium',
    avgInputTokensPerCall: 1500,
    tariffs: DEFAULT_TARIFF_CONFIG,
  });
  assert.equal(simWith8K.totalCalls, 9);
  assert.ok(simWith8K.final8KCostUsd > 0.68);
});

test('Nano Banana 3 promptCompiler task modes, transparent alpha rules, ZIP layers/SVG, PDF 8K, and legacy hydration', async () => {
  const JSZip = (await import('jszip')).default;
  const { normalizeRenderParams } = await import('./presets');
  const { normalizeStoredIteration, normalizeStoredProject } = await import('./db');
  const { buildCompleteProjectZipBlob, buildProjectSummaryPdfHtml, computeProjectArchiveAudit } = await import('./projectArchive');
  const { buildConsumptionAuditPdfBlob, buildProjectSummaryPdfBlob } = await import('./pdfGenerator');

  // 1. Prompt compiler handles NB3 tasks and transparent background without contradictory sky/grain directives
  const transparentCompiled = compileArchVizPrompt({
    params: { ...DEFAULT_RENDER_PARAMS, taskMode: 'render', backgroundMode: 'transparent' },
    resolution: '2K',
    hasBaseImage: true,
    baseAssetId: 'b1',
    baseSendOriginal: false,
    isChainedBase: false,
    references: [],
    siteMap: null,
    siteGeoContext: null,
    hasActiveMask: false,
  });
  assert.match(transparentCompiled.prompt, /ALPHA_BACKGROUND=TRANSPARENT/);
  assert.ok(!transparentCompiled.prompt.includes('micro film grain'));

  const denseDepth = compileArchVizPrompt({
    params: { ...DEFAULT_RENDER_PARAMS, taskMode: 'dense_maps', denseMapType: 'normals' },
    resolution: '2K',
    hasBaseImage: true,
    baseAssetId: 'b1',
    baseSendOriginal: false,
    isChainedBase: false,
    references: [],
    siteMap: null,
    siteGeoContext: null,
    hasActiveMask: false,
  });
  assert.match(denseDepth.prompt, /NORMALS/);
  assert.match(denseDepth.prompt, /Surface Normals Map/);

  const layerDecomp = compileArchVizPrompt({
    params: { ...DEFAULT_RENDER_PARAMS, taskMode: 'layer_decompose' },
    resolution: '2K',
    hasBaseImage: true,
    baseAssetId: 'b1',
    baseSendOriginal: false,
    isChainedBase: false,
    references: [],
    siteMap: null,
    siteGeoContext: null,
    hasActiveMask: false,
  });
  assert.match(layerDecomp.prompt, /Layer Decomposer/);
  assert.match(layerDecomp.prompt, /4 full-canvas RGBA PNG layers/);

  const svgMode = compileArchVizPrompt({
    params: { ...DEFAULT_RENDER_PARAMS, taskMode: 'svg_layering' },
    resolution: '2K',
    hasBaseImage: true,
    baseAssetId: 'b1',
    baseSendOriginal: false,
    isChainedBase: false,
    references: [],
    siteMap: null,
    siteGeoContext: null,
    hasActiveMask: false,
  });
  assert.match(svgMode.prompt, /Layered SVG/);
  assert.match(svgMode.prompt, /editable layered architectural SVG/);

  // 2. Legacy IndexedDB hydration fills missing NB3 fields without error
  const hydratedParams = normalizeRenderParams({ lightingScenario: 'Golden Hour' });
  assert.equal(hydratedParams.taskMode, 'render');
  assert.equal(hydratedParams.backgroundMode, 'auto');
  assert.equal(hydratedParams.denseMapType, 'depth');
  assert.equal(hydratedParams.useWebGrounding, false);

  const hydratedProject = normalizeStoredProject({
    id: 'legacy-proj',
    name: 'Proyecto Antiguo',
    createdAt: 1,
    updatedAt: 2,
    baseAssetId: null,
    baseSendOriginal: false,
    chainedBaseAssetId: null,
    chainedFromIterationId: null,
    references: [],
    siteMap: null,
    siteGeoContext: null,
    params: { lightingScenario: 'Golden Hour' } as typeof DEFAULT_RENDER_PARAMS,
    resolution: '2K',
    thinkingLevel: 'low',
    manualPromptLocked: false,
    manualPromptText: '',
    totalCostUsd: 0,
    activeIterationId: null,
  });
  assert.equal(hydratedProject.params.taskMode, 'render');
  assert.equal(hydratedProject.params.useWebGrounding, false);

  const hydratedIter = normalizeStoredIteration({
    id: 'legacy-iter',
    projectId: 'legacy-proj',
    versionNumber: 1,
    createdAt: 1000,
    resolution: '4K',
    aspectRatio: '16:9',
    thinkingLevel: 'high',
    model: 'gemini-nano-banana-2.1',
    promptUsed: 'legacy',
    paramsSnapshot: { lightingScenario: 'Golden Hour' } as typeof DEFAULT_RENDER_PARAMS,
    isFavorite: false,
    chainedFromIterationId: null,
    hasMask: false,
    usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 3780, thoughtsTokenCount: 0, totalTokenCount: 3880 },
    realCostUsd: 0.12,
    realCostEur: 0.11,
    estimatedSavingsUsd: 0,
    latencyMs: 3000,
    outputAssetId: 'a1',
    maskAssetId: null,
    diagnostics: {
      response_modalities: ['IMAGE'],
      imageConfig: { aspectRatio: '16:9', imageSize: '4K' },
      thinking_level: 'high',
      inputImagesCount: 1,
    },
  });
  assert.equal(hydratedIter.taskMode, 'render');
  assert.equal(hydratedIter.backgroundMode, 'auto');

  // 3. ZIP + PDF + Monthly Analytics support 8K renders, decomposed layers, and SVG outputs
  const pngBytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13]);
  const pngBlob = new Blob([pngBytes], { type: 'image/png' });
  const tinyPngDataUrl = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg==';
  const nb3Iter: RenderIteration = {
    ...hydratedIter,
    id: 'iter-nb3-8k',
    resolution: '8K',
    model: 'gemini-nano-banana-3',
    thinkingLevel: 'medium',
    realCostUsd: 0.35,
    realCostEur: 0.322,
    taskMode: 'layer_decompose',
    backgroundMode: 'transparent',
    outputAssetId: 'asset-8k',
    layerAssetIds: [
      { assetId: 'asset-layer-1', label: 'Foreground', mimeType: 'image/png', layerIndex: 1 },
      { assetId: 'asset-layer-2', label: 'Background', mimeType: 'image/png', layerIndex: 2 },
    ],
    svgContent: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10"/></svg>',
  };

  const audit8K = computeProjectArchiveAudit([nb3Iter], [], 0.92);
  assert.equal(audit8K.rendersByRes['8K'].count, 1);
  assert.ok(Math.abs(audit8K.rendersByRes['8K'].costUsd - 0.35) < 0.0001);

  const archiveInput8K = {
    project: hydratedProject,
    activeIteration: nb3Iter,
    iterations: [nb3Iter],
    costEvents: [],
    compiledPrompt: 'NB3 8K',
    tariffs: DEFAULT_TARIFF_CONFIG,
    assetsById: {
      'asset-8k': { id: 'asset-8k', name: 'render_8k.png', mimeType: 'image/png', width: 7680, height: 4320, originalSizeBytes: 1000, blob: pngBlob, dataUrl: tinyPngDataUrl },
      'asset-layer-1': { id: 'asset-layer-1', name: 'layer_1.png', mimeType: 'image/png', width: 2048, height: 1152, originalSizeBytes: 500, blob: pngBlob, dataUrl: tinyPngDataUrl },
      'asset-layer-2': { id: 'asset-layer-2', name: 'layer_2.png', mimeType: 'image/png', width: 2048, height: 1152, originalSizeBytes: 500, blob: pngBlob, dataUrl: tinyPngDataUrl },
    },
    videos: [],
    exportedAtIso: '2026-12-10T12:00:00.000Z',
  };

  const html8K = buildProjectSummaryPdfHtml(archiveInput8K);
  assert.match(html8K, /Renders 8K \(Ultra Master\)/);
  assert.match(html8K, /2 Capas/);
  assert.match(html8K, /SVG/);

  const zip8K = await buildCompleteProjectZipBlob(archiveInput8K);
  const loaded8K = await JSZip.loadAsync(await zip8K.blob.arrayBuffer());
  const paths8K = Object.keys(loaded8K.files);
  assert.ok(paths8K.some((p) => p.startsWith('02_renders_generados/layers/v01_layer_01_foreground')));
  assert.ok(paths8K.some((p) => p.startsWith('02_renders_generados/layers/v01_layer_02_background')));
  assert.ok(paths8K.some((p) => p.startsWith('02_renders_generados/svg/v01_') && p.endsWith('.svg')));

  const pdf8K = buildProjectSummaryPdfBlob(archiveInput8K);
  assert.equal(Buffer.from(await pdf8K.blob.arrayBuffer()).subarray(0, 5).toString('ascii'), '%PDF-');

  const series8K = buildMonthlyCostSeries({
    iterations: [nb3Iter],
    currency: 'USD',
    eurPerUsd: 0.92,
    range: '6m',
    referenceTimestamp: nb3Iter.createdAt,
  });
  const point8K = series8K[series8K.length - 1];
  assert.equal(point8K.count8K, 1);
  assert.ok(Math.abs(point8K.cost8K - 0.35) < 0.0001);
  const summary8K = computeConsumptionSummary(series8K, 5, 'USD', 0.92);
  const auditPdf8K = buildConsumptionAuditPdfBlob({
    series: series8K,
    summary: summary8K,
    projectName: 'Proyecto 8K',
    currency: 'USD',
  });
  assert.equal(Buffer.from(await auditPdf8K.blob.arrayBuffer()).subarray(0, 5).toString('ascii'), '%PDF-');
});







