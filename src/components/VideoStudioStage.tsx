import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  DollarSign,
  Download,
  Film,
  ImagePlus,
  Loader2,
  Play,
  PlusCircle,
  RectangleHorizontal,
  RectangleVertical,
  Sparkles,
  Upload,
  X,
} from 'lucide-react';
import type {
  LightingScenario,
  RenderIteration,
  ServiceCostEvent,
  ShowcaseVideoItem,
  StoredAsset,
  TariffConfig,
  VideoAspectRatio,
  VideoDuration,
  VideoResolution,
} from '../types/studio';
import {
  VIDEO_MOTION_PRESETS,
  buildArchitecturalVideoPrompt,
  buildBaselineAnimationIdea,
} from '../utils/archIntegrations';
import {
  calculateAuxServicePreFlightCost,
  calculateAuxServiceRealCost,
  calculateVideoPreFlightCost,
  calculateVideoRealCost,
  formatCurrency,
} from '../utils/costCalculator';
import { base64ToBlob, optimizeBlobForVisionIdea } from '../utils/imageOptimizer';

export interface VideoStudioStageProps {
  projectId: string;
  iterations: RenderIteration[];
  activeIterationId: string | null;
  baseAsset: StoredAsset | null;
  assetsMap: Record<string, StoredAsset>;
  urlsMap: Record<string, string>;
  lightingScenario: LightingScenario;
  siteLabel?: string | null;
  tariffs: TariffConfig;
  initialSourceIterationId?: string | null;
  initialVideoIdea?: { iterationId: string; prompt: string; presetId?: string } | null;
  onUpdateIteration: (updated: RenderIteration) => Promise<void>;
  onRecordCostEvent: (event: Omit<ServiceCostEvent, 'id' | 'createdAt'>) => Promise<void>;
  onVideoCreated?: (video: ShowcaseVideoItem, blob?: Blob) => void;
}

const VIDEO_RESOLUTIONS: Array<{ id: VideoResolution; label: string; hint: string }> = [
  { id: '360p', label: '360p', hint: 'Draft rápido' },
  { id: '720p', label: '720p', hint: 'HD estándar' },
  { id: '1080p', label: '1080p', hint: 'Full HD' },
  { id: '4k', label: '4K', hint: 'Master UHD' },
];

const DURATION_PRESETS = [3, 5, 8, 10, 15] as const;

async function blobToJpegBase64(
  blob: Blob,
  maxLongSide = 1280
): Promise<{ base64: string; mimeType: string }> {
  const bitmap = await createImageBitmap(blob);
  const scale = Math.min(1, maxLongSide / Math.max(bitmap.width, bitmap.height));
  const w = Math.max(1, Math.round(bitmap.width * scale));
  const h = Math.max(1, Math.round(bitmap.height * scale));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D no disponible.');
  ctx.drawImage(bitmap, 0, 0, w, h);
  bitmap.close();
  const dataUrl = canvas.toDataURL('image/jpeg', 0.92);
  return {
    base64: dataUrl.split(',')[1] || '',
    mimeType: 'image/jpeg',
  };
}

interface RealizedRunSummary {
  kind: 'video_generation' | 'video_extension';
  estimatedUsd: number;
  realCostUsd: number;
  realCostEur: number;
  inputTokens: number;
  outputTokens: number;
  durationSeconds: number;
  resolution: VideoResolution;
  aspectRatio: VideoAspectRatio;
}

interface PendingJobMeta {
  isExtension: boolean;
  estimatedUsd: number;
  fallbackInputTokens: number;
  durationSeconds: number;
  resolution: VideoResolution;
  aspectRatio: VideoAspectRatio;
  label: string;
}

