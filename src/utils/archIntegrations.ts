import type {
  FocalLengthOption,
  LightingScenario,
  MapsGroundingReviewSnippet,
  MapsGroundingSource,
  RegionalVegetation,
  SiteGeoStructured,
  VideoAspectRatio,
} from '../types/studio';

export interface SunLightingPreset {
  azimuthDeg: number;
  elevationDeg: number;
  sunColor: string;
  skyColor: string;
  groundColor: string;
  fogColor: string;
  sunIntensity: number;
  ambientIntensity: number;
  interiorGlow: number;
}

export interface VideoMotionPreset {
  id: string;
  label: string;
  summary: string;
  prompt: string;
}

export const VIDEO_MOTION_PRESETS: VideoMotionPreset[] = [
  {
    id: 'dolly-lateral',
    label: 'Travelling Lateral Editorial',
    summary: 'Desplazamiento lateral suave manteniendo verticales paralelas',
    prompt:
      'Ultra-smooth architectural lateral tracking dolly shot across the facade, locked tripod horizon with parallel verticals, gentle natural breeze rustling foliage leaves, subtle specular shimmer across water and glass, photorealistic cinema camera movement.',
  },
  {
    id: 'drone-reveal',
    label: 'Ascenso Drone Cinematográfico',
    summary: 'Elevación lenta revelando volúmenes, piscina y paisaje',
    prompt:
      'Slow stabilized architectural drone crane ascent revealing the cantilevered roofline, terrace pool reflections, and surrounding landscape horizon, subtle drifting clouds and soft sunlight caustics, zero geometry warping.',
  },
  {
    id: 'golden-light-shift',
    label: 'Transición Solar Golden Hour',
    summary: 'Movimiento sutil de luz rasante y reflejos interiores',
    prompt:
      'Steady tripod architectural cinematography with slow warm golden sunlight gliding across limestone walls and timber pergolas, lengthening crisp shadows while warm 3000K interior recessed lights gently illuminate through glazing, subtle wind in trees.',
  },
  {
    id: 'push-in-glazing',
    label: 'Push-In Arquitectónico',
    summary: 'Acercamiento lento hacia carpinterías, piedra y agua',
    prompt:
      'Slow deliberate forward push-in camera glide toward the main architectural terrace and floor-to-ceiling glass openings, crisp Fresnel sky reflections shifting naturally across glazing and rippling pool water, ultra-sharp architectural film look.',
  },
];

/**
 * Converts a 35mm full-frame equivalent focal length (mm) into vertical FOV in degrees.
 * Full-frame 35mm sensor height is 24mm.
 */
export function focalLengthToVerticalFov(focalMm: number): number {
  const clamped = Math.max(12, Math.min(135, focalMm));
  const fovRad = 2 * Math.atan(24 / (2 * clamped));
  return Number(((fovRad * 180) / Math.PI).toFixed(2));
}

export function parseFocalLengthOptionMm(option: FocalLengthOption): number {
  const match = option.match(/(\d+)/);
  return match ? Number(match[1]) : 24;
}

export function mapFocalMmToStudioOption(focalMm: number): FocalLengthOption {
  if (focalMm <= 19) return '16mm';
  if (focalMm <= 29) return '24mm Tilt-Shift';
  if (focalMm <= 42) return '35mm';
  if (focalMm <= 67) return '50mm';
  return '85mm';
}

