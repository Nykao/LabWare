import type { ProjectSummary } from '@labware/core';
import { Check, FolderOpen, PenLine, Plus, Sparkles } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { OpenSchematicTab } from '../../types/ide';

interface ProjectNotesViewProps {
  projects: ProjectSummary[];
  activeTab: OpenSchematicTab | null;
  busy: boolean;
  onSaveProjectNotes: (schPath: string, notes: string) => Promise<void>;
  onSuggestNextStepsFromNotes: (schPath: string, notes: string) => void;
  onOpenSchematic: (schPath: string) => void;
}

const QUICK_CHIPS = [
  { label: '+ TODO', text: '\n- [ ] TODO: ' },
  { label: '+ Idea', text: '\n- Idea: ' },
  { label: '+ Next Part', text: '\n- Add component: ' },
  { label: '+ Bench Note', text: '\n- Bench check: ' },
];

export function ProjectNotesView({
  projects,
  activeTab,
  busy,
  onSaveProjectNotes,
  onSuggestNextStepsFromNotes,
  onOpenSchematic,
}: ProjectNotesViewProps) {
  const [selectedSchPath, setSelectedSchPath] = useState<string>(
    () => activeTab?.schPath ?? projects[0]?.schPath ?? '',
  );
  const [draft, setDraft] = useState('');
  const [saving, setSaving] = useState(false);
  const [justSaved, setJustSaved] = useState(false);

  // Follow active open schematic tab automatically when switching tabs
  useEffect(() => {
    if (activeTab?.schPath) {
      setSelectedSchPath(activeTab.schPath);
    } else if (!selectedSchPath && projects[0]?.schPath) {
      setSelectedSchPath(projects[0].schPath);
    }
  }, [activeTab?.schPath, projects, selectedSchPath]);

  const currentProject =
    projects.find(
      (p) =>
        p.schPath === selectedSchPath ||
        p.schematics?.some((s) => s.schPath === selectedSchPath),
    ) ?? projects[0] ?? null;

  const targetSchPath = currentProject?.schPath ?? activeTab?.schPath ?? '';
  const persistedNotes = currentProject?.notes ?? activeTab?.notes ?? '';

  useEffect(() => {
    setDraft(persistedNotes);
    setJustSaved(false);
  }, [targetSchPath, persistedNotes]);

  const isDirty = draft !== persistedNotes;

  const handleSave = async () => {
    if (!targetSchPath) return;
    setSaving(true);
    try {
      await onSaveProjectNotes(targetSchPath, draft);
      setJustSaved(true);
      setTimeout(() => setJustSaved(false), 2200);
    } finally {
      setSaving(false);
    }
  };

  if (projects.length === 0 && !activeTab) {
    return (
      <div className="section-card" style={{ gap: 8 }}>
        <div className="section-title">
          <span className="btn-row">
            <PenLine size={13} aria-hidden="true" /> Project Notes
          </span>
        </div>
        <div className="muted" style={{ fontSize: '0.74rem', lineHeight: 1.5 }}>
          Create or open a KiCad project first. Your notes stay saved with the project and LabWare
          AI reads them automatically to suggest next steps.
        </div>
      </div>
    );
  }

  return (
    <>
      <div className="section-card" style={{ gap: 8 }}>
        <div className="section-title">
          <span className="btn-row">
            <PenLine size={13} aria-hidden="true" /> Project Notebook
          </span>
          {justSaved ? (
            <span className="badge badge-ok">
              <Check size={10} aria-hidden="true" /> Saved
            </span>
          ) : isDirty ? (
            <span className="badge badge-warn">Unsaved</span>
          ) : (
            <span className="badge badge-muted">Synced</span>
          )}
        </div>

        {/* Project selector so user can review/edit notes for any project */}
        {projects.length > 0 && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <label htmlFor="notes-project-select" className="muted" style={{ fontSize: '0.69rem' }}>
              Project
            </label>
            <div className="btn-row" style={{ flexWrap: 'nowrap', gap: 4 }}>
              <select
                id="notes-project-select"
                name="notesProject"
                className="select-sm"
                style={{ flex: 1 }}
                value={currentProject?.schPath ?? ''}
                onChange={(e) => setSelectedSchPath(e.target.value)}
              >
                {projects.map((p) => (
                  <option key={p.projectDir} value={p.schPath}>
                    {p.name}
                    {p.notes?.trim() ? ' •' : ''}
                  </option>
                ))}
              </select>
              {currentProject && activeTab?.schPath !== currentProject.schPath && (
                <button
                  type="button"
                  className="btn btn-icon"
                  title={`Open ${currentProject.name}.kicad_sch`}
                  onClick={() => onOpenSchematic(currentProject.schPath)}
                >
                  <FolderOpen size={13} aria-hidden="true" />
                </button>
              )}
            </div>
          </div>
        )}

        {/* Quick-insert note chips */}
        <div className="btn-row" style={{ flexWrap: 'wrap', gap: 4 }}>
          {QUICK_CHIPS.map((chip) => (
            <button
              key={chip.label}
              type="button"
              className="btn"
              style={{ fontSize: '0.67rem', padding: '2px 6px' }}
              onClick={() =>
                setDraft((prev) => (prev.trim().length === 0 ? chip.text.trimStart() : `${prev}${chip.text}`))
              }
            >
              <Plus size={10} aria-hidden="true" /> {chip.label.replace(/^\+\s*/, '')}
            </button>
          ))}
        </div>

        <textarea
          id="project-notes-editor"
          name="projectNotesEditor"
          aria-label="Editable project notes"
          className="composer-box"
          rows={9}
          style={{ fontSize: '0.76rem', lineHeight: 1.5, resize: 'vertical' }}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder="Jot down what you built, ideas to try next, pinout reminders, or bench observations. LabWare AI automatically uses these notes when helping you!"
        />

        <div className="btn-row" style={{ gap: 6, flexWrap: 'wrap' }}>
          <button
            type="button"
            className="btn btn-primary"
            style={{ fontSize: '0.73rem', padding: '4px 10px' }}
            disabled={saving || !isDirty || !targetSchPath}
            onClick={() => void handleSave()}
          >
            {saving ? 'Saving…' : 'Save Notes'}
          </button>
          <button
            type="button"
            className="btn"
            style={{ fontSize: '0.73rem', padding: '4px 10px' }}
            disabled={busy || !targetSchPath}
            title="Ask LabWare AI to read your notes + live schematic status and propose concrete next steps"
            onClick={() => {
              if (targetSchPath) onSuggestNextStepsFromNotes(targetSchPath, draft);
            }}
          >
            <Sparkles size={12} aria-hidden="true" /> AI Next Steps
          </button>
        </div>

        {currentProject?.notesUpdatedAt && (
          <div className="muted mono" style={{ fontSize: '0.66rem' }}>
            Last saved: {new Date(currentProject.notesUpdatedAt).toLocaleString()}
          </div>
        )}
      </div>

      <div className="banner-info" style={{ fontSize: '0.71rem', lineHeight: 1.45 }}>
        <strong>AI-Aware Notebook:</strong> Every prompt in the right panel automatically sees these
        notes alongside your live KiCad schematic and ERC status.
      </div>
    </>
  );
}
