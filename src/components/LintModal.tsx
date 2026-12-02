import React, { useEffect, useMemo } from 'react';
import { selectActiveProject, useStudioStore } from '../store/useStudioStore';
import { lintHyperframesProject } from '../engine/hyperframesLinter';

export const LintModal: React.FC = () => {
  const open = useStudioStore((s) => s.lintModalOpen);
  const setOpen = useStudioStore((s) => s.setLintModalOpen);
  const project = useStudioStore(selectActiveProject);
  const applyAutoFixContract = useStudioStore((s) => s.applyAutoFixContract);

  useEffect(() => {
    if (!open) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') setOpen(false);
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, setOpen]);

  const findings = useMemo(() => lintHyperframesProject(project), [project]);
  if (!open) return null;

  const hasAutoFixable = findings.some((f) => f.autoFixable);

  return (
    <div className="modal-backdrop" role="presentation" onClick={() => setOpen(false)}>
      <div
        className="modal-frame"
        role="dialog"
        aria-modal="true"
        aria-labelledby="lint-modal-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="panel-bar">
          <h2 id="lint-modal-title" className="panel-heading">
            HyperFrames Contract Linter
          </h2>
          <button type="button" className="btn" onClick={() => setOpen(false)}>
            Close (Esc)
          </button>
        </div>

        <div className="modal-body">
          <div className="kv-grid">
            <div className="kv-cell">
              <div className="kv-label">Errors</div>
              <div className="kv-value tabular" style={{ color: 'var(--danger)' }}>
                {findings.filter((f) => f.severity === 'error').length}
              </div>
            </div>
            <div className="kv-cell">
              <div className="kv-label">Warnings</div>
              <div className="kv-value tabular" style={{ color: 'var(--warn)' }}>
                {findings.filter((f) => f.severity === 'warn').length}
              </div>
            </div>
            <div className="kv-cell">
              <div className="kv-label">Contract Status</div>
              <div className="kv-value" style={{ color: findings.length === 0 ? 'var(--accent)' : 'var(--text-0)' }}>
                {findings.length === 0 ? 'CLEAN' : 'REVIEW'}
              </div>
            </div>
          </div>

          {findings.length === 0 ? (
            <div className="card-box">
              <strong style={{ color: 'var(--accent)' }}>All HyperFrames contract checks passed</strong>
              <p style={{ margin: 0, fontSize: '12px', color: 'var(--text-muted)' }}>
                Composition has deterministic timeline hooks, bounded animations, and valid clip metadata.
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
                    {f.severity.toUpperCase()}
                  </span>
                </div>
                <div style={{ fontSize: '12px', color: 'var(--text-2)' }}>{f.detail}</div>
                <div style={{ fontSize: '11px', color: 'var(--accent)' }}>Fix: {f.fixHint}</div>
              </div>
            ))
          )}
        </div>

        <div className="modal-footer">
          <button type="button" className="btn" onClick={() => setOpen(false)}>
            Close
          </button>
          {hasAutoFixable && (
            <button type="button" className="btn btn-primary" onClick={applyAutoFixContract}>
              Auto-Fix Contract Issues
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
