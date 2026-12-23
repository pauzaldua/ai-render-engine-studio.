import type { RenderParams, RenderPreset } from '../types/studio';

export const DEFAULT_RENDER_PARAMS: RenderParams = {
  strictGeometryLock: true,
  interventionStrength: 68,
  focalLength: '24mm Tilt-Shift',
  aperture: 9.0,
  whiteBalanceK: 5600,
  dynamicRange: 'Highlight Rolloff Natural',
  filmGrain: 4,
  lightingScenario: 'Mediodía Mediterráneo',
  shadowDirection: 'Izquierda 45°',
  atmosphere: 'Aire Cristalino',
  materialCondition: 'obra_nueva',
  fresnelGlass: true,
  cleanUrbanization: true,
  regionalVegetation: 'Mediterránea',
  injectPaletteColors: true,
  selectedPaletteHexes: [],
  maskInstruction: '',
  taskMode: 'render',
  backgroundMode: 'auto',
  denseMapType: 'depth',
  useWebGrounding: false,
};

/**
 * Safely hydrates legacy RenderParams saved in IndexedDB or JSON backups
 * that predate Nano Banana 3 optional fields.
 */
export function normalizeRenderParams(
  raw?: Partial<RenderParams> | null
): RenderParams {
  const merged: RenderParams = {
    ...DEFAULT_RENDER_PARAMS,
    ...(raw ?? {}),
    selectedPaletteHexes: Array.isArray(raw?.selectedPaletteHexes)
      ? raw.selectedPaletteHexes
      : [],
    maskInstruction: typeof raw?.maskInstruction === 'string' ? raw.maskInstruction : '',
    taskMode: raw?.taskMode ?? 'render',
    backgroundMode: raw?.backgroundMode ?? 'auto',
    denseMapType: raw?.denseMapType ?? 'depth',
    useWebGrounding: Boolean(raw?.useWebGrounding),
  };
  return merged;
}

export const BUILTIN_PRESETS: RenderPreset[] = [
  {
    id: 'preset-obra-nueva-exterior',
    name: 'Obra Nueva Exterior',
    description: '24mm Tilt-Shift, Sol limpio, f/9, Cielo azul con nubes ligeras',
    isBuiltIn: true,
    params: {
      ...DEFAULT_RENDER_PARAMS,
      strictGeometryLock: true,
      interventionStrength: 65,
      focalLength: '24mm Tilt-Shift',
      aperture: 9.0,
      whiteBalanceK: 5600,
      dynamicRange: 'Highlight Rolloff Natural',
      filmGrain: 4,
      lightingScenario: 'Mediodía Mediterráneo',
      shadowDirection: 'Izquierda 45°',
      atmosphere: 'Aire Cristalino',
      materialCondition: 'obra_nueva',
      fresnelGlass: true,
      cleanUrbanization: true,
      regionalVegetation: 'Mediterránea',
    },
  },
  {
    id: 'preset-integracion-parcela',
    name: 'Integración en Parcela Real',
    description: 'Con referencia de entorno/Maps + vegetación local coherente',
    isBuiltIn: true,
    params: {
      ...DEFAULT_RENDER_PARAMS,
      strictGeometryLock: true,
      interventionStrength: 74,
      focalLength: '24mm Tilt-Shift',
      aperture: 8.0,
      whiteBalanceK: 5400,
      dynamicRange: 'Rango Amplio Fílmico',
      filmGrain: 6,
      lightingScenario: 'Mediodía Mediterráneo',
      shadowDirection: 'Derecha 45°',
      atmosphere: 'Bruma Costera Suave',
      materialCondition: 'realismo_sutil',
      fresnelGlass: true,
      cleanUrbanization: true,
      regionalVegetation: 'Mediterránea',
    },
  },
  {
    id: 'preset-golden-hour',
    name: 'Golden Hour Residencial',
    description: '35mm, Luz cálida rasante, interiores encendidos 3000K',
    isBuiltIn: true,
    params: {
      ...DEFAULT_RENDER_PARAMS,
      strictGeometryLock: true,
      interventionStrength: 72,
      focalLength: '35mm',
      aperture: 5.6,
      whiteBalanceK: 4800,
      dynamicRange: 'Alto Contraste Editorial',
      filmGrain: 7,
      lightingScenario: 'Golden Hour',
      shadowDirection: 'Rasante lateral',
      atmosphere: 'Atmósfera Cálida Seca',
      materialCondition: 'obra_nueva',
      fresnelGlass: true,
      cleanUrbanization: true,
      regionalVegetation: 'Mediterránea',
    },
  },
  {
    id: 'preset-interior-minimalista',
    name: 'Interior Minimalista Luz Natural',
    description: '24mm, Luz difusa, texturas PBR táctiles y calma lumínica',
    isBuiltIn: true,
    params: {
      ...DEFAULT_RENDER_PARAMS,
      strictGeometryLock: true,
      interventionStrength: 60,
      focalLength: '24mm Tilt-Shift',
      aperture: 7.1,
      whiteBalanceK: 5200,
      dynamicRange: 'Highlight Rolloff Natural',
      filmGrain: 5,
      lightingScenario: 'Overcast suave',
      shadowDirection: 'Izquierda 45°',
      atmosphere: 'Aire Cristalino',
      materialCondition: 'realismo_sutil',
      fresnelGlass: true,
      cleanUrbanization: false,
      regionalVegetation: 'Urbana',
    },
  },
];
