import type {
  GlobalTelemetry,
  RenderIteration,
  RenderPreset,
  ServiceCostEvent,
  StoredAsset,
  StoredVideoRecord,
  StudioProject,
  TariffConfig,
} from '../types/studio';
import { DEFAULT_TARIFF_CONFIG } from './costCalculator';
import { mergeOutputTokensByRes } from './modelCatalog';
import { BUILTIN_PRESETS, normalizeRenderParams } from './presets';

const DB_NAME = 'ai_render_engine_studio_db';
const DB_VERSION = 3;

const STORES = {
  PROJECTS: 'projects',
  ASSETS: 'assets',
  ITERATIONS: 'iterations',
  PRESETS: 'presets',
  SETTINGS: 'settings',
  COST_EVENTS: 'cost_events',
  VIDEOS: 'videos',
} as const;

export function normalizeStoredProject(raw: StudioProject): StudioProject {
  return {
    ...raw,
    references: Array.isArray(raw.references) ? raw.references : [],
    params: normalizeRenderParams(raw.params),
    resolution: raw.resolution || '1K',
    thinkingLevel: raw.thinkingLevel || 'minimal',
    totalCostUsd: Number.isFinite(raw.totalCostUsd) ? raw.totalCostUsd : 0,
  };
}

export function normalizeStoredIteration(raw: RenderIteration): RenderIteration {
  return {
    ...raw,
    paramsSnapshot: normalizeRenderParams(raw.paramsSnapshot),
    taskMode: raw.taskMode ?? raw.paramsSnapshot?.taskMode ?? 'render',
    backgroundMode: raw.backgroundMode ?? raw.paramsSnapshot?.backgroundMode ?? 'auto',
    layerAssetIds: Array.isArray(raw.layerAssetIds) ? raw.layerAssetIds : undefined,
    svgContent: typeof raw.svgContent === 'string' ? raw.svgContent : null,
    thumbnailAssetId: raw.thumbnailAssetId ?? null,
  };
}

export function normalizeStoredPreset(raw: RenderPreset): RenderPreset {
  return {
    ...raw,
    params: normalizeRenderParams(raw.params),
  };
}

let dbPromise: Promise<IDBDatabase> | null = null;

function openStudioDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);

    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORES.PROJECTS)) {
        db.createObjectStore(STORES.PROJECTS, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORES.ASSETS)) {
        db.createObjectStore(STORES.ASSETS, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORES.ITERATIONS)) {
        const iterStore = db.createObjectStore(STORES.ITERATIONS, { keyPath: 'id' });
        iterStore.createIndex('projectId', 'projectId', { unique: false });
      }
      if (!db.objectStoreNames.contains(STORES.PRESETS)) {
        db.createObjectStore(STORES.PRESETS, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORES.SETTINGS)) {
        db.createObjectStore(STORES.SETTINGS, { keyPath: 'key' });
      }
      if (!db.objectStoreNames.contains(STORES.COST_EVENTS)) {
        const costStore = db.createObjectStore(STORES.COST_EVENTS, { keyPath: 'id' });
        costStore.createIndex('projectId', 'projectId', { unique: false });
      }
      if (!db.objectStoreNames.contains(STORES.VIDEOS)) {
        const videoStore = db.createObjectStore(STORES.VIDEOS, { keyPath: 'id' });
        videoStore.createIndex('projectId', 'projectId', { unique: false });
      }
    };

    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Failed to open IndexedDB'));
  });
  return dbPromise;
}

async function runTx<T>(
  storeName: string,
  mode: IDBTransactionMode,
  action: (store: IDBObjectStore) => IDBRequest<T>
): Promise<T> {
  const db = await openStudioDb();
  return new Promise<T>((resolve, reject) => {
    const tx = db.transaction(storeName, mode);
    const store = tx.objectStore(storeName);
    const req = action(store);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error(`IndexedDB error on ${storeName}`));
  });
}