export function lightingScenarioToSunPreset(
  scenario: LightingScenario
): SunLightingPreset {
  switch (scenario) {
    case 'Mediodía Mediterráneo':
      return {
        azimuthDeg: 145,
        elevationDeg: 58,
        sunColor: '#FFF7E8',
        skyColor: '#A9CBEF',
        groundColor: '#8B7D6B',
        fogColor: '#C9DDF0',
        sunIntensity: 3.1,
        ambientIntensity: 0.9,
        interiorGlow: 0.15,
      };
    case 'Golden Hour':
      return {
        azimuthDeg: 248,
        elevationDeg: 16,
        sunColor: '#FFAC5E',
        skyColor: '#6C84A8',
        groundColor: '#5B493B',
        fogColor: '#C8A589',
        sunIntensity: 2.9,
        ambientIntensity: 0.65,
        interiorGlow: 1.5,
      };
    case 'Blue Hour interior encendido':
      return {
        azimuthDeg: 270,
        elevationDeg: 6,
        sunColor: '#6A8CC4',
        skyColor: '#25395C',
        groundColor: '#1E2430',
        fogColor: '#23324D',
        sunIntensity: 0.85,
        ambientIntensity: 0.55,
        interiorGlow: 3.4,
      };
    case 'Overcast suave':
      return {
        azimuthDeg: 120,
        elevationDeg: 45,
        sunColor: '#E8EEF5',
        skyColor: '#B8C3D0',
        groundColor: '#6E7278',
        fogColor: '#BFC8D2',
        sunIntensity: 1.45,
        ambientIntensity: 1.35,
        interiorGlow: 0.45,
      };
  }
}

/**
 * Extracts verified Google Maps grounding sources (place links & review snippets)
 * from Gemini API `response.candidates[0].groundingMetadata`.
 */
export function extractGroundingSources(
  groundingMetadata: unknown
): MapsGroundingSource[] {
  if (!groundingMetadata || typeof groundingMetadata !== 'object') {
    return [];
  }

  const meta = groundingMetadata as {
    groundingChunks?: Array<{
      maps?: {
        uri?: string;
        title?: string;
        placeId?: string;
        placeAnswerSources?: {
          reviewSnippets?: Array<{
            title?: string;
            googleMapsUri?: string;
            uri?: string;
          }>;
        };
      };
    }>;
  };

  const chunks = Array.isArray(meta.groundingChunks) ? meta.groundingChunks : [];
  const seenUris = new Set<string>();
  const sources: MapsGroundingSource[] = [];

  for (const chunk of chunks) {
    const maps = chunk?.maps;
    if (!maps?.uri || typeof maps.uri !== 'string') continue;
    const normalizedUri = maps.uri.trim();
    if (!normalizedUri || seenUris.has(normalizedUri)) continue;
    seenUris.add(normalizedUri);

    const rawSnippets = maps.placeAnswerSources?.reviewSnippets ?? [];
    const reviewSnippets: MapsGroundingReviewSnippet[] = [];
    for (const s of rawSnippets) {
      const sUri = (s.googleMapsUri || s.uri || '').trim();
      if (sUri) {
        reviewSnippets.push({
          title: s.title?.trim() || 'Reseña en Google Maps',
          uri: sUri,
        });
      }
    }

    sources.push({
      title: maps.title?.trim() || 'Ubicación en Google Maps',
      uri: normalizedUri,
      placeId: maps.placeId,
      reviewSnippets: reviewSnippets.length > 0 ? reviewSnippets : undefined,
    });
  }

  return sources;
}

/**
 * Deterministically infers the closest studio RegionalVegetation biome from
 * Maps Grounding site analysis text.
 */
export function detectVegetationFromGrounding(
  analysisText: string
): RegionalVegetation | null {
  const lower = analysisText.toLowerCase();
  if (
    /mediterr[aá]ne|olivo|cipr[eé]s|pino carrasco|romero|lavanda|mallorca|ibiza|valencia|costa blanca|costa brava|m[aá]laga|marbella|alicante/.test(
      lower
    )
  ) {
    return 'Mediterránea';
  }
  if (
    /tropical|palmera|caribe|canarias|hawaii|miami|ex[oó]tic|h[uú]medo tropical|strelitzia/.test(
      lower
    )
  ) {
    return 'Tropical';
  }
  if (
    /atl[aá]ntic|cant[aá]bric|galicia|asturias|pa[ií]s vasco|bilbao|san sebasti[aá]n|roble|helecho|abedul|hortensia|pradera/.test(
      lower
    )
  ) {
    return 'Atlántica';
  }
  if (
    /urbano|ensanche|casco hist[oó]rico|centro ciudad|edificio entre medianeras|avenida|metropolitan/.test(
      lower
    )
  ) {
    return 'Urbana';
  }
  return null;
}

