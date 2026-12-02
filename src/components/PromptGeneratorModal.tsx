import React, { useEffect, useRef, useState } from 'react';
import { selectActiveProject, useStudioStore } from '../store/useStudioStore';
import { generateUniversalAiPrompt } from '../engine/promptGenerator';
import { copyTextSafe } from '../services/aiStudioService';
import { useDialogA11y } from './useDialogA11y';

export const PromptGeneratorModal: React.FC = () => {
  const open = useStudioStore((s) => s.promptModalOpen);
  const setOpen = useStudioStore((s) => s.setPromptModalOpen);
  const project = useStudioStore(selectActiveProject);
  const setStatusBanner = useStudioStore((s) => s.setStatusBanner);
  const frameRef = useRef<HTMLDivElement | null>(null);

  const [includeVariablesSchema, setIncludeVariablesSchema] = useState(true);
  const [transparentAmvMode, setTransparentAmvMode] = useState(project.transparentOverlay);
  const [includeBeatMarkers, setIncludeBeatMarkers] = useState(true);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    setTransparentAmvMode(project.transparentOverlay);
  }, [project.id, project.transparentOverlay]);

  useDialogA11y(open, frameRef, () => setOpen(false));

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
    setStatusBanner({ kind: 'pass', text: 'Prompt AI Universal disalin ke clipboard.' });
    setTimeout(() => setCopied(false), 1800);
  }

  return (
    <div className="modal-backdrop" role="presentation" onClick={() => setOpen(false)}>
      <div
        ref={frameRef}
        className="modal-frame"
        role="dialog"
        aria-modal="true"
        aria-labelledby="prompt-modal-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="panel-bar">
          <h2 id="prompt-modal-title" className="panel-heading">
            Generator Prompt AI Universal
          </h2>
          <button type="button" className="btn" style={{ minHeight: '44px' }} onClick={() => setOpen(false)}>
            Tutup (Esc)
          </button>
        </div>

        <div className="modal-body">
          <p style={{ margin: 0, fontSize: '12px', color: 'var(--text-muted)' }}>
            Salin spesifikasi ini ke Gemini, Claude, ChatGPT, atau Cursor agar rasio layar, target FPS/durasi,
            alias media lokal, dan kontrak render offline langsung sinkron.
          </p>

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '12px' }}>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', minHeight: '44px' }}>
              <input
                type="checkbox"
                checked={transparentAmvMode}
                onChange={(e) => setTransparentAmvMode(e.target.checked)}
              />
              <span>Overlay Transparan AMV (Layer 0 BG)</span>
            </label>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', minHeight: '44px' }}>
              <input
                type="checkbox"
                checked={includeVariablesSchema}
                onChange={(e) => setIncludeVariablesSchema(e.target.checked)}
              />
              <span>Sertakan variables.json</span>
            </label>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', minHeight: '44px' }}>
              <input
                type="checkbox"
                checked={includeBeatMarkers}
                onChange={(e) => setIncludeBeatMarkers(e.target.checked)}
              />
              <span>Sertakan Penanda Beat ({project.beatMarkers.length})</span>
            </label>
          </div>

          <div className="field-group">
            <label htmlFor="generated-prompt-area" className="field-label">
              Hasil Prompt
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
          <button type="button" className="btn btn-cta" onClick={() => setOpen(false)}>
            Tutup
          </button>
          <button type="button" className="btn btn-primary btn-cta" onClick={handleCopy}>
            {copied ? 'Tersalin' : 'Salin Prompt AI'}
          </button>
        </div>
      </div>
    </div>
  );
};
