import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Camera,
  Check,
  Compass,
  ExternalLink,
  Eye,
  Layers,
  Loader2,
  MapPin,
  Mountain,
  RefreshCw,
  Satellite,
  Search,
  Sun,
  Trees,
} from 'lucide-react';
import type {
  RegionalVegetation,
  ServiceCostEvent,
  SiteGeoContext,
  SiteGeoStructured,
  TariffConfig,
} from '../types/studio';
import {
  calculateAuxServicePreFlightCost,
  calculateAuxServiceRealCost,
  formatCurrency,
} from '../utils/costCalculator';

interface SiteMapsStageProps {
  projectId: string;
  tariffs: TariffConfig;
  siteGeoContext?: SiteGeoContext | null;
  onApplyGeoContext: (ctx: SiteGeoContext, applyVegetation: RegionalVegetation | null) => void;
  onCaptureSiteVisual?: (
    file: File,
    target: 'sitemap' | 'reference',
    note: string
  ) => Promise<void> | void;
  onRecordCostEvent?: (event: Omit<ServiceCostEvent, 'id' | 'createdAt'>) => Promise<void>;
}

type MapVisualLayer = 'satellite' | 'terrain' | 'streetview';
type CaptureTarget = 'sitemap' | 'reference';

interface GoogleMapInstance {
  setCenter: (latLng: { lat: number; lng: number }) => void;
  setZoom: (z: number) => void;
  setMapTypeId: (id: string) => void;
  getZoom: () => number;
  getCenter: () => { lat: () => number; lng: () => number } | null;
  addListener: (
    ev: string,
    cb: (e: { latLng?: { lat: () => number; lng: () => number } }) => void
  ) => void;
}

interface GoogleMarkerInstance {
  setPosition: (latLng: { lat: number; lng: number }) => void;
  getPosition: () => { lat: () => number; lng: () => number } | null;
  addListener: (ev: string, cb: () => void) => void;
}

interface GoogleStreetViewInstance {
  setPosition: (latLng: { lat: number; lng: number }) => void;
  setPov: (pov: { heading: number; pitch: number }) => void;
  getPov: () => { heading: number; pitch: number };
}

declare global {
  interface Window {
    google?: {
      maps?: {
        Map: new (el: HTMLElement, opts: Record<string, unknown>) => GoogleMapInstance;
        Marker: new (opts: Record<string, unknown>) => GoogleMarkerInstance;
        Geocoder: new () => {
          geocode: (
            req: { address?: string; location?: { lat: number; lng: number } },
            cb: (
              results: Array<{
                formatted_address: string;
                geometry: { location: { lat: () => number; lng: () => number } };
              }> | null,
              status: string
            ) => void
          ) => void;
        };
        StreetViewService?: new () => {
          getPanorama: (
            req: { location: { lat: number; lng: number }; radius: number },
            cb: (
              data: { location?: { latLng?: { lat: () => number; lng: () => number } } } | null,
              status: string
            ) => void
          ) => void;
        };
        StreetViewPanorama?: new (
          el: HTMLElement,
          opts: Record<string, unknown>
        ) => GoogleStreetViewInstance;
      };
    };
  }
}

interface PresetLocation {
  label: string;
  lat: number;
  lng: number;
  veg: RegionalVegetation;
  setting: string;
}

const PRESET_LOCATIONS: PresetLocation[] = [
  {
    label: 'Costa Blanca, Alicante',
    lat: 38.6436,
    lng: 0.0457,
    veg: 'Mediterránea',
    setting: 'costero',
  },
  {
    label: 'La Moraleja, Madrid',
    lat: 40.5284,
    lng: -3.6317,
    veg: 'Urbana',
    setting: 'suburbano',
  },
  {
    label: 'San Sebastián, Gipuzkoa',
    lat: 43.3183,
    lng: -1.9812,
    veg: 'Atlántica',
    setting: 'costero',
  },
  {
    label: 'Marbella, Málaga',
    lat: 36.5101,
    lng: -4.8824,
    veg: 'Mediterránea',
    setting: 'costero',
  },
];

