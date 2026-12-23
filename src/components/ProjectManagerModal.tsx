import React, { useState } from 'react';
import {
  Check,
  Copy,
  Edit3,
  FolderKanban,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import type { StudioProject } from '../types/studio';
import { formatCurrency } from '../utils/costCalculator';

interface ProjectManagerModalProps {
  open: boolean;
  onClose: () => void;
  projects: StudioProject[];
  activeProjectId: string;
  onSelectProject: (id: string) => void;
  onCreateProject: (name: string) => void;
  onRenameProject: (id: string, name: string) => void;
  onDuplicateProject: (id: string) => void;
  onDeleteProject: (id: string) => void;
}

export const ProjectManagerModal: React.FC<ProjectManagerModalProps> = ({
  open,
  onClose,
  projects,
  activeProjectId,
  onSelectProject,
  onCreateProject,
  onRenameProject,
  onDuplicateProject,
  onDeleteProject,
}) => {
  const [newName, setNewName] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingName, setEditingName] = useState('');

  if (!open) return null;

  const handleCreate = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newName.trim();
    if (!trimmed) return;
    onCreateProject(trimmed);
    setNewName('');
  };

  const commitRename = (id: string) => {
    const trimmed = editingName.trim();
    if (trimmed) {
      onRenameProject(id, trimmed);
    }
    setEditingId(null);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="pm-modal-title"
      className="fixed inset-0 z-50 bg-[#0F172A]/30 backdrop-blur-[2px] flex items-center justify-center p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-lg bg-white border border-[#E2E6EC] rounded-2xl shadow-[0_20px_50px_rgba(15,23,42,0.14)] overflow-hidden">
        <div className="px-5 py-4 border-b border-[#E2E6EC] flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <FolderKanban className="w-4 h-4 text-[#1D4ED8]" aria-hidden="true" />
            <h2 id="pm-modal-title" className="text-[14px] font-semibold text-[#111827]">
              Gestor de Proyectos y Cámaras
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar gestor de proyectos"
            className="text-[#667085] hover:text-[#111827] p-1.5 rounded-lg hover:bg-[#F1F3F6] transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          <form onSubmit={handleCreate} className="flex gap-2">
            <label htmlFor="new-project-name" className="sr-only">
              Nombre del nuevo proyecto o cámara
            </label>
            <input
              id="new-project-name"
              type="text"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="Ej: Vivienda Unifamiliar - Fachada Norte"
              className="flex-1 bg-white border border-[#D0D5DD] focus:border-[#1D4ED8] focus:ring-2 focus:ring-[#1D4ED8]/15 rounded-lg px-3 py-2 text-xs text-[#111827] placeholder:text-[#98A2B3] focus:outline-none"
            />
            <button
              type="submit"
              disabled={!newName.trim()}
              className="px-3.5 py-2 rounded-lg bg-[#111827] hover:bg-[#1F2937] disabled:opacity-40 text-white font-semibold text-xs flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors"
            >
              <Plus className="w-3.5 h-3.5" aria-hidden="true" />
              Crear vista
            </button>
          </form>

          <div className="space-y-2 max-h-[340px] overflow-y-auto pr-1">
            {projects.map((proj) => {
              const isActive = proj.id === activeProjectId;
              const isEditing = editingId === proj.id;

              return (
                <div
                  key={proj.id}
                  className={`p-3 rounded-xl border flex items-center justify-between gap-3 transition-colors ${
                    isActive
                      ? 'bg-[#EFF6FF] border-[#93C5FD]'
                      : 'bg-[#F8F9FB] border-[#E2E6EC] hover:bg-white hover:border-[#CBD2DC]'
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    {isEditing ? (
                      <div className="flex items-center gap-1.5">
                        <input
                          type="text"
                          value={editingName}
                          onChange={(e) => setEditingName(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') commitRename(proj.id);
                            if (e.key === 'Escape') setEditingId(null);
                          }}
                          autoFocus
                          aria-label="Nuevo nombre del proyecto"
                          className="flex-1 bg-white border border-[#1D4ED8] rounded-md px-2 py-1 text-xs text-[#111827] focus:outline-none"
                        />
                        <button
                          type="button"
                          onClick={() => commitRename(proj.id)}
                          aria-label="Confirmar nombre"
                          className="p-1 text-[#047857] hover:bg-[#ECFDF5] rounded cursor-pointer"
                        >
                          <Check className="w-4 h-4" aria-hidden="true" />
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          onSelectProject(proj.id);
                          onClose();
                        }}
                        className="text-left w-full cursor-pointer"
                      >
                        <div
                          className={`text-xs font-semibold truncate ${
                            isActive ? 'text-[#1D4ED8]' : 'text-[#111827]'
                          }`}
                        >
                          {proj.name}
                        </div>
                        <div className="text-[11px] font-mono tabular-nums text-[#667085] mt-0.5">
                          {proj.resolution} · {proj.references.length} refs · Gasto{' '}
                          {formatCurrency(proj.totalCostUsd, 'USD', 4)}
                        </div>
                      </button>
                    )}
                  </div>

                  {!isEditing && (
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          setEditingId(proj.id);
                          setEditingName(proj.name);
                        }}
                        aria-label={`Renombrar ${proj.name}`}
                        title="Renombrar"
                        className="p-1.5 rounded-md hover:bg-white text-[#667085] hover:text-[#111827] cursor-pointer transition-colors"
                      >
                        <Edit3 className="w-3.5 h-3.5" aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onDuplicateProject(proj.id)}
                        aria-label={`Duplicar ${proj.name}`}
                        title="Duplicar proyecto / cámara"
                        className="p-1.5 rounded-md hover:bg-white text-[#667085] hover:text-[#1D4ED8] cursor-pointer transition-colors"
                      >
                        <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                      </button>
                      {projects.length > 1 && (
                        <button
                          type="button"
                          onClick={() => onDeleteProject(proj.id)}
                          aria-label={`Eliminar ${proj.name}`}
                          title="Eliminar proyecto"
                          className="p-1.5 rounded-md hover:bg-[#FEF2F2] text-[#667085] hover:text-[#B91C1C] cursor-pointer transition-colors"
                        >
                          <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                        </button>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
};