// Projects
export async function getAllProjects(): Promise<StudioProject[]> {
  const rows = await runTx<StudioProject[]>(STORES.PROJECTS, 'readonly', (s) => s.getAll());
  return rows.map(normalizeStoredProject).sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function putProject(project: StudioProject): Promise<void> {
  await runTx(STORES.PROJECTS, 'readwrite', (s) => s.put(project));
}

export async function deleteProjectRecord(projectId: string): Promise<void> {
  await runTx(STORES.PROJECTS, 'readwrite', (s) => s.delete(projectId));
  const [iterations, costEvents, videos] = await Promise.all([
    getProjectIterations(projectId),
    getProjectCostEvents(projectId),
    getProjectVideos(projectId),
  ]);
  for (const iter of iterations) {
    await runTx(STORES.ITERATIONS, 'readwrite', (s) => s.delete(iter.id));
  }
  for (const ev of costEvents) {
    await runTx(STORES.COST_EVENTS, 'readwrite', (s) => s.delete(ev.id));
  }
  for (const vid of videos) {
    await runTx(STORES.VIDEOS, 'readwrite', (s) => s.delete(vid.id));
  }
}

// Assets (Blobs stored natively in IndexedDB - never in localStorage)
export async function putAsset(asset: StoredAsset): Promise<void> {
  await runTx(STORES.ASSETS, 'readwrite', (s) => s.put(asset));
}

export async function getAsset(assetId: string): Promise<StoredAsset | undefined> {
  return runTx<StoredAsset | undefined>(STORES.ASSETS, 'readonly', (s) => s.get(assetId));
}

export async function getAssetsByIds(assetIds: string[]): Promise<Record<string, StoredAsset>> {
  const unique = Array.from(new Set(assetIds.filter(Boolean)));
  const result: Record<string, StoredAsset> = {};
  await Promise.all(
    unique.map(async (id) => {
      const asset = await getAsset(id);
      if (asset) result[id] = asset;
    })
  );
  return result;
}

export async function deleteAssetRecord(assetId: string): Promise<void> {
  await runTx(STORES.ASSETS, 'readwrite', (s) => s.delete(assetId));
}

// Iterations
export async function getProjectIterations(projectId: string): Promise<RenderIteration[]> {
  const db = await openStudioDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORES.ITERATIONS, 'readonly');
    const store = tx.objectStore(STORES.ITERATIONS);
    const index = store.index('projectId');
    const req = index.getAll(IDBKeyRange.only(projectId));
    req.onsuccess = () => {
      const list = (req.result as RenderIteration[])
        .map(normalizeStoredIteration)
        .sort((a, b) => b.createdAt - a.createdAt);
      resolve(list);
    };
    req.onerror = () => reject(req.error);
  });
}

export async function getAllIterations(): Promise<RenderIteration[]> {
  const rows = await runTx<RenderIteration[]>(STORES.ITERATIONS, 'readonly', (s) => s.getAll());
  return rows.map(normalizeStoredIteration).sort((a, b) => b.createdAt - a.createdAt);
}

export async function putIteration(iteration: RenderIteration): Promise<void> {
  await runTx(STORES.ITERATIONS, 'readwrite', (s) => s.put(iteration));
}

export async function deleteIterationRecord(iterationId: string): Promise<void> {
  await runTx(STORES.ITERATIONS, 'readwrite', (s) => s.delete(iterationId));
}

// Service Cost Events (Video, Video Extension, Maps Grounding, Vision Animation Ideas)
export async function getProjectCostEvents(projectId: string): Promise<ServiceCostEvent[]> {
  const db = await openStudioDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORES.COST_EVENTS, 'readonly');
    const store = tx.objectStore(STORES.COST_EVENTS);
    const index = store.index('projectId');
    const req = index.getAll(IDBKeyRange.only(projectId));
    req.onsuccess = () => {
      const list = (req.result as ServiceCostEvent[]).sort((a, b) => b.createdAt - a.createdAt);
      resolve(list);
    };
    req.onerror = () => reject(req.error);
  });
}

export async function getAllCostEvents(): Promise<ServiceCostEvent[]> {
  const rows = await runTx<ServiceCostEvent[]>(STORES.COST_EVENTS, 'readonly', (s) => s.getAll());
  return rows.sort((a, b) => b.createdAt - a.createdAt);
}

export async function putCostEvent(event: ServiceCostEvent): Promise<void> {
  await runTx(STORES.COST_EVENTS, 'readwrite', (s) => s.put(event));
}

// Persistent Project Videos (AI Omni Flash animations & uploaded MP4/WebM)
export async function getProjectVideos(projectId: string): Promise<StoredVideoRecord[]> {
  const db = await openStudioDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORES.VIDEOS, 'readonly');
    const store = tx.objectStore(STORES.VIDEOS);
    const index = store.index('projectId');
    const req = index.getAll(IDBKeyRange.only(projectId));
    req.onsuccess = () => {
      const list = (req.result as StoredVideoRecord[]).sort((a, b) => b.createdAt - a.createdAt);
      resolve(list);
    };
    req.onerror = () => reject(req.error);
  });
}

