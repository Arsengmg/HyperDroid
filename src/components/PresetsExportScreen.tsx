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
import { lintHyperframesProject } from '../engine/hyperframesLinter';
import { exportProjectAsZip } from '../engine/zipImporter';
import { capturePreviewFramePng } from '../services/frameSnapshot';
import {
  cancelNativeRenderJob,
  isAndroidNative,
  shareNativeVideo,
  startNativeRenderJob
} from '../engine/nativeBridge';
import type { RenderConfig, RenderPresetId, VideoCodecId } from '../types/project';
import {
  AlertIcon,
  CameraIcon,
  CheckCircleIcon,
  RocketIcon,
  ShareIcon,
  ThermometerIcon,
  ZipIcon
} from './Icons';

function formatEta(etaMs: number): string {
  if (!Number.isFinite(etaMs) || etaMs <= 0) return 'Menghitung...';
  const totalSec = Math.ceil(etaMs / 1000);
  if (totalSec < 60) return `~${totalSec} dtk tersisa`;
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `~${m}m ${s}d tersisa`;
}

function formatThermalLabel(status: string): string {
  switch (status) {
    case 'NOMINAL':
    case 'NONE':
      return 'Normal';
    case 'LIGHT':
      return 'Hangat';
    case 'MODERATE':
      return 'Sedang';
    case 'SEVERE':
    case 'CRITICAL':
      return 'Panas (Dijaga)';
    case 'NOT_APPLICABLE_WEB':
      return 'Mode Web';
    default:
      return status;
  }
}

