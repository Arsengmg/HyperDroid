import React, { useEffect, useMemo, useRef, useState } from 'react';
import { selectActiveProject, useStudioStore } from '../store/useStudioStore';
import { buildExecutableHtml } from '../engine/aiCodeNormalizer';
import { HYPER_SANDBOX_SCRIPT } from '../engine/hyperSandbox';
import type { AspectRatioId, SandboxErrorPayload, SelectedElementInfo } from '../types/project';
import { FullscreenIcon, SlidersIcon } from './Icons';

const ASPECT_OPTIONS: AspectRatioId[] = ['9:16', '16:9', '21:9', '1:1'];

export const CanvasStage: React.FC = () => {
  const project = useStudioStore(selectActiveProject);
  const currentTimeSec = useStudioStore((s) => s.currentTimeSec);
  const isPlaying = useStudioStore((s) => s.isPlaying);
  const activeTool = useStudioStore((s) => s.activeTool);
  const canvasZoom = useStudioStore((s) => s.canvasZoom);
  const showSafeGuides = useStudioStore((s) => s.showSafeGuides);
  const showCanvasGrid = useStudioStore((s) => s.showCanvasGrid);
  const previewRevision = useStudioStore((s) => s.previewRevision);
  const selectedElement = useStudioStore((s) => s.selectedElement);
  const sandboxError = useStudioStore((s) => s.sandboxError);

  const setAspectRatio = useStudioStore((s) => s.setAspectRatio);
  const setSandboxError = useStudioStore((s) => s.setSandboxError);
  const setSelectedElement = useStudioStore((s) => s.setSelectedElement);
  const setSelectedClipId = useStudioStore((s) => s.setSelectedClipId);
  const updateActiveProject = useStudioStore((s) => s.updateActiveProject);
  const setInspectorSheetOpen = useStudioStore((s) => s.setInspectorSheetOpen);

  const stageRef = useRef<HTMLDivElement | null>(null);
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const bgVideoRef = useRef<HTMLVideoElement | null>(null);
  const [expandedStage, setExpandedStage] = useState(false);

  const bgVideoAlias = useMemo(
    () => project.mediaAliases.find((m) => m.kind === 'video-bg'),
    [project.mediaAliases]
  );

  const srcDoc = useMemo(() => {
    const origin = typeof window !== 'undefined' ? window.location.origin : '';
    return buildExecutableHtml(project, HYPER_SANDBOX_SCRIPT, {
      forNativeRender: false,
      vendorOriginPrefix: `${origin}/vendor/`
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    project.id,
    project.codeMode,
    project.singleHtml,
    project.indexHtml,
    project.styleCss,
    project.scriptJs,
    project.transparentOverlay,
    project.seed,
    project.fps,
    project.mediaAliases,
    previewRevision
  ]);

  function syncIframeImmediate() {
    const win = iframeRef.current?.contentWindow;
    if (!win) return;
    const st = useStudioStore.getState();
    const active = st.projects.find((p) => p.id === st.activeProjectId);
    win.postMessage({ type: 'HYPER_SET_GRADE', grade: active?.colorGrade }, '*');
    win.postMessage(
      {
        type: 'HYPER_SEEK',
        timeSec: st.currentTimeSec,
        fps: project.fps,
        seed: project.seed,
        resetSeed: false
      },
      '*'
    );
  }

  useEffect(() => {
    function onMsg(ev: MessageEvent) {
      const data = ev.data;
      if (!data || typeof data !== 'object') return;
      if (data.type === 'HYPER_ERROR') {
        setSandboxError(data.payload as SandboxErrorPayload);
      } else if (data.type === 'HYPER_SELECTION') {
        const sel = data.payload as SelectedElementInfo | null;
        setSelectedElement(sel);
        if (sel && sel.isClip) {
          setSelectedClipId(sel.id);
        }
      } else if (data.type === 'HYPER_READY') {
        syncIframeImmediate();
      }
    }
    window.addEventListener('message', onMsg);
    return () => window.removeEventListener('message', onMsg);
  }, [project.fps, project.seed, setSandboxError, setSelectedClipId, setSelectedElement]);

  useEffect(() => {
    try {
      const vars = JSON.parse(project.variablesJson || '{}');
      iframeRef.current?.contentWindow?.postMessage({ type: 'HYPER_PATCH_VARS', vars }, '*');
    } catch {
      // Ignore malformed JSON while editing
    }
  }, [project.variablesJson]);

  useEffect(() => {
    iframeRef.current?.contentWindow?.postMessage({ type: 'HYPER_SET_GRADE', grade: project.colorGrade }, '*');
  }, [project.colorGrade]);

  useEffect(() => {
    iframeRef.current?.contentWindow?.postMessage(
      {
        type: 'HYPER_SEEK',
        timeSec: currentTimeSec,
        fps: project.fps,
        seed: project.seed,
        resetSeed: currentTimeSec === 0
      },
      '*'
    );

    const videoEl = bgVideoRef.current;
    if (videoEl && bgVideoAlias?.uri) {
      if (isPlaying) {
        if (videoEl.paused) void videoEl.play().catch((err) => { console.warn('[HyperDroid Preview] bg video play deferred:', err); });
      } else {
        if (!videoEl.paused) videoEl.pause();
        const dur = Number.isFinite(videoEl.duration) && videoEl.duration > 0 ? videoEl.duration : 1;
        const target = currentTimeSec % dur;
        if (Math.abs(videoEl.currentTime - target) > 0.04) {
          try {
            videoEl.currentTime = target;
          } catch (err) {
            console.warn('[HyperDroid Preview] bg video seek deferred:', err);
          }
        }
      }
    }
  }, [currentTimeSec, isPlaying, project.fps, project.seed, bgVideoAlias?.uri]);

  useEffect(() => {
    (window as unknown as { __hyperPatchElementLive?: (id: string, patch: Record<string, unknown>) => void }).__hyperPatchElementLive =
      (elementId, patch) => {
        iframeRef.current?.contentWindow?.postMessage({ type: 'HYPER_PATCH_ELEMENT', elementId, patch }, '*');
      };
    (window as unknown as { __hyperSelectElementId?: (id: string | null) => void }).__hyperSelectElementId =
      (elementId) => {
        iframeRef.current?.contentWindow?.postMessage({ type: 'HYPER_SELECT_ID', elementId }, '*');
      };
  }, []);

  function handleCanvasHitClick(ev: React.MouseEvent<HTMLDivElement>) {
    const rect = ev.currentTarget.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const nx = (ev.clientX - rect.left) / rect.width;
    const ny = (ev.clientY - rect.top) / rect.height;
    iframeRef.current?.contentWindow?.postMessage({ type: 'HYPER_HIT_TEST', nx, ny }, '*');
  }

  async function handleToggleFullscreen() {
    if (document.fullscreenElement) {
      await document.exitFullscreen().catch((err) => {
        console.warn('[HyperDroid Stage] exitFullscreen deferred:', err);
      });
      setExpandedStage(false);
      return;
    }
    const el = stageRef.current;
    if (el && el.requestFullscreen) {
      try {
        await el.requestFullscreen();
        setExpandedStage(true);
        return;
      } catch {
        // Fallback inside mobile WebView
      }
    }
    setExpandedStage((v) => !v);
  }

  const scaleMultiplier = canvasZoom === 'fit' ? 1 : canvasZoom;
  const aspectBoxStyle: React.CSSProperties = (() => {
    if (canvasZoom !== 'fit') {
      const baseH = project.aspectRatio === '9:16' ? 460 : project.aspectRatio === '1:1' ? 380 : 300;
      const ratioNum =
        project.aspectRatio === '9:16'
          ? 9 / 16
          : project.aspectRatio === '1:1'
            ? 1
            : project.aspectRatio === '21:9'
              ? 21 / 9
              : 16 / 9;
      return {
        height: `${Math.round(baseH * scaleMultiplier)}px`,
        width: `${Math.round(baseH * ratioNum * scaleMultiplier)}px`
      };
    }
    return project.aspectRatio === '9:16'
      ? { aspectRatio: '9 / 16', height: '100%', maxHeight: expandedStage ? '76dvh' : '100%', maxWidth: '100%' }
      : project.aspectRatio === '1:1'
        ? { aspectRatio: '1 / 1', height: '100%', maxHeight: expandedStage ? '68dvh' : '100%', maxWidth: '100%' }
        : project.aspectRatio === '21:9'
          ? { aspectRatio: '21 / 9', width: '100%', maxWidth: '620px' }
          : { aspectRatio: '16 / 9', width: '100%', maxWidth: '580px' };
  })();

  return (
    <div ref={stageRef} className="stage-shell">
      {sandboxError && (
        <div className="status-strip error" role="alert">
          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            Error Kode{sandboxError.line > 0 ? ` (Baris ${sandboxError.line})` : ''}: {sandboxError.message}
          </span>
          <button
            type="button"
            className="btn"
            style={{ minHeight: '28px', flexShrink: 0 }}
            onClick={() => setSandboxError(null)}
          >
            Tutup
          </button>
        </div>
      )}

      {/* Monitor Preview Dominan */}
      <div className="stage-viewport">
        <div
          className={`canvas-frame-box ${project.transparentOverlay && !bgVideoAlias ? 'alpha-grid' : ''}`}
          style={aspectBoxStyle}
        >
          {bgVideoAlias && project.transparentOverlay && (
            <video
              ref={bgVideoRef}
              className="canvas-bg-video"
              src={bgVideoAlias.uri}
              muted
              loop
              playsInline
            />
          )}

          <iframe
            ref={iframeRef}
            key={`${project.id}-${previewRevision}`}
            title={`HyperDroid Stage ${project.name}`}
            className="canvas-iframe"
            sandbox="allow-scripts allow-same-origin"
            srcDoc={srcDoc}
            onLoad={syncIframeImmediate}
          />

          {activeTool === 'select' && (
            <div
              className="canvas-hit-layer"
              onClick={handleCanvasHitClick}
              aria-label="Pilih elemen di kanvas"
            />
          )}

          {(showSafeGuides || showCanvasGrid) && (
            <svg className="canvas-safe-guides" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
              {showSafeGuides && (
                <>
                  <rect
                    x="5"
                    y="5"
                    width="90"
                    height="90"
                    fill="none"
                    stroke="#4cd7f6"
                    strokeWidth="0.45"
                    strokeDasharray="2 1.5"
                  />
                  <rect
                    x="10"
                    y="10"
                    width="80"
                    height="80"
                    fill="none"
                    stroke="#4edea3"
                    strokeWidth="0.45"
                    strokeDasharray="1.5 1.5"
                  />
                </>
              )}
              {showCanvasGrid && (
                <>
                  <line x1="33.33" y1="0" x2="33.33" y2="100" stroke="rgba(221,227,237,0.28)" strokeWidth="0.3" />
                  <line x1="66.66" y1="0" x2="66.66" y2="100" stroke="rgba(221,227,237,0.28)" strokeWidth="0.3" />
                  <line x1="0" y1="33.33" x2="100" y2="33.33" stroke="rgba(221,227,237,0.28)" strokeWidth="0.3" />
                  <line x1="0" y1="66.66" x2="100" y2="66.66" stroke="rgba(221,227,237,0.28)" strokeWidth="0.3" />
                </>
              )}
            </svg>
          )}

          {selectedElement && selectedElement.rect.w > 0 && selectedElement.rect.h > 0 && (
            <div
              className="canvas-selection-box"
              style={{
                left: `${selectedElement.rect.x * 100}%`,
                top: `${selectedElement.rect.y * 100}%`,
                width: `${selectedElement.rect.w * 100}%`,
                height: `${selectedElement.rect.h * 100}%`
              }}
            >
              <button
                type="button"
                className="canvas-selection-tag"
                style={{ border: 'none', pointerEvents: 'auto', cursor: 'pointer' }}
                onClick={() => setInspectorSheetOpen(true)}
              >
                #{selectedElement.id} &bull; Edit
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Satu Baris Kontrol Ringkas (Rasio, FPS, Edit & Pengaturan, Fullscreen) */}
      <div className="stage-hud-bar no-scrollbar">
        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexShrink: 0 }}>
          <select
            aria-label="Rasio Layar"
            className="select tabular"
            style={{ width: '74px', minHeight: '40px', padding: '2px 6px', fontSize: '12px' }}
            value={project.aspectRatio}
            onChange={(e) => setAspectRatio(e.target.value as AspectRatioId)}
          >
            {ASPECT_OPTIONS.map((ratio) => (
              <option key={ratio} value={ratio}>
                {ratio}
              </option>
            ))}
          </select>

          <select
            aria-label="Kecepatan Frame (FPS)"
            className="select tabular"
            style={{ width: '86px', minHeight: '40px', padding: '2px 6px', fontSize: '12px' }}
            value={project.fps}
            onChange={(e) => updateActiveProject({ fps: Number(e.target.value) })}
          >
            <option value={24}>24 FPS</option>
            <option value={30}>30 FPS</option>
            <option value={60}>60 FPS</option>
          </select>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexShrink: 0 }}>
          <button
            type="button"
            className="btn"
            style={{ padding: '0 10px' }}
            onClick={() => setInspectorSheetOpen(true)}
            aria-label="Edit elemen, layer, warna, dan pengaturan kanvas"
          >
            <SlidersIcon size={15} />
            <span>Edit &amp; Layer</span>
          </button>

          <button
            type="button"
            className={`btn btn-icon ${expandedStage ? 'btn-active' : ''}`}
            onClick={handleToggleFullscreen}
            aria-label="Layar penuh preview"
            aria-pressed={expandedStage}
            title="Layar Penuh"
          >
            <FullscreenIcon />
          </button>
        </div>
      </div>
    </div>
  );
};
