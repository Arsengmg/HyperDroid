import React, { useEffect, useState } from 'react';
import { selectActiveProject, useStudioStore } from '../store/useStudioStore';
import { generateUniversalAiPrompt } from '../engine/promptGenerator';
import { copyTextSafe } from '../services/aiStudioService';

export const PromptGeneratorModal: React.FC = () => {
  const open = useStudioStore((s) => s.promptModalOpen);
  const setOpen = useStudioStore((s) => s.setPromptModalOpen);
  const project = useStudioStore(selectActiveProject);
  const setStatusBanner = useStudioStore((s) => s.setStatusBanner);

  const [includeVariablesSchema, setIncludeVariablesSchema] = useState(true);
  const [transparentAmvMode, setTransparentAmvMode] = useState(project.transparentOverlay);
  const [includeBeatMarkers, setIncludeBeatMarkers] = useState(true);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    setTransparentAmvMode(project.transparentOverlay);
  }, [project.id, project.transparentOverlay]);

  useEffect(() => {
    if (!open) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') setOpen(false);
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, setOpen]);

  if (!open) return null;

  const promptText = generateUniversalAiPrompt(project, {
    includeVariablesSchema,
    transparentAmvMode,
    includeBeatMarkers
  });

  async function handleCopy() {
    try {
      await copyTextSafe(promptText);
    } catch (err) {
      setStatusBanner({ kind: 'error', text: `Gagal menyalin prompt: ${err instanceof Error ? err.message : String(err)}` });
      return;
    }
    setCopied(true);
    setStatusBanner({ kind: 'pass', text: 'Copied Universal AI Prompt to clipboard.' });
    setTimeout(() => setCopied(false), 1800);
  }

  return (
    <div className="modal-backdrop" role="presentation" onClick={() => setOpen(false)}>
      <div
        className="modal-frame"
        role="dialog"
        aria-modal="true"
        aria-labelledby="prompt-modal-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="panel-bar">
          <h2 id="prompt-modal-title" className="panel-heading">
            Universal Prompt Generator
          </h2>
          <button type="button" className="btn" onClick={() => setOpen(false)}>
            Close (Esc)
          </button>
        </div>

        <div className="modal-body">
          <p style={{ margin: 0, fontSize: '12px', color: 'var(--text-muted)' }}>
            Copy this specification into Gemini, Claude, ChatGPT, or Cursor. It includes your active aspect ratio,
            target FPS/duration, mounted local media aliases, and offline library guarantees.
          </p>

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '12px' }}>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', minHeight: '44px' }}>
              <input
                type="checkbox"
                checked={transparentAmvMode}
                onChange={(e) => setTransparentAmvMode(e.target.checked)}
              />
              <span>Transparent AMV Overlay (Layer 0 BG)</span>
            </label>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', minHeight: '44px' }}>
              <input
                type="checkbox"
                checked={includeVariablesSchema}
                onChange={(e) => setIncludeVariablesSchema(e.target.checked)}
              />
              <span>Request variables.json</span>
            </label>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', minHeight: '44px' }}>
              <input
                type="checkbox"
                checked={includeBeatMarkers}
                onChange={(e) => setIncludeBeatMarkers(e.target.checked)}
              />
              <span>Include Beat Markers ({project.beatMarkers.length})</span>
            </label>
          </div>

          <div className="field-group">
            <label htmlFor="generated-prompt-area" className="field-label">
              Generated Prompt
            </label>
            <textarea
              id="generated-prompt-area"
              className="textarea"
              style={{ minHeight: '260px' }}
              readOnly
              value={promptText}
            />
          </div>
        </div>

        <div className="modal-footer">
          <button type="button" className="btn" onClick={() => setOpen(false)}>
            Close
          </button>
          <button type="button" className="btn btn-primary" onClick={handleCopy}>
            {copied ? 'Copied' : 'Copy AI Prompt'}
          </button>
        </div>
      </div>
    </div>
  );
};