let mapsScriptPromise: Promise<void> | null = null;
function loadGoogleMapsScript(apiKey: string): Promise<void> {
  if (typeof window !== 'undefined' && window.google?.maps) {
    return Promise.resolve();
  }
  if (mapsScriptPromise) return mapsScriptPromise;
  mapsScriptPromise = new Promise<void>((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>('script[data-google-maps-sdk]');
    if (existing) {
      existing.addEventListener('load', () => resolve(), { once: true });
      existing.addEventListener('error', () => reject(new Error('Error cargando Google Maps SDK')), {
        once: true,
      });
      return;
    }
    const script = document.createElement('script');
    script.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(apiKey)}&libraries=places`;
    script.async = true;
    script.defer = true;
    script.dataset.googleMapsSdk = 'true';
    script.onload = () => resolve();
    script.onerror = () => {
      mapsScriptPromise = null;
      reject(new Error('No se pudo cargar Google Maps JS API.'));
    };
    document.head.appendChild(script);
  });
  return mapsScriptPromise;
}

function buildCompactPromptToken(structured: SiteGeoStructured, label: string): string {
  const shortLoc = label.split(',')[0]?.trim() || label;
  return `Site[${shortLoc}|${structured.environmentType}|sun:${structured.solarOrientation}|climate:${structured.climateVegetation}|arch:${structured.localArchStyle}|light:${structured.naturalLight}]`;
}

function buildLocalStructuredFallback(
  lat: number,
  lng: number,
  label: string
): { structured: SiteGeoStructured; vegetation: RegionalVegetation; summary: string } {
  const matchedPreset = PRESET_LOCATIONS.find(
    (p) => Math.abs(p.lat - lat) < 0.35 && Math.abs(p.lng - lng) < 0.35
  );
  const absLat = Math.abs(lat);
  const solarOrientation =
    lat >= 23.5
      ? 'Sol dominante sur; máxima radiación mediodía S/SO'
      : lat <= -23.5
        ? 'Sol dominante norte; máxima radiación mediodía N/NO'
        : 'Sol alto cenital; radiación ecuatorial intensa';

  const isCoastalHint =
    matchedPreset?.setting === 'costero' ||
    /costa|marbella|alicante|ibiza|mallorca|valencia|málaga|san sebastián|cádiz|playa|mar/i.test(
      label
    );
  const isUrbanHint = /madrid|barcelona|centro|ciudad|avenida|calle/i.test(label);

  const environmentType =
    matchedPreset?.setting ?? (isCoastalHint ? 'costero' : isUrbanHint ? 'urbano' : 'suburbano');

  const vegetation: RegionalVegetation =
    matchedPreset?.veg ??
    (absLat < 24
      ? 'Tropical'
      : lat > 42.5 && lng < -1
        ? 'Atlántica'
        : isUrbanHint
          ? 'Urbana'
          : 'Mediterránea');

  const climateMap: Record<RegionalVegetation, string> = {
    Mediterránea: 'Seco soleado; pinos, olivos, cipreses y lavanda',
    Atlántica: 'Húmedo templado; praderas verdes, robles y hortensias',
    Tropical: 'Cálido húmedo; palmeras y frondosas exuberantes',
    Urbana: 'Templado urbano; arbolado viario y setos arquitectónicos',
  };

  const archMap: Record<string, string> = {
    costero: 'Volúmenes blancos encalados, piedra caliza local y terrazas abiertas',
    urbano: 'Fachadas de piedra, hormigón visto, vidrio y carpintería oscura',
    suburbano: 'Vivienda contemporánea en parcela ajardinada con muros de piedra',
    rural: 'Arquitectura vernacular en piedra natural, madera y cubiertas ligeras',
    montaña: 'Mampostería pétrea, madera tratada y cubiertas inclinadas',
  };

  const lightMap: Record<RegionalVegetation, string> = {
    Mediterránea: 'Luz solar nítida de alto contraste y cielo azul despejado',
    Atlántica: 'Luz difusa suave con cielo parcialmente nublado',
    Tropical: 'Luz intensa cenital con ligera bruma cálida',
    Urbana: 'Luz diurna limpia con sombras proyectadas definidas',
  };

  const structured: SiteGeoStructured = {
    solarOrientation,
    environmentType,
    climateVegetation: climateMap[vegetation],
    localArchStyle: archMap[environmentType] ?? archMap.suburbano,
    naturalLight: lightMap[vegetation],
    renderDirectiveEn: '',
  };
  structured.renderDirectiveEn = buildCompactPromptToken(structured, label);

  return {
    structured,
    vegetation,
    summary: `${structured.environmentType} · ${structured.solarOrientation} · ${structured.climateVegetation}`,
  };
}

export const SiteMapsStage: React.FC<SiteMapsStageProps> = ({
  projectId,
  tariffs,
  siteGeoContext,
  onApplyGeoContext,
  onCaptureSiteVisual,
  onRecordCostEvent,
}) => {
  const [mapsApiKey, setMapsApiKey] = useState<string>('');
  const [mapsReady, setMapsReady] = useState(false);
  const [mapsError, setMapsError] = useState<string | null>(null);

  const [query, setQuery] = useState(siteGeoContext?.label ?? 'Costa Blanca, Alicante, España');
  const [lat, setLat] = useState(siteGeoContext?.lat ?? 38.6436);
  const [lng, setLng] = useState(siteGeoContext?.lng ?? 0.0457);
  const [label, setLabel] = useState(siteGeoContext?.label ?? 'Costa Blanca, Alicante, España');
  const [zoom, setZoom] = useState(17);
  const [layer, setLayer] = useState<MapVisualLayer>('satellite');
  const [svHeading, setSvHeading] = useState(180);
  const [svAvailable, setSvAvailable] = useState<boolean | null>(null);

  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [analysisError, setAnalysisError] = useState<string | null>(null);
  const [captureTarget, setCaptureTarget] = useState<CaptureTarget>('sitemap');
  const [isCapturing, setIsCapturing] = useState(false);
  const [captureFeedback, setCaptureFeedback] = useState<string | null>(null);
  const [lastEnrichmentCost, setLastEnrichmentCost] = useState<{
    realUsd: number;
    cacheHit: boolean;
  } | null>(null);

  const mapContainerRef = useRef<HTMLDivElement>(null);
  const streetViewContainerRef = useRef<HTMLDivElement>(null);
  const mapInstanceRef = useRef<GoogleMapInstance | null>(null);
  const markerInstanceRef = useRef<GoogleMarkerInstance | null>(null);
  const svInstanceRef = useRef<GoogleStreetViewInstance | null>(null);

  const lastAutoEnrichedKeyRef = useRef<string | null>(
    siteGeoContext
      ? `${siteGeoContext.lat.toFixed(3)},${siteGeoContext.lng.toFixed(3)}`
      : null
  );

  // Fetch public Maps key from server
  useEffect(() => {
    let active = true;
    fetch('/api/maps/config')
      .then((r) => r.json())
      .then((data) => {
        if (!active) return;
        const key = String(data.mapsApiKey || '').trim();
        setMapsApiKey(key);
        if (!key) return;
        return loadGoogleMapsScript(key)
          .then(() => {
            if (active) setMapsReady(true);
          })
          .catch((err) => {
            if (active) setMapsError(err instanceof Error ? err.message : 'Error Google Maps SDK');
          });
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  // Structured automatic context enrichment
  const enrichLocation = useCallback(
    async (
      targetLat: number,
      targetLng: number,
      targetLabel: string,
      forceRefresh = false
    ) => {
      const coordKey = `${targetLat.toFixed(3)},${targetLng.toFixed(3)}`;
      if (!forceRefresh && lastAutoEnrichedKeyRef.current === coordKey && siteGeoContext?.structured) {
        return;
      }
      lastAutoEnrichedKeyRef.current = coordKey;
      setIsAnalyzing(true);
      setAnalysisError(null);

      const preFlight = calculateAuxServicePreFlightCost({
        category: 'maps_grounding',
        promptText: targetLabel,
        tariffs,
      });

      try {
        const res = await fetch('/api/maps/grounding', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ lat: targetLat, lng: targetLng, query: targetLabel }),
        });
        const data = await res.json();

        if (!res.ok) {
          const fallback = buildLocalStructuredFallback(targetLat, targetLng, targetLabel);
          onApplyGeoContext(
            {
              label: targetLabel,
              lat: targetLat,
              lng: targetLng,
              groundingSummary: fallback.summary,
              structured: fallback.structured,
              suggestedVegetation: fallback.vegetation,
              sources: [],
              updatedAt: Date.now(),
            },
            fallback.vegetation
          );
          setAnalysisError(
            'Enriquecimiento local aplicado (sin respuesta de Gemini Maps Grounding).'
          );
          return;
        }

        const cacheHit = Boolean(data.cacheHit);
        const rawStructured = data.structured as Record<string, unknown> | undefined;
        const structured: SiteGeoStructured = rawStructured
          ? {
              solarOrientation: String(rawStructured.solarOrientation || 'Sur'),
              environmentType: String(
                rawStructured.environmentType || rawStructured.setting || 'suburbano'
              ),
              climateVegetation: String(rawStructured.climateVegetation || ''),
              localArchStyle: String(
                rawStructured.localArchStyle || rawStructured.localArchitecture || ''
              ),
              naturalLight: String(rawStructured.naturalLight || ''),
              renderDirectiveEn:
                String(
                  rawStructured.renderDirectiveEn || rawStructured.compactPromptToken || ''
                ).trim(),
            }
          : buildLocalStructuredFallback(targetLat, targetLng, targetLabel).structured;
        if (!structured.renderDirectiveEn) {
          structured.renderDirectiveEn = buildCompactPromptToken(structured, targetLabel);
        }

        const recVeg =
          ((data.suggestedVegetation ?? data.recommendedVegetation) as RegionalVegetation | null) ??
          null;

        onApplyGeoContext(
          {
            label: targetLabel,
            lat: targetLat,
            lng: targetLng,
            groundingSummary: String(data.summary || structured.renderDirectiveEn),
            structured,
            suggestedVegetation: recVeg,
            sources: Array.isArray(data.sources) ? data.sources : [],
            updatedAt: Date.now(),
          },
          recVeg
        );

        const realized = cacheHit
          ? {
              realCostUsd: 0,
              realCostEur: 0,
              inputTokens: 0,
              outputTokens: 0,
              thinkingTokens: 0,
            }
          : calculateAuxServiceRealCost({
              category: 'maps_grounding',
              usageMetadata: data.usageMetadata,
              fallbackEstimate: preFlight,
              tariffs,
            });

        setLastEnrichmentCost({ realUsd: realized.realCostUsd, cacheHit });

        if (!cacheHit && onRecordCostEvent) {
          await onRecordCostEvent({
            projectId,
            category: 'maps_grounding',
            label: `Contexto Maps · ${targetLabel.slice(0, 32)}`,
            model: data.model || 'gemini-2.5-flash',
            estimatedCostUsd: preFlight.totalCostUsd,
            realCostUsd: realized.realCostUsd,
            realCostEur: realized.realCostEur,
            inputTokens: realized.inputTokens,
            outputTokens: realized.outputTokens,
            thinkingTokens: realized.thinkingTokens,
          });
        }
      } catch {
        const fallback = buildLocalStructuredFallback(targetLat, targetLng, targetLabel);
        onApplyGeoContext(
          {
            label: targetLabel,
            lat: targetLat,
            lng: targetLng,
            groundingSummary: fallback.summary,
            structured: fallback.structured,
            suggestedVegetation: fallback.vegetation,
            sources: [],
            updatedAt: Date.now(),
          },
          fallback.vegetation
        );
      } finally {
        setIsAnalyzing(false);
      }
    },
    [onApplyGeoContext, onRecordCostEvent, projectId, siteGeoContext?.structured, tariffs]
  );

  // Initialize interactive Google Map when SDK is ready
  useEffect(() => {
    if (!mapsReady || !mapContainerRef.current || !window.google?.maps) return;
    if (mapInstanceRef.current) return;

    const map = new window.google.maps.Map(mapContainerRef.current, {
      center: { lat, lng },
      zoom,
      mapTypeId: layer === 'terrain' ? 'terrain' : 'hybrid',
      disableDefaultUI: false,
      streetViewControl: false,
      fullscreenControl: false,
      mapTypeControl: false,
    });

    const marker = new window.google.maps.Marker({
      position: { lat, lng },
      map,
      draggable: true,
      title: 'Emplazamiento del proyecto',
    });

    const commitPoint = (nLat: number, nLng: number) => {
      setLat(nLat);
      setLng(nLng);
      const geocoder = window.google?.maps ? new window.google.maps.Geocoder() : null;
      if (geocoder) {
        geocoder.geocode({ location: { lat: nLat, lng: nLng } }, (results, status) => {
          const resolved =
            status === 'OK' && results?.[0]?.formatted_address
              ? results[0].formatted_address
              : `${nLat.toFixed(4)}, ${nLng.toFixed(4)}`;
          setLabel(resolved);
          setQuery(resolved);
          void enrichLocation(nLat, nLng, resolved);
        });
      } else {
        const coordLabel = `${nLat.toFixed(4)}, ${nLng.toFixed(4)}`;
        setLabel(coordLabel);
        void enrichLocation(nLat, nLng, coordLabel);
      }
    };

    map.addListener('click', (e) => {
      if (!e.latLng) return;
      const nLat = e.latLng.lat();
      const nLng = e.latLng.lng();
      marker.setPosition({ lat: nLat, lng: nLng });
      commitPoint(nLat, nLng);
    });

    map.addListener('zoom_changed', () => {
      const z = map.getZoom();
      if (typeof z === 'number') setZoom(z);
    });

    marker.addListener('dragend', () => {
      const pos = marker.getPosition();
      if (!pos) return;
      commitPoint(pos.lat(), pos.lng());
    });

    mapInstanceRef.current = map;
    markerInstanceRef.current = marker;
  }, [mapsReady]);

  // Sync map type & center when layer or coordinates change
  useEffect(() => {
    const map = mapInstanceRef.current;
    const marker = markerInstanceRef.current;
    if (map && marker) {
      map.setCenter({ lat, lng });
      marker.setPosition({ lat, lng });
      if (layer === 'satellite') map.setMapTypeId('hybrid');
      if (layer === 'terrain') map.setMapTypeId('terrain');
    }

    if (layer === 'streetview' && mapsReady && window.google?.maps?.StreetViewService) {
      const svService = new window.google.maps.StreetViewService();
      svService.getPanorama({ location: { lat, lng }, radius: 180 }, (data, status) => {
        if (status === 'OK' && data?.location?.latLng && streetViewContainerRef.current) {
          setSvAvailable(true);
          const pos = { lat: data.location.latLng.lat(), lng: data.location.latLng.lng() };
          if (!svInstanceRef.current && window.google?.maps?.StreetViewPanorama) {
            svInstanceRef.current = new window.google.maps.StreetViewPanorama(
              streetViewContainerRef.current,
              {
                position: pos,
                pov: { heading: svHeading, pitch: 5 },
                addressControl: false,
                fullscreenControl: false,
              }
            );
          } else if (svInstanceRef.current) {
            svInstanceRef.current.setPosition(pos);
          }
        } else {
          setSvAvailable(false);
        }
      });
    }
  }, [lat, lng, layer, mapsReady]);

  const handleSelectLocation = (nextLat: number, nextLng: number, nextLabel: string) => {
    setLat(nextLat);
    setLng(nextLng);
    setLabel(nextLabel);
    setQuery(nextLabel);
    mapInstanceRef.current?.setCenter({ lat: nextLat, lng: nextLng });
    markerInstanceRef.current?.setPosition({ lat: nextLat, lng: nextLng });
    void enrichLocation(nextLat, nextLng, nextLabel);
  };

  const handleSearchAddress = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = query.trim();
    if (!trimmed) return;

    if (mapsReady && window.google?.maps?.Geocoder) {
      const geocoder = new window.google.maps.Geocoder();
      geocoder.geocode({ address: trimmed }, (results, status) => {
        if (status === 'OK' && results?.[0]) {
          const loc = results[0].geometry.location;
          handleSelectLocation(loc.lat(), loc.lng(), results[0].formatted_address);
        } else {
          setLabel(trimmed);
          void enrichLocation(lat, lng, trimmed, true);
        }
      });
      return;
    }

    const preset = PRESET_LOCATIONS.find((p) =>
      p.label.toLowerCase().includes(trimmed.toLowerCase())
    );
    if (preset) {
      handleSelectLocation(preset.lat, preset.lng, preset.label);
    } else {
      setLabel(trimmed);
      void enrichLocation(lat, lng, trimmed, true);
    }
  };

  const handleCaptureVisual = async () => {
    if (!onCaptureSiteVisual || isCapturing) return;
    setIsCapturing(true);
    setCaptureFeedback(null);
    try {
      const currentZoom = mapInstanceRef.current?.getZoom?.() ?? zoom;
      const currentHeading = svInstanceRef.current?.getPov?.()?.heading ?? svHeading;

      const res = await fetch('/api/maps/capture', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          lat,
          lng,
          zoom: currentZoom,
          mode: layer,
          heading: Math.round(currentHeading),
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.imageBase64) {
        throw new Error(data.error || 'No se pudo capturar la vista del mapa.');
      }

      const byteChars = atob(data.imageBase64);
      const byteArr = new Uint8Array(byteChars.length);
      for (let i = 0; i < byteChars.length; i++) {
        byteArr[i] = byteChars.charCodeAt(i);
      }
      const blob = new Blob([byteArr], { type: data.mimeType || 'image/jpeg' });
      const modeName =
        layer === 'streetview' ? 'streetview' : layer === 'terrain' ? 'relieve' : 'satelite';
      const filename = `maps_${modeName}_${lat.toFixed(3)}_${lng.toFixed(3)}.jpg`;
      const notes = `${label} · Vista ${modeName} (${lat.toFixed(4)}, ${lng.toFixed(4)})`;

      const file = new File([blob], filename, { type: blob.type || 'image/jpeg' });
      await onCaptureSiteVisual(file, captureTarget, notes);

      setCaptureFeedback(
        captureTarget === 'sitemap'
          ? `Vista ${modeName} aplicada como Emplazamiento.`
          : `Vista ${modeName} añadida a Referencias de entorno.`
      );
      window.setTimeout(() => setCaptureFeedback(null), 3500);
    } catch (err) {
      setCaptureFeedback(err instanceof Error ? err.message : 'Error capturando vista.');
    } finally {
      setIsCapturing(false);
    }
  };

  const activeStructured = useMemo(() => {
    if (siteGeoContext?.structured) return siteGeoContext.structured;
    return buildLocalStructuredFallback(lat, lng, label).structured;
  }, [siteGeoContext?.structured, lat, lng, label]);

  const mapsEmbedUrl = useMemo(() => {
    const tParam = layer === 'terrain' ? 'p' : 'k';
    return `https://maps.google.com/maps?q=${lat},${lng}&t=${tParam}&z=${zoom}&output=embed`;
  }, [lat, lng, layer, zoom]);

  const structuredRows = [
    {
      icon: Sun,
      label: 'Orientación solar',
      value: activeStructured.solarOrientation,
    },
    {
      icon: Compass,
      label: 'Entorno',
      value: activeStructured.environmentType,
      capitalize: true,
    },
    {
      icon: Trees,
      label: 'Clima y vegetación',
      value: activeStructured.climateVegetation,
    },
    {
      icon: Layers,
      label: 'Arquitectura local',
      value: activeStructured.localArchStyle,
    },
    {
      icon: Eye,
      label: 'Iluminación natural',
      value: activeStructured.naturalLight,
    },
  ];

  return (
    <main
      aria-label="Asistente inteligente de emplazamiento Google Maps"
      className="flex-1 min-w-0 bg-[#F4F5F7] flex flex-col overflow-hidden"
    >
      {/* Top Location Search & Layer Switcher Bar */}
      <div className="shrink-0 px-4 py-2.5 bg-white border-b border-[#E2E6EC] flex flex-wrap items-center justify-between gap-3">
        <form onSubmit={handleSearchAddress} className="flex items-center gap-2 flex-1 min-w-[240px]">
          <div className="relative flex-1 max-w-md">
            <Search
              className="w-3.5 h-3.5 text-[#667085] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Buscar dirección, parcela o coordenadas..."
              aria-label="Buscar ubicación del proyecto"
              className="w-full h-8 pl-8 pr-3 rounded-md bg-[#F8F9FB] border border-[#E2E6EC] focus:border-[#1D4ED8] focus:bg-white text-[12px] text-[#111827] placeholder:text-[#98A2B3] focus:outline-none transition-colors"
            />
          </div>
          <button
            type="submit"
            disabled={isAnalyzing}
            className="h-8 px-3 rounded-md bg-[#111827] hover:bg-[#1F2937] text-white text-[12px] font-medium transition-colors cursor-pointer whitespace-nowrap disabled:opacity-50"
          >
            Ubicar
          </button>
        </form>

        {/* Map Layer Mode Switcher */}
        <div
          role="group"
          aria-label="Capa visual de Google Maps"
          className="flex items-center bg-[#F1F3F6] border border-[#E2E6EC] rounded-md p-0.5 shrink-0"
        >
          {(
            [
              { id: 'satellite', label: 'Satélite', icon: Satellite },
              { id: 'terrain', label: 'Relieve', icon: Mountain },
              { id: 'streetview', label: 'Street View', icon: Eye },
            ] as Array<{ id: MapVisualLayer; label: string; icon: React.ElementType }>
          ).map(({ id, label: lText, icon: Icon }) => (
            <button
              key={id}
              type="button"
              data-testid={`maps-layer-${id}`}
              onClick={() => setLayer(id)}
              className={`h-6.5 px-2.5 rounded-[5px] text-[11.5px] font-medium flex items-center gap-1.5 transition-all cursor-pointer whitespace-nowrap ${
                layer === id
                  ? 'bg-white text-[#1D4ED8] shadow-[0_1px_2px_rgba(17,24,39,0.08)] ring-1 ring-[#1D4ED8]/25 font-semibold'
                  : 'text-[#475467] hover:text-[#111827]'
              }`}
            >
              <Icon className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{lText}</span>
            </button>
          ))}
        </div>
      </div>

      {/* Main Split: Interactive Map Canvas + Structured Automatic Environment Panel */}
      <div className="flex-1 min-h-0 flex flex-col xl:flex-row overflow-hidden">
        {/* Interactive Map Area */}
        <div className="flex-1 min-h-[280px] relative bg-[#E5E8EE] overflow-hidden">
          {mapsApiKey && mapsReady ? (
            <>
              <div
                ref={mapContainerRef}
                className={`w-full h-full ${layer === 'streetview' ? 'hidden' : 'block'}`}
              />
              <div
                ref={streetViewContainerRef}
                className={`w-full h-full ${layer === 'streetview' ? 'block' : 'hidden'}`}
              />
              {layer === 'streetview' && svAvailable === false && (
                <div className="absolute inset-0 bg-white/92 backdrop-blur-xs flex flex-col items-center justify-center p-6 text-center gap-2">
                  <AlertCircle className="w-5 h-5 text-[#B45309]" aria-hidden="true" />
                  <p className="text-[12.5px] font-medium text-[#111827]">
                    Street View no disponible en este punto exacto.
                  </p>
                  <button
                    type="button"
                    onClick={() => setLayer('satellite')}
                    className="h-7.5 px-3 rounded-md bg-[#111827] text-white text-[11.5px] font-medium cursor-pointer"
                  >
                    Volver a vista Satélite
                  </button>
                </div>
              )}
            </>
          ) : (
            <iframe
              title="Vista de emplazamiento Google Maps"
              src={mapsEmbedUrl}
              className="w-full h-full border-0"
              loading="lazy"
              referrerPolicy="no-referrer-when-downgrade"
            />
          )}

          {/* Crisp Floating Coordinate Readout (Top-Left) */}
          <div className="absolute top-3 left-3 z-10 px-2.5 py-1.5 rounded-md bg-white/95 backdrop-blur-xs border border-[#E2E6EC] shadow-xs flex items-center gap-2 text-[11px] font-mono tabular-nums text-[#111827]">
            <MapPin className="w-3.5 h-3.5 text-[#1D4ED8] shrink-0" aria-hidden="true" />
            <span className="truncate max-w-[220px] font-sans font-medium">{label}</span>
            <span className="text-[#CBD2DC]">·</span>
            <span className="text-[#475467]">
              {lat.toFixed(4)}, {lng.toFixed(4)}
            </span>
          </div>

          {/* Crisp Floating Capture Dock (Bottom-Center) */}
          {onCaptureSiteVisual && (
            <div className="absolute bottom-3 left-1/2 -translate-x-1/2 z-10 flex items-center gap-2 px-2 py-1.5 rounded-lg bg-white/95 backdrop-blur-xs border border-[#E2E6EC] shadow-[0_6px_20px_rgba(17,24,39,0.12)] max-w-[95%]">
              <div className="flex items-center bg-[#F1F3F6] rounded-md p-0.5 text-[11px]">
                <button
                  type="button"
                  data-testid="site-capture-target-sitemap"
                  onClick={() => setCaptureTarget('sitemap')}
                  className={`h-6.5 px-2.5 rounded-[5px] font-medium cursor-pointer transition-all whitespace-nowrap ${
                    captureTarget === 'sitemap'
                      ? 'bg-white text-[#111827] shadow-xs font-semibold'
                      : 'text-[#667085] hover:text-[#111827]'
                  }`}
                >
                  Emplazamiento
                </button>
                <button
                  type="button"
                  data-testid="site-capture-target-reference"
                  onClick={() => setCaptureTarget('reference')}
                  className={`h-6.5 px-2.5 rounded-[5px] font-medium cursor-pointer transition-all whitespace-nowrap ${
                    captureTarget === 'reference'
                      ? 'bg-white text-[#111827] shadow-xs font-semibold'
                      : 'text-[#667085] hover:text-[#111827]'
                  }`}
                >
                  Referencia
                </button>
              </div>

              <button
                type="button"
                data-testid="site-capture-btn"
                disabled={isCapturing || !mapsApiKey}
                onClick={handleCaptureVisual}
                title={
                  mapsApiKey
                    ? 'Capturar vista limpia de Google Maps como referencia visual para el render'
                    : 'Requiere GOOGLE_MAPS_API_KEY en el servidor para captura directa'
                }
                className="h-7.5 px-3 rounded-md bg-[#111827] hover:bg-[#1F2937] disabled:bg-[#E2E6EC] disabled:text-[#98A2B3] text-white text-[11.5px] font-medium flex items-center gap-1.5 transition-colors cursor-pointer disabled:cursor-not-allowed whitespace-nowrap"
              >
                {isCapturing ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <Camera className="w-3.5 h-3.5" aria-hidden="true" />
                )}
                <span>
                  Capturar {layer === 'streetview' ? 'Street View' : layer === 'terrain' ? 'Relieve' : 'Satélite'}
                </span>
              </button>
            </div>
          )}

          {captureFeedback && (
            <div className="absolute bottom-15 left-1/2 -translate-x-1/2 z-20 px-3 py-1.5 rounded-md bg-[#111827] text-white text-[11.5px] font-medium shadow-md whitespace-nowrap">
              {captureFeedback}
            </div>
          )}
        </div>

        {/* Right Structured Automatic Environment Rail */}
        <aside className="w-full xl:w-[320px] shrink-0 bg-white border-t xl:border-t-0 xl:border-l border-[#E2E6EC] flex flex-col overflow-hidden">
          <div className="h-11 px-4 border-b border-[#E2E6EC] flex items-center justify-between shrink-0">
            <div className="flex items-center gap-2 min-w-0">
              <Compass className="w-3.5 h-3.5 text-[#1D4ED8] shrink-0" aria-hidden="true" />
              <h3 className="text-[12.5px] font-semibold text-[#111827] truncate">
                Contexto Automático
              </h3>
            </div>
            <button
              type="button"
              disabled={isAnalyzing}
              onClick={() => void enrichLocation(lat, lng, label, true)}
              title="Re-extraer datos del entorno con Gemini + Google Maps"
              className="h-6.5 px-2 rounded-md bg-[#F8F9FB] hover:bg-[#EEF0F4] border border-[#E2E6EC] text-[11px] font-medium text-[#475467] hover:text-[#111827] flex items-center gap-1 transition-colors cursor-pointer disabled:opacity-50"
            >
              {isAnalyzing ? (
                <Loader2 className="w-3 h-3 animate-spin text-[#1D4ED8]" aria-hidden="true" />
              ) : (
                <RefreshCw className="w-3 h-3" aria-hidden="true" />
              )}
              <span>Analizar</span>
            </button>
          </div>

          <div className="flex-1 overflow-y-auto p-4 space-y-4">
            {/* Quick Presets */}
            <div className="space-y-1.5">
              <div className="text-[10.5px] font-medium text-[#667085]">
                Emplazamientos frecuentes
              </div>
              <div className="flex flex-wrap gap-1.5">
                {PRESET_LOCATIONS.map((p) => {
                  const isActive = Math.abs(p.lat - lat) < 0.05 && Math.abs(p.lng - lng) < 0.05;
                  return (
                    <button
                      key={p.label}
                      type="button"
                      onClick={() => handleSelectLocation(p.lat, p.lng, p.label)}
                      className={`px-2 py-1 rounded-md text-[11px] font-medium border transition-colors cursor-pointer ${
                        isActive
                          ? 'bg-[#EFF6FF] border-[#BFDBFE] text-[#1D4ED8]'
                          : 'bg-[#F8F9FB] border-[#E2E6EC] text-[#475467] hover:text-[#111827] hover:border-[#CBD2DC]'
                      }`}
                    >
                      {p.label.split(',')[0]}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Clean Key-Value Structured Environment Table */}
            <div className="divide-y divide-[#EEF0F4] border-t border-b border-[#EEF0F4]">
              {structuredRows.map((row) => {
                const Icon = row.icon;
                return (
                  <div key={row.label} className="py-2.5 flex items-start gap-2.5">
                    <Icon
                      className="w-3.5 h-3.5 text-[#667085] mt-0.5 shrink-0"
                      aria-hidden="true"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="text-[10.5px] font-medium text-[#667085]">{row.label}</div>
                      <div
                        className={`text-[12px] text-[#111827] leading-snug mt-0.5 ${
                          row.capitalize ? 'capitalize' : ''
                        }`}
                      >
                        {row.value}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Compact Token Injection Preview */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[10.5px]">
                <span className="font-medium text-[#667085]">Inyección en Prompt</span>
                {siteGeoContext ? (
                  <span className="font-mono text-[#047857] flex items-center gap-1">
                    <Check className="w-3 h-3" aria-hidden="true" />
                    Activa
                  </span>
                ) : (
                  <span className="font-mono text-[#667085]">Vista previa</span>
                )}
              </div>
              <div className="p-2.5 rounded-md bg-[#F8F9FB] border border-[#E2E6EC] font-mono text-[10.5px] text-[#475467] leading-relaxed break-words">
                {activeStructured.renderDirectiveEn}
              </div>

              {!siteGeoContext && (
                <button
                  type="button"
                  onClick={() => void enrichLocation(lat, lng, label, true)}
                  disabled={isAnalyzing}
                  className="w-full h-8 rounded-md bg-[#EFF6FF] hover:bg-[#DBEAFE] border border-[#BFDBFE] text-[#1D4ED8] text-[11.5px] font-medium transition-colors cursor-pointer"
                >
                  Aplicar entorno al proyecto
                </button>
              )}

              {lastEnrichmentCost && (
                <div className="text-[10.5px] font-mono tabular-nums text-[#047857]">
                  {lastEnrichmentCost.cacheHit
                    ? 'Caché local · 0 tokens · $0.0000'
                    : `Coste real: ${formatCurrency(lastEnrichmentCost.realUsd, 'USD', 4)}`}
                </div>
              )}

              {analysisError && (
                <div className="text-[11px] text-[#B45309] bg-[#FFFBEB] border border-[#FDE68A] rounded-md px-2.5 py-1.5">
                  {analysisError}
                </div>
              )}

              {mapsError && (
                <div className="text-[11px] text-[#B45309] bg-[#FFFBEB] border border-[#FDE68A] rounded-md px-2.5 py-1.5">
                  {mapsError}
                </div>
              )}
            </div>

            {/* Verified Sources */}
            {siteGeoContext?.sources && siteGeoContext.sources.length > 0 && (
              <div className="space-y-1.5 pt-2 border-t border-[#EEF0F4]">
                <div className="text-[10.5px] font-medium text-[#667085]">
                  Fuentes Google Maps
                </div>
                <ul className="space-y-1">
                  {siteGeoContext.sources.slice(0, 4).map((src, i) => (
                    <li key={`${src.uri}-${i}`}>
                      <a
                        href={src.uri}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-[11px] text-[#1D4ED8] hover:underline flex items-center gap-1 truncate"
                      >
                        <ExternalLink className="w-3 h-3 shrink-0" aria-hidden="true" />
                        <span className="truncate">{src.title}</span>
                      </a>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        </aside>
      </div>
    </main>
  );
};
