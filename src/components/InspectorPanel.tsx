import React, { useMemo } from 'react';
import { selectActiveProject, useStudioStore, type InspectorTab } from '../store/useStudioStore';
import { parseVariablesSchema } from '../engine/aiCodeNormalizer';
import { getActiveSourceHtml, parseCompositionClips } from '../engine/hyperframesContract';
import { NEUTRAL_COLOR_GRADE, type ColorGradeSettings } from '../types/project';
import { CodeEditorPane } from './CodeEditorPane';
import { MediaAliasManager } from './MediaAliasManager';

const GRADE_PRESETS: Array<{ name: string; values: Omit<ColorGradeSettings, 'presetName'> }> = [
  { name: 'Neutral', values: { exposure: 0, contrast: 1, saturation: 1, temperature: 0, vignette: 0 } },
  { name: 'Cinema Warm', values: { exposure: 0.06, contrast: 1.14, saturation: 1.08, temperature: 0.16, vignette: 0.28 } },
  { name: 'Cool Technical', values: { exposure: 0.0, contrast: 1.12, saturation: 0.9, temperature: -0.18, vignette: 0.18 } },
  { name: 'High Contrast', values: { exposure: 0.05, contrast: 1.32, saturation: 1.15, temperature: 0, vignette: 0.34 } },
  { name: 'Muted Film', values: { exposure: -0.05, contrast: 0.94, saturation: 0.72, temperature: 0.06, vignette: 0.22 } }
];

