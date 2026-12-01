import React, { useEffect, useMemo, useState } from 'react';
import { selectActiveProject, useStudioStore } from '../store/useStudioStore';
import {
  align16,
  formatBytes,
  getPresetDimensions,
  runPreflightAudit
} from '../engine/preflightAudit';
import { buildExecutableHtml } from '../engine/aiCodeNormalizer';
import { HYPER_SANDBOX_SCRIPT } from '../engine/hyperSandbox';
import { exportProjectAsZip } from '../engine/zipImporter';
import {
  cancelNativeRenderJob,
  isAndroidNative,
  shareNativeVideo,
  startNativeRenderJob
} from '../engine/nativeBridge';
import type { RenderConfig, RenderPresetId, VideoCodecId } from '../types/project';

export const ExportTelemetryModal: React.FC = () => {
  const open = useStudioStore((s) => s.exportModalOpen);
  const setOpen = useStudioStore((s) => s.setExportModalOpen);
  const project = useStudioStore(selectActiveProject);
  const capabilities = useStudioStore((s) => s.capabilities);
  const telemetry = useStudioStore((s) => s.telemetry);
  const setTelemetry = useStudioStore((s) => s.setTelemetry);
  const setStatusBanner = useStudioStore((s) => s.setStatusBanner);

  const [presetId, setPresetId] = useState<RenderPresetId>('social-pro');
  const initialDims = getPresetDimensions(project.aspectRatio, '1080p');
  const [customWidth, setCustomWidth] = useState(initialDims.width);
  const [customHeight, setCustomHeight] = useState(initialDims.height);
  const [customFps, setCustomFps] = useState(project.fps);
  const [bitrateMbps, setBitrateMbps] = useState(12);
  const [codec, setCodec] = useState<VideoCodecId>('h264');

  useEffect(() => {
    setCustomFps(project.fps);
  }, [project.id, project.fps]);

  useEffect(() => {
    const dims = getPresetDimensions(project.aspectRatio, '1080p');
    setCustomWidth(dims.width);
    setCustomHeight(dims.height);
  }, [project.id, project.aspectRatio]);

  useEffect(() => {
    if (!open) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') setOpen(false);
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, setOpen]);

  const bgVideo = project.mediaAliases.find((m) => m.kind === 'video-bg');
  const bgm = project.mediaAliases.find((m) => m.kind === 'audio-bgm');

  const config: RenderConfig = useMemo(() => {
    if (presetId === 'quick-draft') {
      const d = getPresetDimensions(project.aspectRatio, '720p');
      return {
        presetId,
        width: d.width,
        height: d.height,
        fps: 30,
        durationSec: project.durationSec,
        bitrateMbps: 6,
        codec: 'h264',
        transparentOverlay: project.transparentOverlay,
        bgVideoAlias: bgVideo?.alias ?? null,
        bgmAlias: bgm?.alias ?? null,
        seed: project.seed,
        colorGrade: project.colorGrade,
        motionBlur: project.motionBlur
      };
    }
    if (presetId === 'social-pro' || presetId === 'social-pro-60') {
      const d = getPresetDimensions(project.aspectRatio, '1080p');
      return {
        presetId,
        width: d.width,
        height: d.height,
        fps: presetId === 'social-pro-60' ? 60 : 30,
        durationSec: project.durationSec,
        bitrateMbps: presetId === 'social-pro-60' ? 18 : 12,
        codec,
        transparentOverlay: project.transparentOverlay,
        bgVideoAlias: bgVideo?.alias ?? null,
        bgmAlias: bgm?.alias ?? null,
        seed: project.seed,
        colorGrade: project.colorGrade,
        motionBlur: project.motionBlur
      };
    }
    const defaultDims = getPresetDimensions(project.aspectRatio, '1080p');
    return {
      presetId: 'custom-pro',
      width: Math.max(160, Math.min(3840, Math.round(customWidth || defaultDims.width))),
      height: Math.max(160, Math.min(3840, Math.round(customHeight || defaultDims.height))),
      fps: customFps,
      durationSec: project.durationSec,
      bitrateMbps,
      codec,
      transparentOverlay: project.transparentOverlay,
      bgVideoAlias: bgVideo?.alias ?? null,
      bgmAlias: bgm?.alias ?? null,
      seed: project.seed,
      colorGrade: project.colorGrade,
      motionBlur: project.motionBlur
    };
  }, [
    presetId,
    project.aspectRatio,
    project.durationSec,
    project.transparentOverlay,
    project.seed,
    project.colorGrade,
    project.motionBlur,
    bgVideo?.alias,
    bgm?.alias,
    codec,
    customWidth,
    customHeight,
    customFps,
    bitrateMbps
  ]);

  const audit = useMemo(
    () => runPreflightAudit(project, config, capabilities),
    [project, config, capabilities]
  );

  if (!open) return null;

  const isRendering =
    telemetry.stage === 'PREPARING' ||
    telemetry.stage === 'RENDERING_FRAMES' ||
    telemetry.stage === 'MIXING_AUDIO' ||
    telemetry.stage === 'STITCHING_MP4' ||
    telemetry.stage === 'SAVING_GALLERY';

  const progressPct =
    telemetry.totalFrames > 0
      ? Math.min(100, Math.round((telemetry.currentFrame / telemetry.totalFrames) * 100))
      : 0;

  async function handleStartNativeRender() {
    const jobId = `job-${crypto.randomUUID().slice(0, 8)}`;
    const htmlContent = buildExecutableHtml(project, HYPER_SANDBOX_SCRIPT, {
      forNativeRender: true,
      vendorOriginPrefix: 'https://appassets.androidplatform.net/vendor/'
    });

    setTelemetry({
      ...telemetry,
      jobId,
      stage: 'PREPARING',
      currentFrame: 0,
      totalFrames: audit.totalFrames,
      currentSegment: 0,
      totalSegments: Math.max(1, Math.ceil(config.durationSec / 10)),
      errorMessage: null,
      outputUri: null,
      outputPath: null
    });

    try {
      await startNativeRenderJob(jobId, htmlContent, config, project);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setTelemetry({
        ...telemetry,
        stage: 'ERROR',
        errorMessage: msg
      });
    }
  }

  async function handleExportZipPackage() {
    try {
      const blob = await exportProjectAsZip(project);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${project.name.replace(/[^a-zA-Z0-9_-]/g, '_') || 'hyperdroid'}.hfproj.zip`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      setStatusBanner({ kind: 'pass', text: 'Exported .hfproj.zip project package.' });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setStatusBanner({ kind: 'error', text: `ZIP export failed: ${msg}` });
    }
  }

  return (
    <div className="modal-backdrop" role="presentation" onClick={() => !isRendering && setOpen(false)}>
      <div
        className="modal-frame"
        role="dialog"
        aria-modal="true"
        aria-labelledby="export-modal-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="panel-bar">
          <h2 id="export-modal-title" className="panel-heading">
            Export MP4 &amp; Pre-Flight Linter
          </h2>
          <button
            type="button"
            className="btn"
            onClick={() => setOpen(false)}
            disabled={isRendering}
          >
            Close (Esc)
          </button>
        </div>

        <div className="modal-body">
          <div className="tab-strip" role="tablist" aria-label="Export presets">
            <button
              type="button"
              role="tab"
              aria-selected={presetId === 'quick-draft'}
              className="tab-btn"
              onClick={() => setPresetId('quick-draft')}
              disabled={isRendering}
            >
              Quick Draft 720p30
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={presetId === 'social-pro'}
              className="tab-btn"
              onClick={() => setPresetId('social-pro')}
              disabled={isRendering}
            >
              Social Pro 1080p30
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={presetId === 'social-pro-60'}
              className="tab-btn"
              onClick={() => setPresetId('social-pro-60')}
              disabled={isRendering}
            >
              Social Pro 1080p60
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={presetId === 'custom-pro'}
              className="tab-btn"
              onClick={() => setPresetId('custom-pro')}
              disabled={isRendering}
            >
              Custom Pro
            </button>
          </div>

          {presetId === 'custom-pro' && (
            <div className="card-box">
              <div className="kv-grid">
                <div className="field-group">
                  <label htmlFor="exp-width" className="field-label">Width (px)</label>
                  <input
                    id="exp-width"
                    type="number"
                    className="input tabular"
                    step={16}
                    value={customWidth}
                    onChange={(e) => setCustomWidth(Number(e.target.value))}
                  />
                </div>
                <div className="field-group">
                  <label htmlFor="exp-height" className="field-label">Height (px)</label>
                  <input
                    id="exp-height"
                    type="number"
                    className="input tabular"
                    step={16}
                    value={customHeight}
                    onChange={(e) => setCustomHeight(Number(e.target.value))}
                  />
                </div>
                <div className="field-group">
                  <label htmlFor="exp-fps" className="field-label">CFR FPS</label>
                  <input
                    id="exp-fps"
                    type="number"
                    className="input tabular"
                    min={1}
                    max={60}
                    value={customFps}
                    onChange={(e) => setCustomFps(Number(e.target.value))}
                  />
                </div>
                <div className="field-group">
                  <label htmlFor="exp-bitrate" className="field-label">Bitrate (Mbps)</label>
                  <input
                    id="exp-bitrate"
                    type="number"
                    className="input tabular"
                    min={2}
                    max={40}
                    value={bitrateMbps}
                    onChange={(e) => setBitrateMbps(Number(e.target.value))}
                  />
                </div>
              </div>
              <div className="row-between">
                <button
                  type="button"
                  className="btn"
                  onClick={() => {
                    setCustomWidth(align16(customWidth));
                    setCustomHeight(align16(customHeight));
                  }}
                >
                  Snap 16px ({align16(customWidth)}x{align16(customHeight)})
                </button>
                <select
                  aria-label="Video codec"
                  className="select"
                  style={{ width: '190px' }}
                  value={codec}
                  onChange={(e) => setCodec(e.target.value as VideoCodecId)}
                >
                  <option value="h264">H.264 / AVC (Rec.709)</option>
                  <option value="hevc" disabled={!capabilities.hevcSupported && isAndroidNative()}>
                    H.265 / HEVC
                  </option>
                </select>
              </div>
            </div>
          )}

          <div className="kv-grid">
            <div className="kv-cell">
              <div className="kv-label">Output Geometry</div>
              <div className="kv-value tabular">{config.width}x{config.height} @ {config.fps}fps</div>
            </div>
            <div className="kv-cell">
              <div className="kv-label">GPU Grade / Blur</div>
              <div className="kv-value" style={{ fontSize: '12px' }}>
                {config.colorGrade.presetName} | {config.motionBlur.samples}x Blur
              </div>
            </div>
            <div className="kv-cell">
              <div className="kv-label">Est. File Size</div>
              <div className="kv-value tabular">{formatBytes(audit.estimatedBytes)}</div>
            </div>
            <div className="kv-cell">
              <div className="kv-label">Audio Mix</div>
              <div className="kv-value" style={{ fontSize: '12px' }}>
                {bgm ? `${bgm.alias} (48kHz AAC)` : 'Silent / No BGM'}
              </div>
            </div>
          </div>

          <section className="card-box" aria-label="Pre-Flight Audit Results">
            <div className="row-between">
              <strong style={{ fontSize: '12px' }}>PRE-FLIGHT AUDIT</strong>
              <span className={`badge ${audit.canRender ? 'pass' : 'error'}`}>
                {audit.canRender ? 'READY' : 'BLOCKED'}
              </span>
            </div>
            {audit.issues.map((issue) => (
              <div key={issue.id} className="kv-cell">
                <div className="row-between">
                  <strong style={{ fontSize: '12px' }}>{issue.title}</strong>
                  <span className={`badge ${issue.severity === 'block' ? 'error' : issue.severity}`}>
                    {issue.severity.toUpperCase()}
                  </span>
                </div>
                <div style={{ fontSize: '11px', color: 'var(--text-muted)', marginTop: '4px' }}>
                  {issue.detail}
                </div>
                {issue.actionHint && (
                  <div style={{ fontSize: '11px', color: 'var(--accent)', marginTop: '2px' }}>
                    Fix: {issue.actionHint}
                  </div>
                )}
              </div>
            ))}
          </section>

          {telemetry.stage !== 'IDLE' && (
            <section className="card-box" aria-label="Render Telemetry HUD">
              <div className="row-between">
                <strong style={{ fontSize: '12px' }}>TELEMETRY HUD: {telemetry.stage}</strong>
                <span className="tabular">{progressPct}%</span>
              </div>
              <div className="progress-track" role="progressbar" aria-valuenow={progressPct} aria-valuemin={0} aria-valuemax={100}>
                <div className="progress-fill" style={{ width: `${progressPct}%` }} />
              </div>
              <div className="kv-grid tabular">
                <div className="kv-cell">
                  <div className="kv-label">Frames</div>
                  <div className="kv-value">{telemetry.currentFrame} / {telemetry.totalFrames}</div>
                </div>
                <div className="kv-cell">
                  <div className="kv-label">Segment</div>
                  <div className="kv-value">{telemetry.currentSegment} / {telemetry.totalSegments}</div>
                </div>
                <div className="kv-cell">
                  <div className="kv-label">Render Speed</div>
                  <div className="kv-value">{telemetry.renderFps.toFixed(1)} fps</div>
                </div>
                <div className="kv-cell">
                  <div className="kv-label">Thermal / RAM</div>
                  <div className="kv-value" style={{ fontSize: '12px' }}>
                    {telemetry.thermalStatus} ({telemetry.availRamMb} MB)
                  </div>
                </div>
              </div>
              {telemetry.errorMessage && (
                <div className="badge error" role="alert">{telemetry.errorMessage}</div>
              )}
              {telemetry.outputPath && (
                <div className="badge pass">Saved to Gallery: {telemetry.outputPath}</div>
              )}
            </section>
          )}
        </div>

        <div className="modal-footer">
          <button type="button" className="btn" onClick={handleExportZipPackage} disabled={isRendering}>
            Export .hfproj.zip
          </button>
          {telemetry.outputUri && (
            <button
              type="button"
              className="btn"
              onClick={() => void shareNativeVideo(telemetry.outputUri!, project.name)}
            >
              Share MP4
            </button>
          )}
          {isRendering ? (
            <button
              type="button"
              className="btn btn-danger"
              onClick={() => telemetry.jobId && void cancelNativeRenderJob(telemetry.jobId)}
            >
              Cancel Render
            </button>
          ) : (
            <button
              type="button"
              className="btn btn-primary"
              disabled={!audit.canRender}
              onClick={handleStartNativeRender}
            >
              {isAndroidNative() ? 'Render CFR MP4' : 'Render CFR MP4 (APK Required)'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
