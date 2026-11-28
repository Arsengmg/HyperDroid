import React, { useMemo, useState } from 'react';
import { selectActiveProject, useStudioStore, type LeftRailTab } from '../store/useStudioStore';
import { REGISTRY_BLOCKS } from '../engine/blocksRegistry';
import { SHADER_TRANSITION_CATALOG } from '../engine/shaderTransitions';
import { ProjectHub } from './ProjectHub';
import { MediaAliasManager } from './MediaAliasManager';

export const LeftRail: React.FC = () => {
  const project = useStudioStore(selectActiveProject);
  const leftRailTab = useStudioStore((s) => s.leftRailTab);
  const setLeftRailTab = useStudioStore((s) => s.setLeftRailTab);
  const createFromTemplate = useStudioStore((s) => s.createFromTemplate);
  const insertBlockClip = useStudioStore((s) => s.insertBlockClip);

  const [query, setQuery] = useState('');

  const filteredBlocks = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return REGISTRY_BLOCKS;
    return REGISTRY_BLOCKS.filter(
      (b) =>
        b.name.toLowerCase().includes(q) ||
        b.category.toLowerCase().includes(q) ||
        b.description.toLowerCase().includes(q)
    );
  }, [query]);

  const tabs: Array<{ id: LeftRailTab; label: string }> = [
    { id: 'blocks', label: 'Blocks' },
    { id: 'projects', label: 'AI / Files' },
    { id: 'media', label: `Media (${project.mediaAliases.length})` }
  ];

  return (
    <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}>
      <div className="tab-strip" role="tablist" aria-label="Left Workbench Tabs">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={leftRailTab === t.id}
            className="tab-btn"
            onClick={() => setLeftRailTab(t.id)}
          >
            {t.label}
          </button>
        ))}
      </div>

      {leftRailTab === 'projects' && <ProjectHub />}
      {leftRailTab === 'media' && <MediaAliasManager />}

      {leftRailTab === 'blocks' && (
        <div className="panel-scroll">
          <div className="field-group">
            <label htmlFor="block-search-input" className="field-label">
              Filter Registry Blocks
            </label>
            <input
              id="block-search-input"
              type="search"
              className="input"
              placeholder="Search captions, chart, shader..."
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>

          {filteredBlocks.map((blk) => (
            <div key={blk.id} className="card-box">
              <div className="row-between">
                <strong style={{ fontSize: '12px' }}>{blk.name}</strong>
                <span className="badge">{blk.category}</span>
              </div>
              <p style={{ margin: 0, fontSize: '11px', color: 'var(--text-muted)' }}>
                {blk.description}
              </p>
              <div className="row-between">
                <button
                  type="button"
                  className="btn"
                  onClick={() => insertBlockClip(blk.clipSnippet, blk.name)}
                >
                  + Insert Clip
                </button>
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => createFromTemplate(blk.id)}
                >
                  Open Scene
                </button>
              </div>
            </div>
          ))}

          <section className="card-box" aria-label="Offline GLSL Shader Transitions">
            <div className="row-between">
              <h2 className="panel-heading">Offline GLSL Transitions</h2>
              <span className="badge tabular">{SHADER_TRANSITION_CATALOG.length}</span>
            </div>
            <p style={{ margin: 0, fontSize: '11px', color: 'var(--text-muted)' }}>
              Bundled in <code>/vendor/hyper-shaders.js</code> for zero-network WebGL transitions.
            </p>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px' }}>
              {SHADER_TRANSITION_CATALOG.map((sh) => (
                <span key={sh.id} className="badge">
                  {sh.id}
                </span>
              ))}
            </div>
          </section>
        </div>
      )}
    </div>
  );
};