/**
 * Builds a clean, deterministic ArchViz motion prompt for Gemini Omni Flash video generation.
 */
export function buildArchitecturalVideoPrompt(input: {
  presetId: string;
  customPrompt: string;
  aspectRatio: VideoAspectRatio;
  lightingScenario?: LightingScenario;
  hasEndFrame?: boolean;
}): string {
  const preset =
    VIDEO_MOTION_PRESETS.find((p) => p.id === input.presetId) ??
    VIDEO_MOTION_PRESETS[0];
  const baseMotion = input.customPrompt.trim() || preset.prompt;
  const framingNote =
    input.aspectRatio === '9:16'
      ? 'Vertical 9:16 architectural reel composition, smooth stabilized cinema motion.'
      : 'Widescreen 16:9 architectural showcase framing, locked horizon, crisp architectural lines.';
  const lightNote = input.lightingScenario
    ? `Maintain consistent "${input.lightingScenario}" architectural lighting fidelity.`
    : '';
  const interpolationNote = input.hasEndFrame
    ? 'Smoothly interpolate camera motion, shadows, and reflections from the first reference frame to the second ending frame with zero structural morphing.'
    : '';
  return [
    baseMotion,
    interpolationNote,
    framingNote,
    lightNote,
    'Preserve strict architectural geometry, clean facade edges, realistic materials, and natural physics.',
  ]
    .filter(Boolean)
    .join(' ');
}

/**
 * Generates an immediate zero-token personalized scene description & video animation idea
 * tailored to a specific rendered image's lighting, optics, materials, and geographic context.
 */
export function buildBaselineAnimationIdea(input: {
  lightingScenario: LightingScenario;
  focalLength: FocalLengthOption;
  regionalVegetation: RegionalVegetation;
  atmosphere: string;
  materialNotes?: string[];
  siteLabel?: string | null;
}): {
  sceneSummary: string;
  videoIdeaPrompt: string;
  recommendedPresetId: string;
} {
  const {
    lightingScenario,
    focalLength,
    regionalVegetation,
    atmosphere,
    materialNotes = [],
    siteLabel,
  } = input;

  const cleanNotes = materialNotes.map((n) => n.trim()).filter(Boolean).slice(0, 2);
  const materialClause =
    cleanNotes.length > 0 ? ` con acabados de ${cleanNotes.join(' y ')}` : '';
  const siteClause = siteLabel ? ` en ${siteLabel}` : '';

  const sceneSummary = `Encuadre arquitectónico ${focalLength}${materialClause}${siteClause}, iluminación ${lightingScenario}, atmósfera ${atmosphere.toLowerCase()} y paisajismo de carácter ${regionalVegetation.toLowerCase()}.`;

  let recommendedPresetId = 'dolly-lateral';
  let motionCore =
    'Travelling lateral lento con horizontes y verticales bloqueadas, revelando profundidad de fachadas y reflejos suaves en carpinterías y agua';

  if (lightingScenario === 'Golden Hour' || lightingScenario === 'Blue Hour interior encendido') {
    recommendedPresetId = 'golden-light-shift';
    motionCore =
      'Plano cinematográfico estable con avance muy sutil mientras la luz rasante se desplaza por los volúmenes y las luminarias interiores cálidas ganan protagonismo en los reflejos del vidrio';
  } else if (focalLength === '16mm') {
    recommendedPresetId = 'drone-reveal';
    motionCore =
      'Ascenso suave tipo grúa estabilizada que abre perspectiva sobre los volúmenes en voladizo, terrazas y el paisaje circundante';
  } else if (focalLength === '50mm' || focalLength === '85mm') {
    recommendedPresetId = 'push-in-glazing';
    motionCore =
      'Acercamiento lento (push-in) hacia las texturas constructivas, juntas de fachada y reflejos Fresnel sobre el vidrio';
  }

  const foliageNote =
    regionalVegetation === 'Mediterránea'
      ? 'brisa suave meciendo olivos y pinos mediterráneos'
      : regionalVegetation === 'Tropical'
        ? 'movimiento orgánico en palmeras y vegetación exuberante'
        : regionalVegetation === 'Atlántica'
          ? 'brisa fresca en frondosas atlánticas y nubes suaves avanzando'
          : 'movimiento sutil de atmósfera urbana y reflejos en fachadas';

  const videoIdeaPrompt = `${motionCore}; ${foliageNote}${materialClause}. Mantener geometría arquitectónica estricta y nitidez editorial.`;

  return {
    sceneSummary,
    videoIdeaPrompt,
    recommendedPresetId,
  };
}

