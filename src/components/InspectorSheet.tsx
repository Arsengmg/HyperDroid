import React, { useEffect, useMemo, useState } from 'react';
import { selectActiveProject, useStudioStore } from '../store/useStudioStore';
import { parseVariablesSchema } from '../engine/aiCodeNormalizer';
import { getActiveSourceHtml, parseCompositionClips } from '../engine/hyperframesContract';
import { formatSmpteTimecode, timeSecToFrame } from '../engine/hyperSandbox';
import { REGISTRY_BLOCKS } from '../engine/blocksRegistry';
import { SHADER_TRANSITION_CATALOG } from '../engine/shaderTransitions';
import { NEUTRAL_COLOR_GRADE, type CanvasZoom, type ColorGradeSettings } from '../types/project';
import { CloseIcon, PlusIcon, RefreshIcon, ScissorsIcon, TrashIcon } from './Icons';

type SheetTab = 'element' | 'layers' | 'grade';

const ZOOM_OPTIONS: CanvasZoom[] = ['fit', 0.5, 1];

const BEZIER_CURVES: Array<{ id: string; label: string; css: string; p1x: number; p1y: number; p2x: number; p2y: number }> = [
  { id: 'easeInOutCubic', label: 'Halus (Cubic)', css: 'cubic-bezier(0.42, 0.0, 0.58, 1.0)', p1x: 0.42, p1y: 0.0, p2x: 0.58, p2y: 1.0 },
  { id: 'power2.out', label: 'Cepat Masuk', css: 'cubic-bezier(0.16, 1.0, 0.30, 1.0)', p1x: 0.16, p1y: 1.0, p2x: 0.30, p2y: 1.0 },
  { id: 'linear', label: 'Konstan', css: 'cubic-bezier(0.25, 0.25, 0.75, 0.75)', p1x: 0.25, p1y: 0.25, p2x: 0.75, p2y: 0.75 },
  { id: 'back.out', label: 'Memantul', css: 'cubic-bezier(0.34, 1.45, 0.64, 1.0)', p1x: 0.34, p1y: 1.45, p2x: 0.64, p2y: 1.0 }
];

const GRADE_PRESETS: Array<{ name: string; values: Omit<ColorGradeSettings, 'presetName'> }> = [
  { name: 'Neutral', values: { exposure: 0, contrast: 1, saturation: 1, temperature: 0, vignette: 0 } },
  { name: 'Cinema Warm', values: { exposure: 0.06, contrast: 1.14, saturation: 1.08, temperature: 0.16, vignette: 0.28 } },
  { name: 'Cool Technical', values: { exposure: 0.0, contrast: 1.12, saturation: 0.9, temperature: -0.18, vignette: 0.18 } },
  { name: 'High Contrast', values: { exposure: 0.05, contrast: 1.32, saturation: 1.15, temperature: 0, vignette: 0.34 } },
  { name: 'Muted Film', values: { exposure: -0.05, contrast: 0.94, saturation: 0.72, temperature: 0.06, vignette: 0.22 } }
];

