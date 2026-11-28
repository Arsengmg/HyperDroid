import React from 'react';
import { selectActiveProject, useStudioStore } from '../store/useStudioStore';
import { lintHyperframesProject } from '../engine/hyperframesLinter';
import { CodeEditorPane } from './CodeEditorPane';

export const AiCodeScreen: React.FC = () => {
  const project = useStudioStore(selectActiveProject);
  const setLintModalOpen = useStudioStore((s) => s.setLintModalOpen);
  const setActiveScreen = useStudioStore((s) => s.setActiveScreen);

  const findings = lintHyperframesProject(project);
  const errCount = findings.filter((f) => f.severity === 'error').length;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}>
      <div style={{ padding: '8px 12px 6px', background: 'var(--surface)', borderBottom: '1px solid var(--border-subtle)', display: 'flex', flexDirection: 'column', gap: '6px' }}>
        <div className="seg-switch" role="tablist" aria-label="Mode AI dan Kode">
          <button
            type="button"
            role="tab"
            aria-selected={false}
            className="seg-btn"
            onClick={() => setActiveScreen('hub')}
          >
            Tempel &amp; Proyek
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={true}
            className="seg-btn active"
            onClick={() => setActiveScreen('code')}
          >
            Editor Kode
          </button>
        </div>
      </div>

      <CodeEditorPane
        onOpenLint={() => setLintModalOpen(true)}
        lintErrors={errCount}
        onApplyAndPreview={() => setActiveScreen('timeline')}
      />
    </div>
  );
};
