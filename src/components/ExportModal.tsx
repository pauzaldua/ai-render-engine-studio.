import React, { useRef, useState } from 'react';
import {
  Archive,
  Download,
  FileJson,
  FileText,
  FolderTree,
  Image as ImageIcon,
  Loader2,
  Upload,
  X,
} from 'lucide-react';
import type {
  RenderIteration,
  RenderPreset,
  ServiceCostEvent,
  StoredAsset,
  StudioProject,
  TariffConfig,
} from '../types/studio';
import {
  downloadImageAsset,
  exportCompleteProjectZip,
  exportPresetJson,
  exportProjectBackupJson,
  exportProjectSummaryPdf,
} from '../utils/exportStudioPack';

interface ExportModalProps {
  open: boolean;
  onClose: () => void;
  project: StudioProject;
  activeIteration: RenderIteration | null;
  activeOutputAsset: StoredAsset | null;
  iterations: RenderIteration[];
  costEvents: ServiceCostEvent[];
  projectVideosCount: number;
  compiledPrompt: string;
  tariffs: TariffConfig;
  onImportPresetFile: (file: File) => Promise<void>;
  onImportBackupFile: (file: File) => Promise<void>;
}

export const ExportModal: React.FC<ExportModalProps> = ({
  open,
  onClose,
  project,
  activeIteration,
  activeOutputAsset,
  iterations,
  costEvents,
  projectVideosCount,
  compiledPrompt,
  tariffs,
  onImportPresetFile,
  onImportBackupFile,
}) => {
  const [busy, setBusy] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const presetInputRef = useRef<HTMLInputElement>(null);
  const backupInputRef = useRef<HTMLInputElement>(null);

  if (!open) return null;

  const runAction = async (
    key: string,
    fn: () => Promise<string | void>,
    defaultSuccessMsg: string
  ) => {
    try {
      setBusy(key);
      setFeedback(null);
      const customMsg = await fn();
      setFeedback(customMsg || defaultSuccessMsg);
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Error durante la operación');
    } finally {
      setBusy(null);
    }
  };

  const currentAsPreset: RenderPreset = {
    id: `preset-export-${Date.now()}`,
    name: `${project.name} Preset`,
    description: `${project.params.focalLength}, f/${project.params.aperture}, ${project.params.lightingScenario}`,
    isBuiltIn: false,
    params: project.params,
  };

  const floorPlansCount = project.showcaseConfig?.floorPlans.length ?? 0;
  const refsTotalCount = project.references.length + (project.siteMap ? 1 : 0);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="export-modal-title"
      data-testid="export-modal"
      className="fixed inset-0 z-50 bg-[#0F172A]/30 backdrop-blur-[2px] flex items-center justify-center p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) onClose();
      }}
    >
      <div className="w-full max-w-2xl max-h-[90vh] bg-white border border-[#E2E6EC] rounded-2xl shadow-[0_20px_50px_rgba(15,23,42,0.14)] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 border-b border-[#E2E6EC] flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <Download className="w-4 h-4 text-[#1D4ED8] shrink-0" aria-hidden="true" />
            <div className="min-w-0">
              <h2
                id="export-modal-title"
                className="text-[14px] font-semibold text-[#111827] truncate"
              >
                Descarga Completa del Proyecto
              </h2>
              <p className="text-[11px] text-[#667085] truncate">{project.name}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={Boolean(busy)}
            aria-label="Cerrar ventana de exportación"
            className="text-[#667085] hover:text-[#111827] p-1.5 rounded-lg hover:bg-[#F1F3F6] transition-colors cursor-pointer disabled:opacity-40"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {/* PRIMARY HERO SECTION: COMPLETE PROJECT ZIP + STRUCTURED SUMMARY PDF */}
          <section className="p-4 rounded-xl bg-[#F8F9FB] border border-[#E2E6EC] space-y-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-[12.5px] font-semibold text-[#111827] flex items-center gap-2">
                <FolderTree className="w-4 h-4 text-[#1D4ED8]" aria-hidden="true" />
                <span>Todo lo generado en el proyecto</span>
              </h3>
              <span
                data-testid="export-project-inventory"
                className="font-mono text-[10.5px] tabular-nums text-[#475467]"
              >
                {iterations.length} renders · {refsTotalCount} refs · {projectVideosCount} vídeos ·{' '}
                {floorPlansCount} planos
              </span>
            </div>

            {/* Structured Folder & Report Preview */}
            <div className="p-3 rounded-lg bg-white border border-[#E2E6EC] grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1.5 font-mono text-[10.5px] text-[#475467]">
              <div className="flex items-center gap-1.5 truncate">
                <span className="text-[#1D4ED8] font-semibold">01/</span>
                <span className="truncate">Base 3D, referencias y contexto Maps</span>
              </div>
              <div className="flex items-center gap-1.5 truncate">
                <span className="text-[#1D4ED8] font-semibold">02/</span>
                <span className="truncate">Todos los renders (v1–v{Math.max(1, iterations.length)}) y máscaras</span>
              </div>
              <div className="flex items-center gap-1.5 truncate">
                <span className="text-[#1D4ED8] font-semibold">03/</span>
                <span className="truncate">Vídeos y animaciones ({projectVideosCount})</span>
              </div>
              <div className="flex items-center gap-1.5 truncate">
                <span className="text-[#1D4ED8] font-semibold">04/</span>
                <span className="truncate">Planos ({floorPlansCount}) y Web Cliente offline</span>
              </div>
              <div className="flex items-center gap-1.5 truncate">
                <span className="text-[#1D4ED8] font-semibold">05/</span>
                <span className="truncate">Configuración, prompts y auditoría costes</span>
              </div>
              <div className="flex items-center gap-1.5 truncate">
                <FileText className="w-3 h-3 text-[#047857] shrink-0" aria-hidden="true" />
                <span className="text-[#047857] font-medium truncate">
                  informe_resumen_proyecto.pdf + .html
                </span>
              </div>
            </div>

            {/* Dual Primary Actions */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <button
                type="button"
                data-testid="export-complete-zip-btn"
                disabled={Boolean(busy)}
                onClick={() =>
                  runAction(
                    'complete-zip',
                    async () => {
                      const res = await exportCompleteProjectZip({
                        project,
                        activeIteration,
                        iterations,
                        costEvents,
                        compiledPrompt,
                        tariffs,
                      });
                      return `ZIP completo descargado (${res.fileCount} archivos organizados en ${res.filename}).`;
                    },
                    'ZIP completo del proyecto descargado.'
                  )
                }
                className="h-10 px-4 rounded-xl bg-[#111827] hover:bg-[#1F2937] disabled:opacity-50 text-white font-semibold text-[12px] flex items-center justify-center gap-2 transition-colors cursor-pointer"
              >
                {busy === 'complete-zip' ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                    <span>Empaquetando proyecto...</span>
                  </>
                ) : (
                  <>
                    <Archive className="w-4 h-4" aria-hidden="true" />
                    <span>Descargar Todo (.ZIP)</span>
                  </>
                )}
              </button>

              <button
                type="button"
                data-testid="export-summary-pdf-btn"
                disabled={Boolean(busy)}
                onClick={() =>
                  runAction(
                    'summary-pdf',
                    async () => {
                      const res = await exportProjectSummaryPdf({
                        project,
                        activeIteration,
                        iterations,
                        costEvents,
                        compiledPrompt,
                        tariffs,
                      });
                      return `PDF Resumen descargado (${res.filename} · ${res.pageCount} ${res.pageCount === 1 ? 'página' : 'páginas'}).`;
                    },
                    'PDF Resumen estructurado descargado.'
                  )
                }
                className="h-10 px-4 rounded-xl bg-[#ECFDF5] hover:bg-[#D1FAE5] border border-[#A7F3D0] disabled:opacity-50 text-[#047857] font-semibold text-[12px] flex items-center justify-center gap-2 transition-colors cursor-pointer"
              >
                {busy === 'summary-pdf' ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                    <span>Generando PDF...</span>
                  </>
                ) : (
                  <>
                    <FileText className="w-4 h-4" aria-hidden="true" />
                    <span>PDF Resumen (.PDF)</span>
                  </>
                )}
              </button>
            </div>
          </section>

          {/* Direct Active Render Downloads */}
          <section className="space-y-2.5">
            <h3 className="text-xs font-semibold text-[#111827] flex items-center gap-1.5">
              <ImageIcon className="w-3.5 h-3.5 text-[#1D4ED8]" aria-hidden="true" />
              <span>Descarga Individual del Render Activo</span>
            </h3>
            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                disabled={!activeOutputAsset || Boolean(busy)}
                onClick={() =>
                  activeOutputAsset &&
                  runAction(
                    'png',
                    () =>
                      downloadImageAsset(
                        activeOutputAsset,
                        'png',
                        `${project.name}_v${activeIteration?.versionNumber ?? 1}`
                      ),
                    'Imagen PNG sin pérdida descargada.'
                  )
                }
                className="px-3.5 py-2.5 rounded-xl bg-[#F8F9FB] hover:bg-white border border-[#E2E6EC] hover:border-[#93C5FD] disabled:opacity-45 text-left transition-colors cursor-pointer"
              >
                <div className="text-xs font-semibold text-[#111827] flex items-center justify-between">
                  <span>PNG sin pérdida</span>
                  {busy === 'png' && <Loader2 className="w-3.5 h-3.5 animate-spin text-[#1D4ED8]" />}
                </div>
                <div className="text-[10.5px] text-[#667085] mt-0.5">
                  Máxima fidelidad para post-producción
                </div>
              </button>

              <button
                type="button"
                disabled={!activeOutputAsset || Boolean(busy)}
                onClick={() =>
                  activeOutputAsset &&
                  runAction(
                    'webp',
                    () =>
                      downloadImageAsset(
                        activeOutputAsset,
                        'webp',
                        `${project.name}_v${activeIteration?.versionNumber ?? 1}`
                      ),
                    'Imagen WEBP optimizada descargada.'
                  )
                }
                className="px-3.5 py-2.5 rounded-xl bg-[#F8F9FB] hover:bg-white border border-[#E2E6EC] hover:border-[#93C5FD] disabled:opacity-45 text-left transition-colors cursor-pointer"
              >
                <div className="text-xs font-semibold text-[#111827] flex items-center justify-between">
                  <span>WEBP Alta Calidad</span>
                  {busy === 'webp' && <Loader2 className="w-3.5 h-3.5 animate-spin text-[#1D4ED8]" />}
                </div>
                <div className="text-[10.5px] text-[#667085] mt-0.5">
                  Peso ligero para envío rápido a clientes
                </div>
              </button>
            </div>
          </section>

          {/* Presets & Local IndexedDB Backup */}
          <section className="pt-4 border-t border-[#EEF0F4] space-y-2.5">
            <h3 className="text-xs font-semibold text-[#111827] flex items-center gap-1.5">
              <FileJson className="w-3.5 h-3.5 text-[#1D4ED8]" aria-hidden="true" />
              <span>Presets y Copia de Seguridad Local (.JSON)</span>
            </h3>

            <input
              ref={presetInputRef}
              type="file"
              accept=".json,application/json"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) {
                  runAction(
                    'imp-preset',
                    () => onImportPresetFile(file),
                    'Preset importado correctamente.'
                  );
                }
                e.target.value = '';
              }}
            />

            <input
              ref={backupInputRef}
              type="file"
              accept=".json,application/json"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) {
                  runAction(
                    'imp-backup',
                    () => onImportBackupFile(file),
                    'Backup de proyecto restaurado en IndexedDB.'
                  );
                }
                e.target.value = '';
              }}
            />

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => {
                  exportPresetJson(currentAsPreset);
                  setFeedback('Preset actual exportado en JSON.');
                }}
                className="px-3 py-2 rounded-lg bg-[#F8F9FB] hover:bg-white border border-[#E2E6EC] hover:border-[#CBD2DC] text-xs font-medium text-[#344054] hover:text-[#111827] flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
              >
                <Download className="w-3.5 h-3.5 text-[#1D4ED8]" aria-hidden="true" />
                Exportar Preset (.JSON)
              </button>

              <button
                type="button"
                onClick={() => presetInputRef.current?.click()}
                className="px-3 py-2 rounded-lg bg-[#F8F9FB] hover:bg-white border border-[#E2E6EC] hover:border-[#CBD2DC] text-xs font-medium text-[#344054] hover:text-[#111827] flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
              >
                <Upload className="w-3.5 h-3.5 text-[#047857]" aria-hidden="true" />
                Importar Preset (.JSON)
              </button>

              <button
                type="button"
                disabled={Boolean(busy)}
                onClick={() =>
                  runAction(
                    'backup',
                    () => exportProjectBackupJson(project, iterations, tariffs),
                    'Backup completo del proyecto exportado en JSON.'
                  )
                }
                className="px-3 py-2 rounded-lg bg-[#F8F9FB] hover:bg-white border border-[#E2E6EC] hover:border-[#CBD2DC] text-xs font-medium text-[#344054] hover:text-[#111827] flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
              >
                <Download className="w-3.5 h-3.5 text-[#1D4ED8]" aria-hidden="true" />
                Backup Editable (.JSON)
              </button>

              <button
                type="button"
                disabled={Boolean(busy)}
                onClick={() => backupInputRef.current?.click()}
                className="px-3 py-2 rounded-lg bg-[#F8F9FB] hover:bg-white border border-[#E2E6EC] hover:border-[#CBD2DC] text-xs font-medium text-[#344054] hover:text-[#111827] flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
              >
                <Upload className="w-3.5 h-3.5 text-[#047857]" aria-hidden="true" />
                Restaurar Backup (.JSON)
              </button>
            </div>
          </section>

          {feedback && (
            <p
              data-testid="export-modal-feedback"
              className="text-xs font-mono text-[#047857] bg-[#ECFDF5] border border-[#A7F3D0] rounded-lg px-3 py-2"
            >
              {feedback}
            </p>
          )}
        </div>
      </div>
    </div>
  );
};
