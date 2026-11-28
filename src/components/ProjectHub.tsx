import React, { useRef, useState } from 'react';
import { Clipboard } from '@capacitor/clipboard';
import { STARTER_TEMPLATES } from '../templates';
import { selectActiveProject, useStudioStore } from '../store/useStudioStore';
import { extractAiResponseCode } from '../engine/aiCodeNormalizer';
import { importProjectZip } from '../engine/zipImporter';

export const ProjectHub: React.FC = () => {
  const projects = useStudioStore((s) => s.projects);
  const activeProject = useStudioStore(selectActiveProject);
  const setActiveProject = useStudioStore((s) => s.setActiveProject);
  const createFromTemplate = useStudioStore((s) => s.createFromTemplate);
  const createFromAiPaste = useStudioStore((s) => s.createFromAiPaste);
  const importProject = useStudioStore((s) => s.importProject);
  const deleteProject = useStudioStore((s) => s.deleteProject);
  const setStatusBanner = useStudioStore((s) => s.setStatusBanner);

  const [pasteText, setPasteText] = useState('');
  const [pasteName, setPasteName] = useState('');
  const [pasteError, setPasteError] = useState<string | null>(null);
  const [isImportingZip, setIsImportingZip] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const previewExtract = pasteText.trim() ? extractAiResponseCode(pasteText) : null;

  async function handleOneTapClipboardPaste() {
    setPasteError(null);
    try {
      const clip = await Clipboard.read();
      if (clip.value && clip.value.trim().length > 0) {
        createFromAiPaste(clip.value);
        return;
      }
      setPasteError('Clipboard is empty. Paste the AI response into the box below.');
    } catch {
      try {
        const text = await navigator.clipboard.readText();
        if (text.trim().length > 0) {
          createFromAiPaste(text);
          return;
        }
        setPasteError('Clipboard is empty. Paste the AI response into the box below.');
      } catch {
        setPasteError('Browser blocked automatic clipboard read. Paste directly into the box below.');
      }
    }
  }

  function handleApplyManualPaste() {
    setPasteError(null);
    if (!pasteText.trim()) {
      setPasteError('Paste HTML, CSS, JS, or a full AI chat reply first.');
      return;
    }
    createFromAiPaste(pasteText, pasteName);
    setPasteText('');
    setPasteName('');
  }

  async function handleZipSelected(ev: React.ChangeEvent<HTMLInputElement>) {
    const file = ev.target.files?.[0];
    ev.target.value = '';
    if (!file) return;
    setIsImportingZip(true);
    try {
      const imported = await importProjectZip(file);
      importProject(imported);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setStatusBanner({ kind: 'error', text: `ZIP import failed: ${msg}` });
    } finally {
      setIsImportingZip(false);
    }
  }

  return (
    <div className="panel-scroll">
      <section className="card-box" aria-label="AI Code Ingestion">
        <div className="row-between">
          <h2 className="panel-heading">Ingest AI Code</h2>
          <span className="badge">ANY AI</span>
        </div>
        <button
          type="button"
          className="btn btn-primary"
          onClick={handleOneTapClipboardPaste}
        >
          Paste Code from AI Clipboard
        </button>

        <div className="field-group">
          <label htmlFor="manual-ai-name" className="field-label">
            Project Name (Optional)
          </label>
          <input
            id="manual-ai-name"
            type="text"
            className="input"
            placeholder="Your project title"
            value={pasteName}
            onChange={(e) => setPasteName(e.target.value)}
          />
        </div>

        <div className="field-group">
          <label htmlFor="manual-ai-paste" className="field-label">
            Raw AI Reply or HTML/CSS/JS
          </label>
          <textarea
            id="manual-ai-paste"
            className="textarea"
            placeholder="Paste full Gemini, Claude, or ChatGPT response here..."
            value={pasteText}
            onChange={(e) => setPasteText(e.target.value)}
          />
        </div>

        {previewExtract && (
          <div className="kv-cell" aria-live="polite">
            <div className="kv-label">Detected Structure</div>
            <div style={{ fontSize: '12px', marginTop: '4px' }}>{previewExtract.summary}</div>
          </div>
        )}

        {pasteError && (
          <div className="badge error" role="alert">
            {pasteError}
          </div>
        )}

        <div className="row-between">
          <button
            type="button"
            className="btn"
            onClick={handleApplyManualPaste}
            disabled={!pasteText.trim()}
          >
            Extract & Load
          </button>
          <button
            type="button"
            className="btn"
            onClick={() => fileInputRef.current?.click()}
            disabled={isImportingZip}
          >
            {isImportingZip ? 'Importing...' : 'Import .ZIP'}
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept=".zip,.hfproj.zip"
            className="sr-only"
            aria-label="Import ZIP project archive"
            onChange={handleZipSelected}
          />
        </div>
      </section>

      <section className="card-box" aria-label="Workspace Projects">
        <div className="row-between">
          <h2 className="panel-heading">Saved Projects</h2>
          <span className="badge tabular">{projects.length}</span>
        </div>
        {projects.map((proj) => {
          const isActive = proj.id === activeProject.id;
          return (
            <div key={proj.id} className={`card-box ${isActive ? 'selected' : ''}`}>
              <div className="row-between">
                <strong style={{ fontSize: '12px', wordBreak: 'break-word' }}>{proj.name}</strong>
                {isActive && <span className="badge pass">ACTIVE</span>}
              </div>
              <div style={{ fontSize: '11px', color: 'var(--text-muted)' }} className="tabular">
                {proj.aspectRatio} | {proj.fps} FPS | {proj.durationSec}s | {proj.sourceOrigin}
              </div>
              <div className="row-between">
                <button
                  type="button"
                  className="btn"
                  onClick={() => setActiveProject(proj.id)}
                  disabled={isActive}
                >
                  {isActive ? 'Selected' : 'Open'}
                </button>
                <button
                  type="button"
                  className="btn btn-danger"
                  onClick={() => deleteProject(proj.id)}
                  aria-label={`Delete project ${proj.name}`}
                >
                  Delete
                </button>
              </div>
            </div>
          );
        })}
      </section>

      <section className="card-box" aria-label="Starter Templates">
        <div className="row-between">
          <h2 className="panel-heading">Starter Templates</h2>
          <span className="badge tabular">{STARTER_TEMPLATES.length}</span>
        </div>
        {STARTER_TEMPLATES.map((tpl) => (
          <div key={tpl.id} className="kv-cell">
            <div className="row-between">
              <strong style={{ fontSize: '12px' }}>{tpl.name}</strong>
              <span className="badge tabular">
                {tpl.aspectRatio} / {tpl.durationSec}s
              </span>
            </div>
            <div style={{ fontSize: '11px', color: 'var(--text-muted)', margin: '4px 0 8px' }}>
              {tpl.detectedLibraries.join(', ')}
            </div>
            <button
              type="button"
              className="btn"
              style={{ width: '100%' }}
              onClick={() => createFromTemplate(tpl.id)}
            >
              Load Template
            </button>
          </div>
        ))}
      </section>
    </div>
  );
};