/**
 * Deterministically parses compact `KEY: value` structured output from Gemini Maps Grounding
 * into a strongly typed `SiteGeoStructured` object (0 extra LLM calls, safe fallback for free text).
 */
export function parseStructuredGeoGrounding(
  rawText: string,
  lat: number,
  lng: number
): SiteGeoStructured {
  const cleanLine = (v: string | undefined, fallback: string, maxLen = 120): string => {
    const cleaned = (v || '')
      .replace(/^\*\*|\*\*$/g, '')
      .replace(/^[-•*]\s*/, '')
      .replace(/\s+/g, ' ')
      .trim();
    return cleaned ? cleaned.slice(0, maxLen) : fallback;
  };

  const extractKey = (keys: string[]): string | undefined => {
    for (const k of keys) {
      const re = new RegExp(`(?:^|\\n)\\s*(?:\\*\\*)?${k}(?:\\*\\*)?\\s*[:\\-]\\s*(.+)`, 'i');
      const m = rawText.match(re);
      if (m && m[1]?.trim()) return m[1].trim();
    }
    return undefined;
  };

  const defaultSolar =
    lat >= 0
      ? 'Hemisferio norte · sol principal sur/suroeste'
      : 'Hemisferio sur · sol principal norte/noroeste';

  const solarOrientation = cleanLine(
    extractKey(['SOLAR', 'ORIENTACION_SOLAR', 'ORIENTACIÓN_SOLAR', 'ORIENTACION']),
    defaultSolar,
    100
  );
  const environmentType = cleanLine(
    extractKey(['ENTORNO', 'TIPO_ENTORNO', 'ENVIRONMENT']),
    'Residencial contemporáneo integrado',
    100
  );
  const climateVegetation = cleanLine(
    extractKey(['CLIMA_FLORA', 'VEGETACION', 'VEGETACIÓN', 'CLIMA', 'FLORA']),
    'Vegetación autóctona local y suelos naturales',
    120
  );
  const localArchStyle = cleanLine(
    extractKey(['ARQUITECTURA', 'ESTILO', 'MATERIALIDAD', 'ESTILO_ARQUITECTONICO']),
    'Materiales constructivos locales y acabados minerales',
    120
  );
  const naturalLight = cleanLine(
    extractKey(['LUZ', 'ILUMINACION', 'ILUMINACIÓN', 'LUZ_NATURAL']),
    'Luz natural limpia coherente con latitud local',
    100
  );

  const explicitDirective = extractKey(['DIRECTRIZ_EN', 'RENDER_EN', 'DIRECTIVE_EN', 'DIRECTRIZ']);
  const fallbackDirective = `Site (${lat.toFixed(3)},${lng.toFixed(3)}): ${environmentType}; ${climateVegetation}; ${localArchStyle}; ${naturalLight}.`;
  const renderDirectiveEn = cleanLine(explicitDirective, fallbackDirective, 170);

  return {
    solarOrientation,
    environmentType,
    climateVegetation,
    localArchStyle,
    naturalLight,
    renderDirectiveEn,
  };
}