export const PresetsExportScreen: React.FC = () => {
  const project = useStudioStore(selectActiveProject);
  const capabilities = useStudioStore((s) => s.capabilities);
  const telemetry = useStudioStore((s) => s.telemetry);
  const masterGainDb = useStudioStore((s) => s.masterGainDb);
  const masterMuted = useStudioStore((s) => s.masterMuted);
  const monoSum = useStudioStore((s) => s.monoSum);
  const setTelemetry = useStudioStore((s) => s.setTelemetry);
  const setStatusBanner = useStudioStore((s) => s.setStatusBanner);
  const applyAutoFixContract = useStudioStore((s) => s.applyAutoFixContract);
  const updateActiveProject = useStudioStore((s) => s.updateActiveProject);

  const [presetId, setPresetId] = useState<RenderPresetId>(() =>
    project.fps === 60 ? 'social-pro-60' : 'social-pro'
  );
  const initialDims = getPresetDimensions(project.aspectRatio, '1080p');
  const [customWidth, setCustomWidth] = useState(initialDims.width);
  const [customHeight, setCustomHeight] = useState(initialDims.height);
  const [customFps, setCustomFps] = useState(project.fps);
  const [bitrateMbps, setBitrateMbps] = useState(12);
  const [codec, setCodec] = useState<VideoCodecId>('h264');
  const [submitting, setSubmitting] = useState(false);
  const [savingPng, setSavingPng] = useState(false);

  useEffect(() => {
    setCustomFps(project.fps);
    setPresetId((prev) => {
      if (prev === 'custom-pro' || prev === 'quick-draft') return prev;
      return project.fps === 60 ? 'social-pro-60' : 'social-pro';
    });
  }, [project.id, project.fps]);

  useEffect(() => {
    const dims = getPresetDimensions(project.aspectRatio, '1080p');
    setCustomWidth(dims.width);
    setCustomHeight(dims.height);
  }, [project.id, project.aspectRatio]);

  function selectPreset(nextPreset: RenderPresetId) {
    setPresetId(nextPreset);
    if (nextPreset === 'social-pro-60') {
      updateActiveProject({ fps: 60 }, { recordHistory: false });
    } else if ((nextPreset === 'social-pro' || nextPreset === 'quick-draft') && project.fps === 60) {
      updateActiveProject({ fps: 30 }, { recordHistory: false });
    }
  }

  const bgVideo = project.mediaAliases.find((m) => m.kind === 'video-bg');
  const bgm = project.mediaAliases.find((m) => m.kind === 'audio-bgm');
  const safeProjFps = Number.isFinite(project.fps) && project.fps >= 1 && project.fps <= 60 ? project.fps : 30;

  const config: RenderConfig = useMemo(() => {
    if (presetId === 'quick-draft') {
      const d = getPresetDimensions(project.aspectRatio, '720p');
      return {
        presetId,
        width: d.width,
        height: d.height,
        fps: safeProjFps === 60 ? 30 : safeProjFps,
        durationSec: project.durationSec,
        bitrateMbps: 6,
        codec: 'h264',
        transparentOverlay: project.transparentOverlay,
        bgVideoAlias: bgVideo?.alias ?? null,
        bgmAlias: bgm?.alias ?? null,
        seed: project.seed,
        colorGrade: project.colorGrade,
        motionBlur: project.motionBlur,
        masterGainDb,
        masterMuted,
        monoSum
      };
    }
    if (presetId === 'social-pro' || presetId === 'social-pro-60') {
      const d = getPresetDimensions(project.aspectRatio, '1080p');
      return {
        presetId,
        width: d.width,
        height: d.height,
        fps: presetId === 'social-pro-60' ? 60 : safeProjFps === 60 ? 30 : safeProjFps,
        durationSec: project.durationSec,
        bitrateMbps: presetId === 'social-pro-60' ? 18 : 12,
        codec,
        transparentOverlay: project.transparentOverlay,
        bgVideoAlias: bgVideo?.alias ?? null,
        bgmAlias: bgm?.alias ?? null,
        seed: project.seed,
        colorGrade: project.colorGrade,
        motionBlur: project.motionBlur,
        masterGainDb,
        masterMuted,
        monoSum
      };
    }
    const defaultDims = getPresetDimensions(project.aspectRatio, '1080p');
    return {
      presetId: 'custom-pro',
      width: Math.max(160, Math.min(3840, Math.round(customWidth || defaultDims.width))),
      height: Math.max(160, Math.min(3840, Math.round(customHeight || defaultDims.height))),
      fps: Math.max(1, Math.min(60, Math.round(customFps || 30))),
      durationSec: project.durationSec,
      bitrateMbps: Math.max(2, Math.min(60, Math.round(bitrateMbps || 12))),
      codec,
      transparentOverlay: project.transparentOverlay,
      bgVideoAlias: bgVideo?.alias ?? null,
      bgmAlias: bgm?.alias ?? null,
      seed: project.seed,
      colorGrade: project.colorGrade,
      motionBlur: project.motionBlur,
      masterGainDb,
      masterMuted,
      monoSum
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
    bitrateMbps,
    masterGainDb,
    masterMuted,
    monoSum
  ]);

  const audit = useMemo(() => runPreflightAudit(project, config, capabilities), [project, config, capabilities]);
  const lintFindings = useMemo(() => lintHyperframesProject(project), [project]);
  const hasAutoFix = lintFindings.some((f) => f.autoFixable);

  const isRendering =
    telemetry.stage === 'PREPARING' ||
    telemetry.stage === 'RENDERING_FRAMES' ||
    telemetry.stage === 'MIXING_AUDIO' ||
    telemetry.stage === 'STITCHING_MP4' ||
    telemetry.stage === 'SAVING_GALLERY';

  const totalFrames = telemetry.totalFrames > 0 ? telemetry.totalFrames : audit.totalFrames;
  const currentFrame = telemetry.currentFrame;
  const progressPct = totalFrames > 0 ? Math.min(100, Math.round((currentFrame / totalFrames) * 100)) : 0;
  const currentPtsNs = Math.round((currentFrame * 1_000_000_000) / Math.max(1, config.fps));

  const ramText =
    telemetry.availRamMb > 0
      ? `${telemetry.availRamMb} MB`
      : capabilities.availRamBytes > 0
        ? formatBytes(capabilities.availRamBytes)
        : 'Standar';

  const warnOrBlockIssues = audit.issues
    .filter((i) => i.severity !== 'pass' && i.code !== 'ALIGN_16')
    .sort((a, b) => (a.severity === 'block' ? 0 : 1) - (b.severity === 'block' ? 0 : 1));
  const infoResolutionIssue = audit.issues.find((i) => i.code === 'ALIGN_16');

  async function handleStartNativeRender() {
    if (submitting || isRendering) return;
    setSubmitting(true);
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
    } finally {
      setSubmitting(false);
    }
  }

  async function handleExportZip() {
    try {
      const blob = await exportProjectAsZip(project);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${project.name.replace(/[^a-zA-Z0-9_-]/g, '_') || 'hyperdroid'}.hfproj.zip`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      setStatusBanner({ kind: 'pass', text: 'Proyek .hfproj.zip disimpan.' });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setStatusBanner({ kind: 'error', text: `Gagal ekspor ZIP: ${msg}` });
    }
  }

  async function handleSaveFramePng() {
    if (savingPng) return;
    setSavingPng(true);
    try {
      const res = await capturePreviewFramePng(project, useStudioStore.getState().currentTimeSec);
      setStatusBanner({
        kind: 'pass',
        text: `Frame PNG disimpan: ${res.savedPath} (${res.width}x${res.height})`
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setStatusBanner({ kind: 'error', text: msg });
    } finally {
      setSavingPng(false);
    }
  }

  const dims1080 = getPresetDimensions(project.aspectRatio, '1080p');
  const dims720 = getPresetDimensions(project.aspectRatio, '720p');

  return (
    <div className="screen-scroll thin-scroll">
      <div className="screen-container">
        <section className="hub-title-row">
          <div>
            <h1 style={{ margin: 0, fontSize: '20px', fontWeight: 700 }}>Export Video</h1>
            <p style={{ margin: '3px 0 0', fontSize: '12px', color: 'var(--on-surface-variant)' }}>
              Pilih kualitas video lalu tekan Mulai Export.
            </p>
          </div>
          <span className={`badge ${audit.canRender ? 'pass' : 'error'}`}>
            {audit.canRender ? 'Siap Export' : 'Cek Masalah'}
          </span>
        </section>

        {/* 1. Pilihan Preset Mudah Dipahami */}
        <section style={{ display: 'flex', flexDirection: 'column', gap: '8px' }} aria-label="Pilihan Kualitas Video">
          <button
            type="button"
            className={`preset-row ${presetId === 'quick-draft' ? 'active' : ''}`}
            disabled={isRendering}
            onClick={() => selectPreset('quick-draft')}
          >
            <div>
              <div style={{ fontSize: '14px', fontWeight: 700 }}>
                Cepat 720p {safeProjFps === 60 ? 30 : safeProjFps} FPS
              </div>
              <div className="tabular" style={{ fontSize: '11px', color: 'var(--on-surface-variant)', marginTop: '2px' }}>
                {dims720.width}x{dims720.height} &bull; Ukuran ringan, cepat selesai
              </div>
            </div>
            <span className={`badge ${presetId === 'quick-draft' ? 'pass' : ''}`}>720p</span>
          </button>

          <button
            type="button"
            className={`preset-row ${presetId === 'social-pro' ? 'active' : ''}`}
            disabled={isRendering}
            onClick={() => selectPreset('social-pro')}
          >
            <div>
              <div style={{ fontSize: '14px', fontWeight: 700 }}>
                Standar 1080p {safeProjFps === 60 ? 30 : safeProjFps} FPS
              </div>
              <div className="tabular" style={{ fontSize: '11px', color: 'var(--on-surface-variant)', marginTop: '2px' }}>
                {dims1080.width}x{dims1080.height} &bull; Tajam untuk Reels &amp; TikTok
              </div>
            </div>
            <span className={`badge ${presetId === 'social-pro' ? 'pass' : ''}`}>Disarankan</span>
          </button>

          <button
            type="button"
            className={`preset-row ${presetId === 'social-pro-60' ? 'active' : ''}`}
            disabled={isRendering}
            onClick={() => selectPreset('social-pro-60')}
          >
            <div>
              <div style={{ fontSize: '14px', fontWeight: 700 }}>Halus 1080p 60 FPS</div>
              <div className="tabular" style={{ fontSize: '11px', color: 'var(--on-surface-variant)', marginTop: '2px' }}>
                {dims1080.width}x{dims1080.height} &bull; Gerakan super mulus 60 FPS
              </div>
            </div>
            <span className={`badge ${presetId === 'social-pro-60' ? 'pass' : ''}`}>60 FPS</span>
          </button>

          <button
            type="button"
            className={`preset-row ${presetId === 'custom-pro' ? 'active' : ''}`}
            disabled={isRendering}
            onClick={() => selectPreset('custom-pro')}
          >
            <div>
              <div style={{ fontSize: '14px', fontWeight: 700 }}>Custom</div>
              <div className="tabular" style={{ fontSize: '11px', color: 'var(--on-surface-variant)', marginTop: '2px' }}>
                {customWidth}x{customHeight} &bull; {customFps} FPS &bull; {bitrateMbps} Mbps
              </div>
            </div>
            <span className={`badge ${presetId === 'custom-pro' ? 'cyan' : ''}`}>Atur Sendiri</span>
          </button>

          {presetId === 'custom-pro' && (
            <div className="card">
              <div className="kv-grid-2">
                <div className="field-group">
                  <label htmlFor="exp-w" className="field-label">Lebar (px)</label>
                  <input
                    id="exp-w"
                    type="number"
                    className="input tabular"
                    step={16}
                    value={customWidth}
                    onChange={(e) => setCustomWidth(Number(e.target.value))}
                  />
                </div>
                <div className="field-group">
                  <label htmlFor="exp-h" className="field-label">Tinggi (px)</label>
                  <input
                    id="exp-h"
                    type="number"
                    className="input tabular"
                    step={16}
                    value={customHeight}
                    onChange={(e) => setCustomHeight(Number(e.target.value))}
                  />
                </div>
                <div className="field-group">
                  <label htmlFor="exp-fps" className="field-label">FPS</label>
                  <input
                    id="exp-fps"
                    type="number"
                    className="input tabular"
                    min={1}
                    max={60}
                    value={customFps}
                    onChange={(e) => {
                      const v = Math.max(1, Math.min(60, Number(e.target.value) || 30));
                      setCustomFps(v);
                      updateActiveProject({ fps: v }, { recordHistory: false });
                    }}
                  />
                </div>
                <div className="field-group">
                  <label htmlFor="exp-br" className="field-label">Bitrate (Mbps)</label>
                  <input
                    id="exp-br"
                    type="number"
                    className="input tabular"
                    min={2}
                    max={60}
                    value={bitrateMbps}
                    onChange={(e) => setBitrateMbps(Number(e.target.value))}
                  />
                </div>
              </div>
              <div className="row-between" style={{ flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className="btn"
                  onClick={() => {
                    setCustomWidth(align16(customWidth));
                    setCustomHeight(align16(customHeight));
                  }}
                >
                  Rapikan Kelipatan 16px
                </button>
                <select
                  aria-label="Format Codec Video"
                  className="select"
                  style={{ width: '160px' }}
                  value={codec}
                  onChange={(e) => setCodec(e.target.value as VideoCodecId)}
                >
                  <option value="h264">H.264 / MP4 (Umum)</option>
                  <option value="hevc" disabled={!capabilities.hevcSupported && isAndroidNative()}>
                    H.265 / HEVC
                  </option>
                </select>
              </div>
            </div>
          )}
        </section>

        {/* 2. Cek Siap Render Ringkas */}
        <section className="card-low" aria-label="Cek Siap Render">
          <div className="row-between">
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              {audit.canRender ? <CheckCircleIcon size={16} /> : <AlertIcon size={16} />}
              <div>
                <strong style={{ fontSize: '13px' }}>Cek Siap Render</strong>
                <div className="tabular" style={{ fontSize: '11px', color: 'var(--on-surface-variant)' }}>
                  {config.width}x{config.height} &bull; {config.fps} FPS &bull; Perkiraan {formatBytes(audit.estimatedBytes)}
                </div>
              </div>
            </div>
            {hasAutoFix && (
              <button type="button" className="btn btn-active" onClick={applyAutoFixContract}>
                Perbaiki
              </button>
            )}
          </div>
          {warnOrBlockIssues.length > 0 && (
            <div style={{ fontSize: '11px', color: warnOrBlockIssues[0].severity === 'block' ? 'var(--error)' : 'var(--warn)' }}>
              {warnOrBlockIssues[0].title}: {warnOrBlockIssues[0].detail}
            </div>
          )}
          {infoResolutionIssue && (
            <div style={{ fontSize: '11px', color: 'var(--on-surface-variant)' }}>
              Info: {infoResolutionIssue.detail}
            </div>
          )}
        </section>

        {/* 3. Progres Export & Status Suhu/Memori Ringkas */}
        <section className="card" aria-label="Progres Export">
          <div className="row-between">
            <strong style={{ fontSize: '13px' }}>
              {isRendering ? 'Sedang Merender Video...' : telemetry.stage === 'COMPLETED' ? 'Export Selesai' : 'Siap Mulai Export'}
            </strong>
            <span className="tabular" style={{ fontSize: '18px', fontWeight: 700, color: 'var(--primary)' }}>
              {progressPct}%
            </span>
          </div>

          <div
            className="export-progress-track"
            role="progressbar"
            aria-valuenow={progressPct}
            aria-valuemin={0}
            aria-valuemax={100}
          >
            <div className="export-progress-fill" style={{ width: `${progressPct}%` }} />
          </div>

          <div className="row-between" style={{ fontSize: '11px', color: 'var(--on-surface-variant)', flexWrap: 'wrap' }}>
            <span className="tabular">
              {isRendering
                ? `${formatEta(telemetry.etaMs)} (Frame ${currentFrame}/${totalFrames})`
                : `Total ${totalFrames} frame siap diproses`}
            </span>
            <span className="tabular" style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
              <ThermometerIcon size={13} />
              <span>Suhu: {formatThermalLabel(capabilities.thermalStatus)} &bull; RAM: {ramText}</span>
            </span>
          </div>

          {telemetry.errorMessage && (
            <div className="badge error" role="alert" style={{ whiteSpace: 'normal', padding: '8px 10px' }}>
              {telemetry.errorMessage}
            </div>
          )}

          {telemetry.outputPath && (
            <div className="badge pass" style={{ whiteSpace: 'normal', padding: '8px 10px' }}>
              Tersimpan di Galeri: {telemetry.outputPath}
            </div>
          )}
        </section>

        {/* Tombol Utama Mulai Export */}
        <section style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
          {isRendering ? (
            <button
              type="button"
              className="btn btn-danger btn-cta"
              style={{ width: '100%', minHeight: '52px', fontSize: '14px' }}
              onClick={() => telemetry.jobId && void cancelNativeRenderJob(telemetry.jobId)}
            >
              Batalkan Export ({telemetry.stage})
            </button>
          ) : (
            <button
              type="button"
              className="btn btn-primary btn-cta"
              style={{ width: '100%', minHeight: '54px', fontSize: '15px' }}
              disabled={!audit.canRender || submitting}
              onClick={handleStartNativeRender}
            >
              <RocketIcon />
              <span>{isAndroidNative() ? 'Mulai Export' : 'Mulai Export (Khusus APK Android)'}</span>
            </button>
          )}

          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
            <button type="button" className="btn btn-cta" style={{ flex: 1, minWidth: '140px' }} onClick={handleExportZip} disabled={isRendering}>
              <ZipIcon />
              <span>Simpan Proyek (.zip)</span>
            </button>
            <button type="button" className="btn btn-cta" style={{ flex: 1, minWidth: '140px' }} onClick={() => void handleSaveFramePng()} disabled={isRendering || savingPng}>
              <CameraIcon size={16} />
              <span>{savingPng ? 'Menyimpan...' : 'Simpan Frame PNG'}</span>
            </button>
            {telemetry.outputUri && (
              <button
                type="button"
                className="btn btn-cyan btn-cta"
                style={{ flex: 1, minWidth: '140px' }}
                onClick={() => void shareNativeVideo(telemetry.outputUri!, project.name)}
              >
                <ShareIcon />
                <span>Bagikan MP4</span>
              </button>
            )}
          </div>
        </section>

        {/* 4. Detail Teknis Tersembunyi Secara Default */}
        <details className="tech-disclosure">
          <summary>Detail Teknis &amp; Pemeriksa Kode</summary>
          <div className="tech-disclosure-body">
            <div className="kv-grid-2">
              <div className="card-well">
                <div className="field-label">Encoder Target</div>
                <div className="tabular" style={{ fontSize: '11px', marginTop: '3px' }}>{capabilities.selectedCodec}</div>
              </div>
              <div className="card-well">
                <div className="field-label">Kecepatan Render</div>
                <div className="tabular" style={{ fontSize: '11px', marginTop: '3px' }}>
                  {telemetry.renderFps.toFixed(1)} FPS &bull; Segmen {telemetry.currentSegment}/{Math.max(1, telemetry.totalSegments || Math.ceil(config.durationSec / 10))}
                </div>
              </div>
              <div className="card-well">
                <div className="field-label">PTS Nanodetik</div>
                <div className="tabular" style={{ fontSize: '11px', marginTop: '3px' }}>{currentPtsNs.toLocaleString()} ns</div>
              </div>
              <div className="card-well">
                <div className="field-label">Warna &amp; Blur</div>
                <div className="tabular" style={{ fontSize: '11px', marginTop: '3px' }}>BT.709 &bull; Blur {config.motionBlur.samples}x</div>
              </div>
            </div>

            {audit.issues.map((issue) => (
              <div key={issue.id} className="card-well">
                <div className="row-between">
                  <strong style={{ fontSize: '12px' }}>{issue.title}</strong>
                  <span className={`badge ${issue.severity === 'block' ? 'error' : issue.severity}`}>
                    {issue.severity}
                  </span>
                </div>
                <div className="tabular" style={{ fontSize: '11px', color: 'var(--on-surface-variant)', marginTop: '4px' }}>
                  {issue.detail}
                </div>
              </div>
            ))}

            {lintFindings.map((finding) => (
              <div key={finding.id} className="card-well">
                <div className="row-between">
                  <strong style={{ fontSize: '12px' }}>{finding.ruleId}: {finding.title}</strong>
                  <span className={`badge ${finding.severity === 'error' ? 'error' : 'warn'}`}>
                    {finding.severity}
                  </span>
                </div>
                <div style={{ fontSize: '11px', color: 'var(--on-surface-variant)', marginTop: '4px' }}>{finding.detail}</div>
              </div>
            ))}
          </div>
        </details>
      </div>
    </div>
  );
};