export const VideoStudioStage: React.FC<VideoStudioStageProps> = ({
  projectId,
  iterations,
  activeIterationId,
  baseAsset,
  assetsMap,
  urlsMap,
  lightingScenario,
  siteLabel,
  tariffs,
  initialSourceIterationId,
  initialVideoIdea,
  onUpdateIteration,
  onRecordCostEvent,
  onVideoCreated,
}) => {
  const [selectedSourceKey, setSelectedSourceKey] = useState<string>(() => {
    if (initialVideoIdea?.iterationId) return `iter:${initialVideoIdea.iterationId}`;
    if (initialSourceIterationId) return `iter:${initialSourceIterationId}`;
    if (activeIterationId) return `iter:${activeIterationId}`;
    if (iterations[0]) return `iter:${iterations[0].id}`;
    if (baseAsset) return `base:${baseAsset.id}`;
    return 'upload';
  });

  const [uploadedFile, setUploadedFile] = useState<File | null>(null);
  const [uploadedPreviewUrl, setUploadedPreviewUrl] = useState<string | null>(null);

  const [endFrameKey, setEndFrameKey] = useState<string>('none');
  const [endUploadedFile, setEndUploadedFile] = useState<File | null>(null);
  const [endUploadedPreviewUrl, setEndUploadedPreviewUrl] = useState<string | null>(null);

  const [aspectRatio, setAspectRatio] = useState<VideoAspectRatio>('16:9');
  const [resolution, setResolution] = useState<VideoResolution>('720p');
  const [durationSeconds, setDurationSeconds] = useState<number>(5);
  const [extensionDurationSeconds, setExtensionDurationSeconds] = useState<number>(5);
  const [motionPresetId, setMotionPresetId] = useState<string>(
    initialVideoIdea?.presetId || VIDEO_MOTION_PRESETS[0].id
  );
  const [customPrompt, setCustomPrompt] = useState<string>(initialVideoIdea?.prompt || '');
  const [extensionPrompt, setExtensionPrompt] = useState<string>(
    'Continúa el movimiento suave de cámara revelando el jardín y la fachada con luz natural estable.'
  );

  const [isGeneratingIdea, setIsGeneratingIdea] = useState(false);
  const [ideaError, setIdeaError] = useState<string | null>(null);
  const [ideaLastCost, setIdeaLastCost] = useState<{
    estimatedUsd: number;
    realCostUsd: number;
    realCostEur: number;
    tokens: number;
    cacheHit?: boolean;
    tokensSaved?: number;
  } | null>(null);
  const [ideaAppliedFlash, setIdeaAppliedFlash] = useState(false);

  const [isGenerating, setIsGenerating] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string>('');
  const [elapsedSec, setElapsedSec] = useState(0);
  const [videoUrl, setVideoUrl] = useState<string | null>(null);
  const [lastInteractionId, setLastInteractionId] = useState<string | null>(null);
  const [lastRealizedRun, setLastRealizedRun] = useState<RealizedRunSummary | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const endFileInputRef = useRef<HTMLInputElement>(null);
  const pollTimerRef = useRef<number | null>(null);
  const elapsedTimerRef = useRef<number | null>(null);
  const activeVideoUrlRef = useRef<string | null>(null);
  const pendingJobRef = useRef<PendingJobMeta | null>(null);

  useEffect(() => {
    if (initialSourceIterationId) {
      setSelectedSourceKey(`iter:${initialSourceIterationId}`);
    }
  }, [initialSourceIterationId]);

  useEffect(() => {
    if (initialVideoIdea) {
      setSelectedSourceKey(`iter:${initialVideoIdea.iterationId}`);
      setCustomPrompt(initialVideoIdea.prompt);
      if (initialVideoIdea.presetId) {
        setMotionPresetId(initialVideoIdea.presetId);
      }
    }
  }, [initialVideoIdea]);

  useEffect(() => {
    return () => {
      if (pollTimerRef.current) window.clearTimeout(pollTimerRef.current);
      if (elapsedTimerRef.current) window.clearInterval(elapsedTimerRef.current);
      if (uploadedPreviewUrl) URL.revokeObjectURL(uploadedPreviewUrl);
      if (endUploadedPreviewUrl) URL.revokeObjectURL(endUploadedPreviewUrl);
      if (activeVideoUrlRef.current) URL.revokeObjectURL(activeVideoUrlRef.current);
    };
  }, [uploadedPreviewUrl, endUploadedPreviewUrl]);

  let sourcePreviewUrl: string | null = null;
  let sourceBlob: Blob | null = null;
  let sourceTitle = 'Sin imagen seleccionada';
  let selectedIteration: RenderIteration | null = null;

  if (selectedSourceKey === 'upload' && uploadedFile && uploadedPreviewUrl) {
    sourcePreviewUrl = uploadedPreviewUrl;
    sourceBlob = uploadedFile;
    sourceTitle = uploadedFile.name;
  } else if (selectedSourceKey.startsWith('iter:')) {
    const iterId = selectedSourceKey.slice(5);
    const iter = iterations.find((it) => it.id === iterId) ?? null;
    if (iter) {
      selectedIteration = iter;
      sourcePreviewUrl = urlsMap[iter.outputAssetId] ?? null;
      sourceBlob = assetsMap[iter.outputAssetId]?.blob ?? null;
      sourceTitle = `Render v${iter.versionNumber} (${iter.resolution})`;
    }
  } else if (selectedSourceKey.startsWith('base:') && baseAsset) {
    sourcePreviewUrl = urlsMap[baseAsset.id] ?? null;
    sourceBlob = baseAsset.blob;
    sourceTitle = `Base 3D · ${baseAsset.name}`;
  }

  let endPreviewUrl: string | null = null;
  let endBlob: Blob | null = null;
  if (endFrameKey === 'upload' && endUploadedFile && endUploadedPreviewUrl) {
    endPreviewUrl = endUploadedPreviewUrl;
    endBlob = endUploadedFile;
  } else if (endFrameKey.startsWith('iter:')) {
    const endIterId = endFrameKey.slice(5);
    const endIter = iterations.find((it) => it.id === endIterId);
    if (endIter) {
      endPreviewUrl = urlsMap[endIter.outputAssetId] ?? null;
      endBlob = assetsMap[endIter.outputAssetId]?.blob ?? null;
    }
  }
  const hasEndFrame = Boolean(endBlob);
  const maxDurationSeconds = hasEndFrame ? 10 : 15;
  const effectiveDurationSeconds = Math.max(3, Math.min(maxDurationSeconds, durationSeconds));
  const durationLabel = `${effectiveDurationSeconds}s` as VideoDuration;
  const extensionDurationLabel = `${Math.max(3, Math.min(10, extensionDurationSeconds))}s` as VideoDuration;

  useEffect(() => {
    if (hasEndFrame && durationSeconds > 10) {
      setDurationSeconds(10);
    }
  }, [hasEndFrame, durationSeconds]);

  const effectiveIdea = useMemo(() => {
    if (selectedIteration) {
      if (selectedIteration.animationSceneSummary && selectedIteration.animationIdea) {
        return {
          sceneSummary: selectedIteration.animationSceneSummary,
          videoIdeaPrompt: selectedIteration.animationIdea,
          recommendedPresetId: selectedIteration.animationRecommendedPreset || 'dolly-lateral',
          source: selectedIteration.animationIdeaSource || 'deterministic',
          realCostUsd: selectedIteration.animationIdeaRealCostUsd,
        };
      }
      const baseline = buildBaselineAnimationIdea({
        lightingScenario: selectedIteration.paramsSnapshot.lightingScenario,
        focalLength: selectedIteration.paramsSnapshot.focalLength,
        regionalVegetation: selectedIteration.paramsSnapshot.regionalVegetation,
        atmosphere: selectedIteration.paramsSnapshot.atmosphere,
        siteLabel,
      });
      return {
        ...baseline,
        source: 'deterministic' as const,
        realCostUsd: undefined,
      };
    }
    const baseline = buildBaselineAnimationIdea({
      lightingScenario,
      focalLength: '24mm Tilt-Shift',
      regionalVegetation: 'Mediterránea',
      atmosphere: 'Limpio',
      siteLabel,
    });
    return {
      ...baseline,
      source: 'deterministic' as const,
      realCostUsd: undefined,
    };
  }, [selectedIteration, lightingScenario, siteLabel]);

  const compiledVideoPromptPreview = useMemo(
    () =>
      buildArchitecturalVideoPrompt({
        presetId: motionPresetId,
        customPrompt,
        aspectRatio,
        lightingScenario: selectedIteration?.paramsSnapshot.lightingScenario ?? lightingScenario,
        hasEndFrame,
      }),
    [motionPresetId, customPrompt, aspectRatio, selectedIteration, lightingScenario, hasEndFrame]
  );

  const videoPreFlight = useMemo(
    () =>
      calculateVideoPreFlightCost({
        durationSeconds: effectiveDurationSeconds,
        resolution,
        aspectRatio,
        promptText: compiledVideoPromptPreview,
        hasStartFrame: Boolean(sourceBlob),
        hasEndFrame,
        isExtension: false,
        tariffs,
      }),
    [
      effectiveDurationSeconds,
      resolution,
      aspectRatio,
      compiledVideoPromptPreview,
      sourceBlob,
      hasEndFrame,
      tariffs,
    ]
  );

  const extensionPreFlight = useMemo(
    () =>
      calculateVideoPreFlightCost({
        durationSeconds: extensionDurationSeconds,
        resolution,
        aspectRatio,
        promptText: extensionPrompt,
        hasStartFrame: false,
        hasEndFrame: false,
        isExtension: true,
        tariffs,
      }),
    [extensionDurationSeconds, resolution, aspectRatio, extensionPrompt, tariffs]
  );

  const ideaAiPreFlight = useMemo(
    () =>
      calculateAuxServicePreFlightCost({
        category: 'animation_idea',
        promptText: `${effectiveIdea.sceneSummary} ${siteLabel ?? ''}`,
        imageCount: 1,
        tariffs,
      }),
    [effectiveIdea.sceneSummary, siteLabel, tariffs]
  );

  const stopTimers = () => {
    if (pollTimerRef.current) {
      window.clearTimeout(pollTimerRef.current);
      pollTimerRef.current = null;
    }
    if (elapsedTimerRef.current) {
      window.clearInterval(elapsedTimerRef.current);
      elapsedTimerRef.current = null;
    }
  };

  const handleUploadLocalPhoto = (file: File) => {
    if (!file.type.startsWith('image/')) return;
    if (uploadedPreviewUrl) URL.revokeObjectURL(uploadedPreviewUrl);
    const nextUrl = URL.createObjectURL(file);
    setUploadedFile(file);
    setUploadedPreviewUrl(nextUrl);
    setSelectedSourceKey('upload');
  };

  const handleUploadEndPhoto = (file: File) => {
    if (!file.type.startsWith('image/')) return;
    if (endUploadedPreviewUrl) URL.revokeObjectURL(endUploadedPreviewUrl);
    const nextUrl = URL.createObjectURL(file);
    setEndUploadedFile(file);
    setEndUploadedPreviewUrl(nextUrl);
    setEndFrameKey('upload');
  };

  const handleImproveIdeaWithAI = async () => {
    if (!sourceBlob || isGeneratingIdea) return;
    setIsGeneratingIdea(true);
    setIdeaError(null);

    try {
      const prepared = await optimizeBlobForVisionIdea(sourceBlob);
      const res = await fetch('/api/image/animation-idea', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          imageBase64: prepared.base64,
          mimeType: prepared.mimeType,
          lightingScenario: selectedIteration?.paramsSnapshot.lightingScenario ?? lightingScenario,
          focalLength: selectedIteration?.paramsSnapshot.focalLength ?? '24mm Tilt-Shift',
          siteLabel: siteLabel ?? undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setIdeaError(data.error || `Error analizando imagen (${res.status})`);
        return;
      }

      const cacheHit = Boolean(data.cacheHit);
      const serverTokensSaved = Number(data.tokensSaved || 0);

      const realized = cacheHit
        ? {
            realCostUsd: 0,
            realCostEur: 0,
            inputTokens: 0,
            outputTokens: 0,
            thinkingTokens: 0,
          }
        : calculateAuxServiceRealCost({
            category: 'animation_idea',
            usageMetadata: data.usageMetadata,
            fallbackEstimate: ideaAiPreFlight,
            tariffs,
          });

      const sceneDesc = String(data.sceneDescription || effectiveIdea.sceneSummary).trim();
      const ideaPrompt = String(data.videoIdeaPrompt || effectiveIdea.videoIdeaPrompt).trim();
      const recPreset = String(data.recommendedPresetId || effectiveIdea.recommendedPresetId);

      setIdeaLastCost({
        estimatedUsd: ideaAiPreFlight.totalCostUsd,
        realCostUsd: realized.realCostUsd,
        realCostEur: realized.realCostEur,
        tokens: realized.inputTokens + realized.outputTokens + realized.thinkingTokens,
        cacheHit,
        tokensSaved: prepared.tokensSaved + serverTokensSaved,
      });

      setCustomPrompt(ideaPrompt);
      if (VIDEO_MOTION_PRESETS.some((p) => p.id === recPreset)) {
        setMotionPresetId(recPreset);
      }

      if (selectedIteration) {
        await onUpdateIteration({
          ...selectedIteration,
          animationSceneSummary: sceneDesc,
          animationIdea: ideaPrompt,
          animationRecommendedPreset: recPreset,
          animationIdeaSource: 'ai_vision',
          animationIdeaRealCostUsd: realized.realCostUsd,
        });
      }

      if (!cacheHit) {
        await onRecordCostEvent({
          projectId,
          category: 'animation_idea',
          label: `Idea Vídeo IA · ${sourceTitle}`,
          model: data.model || 'gemini-3.1-flash-lite',
          estimatedCostUsd: ideaAiPreFlight.totalCostUsd,
          realCostUsd: realized.realCostUsd,
          realCostEur: realized.realCostEur,
          inputTokens: realized.inputTokens,
          outputTokens: realized.outputTokens,
          thinkingTokens: realized.thinkingTokens,
        });
      }
    } catch (err) {
      setIdeaError(
        err instanceof Error ? err.message : 'Error de red generando la idea de animación.'
      );
    } finally {
      setIsGeneratingIdea(false);
    }
  };

  const finalizeCompletedVideo = async (payload: {
    videoBase64?: string | null;
    videoUri?: string | null;
    mimeType?: string;
    interactionId?: string | null;
    usageMetadata?: {
      promptTokenCount?: number;
      candidatesTokenCount?: number;
      thoughtsTokenCount?: number;
      totalTokenCount?: number;
    } | null;
  }) => {
    let applied = false;
    let sharedVideoUrl: string | null = null;
    let createdBlob: Blob | undefined;
    if (payload.videoBase64) {
      const blob = base64ToBlob(payload.videoBase64, payload.mimeType || 'video/mp4');
      createdBlob = blob;
      const nextUrl = URL.createObjectURL(blob);
      if (activeVideoUrlRef.current) URL.revokeObjectURL(activeVideoUrlRef.current);
      activeVideoUrlRef.current = nextUrl;
      setVideoUrl(nextUrl);
      sharedVideoUrl = URL.createObjectURL(blob);
      if (payload.interactionId) setLastInteractionId(payload.interactionId);
      setStatusMessage('Vídeo cinematográfico listo');
      applied = true;
    } else if (payload.videoUri) {
      setVideoUrl(payload.videoUri);
      sharedVideoUrl = payload.videoUri;
      if (payload.interactionId) setLastInteractionId(payload.interactionId);
      setStatusMessage('Vídeo cinematográfico listo');
      applied = true;
    }

    if (applied && sharedVideoUrl && onVideoCreated) {
      const jobMeta = pendingJobRef.current;
      onVideoCreated(
        {
          id: `vid-ai-${Date.now()}`,
          title: jobMeta?.label || `Animación ArchViz (${resolution} · ${durationSeconds}s)`,
          caption: `${jobMeta?.aspectRatio || aspectRatio} · ${jobMeta?.resolution || resolution} · ${jobMeta?.durationSeconds || durationSeconds}s`,
          videoUrl: sharedVideoUrl,
          mimeType: payload.mimeType || 'video/mp4',
          durationLabel: `${jobMeta?.durationSeconds || durationSeconds}s`,
        },
        createdBlob
      );
    }

    if (applied && pendingJobRef.current) {
      const job = pendingJobRef.current;
      pendingJobRef.current = null;
      const realized = calculateVideoRealCost({
        durationSeconds: job.durationSeconds,
        resolution: job.resolution,
        usageMetadata: payload.usageMetadata,
        fallbackInputTokens: job.fallbackInputTokens,
        tariffs,
      });

      setLastRealizedRun({
        kind: job.isExtension ? 'video_extension' : 'video_generation',
        estimatedUsd: job.estimatedUsd,
        realCostUsd: realized.realCostUsd,
        realCostEur: realized.realCostEur,
        inputTokens: realized.inputTokens,
        outputTokens: realized.outputTokens,
        durationSeconds: job.durationSeconds,
        resolution: job.resolution,
        aspectRatio: job.aspectRatio,
      });

      await onRecordCostEvent({
        projectId,
        category: job.isExtension ? 'video_extension' : 'video',
        label: job.label,
        model: 'gemini-omni-1.2-flash',
        estimatedCostUsd: job.estimatedUsd,
        realCostUsd: realized.realCostUsd,
        realCostEur: realized.realCostEur,
        inputTokens: realized.inputTokens,
        outputTokens: realized.outputTokens,
        thinkingTokens: realized.thinkingTokens,
        metadata: {
          durationSeconds: job.durationSeconds,
          resolution: job.resolution,
          aspectRatio: job.aspectRatio,
        },
      });
    }

    return applied;
  };

  const pollInteractionStatus = (interactionId: string) => {
    pollTimerRef.current = window.setTimeout(async () => {
      try {
        const res = await fetch(`/api/video/status/${encodeURIComponent(interactionId)}`);
        const data = await res.json();
        if (!res.ok) {
          stopTimers();
          setIsGenerating(false);
          setErrorMsg(data.error || `Error consultando estado (${res.status})`);
          return;
        }

        if (data.status === 'completed' || data.videoBase64 || data.videoUri) {
          stopTimers();
          setIsGenerating(false);
          const ok = await finalizeCompletedVideo(data);
          if (!ok) {
            setErrorMsg('La generación finalizó pero no devolvió un archivo de vídeo válido.');
          }
          return;
        }

        if (data.status === 'failed' || data.status === 'cancelled') {
          stopTimers();
          setIsGenerating(false);
          setErrorMsg(
            data.error || 'La generación de vídeo fue cancelada o falló en el servidor.'
          );
          return;
        }

        setStatusMessage(`Generando fotogramas cinematográficos (${data.status || 'en proceso'})...`);
        pollInteractionStatus(interactionId);
      } catch (err) {
        stopTimers();
        setIsGenerating(false);
        setErrorMsg(
          err instanceof Error ? err.message : 'Error de red consultando el progreso del vídeo.'
        );
      }
    }, 3500);
  };

  const startVideoGeneration = async (isExtension: boolean) => {
    if (isGenerating) return;
    if (!isExtension && !sourceBlob) {
      setErrorMsg('Selecciona un render del historial o sube una fotografía para animar.');
      return;
    }
    if (isExtension && !lastInteractionId) return;

    stopTimers();
    setErrorMsg(null);
    setIsGenerating(true);
    setElapsedSec(0);

    const activePreFlight = isExtension ? extensionPreFlight : videoPreFlight;
    const chosenDurationSec = isExtension
      ? Math.max(3, Math.min(10, extensionDurationSeconds))
      : effectiveDurationSeconds;
    const chosenDurationStr = isExtension ? extensionDurationLabel : durationLabel;

    pendingJobRef.current = {
      isExtension,
      estimatedUsd: activePreFlight.totalCostUsd,
      fallbackInputTokens: activePreFlight.inputTokens,
      durationSeconds: chosenDurationSec,
      resolution,
      aspectRatio,
      label: isExtension
        ? `Extensión Vídeo +${chosenDurationSec}s (${resolution})`
        : `Vídeo ${chosenDurationSec}s · ${resolution} ${aspectRatio}`,
    };

    setStatusMessage(
      isExtension
        ? `Enviando extensión +${chosenDurationSec}s (${resolution}) a gemini-omni-1.2-flash...`
        : `Optimizando fotogramas y enviando ${chosenDurationSec}s · ${resolution} a gemini-omni-1.2-flash...`
    );

    elapsedTimerRef.current = window.setInterval(() => {
      setElapsedSec((s) => s + 1);
    }, 1000);

    try {
      const compiledMotionPrompt = isExtension
        ? extensionPrompt.trim() ||
          'Extend this architectural showcase smoothly while preserving lighting and building geometry.'
        : compiledVideoPromptPreview;

      const bodyPayload: Record<string, unknown> = {
        prompt: compiledMotionPrompt,
        aspectRatio,
        duration: chosenDurationStr,
        resolution,
      };

      if (isExtension && lastInteractionId) {
        bodyPayload.previousInteractionId = lastInteractionId;
      } else if (sourceBlob) {
        const prepared = await blobToJpegBase64(sourceBlob, 1280);
        bodyPayload.imageBase64 = prepared.base64;
        bodyPayload.mimeType = prepared.mimeType;

        if (endBlob) {
          const preparedEnd = await blobToJpegBase64(endBlob, 1280);
          bodyPayload.endImageBase64 = preparedEnd.base64;
          bodyPayload.endMimeType = preparedEnd.mimeType;
        }
      }

      const res = await fetch('/api/video/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(bodyPayload),
      });

      const data = await res.json();
      if (!res.ok) {
        stopTimers();
        setIsGenerating(false);
        setErrorMsg(
          data.hint ? `${data.error} (${data.hint})` : data.error || `Error (${res.status})`
        );
        return;
      }

      if (data.status === 'completed' || data.videoBase64 || data.videoUri) {
        stopTimers();
        setIsGenerating(false);
        await finalizeCompletedVideo(data);
        return;
      }

      if (data.interactionId) {
        setLastInteractionId(data.interactionId);
        setStatusMessage(`Renderizando secuencia ${chosenDurationStr} · ${resolution}...`);
        pollInteractionStatus(data.interactionId);
      } else {
        stopTimers();
        setIsGenerating(false);
        setErrorMsg('No se recibió un identificador de seguimiento del servidor de vídeo.');
      }
    } catch (err) {
      stopTimers();
      setIsGenerating(false);
      setErrorMsg(
        err instanceof Error ? err.message : 'Error de red iniciando la animación de vídeo.'
      );
    }
  };

  const durationPct =
    maxDurationSeconds > 3
      ? ((effectiveDurationSeconds - 3) / (maxDurationSeconds - 3)) * 100
      : 0;

  return (
    <main
      aria-label="Estudio de animación de renders a vídeo con Omni Flash"
      className="flex-1 min-w-0 bg-[#ECEEF2] flex flex-col overflow-hidden"
    >
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) handleUploadLocalPhoto(f);
          e.target.value = '';
        }}
      />
      <input
        ref={endFileInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) handleUploadEndPhoto(f);
          e.target.value = '';
        }}
      />

      {/* Top Luminous Cinema Toolbar */}
      <div className="h-10 shrink-0 px-4 bg-[#F8F9FB] border-b border-[#E2E6EC] flex items-center justify-between gap-3 overflow-x-auto no-scrollbar">
        <div className="flex items-center gap-2 text-[12px] font-medium text-[#111827] min-w-0 shrink-0">
          <Film className="w-3.5 h-3.5 text-[#1D4ED8] shrink-0" aria-hidden="true" />
          <span className="truncate font-semibold">Animación Cinematográfica</span>
          <span className="text-[11px] font-mono text-[#667085] hidden xl:inline">
            · Omni Flash · {resolution} · {durationLabel}
          </span>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {/* Quality / Resolution Selector */}
          <div
            role="group"
            aria-label="Calidad de vídeo"
            className="flex items-center bg-[#EEF0F4] border border-[#E2E6EC] rounded-md p-0.5"
          >
            {VIDEO_RESOLUTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                data-testid={`video-res-${opt.id}`}
                onClick={() => setResolution(opt.id)}
                title={`${opt.label} · ${opt.hint} (${formatCurrency(tariffs.videoPerSecondUsd[opt.id] ?? 0.15, 'USD', 2)}/s)`}
                className={`h-6 px-2 text-[10.5px] font-mono rounded-[4px] cursor-pointer transition-all ${
                  resolution === opt.id
                    ? 'bg-white text-[#1D4ED8] shadow-xs ring-1 ring-[#BFDBFE] font-semibold'
                    : 'text-[#667085] hover:text-[#111827]'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {/* 16:9 Landscape vs 9:16 Portrait Aspect Ratio */}
          <div
            role="group"
            aria-label="Formato de vídeo"
            className="flex items-center bg-[#EEF0F4] border border-[#E2E6EC] rounded-md p-0.5"
          >
            <button
              type="button"
              onClick={() => setAspectRatio('16:9')}
              data-testid="video-ratio-16-9"
              className={`h-6 px-2 text-[10.5px] font-mono rounded-[4px] flex items-center gap-1 cursor-pointer transition-all ${
                aspectRatio === '16:9'
                  ? 'bg-white text-[#111827] shadow-xs ring-1 ring-[#D0D5DD] font-semibold'
                  : 'text-[#667085] hover:text-[#111827]'
              }`}
            >
              <RectangleHorizontal className="w-3 h-3" aria-hidden="true" />
              16:9
            </button>
            <button
              type="button"
              onClick={() => setAspectRatio('9:16')}
              data-testid="video-ratio-9-16"
              className={`h-6 px-2 text-[10.5px] font-mono rounded-[4px] flex items-center gap-1 cursor-pointer transition-all ${
                aspectRatio === '9:16'
                  ? 'bg-white text-[#111827] shadow-xs ring-1 ring-[#D0D5DD] font-semibold'
                  : 'text-[#667085] hover:text-[#111827]'
              }`}
            >
              <RectangleVertical className="w-3 h-3" aria-hidden="true" />
              9:16
            </button>
          </div>

          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="h-7 px-2.5 rounded-md bg-white hover:bg-[#F1F3F6] border border-[#E2E6EC] text-[11px] font-medium text-[#111827] flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
          >
            <Upload className="w-3 h-3 text-[#1D4ED8]" aria-hidden="true" />
            <span>Subir Foto</span>
          </button>
        </div>
      </div>

      {/* Main Cinema Layout */}
      <div className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-hidden">
        {/* Left/Main Cinema Stage Preview & Video Player */}
        <div className="drafting-canvas flex-1 min-h-0 flex flex-col items-center justify-center p-5 overflow-hidden relative">
          {errorMsg && (
            <div
              role="alert"
              className="absolute top-3 inset-x-4 z-20 px-3.5 py-2 rounded-md bg-[#FEF2F2] border border-[#FECACA] text-xs text-[#991B1B] flex items-center justify-between gap-2 shadow-sm"
            >
              <div className="flex items-center gap-2 min-w-0">
                <AlertCircle className="w-4 h-4 text-[#B91C1C] shrink-0" aria-hidden="true" />
                <span className="break-words">{errorMsg}</span>
              </div>
              <button
                type="button"
                onClick={() => setErrorMsg(null)}
                aria-label="Cerrar aviso de error"
                className="text-[#991B1B] hover:text-[#7F1D1D] cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          <div
            className="relative bg-white border border-[#D0D5DD] rounded-lg overflow-hidden shadow-[0_14px_40px_rgba(17,24,39,0.14)] flex items-center justify-center"
            style={{
              aspectRatio: aspectRatio === '9:16' ? '9 / 16' : '16 / 9',
              height: aspectRatio === '9:16' ? 'min(100%, 520px)' : 'auto',
              width: aspectRatio === '16:9' ? 'min(100%, 820px)' : 'auto',
              maxHeight: '100%',
              maxWidth: '100%',
            }}
          >
            {videoUrl ? (
              <video
                src={videoUrl}
                controls
                autoPlay
                loop
                playsInline
                className="w-full h-full object-contain bg-black"
              />
            ) : sourcePreviewUrl ? (
              <>
                <img
                  src={sourcePreviewUrl}
                  alt={sourceTitle}
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover"
                />
                <div className="absolute top-2.5 left-2.5 px-2 py-0.5 rounded bg-white/90 backdrop-blur-xs border border-black/10 font-mono text-[10px] font-medium text-[#111827]">
                  INICIO · {sourceTitle}
                </div>
                {endPreviewUrl && (
                  <div className="absolute bottom-2.5 right-2.5 flex items-center gap-1.5 bg-white/95 border border-[#BFDBFE] rounded-md p-1 shadow-sm">
                    <img
                      src={endPreviewUrl}
                      alt="Fotograma final"
                      referrerPolicy="no-referrer"
                      className="w-16 h-10 object-cover rounded-xs"
                    />
                    <span className="font-mono text-[9.5px] font-semibold text-[#1D4ED8] pr-1">
                      FIN A→B
                    </span>
                  </div>
                )}
              </>
            ) : (
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="p-8 text-center space-y-2 hover:bg-[#F8F9FB] transition-colors cursor-pointer"
              >
                <Upload className="w-6 h-6 text-[#1D4ED8] mx-auto" aria-hidden="true" />
                <p className="text-xs font-medium text-[#111827]">
                  Sube una fotografía o selecciona un render del historial
                </p>
              </button>
            )}

            {isGenerating && (
              <div className="absolute inset-0 bg-white/85 backdrop-blur-xs flex flex-col items-center justify-center gap-3 p-4 text-center z-10">
                <Loader2 className="w-7 h-7 text-[#1D4ED8] animate-spin" aria-hidden="true" />
                <div className="space-y-1">
                  <p className="text-xs font-semibold text-[#111827]">{statusMessage}</p>
                  <p className="text-[11px] font-mono tabular-nums text-[#667085]">
                    Tiempo transcurrido: {elapsedSec}s · {resolution} · {aspectRatio} ({durationLabel})
                  </p>
                </div>
              </div>
            )}
          </div>

          {lastRealizedRun && (
            <div
              data-testid="video-real-cost"
              className="mt-3 px-3.5 py-1.5 rounded-md bg-white border border-[#A7F3D0] font-mono tabular-nums text-[11px] flex flex-wrap items-center justify-center gap-x-3 gap-y-1 shadow-xs"
            >
              <span className="text-[#047857] font-semibold">
                {lastRealizedRun.kind === 'video_extension' ? 'Extensión lista' : 'Vídeo generado'} (
                {lastRealizedRun.durationSeconds}s · {lastRealizedRun.resolution})
              </span>
              <span className="text-[#475467]">
                Est. {formatCurrency(lastRealizedRun.estimatedUsd, 'USD', 4)} →{' '}
                <strong className="text-[#111827]">
                  Real {formatCurrency(lastRealizedRun.realCostUsd, 'USD', 4)}
                </strong>{' '}
                ({formatCurrency(lastRealizedRun.realCostEur, 'EUR', 4)})
              </span>
              <span className="text-[10px] text-[#667085]">
                {lastRealizedRun.inputTokens} in / {lastRealizedRun.outputTokens} out tok
              </span>
            </div>
          )}

          {videoUrl && (
            <div className="mt-2.5 flex flex-wrap items-center justify-center gap-2">
              <a
                href={videoUrl}
                download={`ArchViz_Cinema_${resolution}_${aspectRatio.replace(':', 'x')}_${durationLabel}.mp4`}
                className="h-7.5 px-3 rounded-md bg-[#111827] hover:bg-[#1F2937] text-xs font-medium text-white flex items-center gap-1.5"
              >
                <Download className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Descargar MP4</span>
              </a>
              <button
                type="button"
                onClick={() => {
                  setVideoUrl(null);
                  setLastInteractionId(null);
                }}
                className="h-7.5 px-3 rounded-md bg-white border border-[#E2E6EC] hover:border-[#CBD2DC] text-xs text-[#475467] hover:text-[#111827] cursor-pointer"
              >
                Volver al fotograma inicial
              </button>
            </div>
          )}
        </div>

        {/* Right Cinematography Controls Rail */}
        <aside className="w-full lg:w-[348px] xl:w-[376px] shrink-0 bg-white border-t lg:border-t-0 lg:border-l border-[#E2E6EC] flex flex-col overflow-hidden">
          <div className="flex-1 overflow-y-auto p-4 space-y-4">
            {/* 1. Source Frame Picker */}
            <div className="space-y-2">
              <label className="text-[11.5px] font-semibold text-[#111827] block">
                1. Fotograma Inicial
              </label>
              <div className="grid grid-cols-3 gap-1.5">
                {iterations.slice(0, 5).map((iter) => {
                  const key = `iter:${iter.id}`;
                  const thumb = urlsMap[iter.outputAssetId];
                  const active = selectedSourceKey === key;
                  return (
                    <button
                      key={iter.id}
                      type="button"
                      onClick={() => setSelectedSourceKey(key)}
                      className={`relative h-12 rounded-md overflow-hidden border transition-all cursor-pointer ${
                        active
                          ? 'border-[#1D4ED8] ring-2 ring-[#1D4ED8]/25'
                          : 'border-[#E2E6EC] hover:border-[#CBD2DC]'
                      }`}
                    >
                      {thumb && (
                        <img
                          src={thumb}
                          alt={`v${iter.versionNumber}`}
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover"
                        />
                      )}
                      <span className="absolute bottom-0.5 left-0.5 px-1 rounded-xs bg-[#111827]/80 font-mono text-[9px] text-white">
                        v{iter.versionNumber}
                      </span>
                    </button>
                  );
                })}
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className={`h-12 rounded-md border border-dashed flex flex-col items-center justify-center gap-0.5 text-[10px] cursor-pointer transition-colors ${
                    selectedSourceKey === 'upload'
                      ? 'border-[#1D4ED8] bg-[#EFF6FF] text-[#1D4ED8]'
                      : 'border-[#CBD2DC] bg-[#F8F9FB] text-[#667085] hover:text-[#111827]'
                  }`}
                >
                  <Upload className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Otra foto</span>
                </button>
              </div>
            </div>

            {/* 2. Duration & Quality Controls */}
            <div className="space-y-2 pt-3 border-t border-[#EEF0F4]">
              <div className="flex items-center justify-between">
                <label
                  htmlFor="video-duration-range"
                  className="text-[11.5px] font-semibold text-[#111827]"
                >
                  2. Duración y Calidad
                </label>
                <span className="font-mono tabular-nums text-[11px] text-[#1D4ED8] font-medium">
                  {effectiveDurationSeconds}s · {resolution} ·{' '}
                  {formatCurrency(videoPreFlight.ratePerSecondUsd, 'USD', 2)}/s
                </span>
              </div>

              <input
                id="video-duration-range"
                data-testid="video-duration-slider"
                type="range"
                min={3}
                max={maxDurationSeconds}
                step={1}
                value={effectiveDurationSeconds}
                style={{ '--slider-pct': `${durationPct}%` } as React.CSSProperties}
                onChange={(e) => setDurationSeconds(Number(e.target.value))}
                className="vfb-slider w-full"
              />

              <div className="flex items-center justify-between gap-1">
                {DURATION_PRESETS.map((sec) => {
                  const disabled = sec > maxDurationSeconds;
                  return (
                    <button
                      key={sec}
                      type="button"
                      disabled={disabled}
                      data-testid={`video-dur-${sec}s`}
                      onClick={() => setDurationSeconds(sec)}
                      className={`flex-1 py-1 rounded-md text-[10.5px] font-mono cursor-pointer transition-colors disabled:opacity-35 disabled:cursor-not-allowed border ${
                        effectiveDurationSeconds === sec
                          ? 'bg-[#EFF6FF] text-[#1D4ED8] border-[#1D4ED8] font-semibold'
                          : 'bg-[#F8F9FB] text-[#475467] border-[#E2E6EC] hover:text-[#111827]'
                      }`}
                    >
                      {sec}s
                    </button>
                  );
                })}
              </div>

              {/* Optional End Frame Interpolation */}
              <div className="pt-1.5 space-y-1.5">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="text-[#475467] font-medium flex items-center gap-1">
                    <ImagePlus className="w-3.5 h-3.5 text-[#1D4ED8]" aria-hidden="true" />
                    Fotograma Final (Interpolación)
                  </span>
                  {hasEndFrame && (
                    <button
                      type="button"
                      onClick={() => setEndFrameKey('none')}
                      className="text-[10.5px] text-[#B91C1C] hover:underline cursor-pointer"
                    >
                      Quitar
                    </button>
                  )}
                </div>
                <div className="flex items-center gap-1.5">
                  <select
                    aria-label="Fotograma final para interpolación"
                    value={endFrameKey}
                    onChange={(e) => setEndFrameKey(e.target.value)}
                    className="studio-select flex-1 h-7.5 bg-white border border-[#D0D5DD] rounded-md px-2 text-[11px] text-[#111827] cursor-pointer"
                  >
                    <option value="none">Sin fotograma final (hasta 15s)</option>
                    {iterations.map((it) => (
                      <option key={it.id} value={`iter:${it.id}`}>
                        Render v{it.versionNumber} ({it.resolution})
                      </option>
                    ))}
                    {endUploadedFile && (
                      <option value="upload">Archivo: {endUploadedFile.name}</option>
                    )}
                  </select>
                  <button
                    type="button"
                    onClick={() => endFileInputRef.current?.click()}
                    className="h-7.5 px-2.5 rounded-md bg-[#F8F9FB] hover:bg-[#EFF6FF] border border-[#E2E6EC] hover:border-[#BFDBFE] text-[10.5px] font-medium text-[#1D4ED8] shrink-0 cursor-pointer"
                  >
                    Subir Fin
                  </button>
                </div>
                {hasEndFrame && (
                  <p className="text-[10px] font-mono text-[#1D4ED8]">
                    Interpolación A→B activa (máx. 10s · +516 tok)
                  </p>
                )}
              </div>
            </div>

            {/* 3. Scene Animation Idea */}
            <div className="space-y-2 pt-3 border-t border-[#EEF0F4]">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11.5px] font-semibold text-[#111827] flex items-center gap-1.5 truncate">
                  <Sparkles className="w-3.5 h-3.5 text-[#1D4ED8] shrink-0" aria-hidden="true" />
                  <span className="truncate">3. Idea · {sourceTitle}</span>
                </span>
                <span className="text-[10px] font-mono text-[#047857] whitespace-nowrap shrink-0">
                  {effectiveIdea.source === 'ai_vision' ? '512px · flash-lite' : '0 tok · Auto'}
                </span>
              </div>

              <div className="p-3 rounded-lg bg-[#F8F9FB] border border-[#E2E6EC] space-y-2">
                <p className="text-[11px] text-[#475467] leading-relaxed">
                  {effectiveIdea.sceneSummary}
                </p>
                <p className="text-[11.5px] text-[#111827] leading-relaxed pt-1.5 border-t border-[#E2E6EC]">
                  {effectiveIdea.videoIdeaPrompt}
                </p>

                {ideaError && <p className="text-[10.5px] text-[#B91C1C]">{ideaError}</p>}

                {ideaLastCost && (
                  <div
                    data-testid="video-idea-ai-real"
                    className="text-[10px] font-mono tabular-nums text-[#047857] flex items-center justify-between gap-2"
                  >
                    <span>
                      {ideaLastCost.cacheHit
                        ? 'Caché 0 tok · $0.0000'
                        : `Real ${formatCurrency(ideaLastCost.realCostUsd, 'USD', 4)} (${ideaLastCost.tokens} tok)`}
                    </span>
                    {ideaLastCost.tokensSaved && ideaLastCost.tokensSaved > 0 ? (
                      <span>-{ideaLastCost.tokensSaved} tok ahorrados</span>
                    ) : null}
                  </div>
                )}

                <div className="flex items-center gap-1.5 pt-0.5">
                  <button
                    type="button"
                    onClick={() => {
                      setCustomPrompt(effectiveIdea.videoIdeaPrompt);
                      if (
                        VIDEO_MOTION_PRESETS.some(
                          (p) => p.id === effectiveIdea.recommendedPresetId
                        )
                      ) {
                        setMotionPresetId(effectiveIdea.recommendedPresetId);
                      }
                      setIdeaAppliedFlash(true);
                      window.setTimeout(() => setIdeaAppliedFlash(false), 1400);
                    }}
                    className="flex-1 h-7 px-2 rounded-md bg-white hover:bg-[#EFF6FF] border border-[#D0D5DD] hover:border-[#BFDBFE] text-[11px] text-[#111827] hover:text-[#1D4ED8] font-medium flex items-center justify-center gap-1 cursor-pointer"
                  >
                    {ideaAppliedFlash ? (
                      <>
                        <Check className="w-3 h-3 text-[#047857]" />
                        <span>Aplicada</span>
                      </>
                    ) : (
                      <span>Usar en Dirección</span>
                    )}
                  </button>

                  <button
                    type="button"
                    disabled={!sourceBlob || isGeneratingIdea}
                    data-testid="video-idea-ai-btn"
                    onClick={handleImproveIdeaWithAI}
                    title="Analizar imagen optimizada a 512px (1 tile = 258 tok) con gemini-3.1-flash-lite"
                    className="h-7 px-2.5 rounded-md bg-[#EFF6FF] hover:bg-[#DBEAFE] border border-[#BFDBFE] text-[10.5px] font-mono text-[#1D4ED8] flex items-center gap-1 cursor-pointer disabled:opacity-40"
                  >
                    {isGeneratingIdea ? (
                      <Loader2 className="w-3 h-3 animate-spin" />
                    ) : (
                      <Sparkles className="w-3 h-3" />
                    )}
                    <span data-testid="video-idea-ai-preflight">
                      IA (~{formatCurrency(ideaAiPreFlight.totalCostUsd, 'USD', 4)})
                    </span>
                  </button>
                </div>
              </div>
            </div>

            {/* 4. Architectural Motion Presets */}
            <div className="space-y-2 pt-3 border-t border-[#EEF0F4]">
              <label className="text-[11.5px] font-semibold text-[#111827] block">
                4. Movimiento de Cámara
              </label>
              <div className="grid grid-cols-2 gap-1.5">
                {VIDEO_MOTION_PRESETS.map((preset) => {
                  const active = motionPresetId === preset.id;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => setMotionPresetId(preset.id)}
                      className={`text-left px-2.5 py-1.5 rounded-md border transition-colors cursor-pointer ${
                        active
                          ? 'bg-[#EFF6FF] border-[#1D4ED8] text-[#1D4ED8] font-semibold'
                          : 'bg-[#F8F9FB] border-[#E2E6EC] text-[#475467] hover:text-[#111827] hover:bg-white'
                      }`}
                    >
                      <div className="text-[11px] leading-tight">{preset.label}</div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* 5. Custom Prompt Override */}
            <div className="space-y-1.5 pt-3 border-t border-[#EEF0F4]">
              <label
                htmlFor="video-motion-prompt"
                className="text-[11.5px] font-semibold text-[#111827] block"
              >
                5. Dirección de Arte / Movimiento
              </label>
              <textarea
                id="video-motion-prompt"
                rows={3}
                value={customPrompt}
                onChange={(e) => setCustomPrompt(e.target.value)}
                placeholder="Usa la idea personalizada de arriba o escribe el movimiento exacto..."
                className="w-full bg-white border border-[#D0D5DD] focus:border-[#1D4ED8] rounded-md p-2.5 text-[11.5px] text-[#111827] placeholder:text-[#98A2B3] focus:outline-none resize-none"
              />
            </div>

            {/* Multi-Turn Video Extension */}
            {videoUrl && lastInteractionId && (
              <div className="space-y-2 pt-3 border-t border-[#EEF0F4]">
                <div className="flex items-center justify-between">
                  <label className="text-[11.5px] font-semibold text-[#1D4ED8] flex items-center gap-1.5">
                    <PlusCircle className="w-3.5 h-3.5" aria-hidden="true" />
                    Extender Secuencia
                  </label>
                  <select
                    aria-label="Duración de extensión"
                    value={extensionDurationSeconds}
                    onChange={(e) => setExtensionDurationSeconds(Number(e.target.value))}
                    className="studio-select h-6.5 bg-white border border-[#D0D5DD] rounded-md px-2 text-[10.5px] font-mono text-[#1D4ED8] cursor-pointer"
                  >
                    {[3, 5, 8, 10].map((sec) => (
                      <option key={sec} value={sec}>
                        +{sec}s
                      </option>
                    ))}
                  </select>
                </div>
                <input
                  type="text"
                  value={extensionPrompt}
                  onChange={(e) => setExtensionPrompt(e.target.value)}
                  className="w-full h-8 bg-white border border-[#D0D5DD] focus:border-[#1D4ED8] rounded-md px-2.5 text-[11.5px] text-[#111827] focus:outline-none"
                />
                <div
                  data-testid="video-ext-preflight-cost"
                  className="flex items-center justify-between text-[10.5px] font-mono tabular-nums text-[#667085]"
                >
                  <span>
                    Est. (+{extensionDurationSeconds}s · {resolution})
                  </span>
                  <span className="text-[#1D4ED8] font-medium">
                    {formatCurrency(extensionPreFlight.totalCostUsd, 'USD', 4)} /{' '}
                    {formatCurrency(extensionPreFlight.totalCostEur, 'EUR', 4)}
                  </span>
                </div>
                <button
                  type="button"
                  disabled={isGenerating}
                  onClick={() => startVideoGeneration(true)}
                  className="w-full h-8 rounded-md bg-[#EFF6FF] hover:bg-[#DBEAFE] border border-[#BFDBFE] text-[#1D4ED8] text-xs font-medium flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-40"
                >
                  <span>
                    Extender Clip (+{extensionDurationSeconds}s ·{' '}
                    {formatCurrency(extensionPreFlight.totalCostUsd, 'USD', 2)})
                  </span>
                </button>
              </div>
            )}
          </div>

          {/* Sticky Live Pre-Flight Cost Bar + Primary Generate CTA */}
          <div className="p-3.5 border-t border-[#E2E6EC] bg-[#F8F9FB] space-y-2.5">
            <div
              data-testid="video-preflight-cost"
              className="font-mono tabular-nums space-y-0.5 text-[11px]"
            >
              <div className="flex items-center justify-between">
                <span className="text-[#475467] flex items-center gap-1 font-sans font-medium">
                  <DollarSign className="w-3.5 h-3.5 text-[#1D4ED8]" aria-hidden="true" />
                  Pre-Flight ({effectiveDurationSeconds}s · {resolution})
                </span>
                <span className="text-[#111827] font-semibold">
                  {formatCurrency(videoPreFlight.totalCostUsd, 'USD', 4)}
                </span>
              </div>
              <div className="flex items-center justify-between text-[10px] text-[#667085]">
                <span>
                  {formatCurrency(videoPreFlight.totalCostEur, 'EUR', 4)} ·{' '}
                  {formatCurrency(videoPreFlight.ratePerSecondUsd, 'USD', 2)}/s
                </span>
                <span>
                  ~{videoPreFlight.inputTokens} in / {videoPreFlight.estimatedOutputTokens} out tok
                </span>
              </div>
            </div>

            <button
              type="button"
              disabled={isGenerating || !sourceBlob}
              onClick={() => startVideoGeneration(false)}
              data-testid="generate-video-btn"
              className="w-full h-9 rounded-md bg-[#111827] hover:bg-[#1F2937] disabled:bg-[#E2E6EC] disabled:text-[#98A2B3] text-white font-medium text-xs flex items-center justify-center gap-1.5 transition-colors cursor-pointer disabled:cursor-not-allowed"
            >
              {isGenerating ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                  <span>Generando Vídeo ({elapsedSec}s)...</span>
                </>
              ) : (
                <>
                  <Play className="w-3.5 h-3.5 fill-current" aria-hidden="true" />
                  <span>
                    Animar {effectiveDurationSeconds}s · {resolution} (
                    {formatCurrency(videoPreFlight.totalCostUsd, 'USD', 2)})
                  </span>
                </>
              )}
            </button>
          </div>
        </aside>
      </div>
    </main>
  );
};