export const InspectorPanel: React.FC = () => {
  const project = useStudioStore(selectActiveProject);
  const inspectorTab = useStudioStore((s) => s.inspectorTab);
  const selectedClipId = useStudioStore((s) => s.selectedClipId);
  const selectedElement = useStudioStore((s) => s.selectedElement);

  const setInspectorTab = useStudioStore((s) => s.setInspectorTab);
  const updateActiveProject = useStudioStore((s) => s.updateActiveProject);
  const setColorGrade = useStudioStore((s) => s.setColorGrade);
  const setMotionBlur = useStudioStore((s) => s.setMotionBlur);
  const updateClipTiming = useStudioStore((s) => s.updateClipTiming);
  const duplicateClip = useStudioStore((s) => s.duplicateClip);
  const deleteClip = useStudioStore((s) => s.deleteClip);
  const commitElementProps = useStudioStore((s) => s.commitElementProps);
  const reloadPreview = useStudioStore((s) => s.reloadPreview);

  const clips = useMemo(
    () => parseCompositionClips(getActiveSourceHtml(project), project.durationSec, project.fps).clips,
    [project]
  );

  const selectedClip = clips.find((c) => c.id === selectedClipId) ?? null;
  const variables = useMemo(() => parseVariablesSchema(project.variablesJson), [project.variablesJson]);

  function updateVariableValue(key: string, nextVal: string | number) {
    try {
      const obj = JSON.parse(project.variablesJson || '{}');
      obj[key] = nextVal;
      updateActiveProject({ variablesJson: JSON.stringify(obj, null, 2) }, { recordHistory: false });
    } catch (err) {
      console.warn('[HyperDroid Inspector] Gagal memperbarui JSON variabel:', err);
    }
  }

  function handleLiveElementEdit(
    patch: Partial<{
      textContent: string;
      color: string;
      backgroundColor: string;
      opacity: number;
      tx: number;
      ty: number;
      scale: number;
      rotateDeg: number;
    }>,
    commitHtml: boolean
  ) {
    if (!selectedElement) return;
    (window as unknown as { __hyperPatchElementLive?: (id: string, p: Record<string, unknown>) => void }).__hyperPatchElementLive?.(
      selectedElement.id,
      patch
    );
    if (commitHtml) {
      commitElementProps(selectedElement.id, patch);
    }
  }

  const tabs: Array<{ id: InspectorTab; label: string }> = [
    { id: 'inspect', label: 'Inspect' },
    { id: 'grade', label: 'Grade & FX' },
    { id: 'code', label: 'Code' },
    { id: 'media', label: `Media (${project.mediaAliases.length})` }
  ];

  return (
    <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}>
      <div className="tab-strip" role="tablist" aria-label="Right Workbench Tabs">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={inspectorTab === t.id}
            className="tab-btn"
            onClick={() => setInspectorTab(t.id)}
          >
            {t.label}
          </button>
        ))}
      </div>

      {inspectorTab === 'code' && <CodeEditorPane />}
      {inspectorTab === 'media' && <MediaAliasManager />}

      {inspectorTab === 'inspect' && (
        <div className="panel-scroll">
          {selectedClip && (
            <section className="card-box selected" aria-label="Selected Clip Timing">
              <div className="row-between">
                <strong style={{ fontSize: '12px' }}>Clip: #{selectedClip.id}</strong>
                <span className="badge sel">{selectedClip.trackKind}</span>
              </div>
              <div className="kv-grid">
                <div className="field-group">
                  <label htmlFor="clip-start-num" className="field-label">Start (s)</label>
                  <input
                    id="clip-start-num"
                    type="number"
                    className="input tabular"
                    min={0}
                    step={0.1}
                    value={selectedClip.startSec}
                    onChange={(e) =>
                      updateClipTiming(selectedClip.id, Math.max(0, Number(e.target.value)), selectedClip.durationSec, selectedClip.trackIndex)
                    }
                  />
                </div>
                <div className="field-group">
                  <label htmlFor="clip-dur-num" className="field-label">Duration (s)</label>
                  <input
                    id="clip-dur-num"
                    type="number"
                    className="input tabular"
                    min={0.2}
                    step={0.1}
                    value={selectedClip.durationSec}
                    onChange={(e) =>
                      updateClipTiming(selectedClip.id, selectedClip.startSec, Math.max(0.2, Number(e.target.value)), selectedClip.trackIndex)
                    }
                  />
                </div>
              </div>
              <div className="row-between">
                <button type="button" className="btn" onClick={() => duplicateClip(selectedClip.id)}>
                  Duplicate
                </button>
                <button type="button" className="btn btn-danger" onClick={() => deleteClip(selectedClip.id)}>
                  Delete Clip
                </button>
              </div>
            </section>
          )}

          <section className="card-box" aria-label="Selected Canvas Element">
            <div className="row-between">
              <h2 className="panel-heading">Canvas Element</h2>
              {selectedElement && <span className="badge sel">#{selectedElement.id}</span>}
            </div>

            {!selectedElement ? (
              <p style={{ margin: 0, fontSize: '12px', color: 'var(--text-muted)' }}>
                Switch the stage tool to Select and tap any element on the canvas to edit its text, color, or transform non-destructively.
              </p>
            ) : (
              <>
                {selectedElement.textContent !== '' && (
                  <div className="field-group">
                    <label htmlFor="el-text-input" className="field-label">Text Content</label>
                    <input
                      id="el-text-input"
                      type="text"
                      className="input"
                      value={selectedElement.textContent}
                      onChange={(e) => handleLiveElementEdit({ textContent: e.target.value }, true)}
                    />
                  </div>
                )}

                <div className="kv-grid">
                  <div className="field-group">
                    <label htmlFor="el-color" className="field-label">Text Color</label>
                    <input
                      id="el-color"
                      type="color"
                      className="input"
                      style={{ padding: '4px' }}
                      value={selectedElement.color}
                      onChange={(e) => handleLiveElementEdit({ color: e.target.value }, true)}
                    />
                  </div>
                  <div className="field-group">
                    <label htmlFor="el-opacity" className="field-label">Opacity</label>
                    <input
                      id="el-opacity"
                      type="number"
                      className="input tabular"
                      min={0}
                      max={1}
                      step={0.05}
                      value={selectedElement.opacity}
                      onChange={(e) => handleLiveElementEdit({ opacity: Number(e.target.value) }, true)}
                    />
                  </div>
                </div>

                <div className="kv-grid">
                  <div className="field-group">
                    <label htmlFor="el-tx" className="field-label">Offset X (px)</label>
                    <input
                      id="el-tx"
                      type="number"
                      className="input tabular"
                      step={4}
                      value={Math.round(selectedElement.tx)}
                      onChange={(e) => handleLiveElementEdit({ tx: Number(e.target.value), ty: selectedElement.ty }, true)}
                    />
                  </div>
                  <div className="field-group">
                    <label htmlFor="el-ty" className="field-label">Offset Y (px)</label>
                    <input
                      id="el-ty"
                      type="number"
                      className="input tabular"
                      step={4}
                      value={Math.round(selectedElement.ty)}
                      onChange={(e) => handleLiveElementEdit({ tx: selectedElement.tx, ty: Number(e.target.value) }, true)}
                    />
                  </div>
                  <div className="field-group">
                    <label htmlFor="el-scale" className="field-label">Scale</label>
                    <input
                      id="el-scale"
                      type="number"
                      className="input tabular"
                      min={0.1}
                      max={4}
                      step={0.05}
                      value={selectedElement.scale}
                      onChange={(e) => handleLiveElementEdit({ scale: Number(e.target.value) }, true)}
                    />
                  </div>
                  <div className="field-group">
                    <label htmlFor="el-rot" className="field-label">Rotate (deg)</label>
                    <input
                      id="el-rot"
                      type="number"
                      className="input tabular"
                      min={-360}
                      max={360}
                      step={5}
                      value={Math.round(selectedElement.rotateDeg)}
                      onChange={(e) => handleLiveElementEdit({ rotateDeg: Number(e.target.value) }, true)}
                    />
                  </div>
                </div>
              </>
            )}
          </section>

          <section className="card-box" aria-label="Variables Inspector">
            <div className="row-between">
              <h2 className="panel-heading">Composition Variables</h2>
              <button type="button" className="btn" onClick={reloadPreview}>
                Sync
              </button>
            </div>
            {variables.length === 0 ? (
              <p style={{ margin: 0, fontSize: '12px', color: 'var(--text-muted)' }}>
                No variables declared in variables.json yet.
              </p>
            ) : (
              variables.map((item) => (
                <div key={item.key} className="field-group">
                  <label htmlFor={`insp-var-${item.key}`} className="field-label">
                    {item.label}
                  </label>
                  {item.type === 'color' ? (
                    <div style={{ display: 'flex', gap: '6px' }}>
                      <input
                        id={`insp-var-${item.key}`}
                        type="color"
                        value={String(item.value)}
                        onChange={(e) => updateVariableValue(item.key, e.target.value)}
                        style={{ width: '52px', height: '44px', padding: '2px', border: '1px solid var(--border-control)', borderRadius: '6px', background: 'var(--bg-raised)' }}
                      />
                      <input
                        type="text"
                        className="input tabular"
                        aria-label={`${item.key} color hex`}
                        value={String(item.value)}
                        onChange={(e) => updateVariableValue(item.key, e.target.value)}
                      />
                    </div>
                  ) : item.type === 'number' ? (
                    <input
                      id={`insp-var-${item.key}`}
                      type="number"
                      className="input tabular"
                      step={item.step ?? 1}
                      value={Number(item.value)}
                      onChange={(e) => updateVariableValue(item.key, Number(e.target.value))}
                    />
                  ) : (
                    <input
                      id={`insp-var-${item.key}`}
                      type="text"
                      className="input"
                      value={String(item.value)}
                      onChange={(e) => updateVariableValue(item.key, e.target.value)}
                    />
                  )}
                </div>
              ))
            )}
          </section>
        </div>
      )}

      {inspectorTab === 'grade' && (
        <div className="panel-scroll">
          <section className="card-box" aria-label="Color Grading Presets">
            <div className="row-between">
              <h2 className="panel-heading">Color Grade (GPU)</h2>
              <button
                type="button"
                className="btn"
                onClick={() => setColorGrade({ ...NEUTRAL_COLOR_GRADE })}
              >
                Reset
              </button>
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
              {GRADE_PRESETS.map((p) => (
                <button
                  key={p.name}
                  type="button"
                  className={`btn ${project.colorGrade.presetName === p.name ? 'btn-active' : ''}`}
                  onClick={() => setColorGrade({ presetName: p.name, ...p.values })}
                >
                  {p.name}
                </button>
              ))}
            </div>

            <div className="field-group">
              <label htmlFor="grade-exp" className="field-label">
                Exposure ({project.colorGrade.exposure.toFixed(2)})
              </label>
              <input
                id="grade-exp"
                type="range"
                min={-0.6}
                max={0.6}
                step={0.02}
                value={project.colorGrade.exposure}
                onChange={(e) => setColorGrade({ presetName: 'Custom', exposure: Number(e.target.value) })}
              />
            </div>

            <div className="field-group">
              <label htmlFor="grade-con" className="field-label">
                Contrast ({project.colorGrade.contrast.toFixed(2)})
              </label>
              <input
                id="grade-con"
                type="range"
                min={0.6}
                max={1.5}
                step={0.02}
                value={project.colorGrade.contrast}
                onChange={(e) => setColorGrade({ presetName: 'Custom', contrast: Number(e.target.value) })}
              />
            </div>

            <div className="field-group">
              <label htmlFor="grade-sat" className="field-label">
                Saturation ({project.colorGrade.saturation.toFixed(2)})
              </label>
              <input
                id="grade-sat"
                type="range"
                min={0}
                max={1.8}
                step={0.02}
                value={project.colorGrade.saturation}
                onChange={(e) => setColorGrade({ presetName: 'Custom', saturation: Number(e.target.value) })}
              />
            </div>

            <div className="field-group">
              <label htmlFor="grade-temp" className="field-label">
                Temperature ({project.colorGrade.temperature.toFixed(2)})
              </label>
              <input
                id="grade-temp"
                type="range"
                min={-0.4}
                max={0.4}
                step={0.02}
                value={project.colorGrade.temperature}
                onChange={(e) => setColorGrade({ presetName: 'Custom', temperature: Number(e.target.value) })}
              />
            </div>

            <div className="field-group">
              <label htmlFor="grade-vig" className="field-label">
                Vignette ({Math.round(project.colorGrade.vignette * 100)}%)
              </label>
              <input
                id="grade-vig"
                type="range"
                min={0}
                max={0.7}
                step={0.02}
                value={project.colorGrade.vignette}
                onChange={(e) => setColorGrade({ presetName: 'Custom', vignette: Number(e.target.value) })}
              />
            </div>
          </section>

          <section className="card-box" aria-label="Temporal Motion Blur">
            <h2 className="panel-heading">Temporal Motion Blur (Export)</h2>
            <p style={{ margin: 0, fontSize: '12px', color: 'var(--text-muted)' }}>
              Sub-frame temporal accumulation on the Android GPU encoder. Higher sample counts multiply per-frame render work cleanly.
            </p>
            <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
              {([1, 2, 4] as const).map((samples) => (
                <button
                  key={samples}
                  type="button"
                  className={`btn ${project.motionBlur.samples === samples ? 'btn-active' : ''}`}
                  onClick={() => setMotionBlur({ samples })}
                >
                  {samples === 1 ? 'Off (1x)' : `${samples}x Subframes`}
                </button>
              ))}
            </div>
            <div className="field-group">
              <label htmlFor="blur-angle" className="field-label">
                Shutter Angle ({project.motionBlur.shutterAngle} deg)
              </label>
              <input
                id="blur-angle"
                type="range"
                min={45}
                max={360}
                step={15}
                disabled={project.motionBlur.samples === 1}
                value={project.motionBlur.shutterAngle}
                onChange={(e) => setMotionBlur({ shutterAngle: Number(e.target.value) })}
              />
            </div>
          </section>
        </div>
      )}
    </div>
  );
};