export async function putVideoRecord(video: StoredVideoRecord): Promise<void> {
  await runTx(STORES.VIDEOS, 'readwrite', (s) => s.put(video));
}

export async function deleteVideoRecord(videoId: string): Promise<void> {
  await runTx(STORES.VIDEOS, 'readwrite', (s) => s.delete(videoId));
}

// Presets
export async function getAllPresets(): Promise<RenderPreset[]> {
  const rows = await runTx<RenderPreset[]>(STORES.PRESETS, 'readonly', (s) => s.getAll());
  if (rows.length === 0) {
    for (const preset of BUILTIN_PRESETS) {
      await putPreset(preset);
    }
    return BUILTIN_PRESETS;
  }
  return rows.map(normalizeStoredPreset);
}

export async function putPreset(preset: RenderPreset): Promise<void> {
  await runTx(STORES.PRESETS, 'readwrite', (s) => s.put(preset));
}

export async function deletePresetRecord(presetId: string): Promise<void> {
  await runTx(STORES.PRESETS, 'readwrite', (s) => s.delete(presetId));
}

// Settings (Tariffs, Telemetry, Active Project ID)
interface SettingEntry<T> {
  key: string;
  value: T;
}

async function getSetting<T>(key: string, fallback: T): Promise<T> {
  const entry = await runTx<SettingEntry<T> | undefined>(STORES.SETTINGS, 'readonly', (s) =>
    s.get(key)
  );
  return entry ? entry.value : fallback;
}

async function setSetting<T>(key: string, value: T): Promise<void> {
  await runTx(STORES.SETTINGS, 'readwrite', (s) => s.put({ key, value }));
}

export async function loadTariffConfig(): Promise<TariffConfig> {
  const saved = await getSetting<Partial<TariffConfig>>('tariffs', {});
  const resolvedModelId = saved.modelId?.trim() || DEFAULT_TARIFF_CONFIG.modelId;
  return {
    ...DEFAULT_TARIFF_CONFIG,
    ...saved,
    modelId: resolvedModelId,
    outputTokensByRes: mergeOutputTokensByRes(resolvedModelId, saved.outputTokensByRes),
    videoPerSecondUsd: {
      ...DEFAULT_TARIFF_CONFIG.videoPerSecondUsd,
      ...(saved.videoPerSecondUsd ?? {}),
    },
  };
}

export async function saveTariffConfig(config: TariffConfig): Promise<void> {
  await setSetting('tariffs', config);
}

export async function loadGlobalTelemetry(): Promise<GlobalTelemetry> {
  return getSetting<GlobalTelemetry>('telemetry', {
    historicalCostUsd: 0,
    totalRenders: 0,
    totalSavedUsd: 0,
  });
}

export async function saveGlobalTelemetry(telemetry: GlobalTelemetry): Promise<void> {
  await setSetting('telemetry', telemetry);
}

export async function loadActiveProjectId(): Promise<string | null> {
  return getSetting<string | null>('activeProjectId', null);
}

export async function saveActiveProjectId(projectId: string | null): Promise<void> {
  await setSetting('activeProjectId', projectId);
}

/**
 * Managed ObjectURL registry to prevent RAM leaks when switching projects or unloading assets.
 */
export class ObjectUrlManager {
  private urlMap = new Map<string, string>();

  getUrl(assetId: string, blob: Blob): string {
    const existing = this.urlMap.get(assetId);
    if (existing) return existing;
    const created = URL.createObjectURL(blob);
    this.urlMap.set(assetId, created);
    return created;
  }

  retainOnly(activeAssetIds: Set<string>): void {
    for (const [id, url] of this.urlMap.entries()) {
      if (!activeAssetIds.has(id)) {
        URL.revokeObjectURL(url);
        this.urlMap.delete(id);
      }
    }
  }

  revoke(assetId: string): void {
    const existing = this.urlMap.get(assetId);
    if (existing) {
      URL.revokeObjectURL(existing);
      this.urlMap.delete(assetId);
    }
  }

  revokeAll(): void {
    for (const url of this.urlMap.values()) {
      URL.revokeObjectURL(url);
    }
    this.urlMap.clear();
  }
}

export const studioUrlManager = new ObjectUrlManager();
