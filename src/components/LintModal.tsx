import React, { useMemo, useRef } from 'react';
import { selectActiveProject, useStudioStore } from '../store/useStudioStore';
import { lintHyperframesProject } from '../engine/hyperframesLinter';
import { useDialogA11y } from './useDialogA11y';

export const LintModal: React.FC = () => {
  const open = useStudioStore((s) => s.lintModalOpen);
  const setOpen = useStudioStore((s) => s.setLintModalOpen);
  const project = useStudioStore(selectActiveProject);
  const applyAutoFixContract = useStudioStore((s) => s.applyAutoFixContract);
  const frameRef = useRef<HTMLDivElement | null>(null);

  useDialogA11y(open, frameRef, () => setOpen(false));

  const findings = useMemo(() => lintHyperframesProject(project), [project]);
  if (!open) return null;

  const hasAutoFixable = findings.some((f) => f.autoFixable);

  return (
    <div className="modal-backdrop" role="presentation" onClick={() => setOpen(false)}>
      <div
        ref={frameRef}
        className="modal-frame"
        role="dialog"
        aria-modal="true"
        aria-labelledby="lint-modal-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="panel-bar">
          <h2 id="lint-modal-title" className="panel-heading">
            Pemeriksa Kontrak Kode
          </h2>
          <button type="button" className="btn" style={{ minHeight: '44px' }} onClick={() => setOpen(false)}>
            Tutup (Esc)
          </button>
        </div>

        <div className="modal-body">
          <div className="kv-grid">
            <div className="kv-cell">
              <div className="kv-label">Error</div>
              <div className="kv-value tabular" style={{ color: 'var(--danger)' }}>
                {findings.filter((f) => f.severity === 'error').length}
              </div>
            </div>
            <div className="kv-cell">
              <div className="kv-label">Peringatan</div>
              <div className="kv-value tabular" style={{ color: 'var(--warn)' }}>
                {findings.filter((f) => f.severity === 'warn').length}
              </div>
            </div>
            <div className="kv-cell">
              <div className="kv-label">Status Kontrak</div>
              <div className="kv-value" style={{ color: findings.length === 0 ? 'var(--accent)' : 'var(--text-0)' }}>
                {findings.length === 0 ? 'BERSIH' : 'PERLU CEK'}
              </div>
            </div>
          </div>

          {findings.length === 0 ? (
            <div className="card-box">
              <strong style={{ color: 'var(--accent)' }}>Semua cek kontrak HyperFrames lolos</strong>
              <p style={{ margin: 0, fontSize: '12px', color: 'var(--text-muted)' }}>
                Komposisi sudah memiliki hook timeline deterministik, animasi terukur, dan metadata klip yang valid.
              </p>
            </div>
          ) : (
            findings.map((f) => (
              <div key={f.id} className="card-box">
                <div className="row-between">
                  <strong style={{ fontSize: '12px' }}>
                    {f.ruleId}: {f.title}
                  </strong>
                  <span className={`badge ${f.severity === 'error' ? 'error' : 'warn'}`}>
                    {f.severity === 'error' ? 'ERROR' : 'PERINGATAN'}
                  </span>
                </div>
                <div style={{ fontSize: '12px', color: 'var(--text-2)' }}>{f.detail}</div>
                <div style={{ fontSize: '11px', color: 'var(--accent)' }}>Solusi: {f.fixHint}</div>
              </div>
            ))
          )}
        </div>

        <div className="modal-footer">
          <button type="button" className="btn btn-cta" onClick={() => setOpen(false)}>
            Tutup
          </button>
          {hasAutoFixable && (
            <button type="button" className="btn btn-primary btn-cta" onClick={applyAutoFixContract}>
              Perbaiki Otomatis
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
