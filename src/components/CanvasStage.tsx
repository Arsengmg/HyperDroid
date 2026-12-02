import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { selectActiveProject, useStudioStore } from '../store/useStudioStore';
import { useAiStudioStore } from '../store/useAiStudioStore';
import { buildExecutableHtml } from '../engine/aiCodeNormalizer';
import { HYPER_SANDBOX_SCRIPT } from '../engine/hyperSandbox';
import { capturePreviewFramePng } from '../services/frameSnapshot';
import type { AspectRatioId, SandboxErrorPayload, SelectedElementInfo } from '../types/project';
import { CameraIcon, FullscreenIcon, SlidersIcon, SparklesIcon } from './Icons';

const ASPECT_OPTIONS: AspectRatioId[] = ['9:16', '16:9', '21:9', '1:1'];

export const CanvasStage: React.FC = () => {
  const project = useStudioStore(selectActiveProject);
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
  const setStatusBanner = useStudioStore((s) => s.setStatusBanner);

  const openAssistant = useAiStudioStore((s) => s.openAssistant);
  const setPendingAutoFix = useAiStudioStore((s) => s.setPendingAutoFix);

  const [capturingPng, setCapturingPng] = useState(false);

  const stageRef = useRef<HTMLDivElement | null>(null);
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const bgVideoRef = useRef<HTMLVideoElement | null>(null);
  const lastErrorDedupeRef = useRef<{ sig: string; at: number }>({ sig: '', at: 0 });
  const [expandedStage, setExpandedStage] = useState(false);

  useEffect(() => {
    lastErrorDedupeRef.current = { sig: '', at: 0 };
  }, [project.id, previewRevision]);

  const bgVideoAlias = useMemo(
    () => project.mediaAliases.find((m) => m.kind === 'video-bg'),
    [project.mediaAliases]
  );

  const {
    id: projectId,
    codeMode,
    singleHtml,
    indexHtml,
    styleCss,
    scriptJs,
    transparentOverlay,
    seed: projectSeed,
    fps: projectFps,
    durationSec: projectDurationSec,
    mediaAliases
  } = project;

  const srcDoc = useMemo(() => {
    void previewRevision;
    const origin =
      typeof window !== 'undefined' && window.location.origin && window.location.origin !== 'null'
        ? window.location.origin
        : '';
    const baseProj = selectActiveProject(useStudioStore.getState());
    return buildExecutableHtml(
      {
        ...baseProj,
        id: projectId,
        codeMode,
        singleHtml,
        indexHtml,
        styleCss,
        scriptJs,
        transparentOverlay,
        seed: projectSeed,
        fps: projectFps,
        durationSec: projectDurationSec,
        mediaAliases
      },
      HYPER_SANDBOX_SCRIPT,
      {
        forNativeRender: false,
        vendorOriginPrefix: origin ? `${origin}/vendor/` : '/vendor/'
      }
    );
  }, [
    projectId,
    codeMode,
    singleHtml,
    indexHtml,
    styleCss,
    scriptJs,
    transparentOverlay,
    projectSeed,
    projectFps,
    projectDurationSec,
    mediaAliases,
    previewRevision
  ]);

  const syncIframeImmediate = useCallback(() => {
    const win = iframeRef.current?.contentWindow;
    if (!win) return;
    const st = useStudioStore.getState();
    const active = st.projects.find((p) => p.id === st.activeProjectId);
    const safeTimeSec = Number.isFinite(st.currentTimeSec) && st.currentTimeSec >= 0 ? st.currentTimeSec : 0;
    const safeFps = active && Number.isFinite(active.fps) && active.fps > 0 ? active.fps : 30;
    win.postMessage({ type: 'HYPER_SET_GRADE', grade: active?.colorGrade }, '*');
    win.postMessage(
      {
        type: 'HYPER_SEEK',
        timeSec: safeTimeSec,
        fps: safeFps,
        seed: active?.seed ?? 1,
        resetSeed: false
      },
      '*'
    );
  }, []);

  useEffect(() => {
    function onMsg(ev: MessageEvent) {
      if (iframeRef.current && ev.source && ev.source !== iframeRef.current.contentWindow) return;
      const data = ev.data;
      if (!data || typeof data !== 'object') return;
      if (data.type === 'HYPER_ERROR') {
        const payload = data.payload as SandboxErrorPayload | undefined;
        if (!payload || typeof payload.message !== 'string') return;
        const sig = `${payload.message}|${payload.line || 0}|${payload.column || 0}`;
        const now = Date.now();
        const curErr = useStudioStore.getState().sandboxError;
        const curSig = curErr ? `${curErr.message}|${curErr.line || 0}|${curErr.column || 0}` : '';
        if (sig === curSig || (sig === lastErrorDedupeRef.current.sig && now - lastErrorDedupeRef.current.at < 1500)) {
          return;
        }
        lastErrorDedupeRef.current = { sig, at: now };
        setSandboxError(payload);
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
  }, [setSandboxError, setSelectedClipId, setSelectedElement, syncIframeImmediate]);

  useEffect(() => {
    try {
      const vars = JSON.parse(project.variablesJson || '{}');
      iframeRef.current?.contentWindow?.postMessage({ type: 'HYPER_PATCH_VARS', vars }, '*');
    } catch (err) {
      console.warn('[HyperDroid Stage] Mengabaikan JSON variabel tidak valid sementara:', err);
    }
  }, [project.variablesJson]);

  useEffect(() => {
    iframeRef.current?.contentWindow?.postMessage({ type: 'HYPER_SET_GRADE', grade: project.colorGrade }, '*');
  }, [project.colorGrade]);

  const syncPlaybackToStage = useCallback(
    (timeSec: number, playing: boolean) => {
      const active = selectActiveProject(useStudioStore.getState());
      const safeTimeSec = Number.isFinite(timeSec) && timeSec >= 0 ? timeSec : 0;
      const safeFps = Number.isFinite(active.fps) && active.fps > 0 ? active.fps : 30;
      iframeRef.current?.contentWindow?.postMessage(
        {
          type: 'HYPER_SEEK',
          timeSec: safeTimeSec,
          fps: safeFps,
          seed: active.seed,
          resetSeed: safeTimeSec === 0
        },
        '*'
      );

      const videoEl = bgVideoRef.current;
      if (videoEl && bgVideoAlias?.uri) {
        if (playing) {
          if (videoEl.paused) {
            void videoEl.play().catch((err) => {
              console.warn('[HyperDroid Preview] bg video play deferred:', err);
            });
          }
        } else {
          if (!videoEl.paused) videoEl.pause();
          const dur = Number.isFinite(videoEl.duration) && videoEl.duration > 0 ? videoEl.duration : 1;
          const target = safeTimeSec % dur;
          if (Math.abs(videoEl.currentTime - target) > 0.04) {
            try {
              videoEl.currentTime = target;
            } catch (err) {
              console.warn('[HyperDroid Preview] bg video seek deferred:', err);
            }
          }
        }
      }
    },
    [bgVideoAlias?.uri]
  );

  useEffect(() => {
    const initial = useStudioStore.getState();
    syncPlaybackToStage(initial.currentTimeSec, initial.isPlaying);
    return useStudioStore.subscribe((state, prevState) => {
      if (state.currentTimeSec !== prevState.currentTimeSec || state.isPlaying !== prevState.isPlaying) {
        syncPlaybackToStage(state.currentTimeSec, state.isPlaying);
      }
    });
  }, [project.fps, project.seed, syncPlaybackToStage]);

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
      } catch (err) {
        console.warn('[HyperDroid Stage] Fullscreen browser ditolak, beralih ke mode expand stage:', err);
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

  async function handleSnapshotPng() {
    if (capturingPng) return;
    setCapturingPng(true);
    try {
      const res = await capturePreviewFramePng(project, useStudioStore.getState().currentTimeSec);
      setStatusBanner({
        kind: 'pass',
        text: `Frame PNG disimpan: ${res.savedPath} (${res.width}x${res.height})`
      });
    } catch (err) {
      setStatusBanner({
        kind: 'error',
        text: err instanceof Error ? err.message : String(err)
      });
    } finally {
      setCapturingPng(false);
    }
  }

  return (
    <div ref={stageRef} className="stage-shell">
      {sandboxError && (
        <div className="ai-stage-error-pill" role="alert">
          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', flex: 1 }}>
            Error{sandboxError.line > 0 ? ` (Baris ${sandboxError.line})` : ''}: {sandboxError.message}
          </span>
          <div style={{ display: 'flex', gap: '6px', flexShrink: 0 }}>
            <button
              type="button"
              className="ai-btn-yellow"
              style={{ minHeight: '30px', padding: '0 10px', fontSize: '11px', borderRadius: '8px' }}
              onClick={() => {
                setPendingAutoFix(sandboxError);
                openAssistant();
              }}
            >
              Perbaiki pakai AI
            </button>
            <button
              type="button"
              className="btn"
              style={{ minHeight: '30px', padding: '0 8px', fontSize: '11px' }}
              onClick={() => setSandboxError(null)}
            >
              Tutup
            </button>
          </div>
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
            sandbox="allow-scripts"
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
            className="ai-btn-yellow"
            style={{ minHeight: '40px', padding: '0 10px', fontSize: '12px', borderRadius: '10px' }}
            onClick={openAssistant}
            aria-label="Buka Asisten AI Studio"
          >
            <SparklesIcon size={14} />
            <span>AI</span>
          </button>

          <button
            type="button"
            className="btn btn-icon"
            disabled={capturingPng}
            onClick={() => void handleSnapshotPng()}
            aria-label="Simpan frame sebagai gambar PNG"
            title="Simpan Frame PNG"
          >
            <CameraIcon size={15} />
          </button>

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