export const InspectorBody: React.FC<{ initialTab?: SheetTab }> = ({ initialTab = 'element' }) => {
  const project = useStudioStore(selectActiveProject);
  const selectedClipId = useStudioStore((s) => s.selectedClipId);
  const selectedElement = useStudioStore((s) => s.selectedElement);
  const activeTool = useStudioStore((s) => s.activeTool);
  const canvasZoom = useStudioStore((s) => s.canvasZoom);
  const showSafeGuides = useStudioStore((s) => s.showSafeGuides);
  const showCanvasGrid = useStudioStore((s) => s.showCanvasGrid);
  const snapToGrid = useStudioStore((s) => s.snapToGrid);
  const pxPerSec = useStudioStore((s) => s.timelineZoomPxPerSec);

  const setSelectedClipId = useStudioStore((s) => s.setSelectedClipId);
  const setCurrentTimeSec = useStudioStore((s) => s.setCurrentTimeSec);
  const setPlaying = useStudioStore((s) => s.setPlaying);
  const updateActiveProject = useStudioStore((s) => s.updateActiveProject);
  const setColorGrade = useStudioStore((s) => s.setColorGrade);
  const setMotionBlur = useStudioStore((s) => s.setMotionBlur);
  const updateClipTiming = useStudioStore((s) => s.updateClipTiming);
  const splitClipAtPlayhead = useStudioStore((s) => s.splitClipAtPlayhead);
  const duplicateClip = useStudioStore((s) => s.duplicateClip);
  const deleteClip = useStudioStore((s) => s.deleteClip);
  const commitElementProps = useStudioStore((s) => s.commitElementProps);
  const insertBlockClip = useStudioStore((s) => s.insertBlockClip);
  const createFromTemplate = useStudioStore((s) => s.createFromTemplate);
  const reloadPreview = useStudioStore((s) => s.reloadPreview);
  const setActiveTool = useStudioStore((s) => s.setActiveTool);
  const setCanvasZoom = useStudioStore((s) => s.setCanvasZoom);
  const toggleSafeGuides = useStudioStore((s) => s.toggleSafeGuides);
  const toggleCanvasGrid = useStudioStore((s) => s.toggleCanvasGrid);
  const toggleSnapToGrid = useStudioStore((s) => s.toggleSnapToGrid);
  const setTimelineZoomPxPerSec = useStudioStore((s) => s.setTimelineZoomPxPerSec);
  const setLintModalOpen = useStudioStore((s) => s.setLintModalOpen);

  const [tab, setTab] = useState<SheetTab>(initialTab);
  const [bezierId, setBezierId] = useState<string>('easeInOutCubic');
  const [blockQuery, setBlockQuery] = useState('');

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab]);

  const clips = useMemo(
    () => parseCompositionClips(getActiveSourceHtml(project), project.durationSec, project.fps).clips,
    [project]
  );
  const selectedClip = clips.find((c) => c.id === selectedClipId) ?? null;
  const variables = useMemo(() => parseVariablesSchema(project.variablesJson), [project.variablesJson]);
  const curve = BEZIER_CURVES.find((b) => b.id === bezierId) ?? BEZIER_CURVES[0];

  const filteredBlocks = useMemo(() => {
    const q = blockQuery.trim().toLowerCase();
    if (!q) return REGISTRY_BLOCKS;
    return REGISTRY_BLOCKS.filter(
      (b) =>
        b.name.toLowerCase().includes(q) ||
        b.category.toLowerCase().includes(q) ||
        b.description.toLowerCase().includes(q)
    );
  }, [blockQuery]);

  function updateVariableValue(key: string, nextVal: string | number) {
    try {
      const obj = JSON.parse(project.variablesJson || '{}');
      obj[key] = nextVal;
      updateActiveProject({ variablesJson: JSON.stringify(obj, null, 2) }, { recordHistory: false });
    } catch (err) {
      console.warn('[HyperDroid Inspector] Failed to update variablesJson:', err);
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

  const sx = 18;
  const sy = 76;
  const ex = 222;
  const ey = 16;
  const c1x = sx + curve.p1x * (ex - sx);
  const c1y = sy - curve.p1y * (sy - ey);
  const c2x = sx + curve.p2x * (ex - sx);
  const c2y = sy - curve.p2y * (sy - ey);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}>
      <div className="tab-strip no-scrollbar" role="tablist" aria-label="Kategori Edit">
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'element'}
          className="tab-btn"
          onClick={() => setTab('element')}
        >
          Elemen
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'layers'}
          className="tab-btn"
          onClick={() => setTab('layers')}
        >
          Layer ({clips.length})
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'grade'}
          className="tab-btn"
          onClick={() => setTab('grade')}
        >
          Warna &amp; Tampilan
        </button>
      </div>

      <div className="screen-scroll thin-scroll" style={{ padding: '12px' }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
          {tab === 'element' && (
            <>
              {/* Klip Terpilih */}
              {selectedClip && (
                <section className="card" style={{ borderColor: 'rgba(76, 215, 246, 0.4)' }} aria-label="Waktu Klip">
                  <div className="row-between">
                    <strong style={{ fontSize: '12px' }}>Klip: #{selectedClip.id}</strong>
                    <span className="badge cyan">{selectedClip.trackKind}</span>
                  </div>
                  <div className="kv-grid-2">
                    <div className="field-group">
                      <label htmlFor="clip-start-num" className="field-label">Mulai (detik)</label>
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
                      <label htmlFor="clip-dur-num" className="field-label">Durasi (detik)</label>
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
                  <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                    <button type="button" className="btn" onClick={() => splitClipAtPlayhead(selectedClip.id)}>
                      <ScissorsIcon size={14} />
                      <span>Potong</span>
                    </button>
                    <button type="button" className="btn" onClick={() => duplicateClip(selectedClip.id)}>
                      Duplikat
                    </button>
                    <button type="button" className="btn btn-danger" onClick={() => deleteClip(selectedClip.id)}>
                      <TrashIcon size={14} />
                      <span>Hapus</span>
                    </button>
                  </div>
                </section>
              )}

              {/* Elemen Kanvas */}
              <section className="card" aria-label="Edit Elemen Kanvas">
                <div className="row-between">
                  <strong style={{ fontSize: '12px' }}>Elemen di Kanvas</strong>
                  {selectedElement && <span className="badge cyan">#{selectedElement.id}</span>}
                </div>
                {!selectedElement ? (
                  <p style={{ margin: 0, fontSize: '12px', color: 'var(--on-surface-variant)' }}>
                    Ketuk langsung teks atau objek di layar preview untuk mengganti isi, warna, posisi, dan ukuran.
                  </p>
                ) : (
                  <>
                    {selectedElement.textContent !== '' && (
                      <div className="field-group">
                        <label htmlFor="el-text-input" className="field-label">Isi Teks</label>
                        <input
                          id="el-text-input"
                          type="text"
                          className="input"
                          value={selectedElement.textContent}
                          onChange={(e) => handleLiveElementEdit({ textContent: e.target.value }, true)}
                        />
                      </div>
                    )}
                    <div className="kv-grid-2">
                      <div className="field-group">
                        <label htmlFor="el-color" className="field-label">Warna Teks</label>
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
                        <label htmlFor="el-opacity" className="field-label">Transparansi</label>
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
                      <div className="field-group">
                        <label htmlFor="el-tx" className="field-label">Geser X (px)</label>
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
                        <label htmlFor="el-ty" className="field-label">Geser Y (px)</label>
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
                        <label htmlFor="el-scale" className="field-label">Skala</label>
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
                        <label htmlFor="el-rot" className="field-label">Putar (derajat)</label>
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

              {/* Variabel Template */}
              <section className="card" aria-label="Variabel Cepat">
                <div className="row-between">
                  <strong style={{ fontSize: '12px' }}>Isian Cepat (Variabel)</strong>
                  <button type="button" className="btn" style={{ minHeight: '34px' }} onClick={reloadPreview}>
                    Terapkan
                  </button>
                </div>
                {variables.length === 0 ? (
                  <p style={{ margin: 0, fontSize: '12px', color: 'var(--on-surface-variant)' }}>
                    Belum ada variabel kustom pada proyek ini.
                  </p>
                ) : (
                  variables.map((item) => (
                    <div key={item.key} className="field-group">
                      <label htmlFor={`insp-var-${item.key}`} className="field-label">{item.label}</label>
                      {item.type === 'color' ? (
                        <div style={{ display: 'flex', gap: '8px' }}>
                          <input
                            id={`insp-var-${item.key}`}
                            type="color"
                            className="input"
                            style={{ width: '54px', padding: '4px' }}
                            value={String(item.value)}
                            onChange={(e) => updateVariableValue(item.key, e.target.value)}
                          />
                          <input
                            type="text"
                            className="input tabular"
                            aria-label={`${item.key} hex`}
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

              <details className="tech-disclosure">
                <summary>Kurva Gerakan (Detail Teknis)</summary>
                <div className="tech-disclosure-body">
                  <div className="card-well" style={{ padding: '6px' }}>
                    <svg viewBox="0 0 240 92" style={{ width: '100%', height: '84px', display: 'block' }} aria-hidden="true">
                      <line x1={sx} y1={sy} x2={c1x} y2={c1y} stroke="#4cd7f6" strokeWidth="1.4" />
                      <line x1={ex} y1={ey} x2={c2x} y2={c2y} stroke="#4cd7f6" strokeWidth="1.4" />
                      <path
                        d={`M ${sx} ${sy} C ${c1x} ${c1y}, ${c2x} ${c2y}, ${ex} ${ey}`}
                        fill="none"
                        stroke="#4edea3"
                        strokeWidth="2.4"
                        strokeLinecap="round"
                      />
                      <circle cx={sx} cy={sy} r="3.5" fill="#4edea3" />
                      <circle cx={ex} cy={ey} r="3.5" fill="#4edea3" />
                      <circle cx={c1x} cy={c1y} r="3.2" fill="#4cd7f6" />
                      <circle cx={c2x} cy={c2y} r="3.2" fill="#4cd7f6" />
                    </svg>
                  </div>
                  <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                    {BEZIER_CURVES.map((b) => (
                      <button
                        key={b.id}
                        type="button"
                        className={`btn ${bezierId === b.id ? 'btn-active' : ''}`}
                        style={{ minHeight: '34px', padding: '0 8px', fontSize: '11px' }}
                        onClick={() => setBezierId(b.id)}
                      >
                        {b.label}
                      </button>
                    ))}
                  </div>
                </div>
              </details>
            </>
          )}

          {tab === 'layers' && (
            <>
              <section className="card" aria-label="Daftar Klip Timeline">
                <div className="row-between">
                  <strong style={{ fontSize: '12px' }}>Layer Video Aktif</strong>
                  <span className="badge tabular">{clips.length}</span>
                </div>
                {clips.length === 0 ? (
                  <p style={{ margin: 0, fontSize: '12px', color: 'var(--on-surface-variant)' }}>
                    Belum ada klip terpisah. Tambahkan blok animasi di bawah jika dibutuhkan.
                  </p>
                ) : (
                  clips.map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      className={`preset-row ${selectedClipId === c.id ? 'active' : ''}`}
                      onClick={() => {
                        setSelectedClipId(c.id);
                        setPlaying(false);
                        setCurrentTimeSec(c.startSec);
                      }}
                    >
                      <div style={{ textAlign: 'left' }}>
                        <div style={{ fontSize: '12px', fontWeight: 700 }}>{c.label}</div>
                        <div className="tabular" style={{ fontSize: '10px', color: 'var(--on-surface-variant)' }}>
                          V{c.trackIndex + 1} &bull; {c.startSec.toFixed(2)}s - {(c.startSec + c.durationSec).toFixed(2)}s
                        </div>
                      </div>
                      <span className="badge">{c.trackKind}</span>
                    </button>
                  ))
                )}
              </section>

              <section className="card" aria-label="Tambah Blok Animasi">
                <div className="row-between">
                  <strong style={{ fontSize: '12px' }}>Tambah Blok Animasi</strong>
                  <span className="badge tabular">{filteredBlocks.length}</span>
                </div>
                <input
                  type="search"
                  className="input"
                  aria-label="Cari blok animasi"
                  placeholder="Cari teks, grafik, efek..."
                  value={blockQuery}
                  onChange={(e) => setBlockQuery(e.target.value)}
                />
                {filteredBlocks.map((blk) => (
                  <div key={blk.id} className="card-low">
                    <div className="row-between">
                      <strong style={{ fontSize: '12px' }}>{blk.name}</strong>
                      <span className="badge cyan">{blk.category}</span>
                    </div>
                    <p style={{ margin: 0, fontSize: '11px', color: 'var(--on-surface-variant)' }}>
                      {blk.description}
                    </p>
                    <div style={{ display: 'flex', gap: '8px' }}>
                      <button
                        type="button"
                        className="btn btn-primary"
                        style={{ flex: 1 }}
                        onClick={() => insertBlockClip(blk.clipSnippet, blk.name)}
                      >
                        <PlusIcon size={14} />
                        <span>Masukkan ke Timeline</span>
                      </button>
                      <button type="button" className="btn" onClick={() => createFromTemplate(blk.id)}>
                        Buka Template
                      </button>
                    </div>
                  </div>
                ))}
              </section>

              <details className="tech-disclosure">
                <summary>Transisi Shader Offline</summary>
                <div className="tech-disclosure-body">
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
                    {SHADER_TRANSITION_CATALOG.map((sh) => (
                      <span key={sh.id} className="badge">{sh.id}</span>
                    ))}
                  </div>
                </div>
              </details>
            </>
          )}

          {tab === 'grade' && (
            <>
              {/* Pengaturan Kanvas & Timeline */}
              <section className="card" aria-label="Pengaturan Tampilan Studio">
                <strong style={{ fontSize: '12px' }}>Durasi &amp; Tampilan Kanvas</strong>
                <div className="kv-grid-2">
                  <div className="field-group">
                    <label htmlFor="stage-dur-input" className="field-label">Durasi (detik)</label>
                    <input
                      id="stage-dur-input"
                      type="number"
                      className="input tabular"
                      min={0.5}
                      step={0.5}
                      value={project.durationSec}
                      onChange={(e) => {
                        const v = Number(e.target.value);
                        if (Number.isFinite(v) && v >= 0.5) {
                          updateActiveProject({ durationSec: v });
                        }
                      }}
                    />
                  </div>
                  <div className="field-group">
                    <label htmlFor="stage-zoom-select" className="field-label">Zoom Preview</label>
                    <select
                      id="stage-zoom-select"
                      className="select tabular"
                      value={String(canvasZoom)}
                      onChange={(e) => {
                        const v = e.target.value;
                        setCanvasZoom(v === 'fit' ? 'fit' : (Number(v) as CanvasZoom));
                      }}
                    >
                      {ZOOM_OPTIONS.map((z) => (
                        <option key={String(z)} value={String(z)}>
                          {z === 'fit' ? 'Pas Layar' : `${Math.round(z * 100)}%`}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
                  <button
                    type="button"
                    className={`btn ${activeTool === 'select' ? 'btn-active' : ''}`}
                    onClick={() => setActiveTool(activeTool === 'select' ? 'interact' : 'select')}
                    aria-pressed={activeTool === 'select'}
                  >
                    Mode: {activeTool === 'select' ? 'Pilih Elemen' : 'Interaksi'}
                  </button>
                  <button
                    type="button"
                    className={`btn ${project.transparentOverlay ? 'btn-active' : ''}`}
                    onClick={() => updateActiveProject({ transparentOverlay: !project.transparentOverlay })}
                    aria-pressed={project.transparentOverlay}
                  >
                    Latar Transparan
                  </button>
                  <button
                    type="button"
                    className={`btn ${showSafeGuides ? 'btn-active' : ''}`}
                    onClick={toggleSafeGuides}
                    aria-pressed={showSafeGuides}
                  >
                    Garis Aman
                  </button>
                  <button
                    type="button"
                    className={`btn ${showCanvasGrid ? 'btn-active' : ''}`}
                    onClick={toggleCanvasGrid}
                    aria-pressed={showCanvasGrid}
                  >
                    Grid 3x3
                  </button>
                  <button
                    type="button"
                    className={`btn ${snapToGrid ? 'btn-active' : ''}`}
                    onClick={toggleSnapToGrid}
                    aria-pressed={snapToGrid}
                  >
                    Snap Otomatis
                  </button>
                </div>

                <div className="row-between">
                  <div style={{ display: 'flex', gap: '6px' }}>
                    <button
                      type="button"
                      className="btn tabular"
                      onClick={() => setTimelineZoomPxPerSec(pxPerSec - 16)}
                    >
                      Zoom Timeline -
                    </button>
                    <button
                      type="button"
                      className="btn tabular"
                      onClick={() => setTimelineZoomPxPerSec(pxPerSec + 16)}
                    >
                      Zoom Timeline +
                    </button>
                  </div>
                  <div style={{ display: 'flex', gap: '6px' }}>
                    <button type="button" className="btn" onClick={reloadPreview}>
                      <RefreshIcon size={14} />
                      <span>Muat Ulang</span>
                    </button>
                    <button type="button" className="btn" onClick={() => setLintModalOpen(true)}>
                      Cek Kode
                    </button>
                  </div>
                </div>
              </section>

              {/* Warna & Tone */}
              <section className="card" aria-label="Pengaturan Warna Video">
                <div className="row-between">
                  <strong style={{ fontSize: '12px' }}>Warna Video</strong>
                  <button type="button" className="btn" style={{ minHeight: '34px' }} onClick={() => setColorGrade({ ...NEUTRAL_COLOR_GRADE })}>
                    Reset
                  </button>
                </div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
                  {GRADE_PRESETS.map((p) => (
                    <button
                      key={p.name}
                      type="button"
                      className={`btn ${project.colorGrade.presetName === p.name ? 'btn-active' : ''}`}
                      style={{ minHeight: '36px' }}
                      onClick={() => setColorGrade({ presetName: p.name, ...p.values })}
                    >
                      {p.name}
                    </button>
                  ))}
                </div>

                <div className="field-group">
                  <label htmlFor="grade-exp" className="field-label">Kecerahan ({project.colorGrade.exposure.toFixed(2)})</label>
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
                  <label htmlFor="grade-con" className="field-label">Kontras ({project.colorGrade.contrast.toFixed(2)})</label>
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
                  <label htmlFor="grade-sat" className="field-label">Saturasi ({project.colorGrade.saturation.toFixed(2)})</label>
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
                  <label htmlFor="grade-temp" className="field-label">Suhu Warna ({project.colorGrade.temperature.toFixed(2)})</label>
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
                  <label htmlFor="grade-vig" className="field-label">Vinyet ({Math.round(project.colorGrade.vignette * 100)}%)</label>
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

              <details className="tech-disclosure">
                <summary>Efek Blur Gerakan (Saat Export)</summary>
                <div className="tech-disclosure-body">
                  <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                    {([1, 2, 4] as const).map((samples) => (
                      <button
                        key={samples}
                        type="button"
                        className={`btn ${project.motionBlur.samples === samples ? 'btn-active' : ''}`}
                        onClick={() => setMotionBlur({ samples })}
                      >
                        {samples === 1 ? 'Mati (1x)' : `${samples}x Halus`}
                      </button>
                    ))}
                  </div>
                  <div className="field-group">
                    <label htmlFor="blur-angle" className="field-label">
                      Sudut Rana ({project.motionBlur.shutterAngle} deg)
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
                </div>
              </details>
            </>
          )}
        </div>
      </div>
    </div>
  );
};

export const InspectorSheet: React.FC = () => {
  const open = useStudioStore((s) => s.inspectorSheetOpen);
  const activeScreen = useStudioStore((s) => s.activeScreen);
  const setOpen = useStudioStore((s) => s.setInspectorSheetOpen);
  const project = useStudioStore(selectActiveProject);
  const currentTimeSec = useStudioStore((s) => s.currentTimeSec);

  useEffect(() => {
    if (!open) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') setOpen(false);
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, setOpen]);

  if (!open) return null;

  const frameNum = timeSecToFrame(currentTimeSec, project.fps);

  return (
    <div className="sheet-backdrop" role="presentation" onClick={() => setOpen(false)}>
      <div
        className="inspector-sheet"
        role="dialog"
        aria-modal="true"
        aria-label="Edit dan Pengaturan Video"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sheet-handle" aria-hidden="true" />
        <div className="panel-bar" style={{ background: 'transparent' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0 }}>
            <span className="nle-kf-diamond" aria-hidden="true" />
            <div style={{ minWidth: 0 }}>
              <h2 className="panel-heading">Edit &amp; Pengaturan</h2>
              <div className="tabular" style={{ fontSize: '10px', color: 'var(--on-surface-variant)' }}>
                Frame #{frameNum} &bull; {formatSmpteTimecode(currentTimeSec, project.fps)}
              </div>
            </div>
          </div>
          <button
            type="button"
            className="btn btn-icon"
            onClick={() => setOpen(false)}
            aria-label="Tutup panel edit"
          >
            <CloseIcon />
          </button>
        </div>

        <InspectorBody initialTab={activeScreen === 'layers' ? 'layers' : 'element'} />
      </div>
    </div>
  );
};
